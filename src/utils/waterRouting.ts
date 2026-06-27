import { BlowerConfig, RouteMode, SurfaceSegment, SurfaceType, WaterRouteResult } from '../types';
import { getEdgeWeight, normalizeSurfaceProfile } from './routeModes';

export interface WaterPointClassification {
  passable: boolean;
  surface: SurfaceType;
}

export interface AutomaticWaterRouteOptions {
  start: [number, number];
  end: [number, number];
  // Real water test sampled from already-loaded OSM tile masks.
  isWater: (lat: number, lng: number) => boolean;
  // Routing operates on the OSM pixel grid at this zoom.
  routingZoom: number;
  // Optional surface label for a coordinate (display/color only, not passability).
  classifySurface?: (lat: number, lng: number) => SurfaceType;
  // Optional centerline (subpath between A and B) used only to size the lateral corridor.
  corridorCenterline?: [number, number][];
  // Grid coarseness in OSM pixels per A* cell.
  cellStepPx?: number;
  // Max water cells the start/end may be snapped across to reach the nearest water pixel.
  snapRadiusPx?: number;
  // Safety bound on explored cells.
  maxVisited?: number;
  // Routing mode (changes edge cost: time / fuel / distance / risk).
  mode?: RouteMode;
  // Blower configuration (changes passability of hard surfaces).
  blower?: BlowerConfig;
  // Local depth (meters) at a coordinate, used for cost + segment enrichment.
  sampleDepth?: (lat: number, lng: number) => number;
}

// Lower-bound heuristic weight (per km) so A* stays directed for distance-like
// costs, while risk-based "safe" routing falls back to Dijkstra (weight 0).
function modeHeuristicWeightPerKm(mode: RouteMode): number {
  switch (mode) {
    case 'fast':
      return 1 / 60; // below 1/maxSpeed to remain admissible
    case 'economy':
      return 0.7;
    case 'shortest':
      return 1.0;
    case 'safe':
    default:
      return 0;
  }
}

function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const toRad = (v: number) => (v * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const lat1 = toRad(aLat);
  const lat2 = toRad(bLat);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function toPlanarKm(
  lat: number,
  lng: number,
  originLat: number,
  originLng: number,
  cosOriginLat: number
): { x: number; y: number } {
  const y = (lat - originLat) * 111.32;
  const x = (lng - originLng) * 111.32 * cosOriginLat;
  return { x, y };
}

function distancePointToSegmentKm(
  pointLat: number,
  pointLng: number,
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number
): number {
  const midLat = (aLat + bLat + pointLat) / 3;
  const cosMidLat = Math.max(0.1, Math.cos((midLat * Math.PI) / 180));
  const p = toPlanarKm(pointLat, pointLng, aLat, aLng, cosMidLat);
  const b = toPlanarKm(bLat, bLng, aLat, aLng, cosMidLat);
  const lenSq = b.x * b.x + b.y * b.y;
  if (lenSq <= 1e-9) {
    return Math.sqrt(p.x * p.x + p.y * p.y);
  }
  const t = Math.max(0, Math.min(1, (p.x * b.x + p.y * b.y) / lenSq));
  const projX = b.x * t;
  const projY = b.y * t;
  const dx = p.x - projX;
  const dy = p.y - projY;
  return Math.sqrt(dx * dx + dy * dy);
}

// Binary min-heap keyed by f-score, with lazy deletion (stale entries skipped on pop).
class MinHeap {
  private readonly heap: Array<{ key: number; f: number }> = [];

  get size(): number {
    return this.heap.length;
  }

  push(key: number, f: number): void {
    const heap = this.heap;
    heap.push({ key, f });
    let i = heap.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent].f <= heap[i].f) break;
      [heap[parent], heap[i]] = [heap[i], heap[parent]];
      i = parent;
    }
  }

  pop(): { key: number; f: number } | undefined {
    const heap = this.heap;
    if (heap.length === 0) return undefined;
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      let i = 0;
      const n = heap.length;
      for (;;) {
        const left = 2 * i + 1;
        const right = 2 * i + 2;
        let smallest = i;
        if (left < n && heap[left].f < heap[smallest].f) smallest = left;
        if (right < n && heap[right].f < heap[smallest].f) smallest = right;
        if (smallest === i) break;
        [heap[smallest], heap[i]] = [heap[i], heap[smallest]];
        i = smallest;
      }
    }
    return top;
  }
}

// Ramer-Douglas-Peucker simplification working in geographic distance (km).
function simplifyPath(points: [number, number][], epsilonKm: number): [number, number][] {
  if (points.length < 3) {
    return points.slice();
  }
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stack: Array<[number, number]> = [[0, points.length - 1]];

  while (stack.length > 0) {
    const [startIdx, endIdx] = stack.pop()!;
    let maxDist = 0;
    let maxIdx = -1;
    for (let i = startIdx + 1; i < endIdx; i++) {
      const dist = distancePointToSegmentKm(
        points[i][0],
        points[i][1],
        points[startIdx][0],
        points[startIdx][1],
        points[endIdx][0],
        points[endIdx][1]
      );
      if (dist > maxDist) {
        maxDist = dist;
        maxIdx = i;
      }
    }
    if (maxIdx !== -1 && maxDist > epsilonKm) {
      keep[maxIdx] = true;
      stack.push([startIdx, maxIdx]);
      stack.push([maxIdx, endIdx]);
    }
  }

  return points.filter((_, i) => keep[i]);
}

// Routes strictly across real water (OSM pixel mask) using A* over the tile pixel grid.
export function findAutomaticWaterRoute(options: AutomaticWaterRouteOptions): WaterRouteResult | null {
  const [startLat, startLng] = options.start;
  const [endLat, endLng] = options.end;
  const routingZoom = Math.round(options.routingZoom);
  const step = Math.max(1, Math.round(options.cellStepPx ?? 2));
  const snapRadiusPx = Math.max(0, Math.round(options.snapRadiusPx ?? 6));
  const maxVisited = options.maxVisited ?? 600000;

  const tileSize = 256;
  const worldSize = tileSize * Math.pow(2, routingZoom);

  const cellToLatLng = (cx: number, cy: number): [number, number] => {
    const wx = cx * step + step / 2;
    const wy = cy * step + step / 2;
    const lng = (wx / worldSize) * 360 - 180;
    const t = Math.PI - (2 * Math.PI * wy) / worldSize;
    const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(t) - Math.exp(-t)));
    return [lat, lng];
  };
  const latLngToCell = (lat: number, lng: number): [number, number] => {
    const wx = ((lng + 180) / 360) * worldSize;
    const latRad = (lat * Math.PI) / 180;
    const wy =
      ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * worldSize;
    return [Math.floor(wx / step), Math.floor(wy / step)];
  };

  const mode: RouteMode = options.mode ?? 'shortest';
  const blower = options.blower;
  const sampleDepth = options.sampleDepth;
  const classifySurface = options.classifySurface;
  const hWeightPerKm = modeHeuristicWeightPerKm(mode);
  const modeAware = Boolean(blower && sampleDepth && classifySurface);

  const waterCache = new Map<number, boolean>();
  const depthCache = new Map<number, number>();
  // Multiplier must exceed the max cell index on either axis (worldSize/step) to avoid key collisions.
  // worldSize <= 256 * 2^15, so 2^24 safely dominates cy for any supported zoom/step combo.
  const KEY_STRIDE = 16_777_216;
  const cellKey = (cx: number, cy: number): number => cx * KEY_STRIDE + cy;
  const isWaterCell = (cx: number, cy: number): boolean => {
    const key = cellKey(cx, cy);
    const cached = waterCache.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const [lat, lng] = cellToLatLng(cx, cy);
    const value = options.isWater(lat, lng);
    waterCache.set(key, value);
    return value;
  };
  const depthForCell = (cx: number, cy: number): number => {
    const key = cellKey(cx, cy);
    const cached = depthCache.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const [lat, lng] = cellToLatLng(cx, cy);
    const value = sampleDepth ? sampleDepth(lat, lng) : 0;
    depthCache.set(key, value);
    return value;
  };

  // Snap an endpoint to the nearest water cell within a small radius (handles clicks 1-2px off water).
  const snapToWater = (lat: number, lng: number): [number, number] | null => {
    const [cx, cy] = latLngToCell(lat, lng);
    if (isWaterCell(cx, cy)) {
      return [cx, cy];
    }
    for (let r = 1; r <= snapRadiusPx; r++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dy = -r; dy <= r; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          if (isWaterCell(cx + dx, cy + dy)) {
            return [cx + dx, cy + dy];
          }
        }
      }
    }
    return null;
  };

  const startCell = snapToWater(startLat, startLng);
  const endCell = snapToWater(endLat, endLng);
  if (!startCell || !endCell) {
    return null;
  }

  // Lateral corridor sized so the full river arc (from the centerline) stays inside it.
  const directDistanceKm = haversineKm(startLat, startLng, endLat, endLng);
  let corridorKm = Math.max(3, directDistanceKm * 0.3);
  if (options.corridorCenterline && options.corridorCenterline.length > 1) {
    let maxDeviation = 0;
    for (const [plat, plng] of options.corridorCenterline) {
      const dev = distancePointToSegmentKm(plat, plng, startLat, startLng, endLat, endLng);
      if (dev > maxDeviation) {
        maxDeviation = dev;
      }
    }
    corridorKm = Math.max(corridorKm, maxDeviation + 2.5);
  }
  corridorKm = Math.min(corridorKm, Math.max(8, directDistanceKm * 0.9));
  const isInCorridor = (lat: number, lng: number): boolean => {
    if (directDistanceKm < 1) return true;
    return distancePointToSegmentKm(lat, lng, startLat, startLng, endLat, endLng) <= corridorKm;
  };

  const startKey = cellKey(startCell[0], startCell[1]);
  const endKey = cellKey(endCell[0], endCell[1]);
  const [endCellLat, endCellLng] = cellToLatLng(endCell[0], endCell[1]);

  const cellOf = new Map<number, [number, number]>();
  cellOf.set(startKey, startCell);
  cellOf.set(endKey, endCell);

  const gScore = new Map<number, number>([[startKey, 0]]);
  const cameFrom = new Map<number, number>();
  const closed = new Set<number>();
  const heap = new MinHeap();
  heap.push(startKey, directDistanceKm * (hWeightPerKm || 1));

  const offsets = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1]
  ];

  let visitedCount = 0;
  let reached = startKey === endKey;
  while (heap.size > 0) {
    const current = heap.pop()!;
    const currentKey = current.key;
    if (closed.has(currentKey)) {
      continue;
    }
    closed.add(currentKey);

    if (currentKey === endKey) {
      reached = true;
      break;
    }

    visitedCount++;
    if (visitedCount > maxVisited) {
      break;
    }

    const cell = cellOf.get(currentKey)!;
    const cx = cell[0];
    const cy = cell[1];
    const [currentLat, currentLng] = cellToLatLng(cx, cy);
    const currentG = gScore.get(currentKey) ?? Number.POSITIVE_INFINITY;

    for (const [dx, dy] of offsets) {
      const nx = cx + dx;
      const ny = cy + dy;
      const neighborKey = cellKey(nx, ny);
      if (closed.has(neighborKey)) {
        continue;
      }
      if (!isWaterCell(nx, ny)) {
        continue;
      }
      // Prevent diagonal moves slipping through a 1px land corner.
      if (dx !== 0 && dy !== 0) {
        if (!isWaterCell(cx + dx, cy) || !isWaterCell(cx, cy + dy)) {
          continue;
        }
      }
      const [neighborLat, neighborLng] = cellToLatLng(nx, ny);
      if (neighborKey !== endKey && !isInCorridor(neighborLat, neighborLng)) {
        continue;
      }

      const distKm = haversineKm(currentLat, currentLng, neighborLat, neighborLng);
      let stepCost = distKm;
      if (modeAware && neighborKey !== endKey) {
        const surface = classifySurface!(neighborLat, neighborLng);
        const profile = normalizeSurfaceProfile(surface, depthForCell(nx, ny));
        stepCost = getEdgeWeight(distKm, mode, blower!, profile);
        if (!Number.isFinite(stepCost)) {
          // Surface blocked for this blower config (e.g. hard surface / too shallow).
          continue;
        }
      }

      const tentativeG = currentG + stepCost;
      if (tentativeG < (gScore.get(neighborKey) ?? Number.POSITIVE_INFINITY)) {
        cameFrom.set(neighborKey, currentKey);
        gScore.set(neighborKey, tentativeG);
        cellOf.set(neighborKey, [nx, ny]);
        const h = haversineKm(neighborLat, neighborLng, endCellLat, endCellLng) * hWeightPerKm;
        heap.push(neighborKey, tentativeG + h);
      }
    }
  }

  if (!reached || (startKey !== endKey && !cameFrom.has(endKey))) {
    return null;
  }

  const cellPath: number[] = [endKey];
  let cursor = endKey;
  while (cursor !== startKey) {
    const prev = cameFrom.get(cursor);
    if (prev === undefined) {
      return null;
    }
    cellPath.push(prev);
    cursor = prev;
  }
  cellPath.reverse();

  // Use exact clicked endpoints, grid cell centers in between.
  const rawCoordinates: [number, number][] = cellPath.map((key) => {
    const cell = cellOf.get(key)!;
    return cellToLatLng(cell[0], cell[1]);
  });
  rawCoordinates[0] = [startLat, startLng];
  rawCoordinates[rawCoordinates.length - 1] = [endLat, endLng];

  // Smooth the staircase produced by the pixel grid.
  const [pxLat, pxLng] = cellToLatLng(0, 0);
  const [pxLat2, pxLng2] = cellToLatLng(1, 1);
  const cellSizeKm = haversineKm(pxLat, pxLng, pxLat2, pxLng2);
  const coordinates = simplifyPath(rawCoordinates, Math.max(0.02, cellSizeKm * 0.75));

  const buildSegment = (
    from: [number, number],
    to: [number, number]
  ): SurfaceSegment => {
    const midLat = (from[0] + to[0]) / 2;
    const midLng = (from[1] + to[1]) / 2;
    const surface: SurfaceType = classifySurface ? classifySurface(midLat, midLng) : 'river';
    const distanceKm = haversineKm(from[0], from[1], to[0], to[1]);
    const segment: SurfaceSegment = { from, to, surface, distanceKm };
    if (sampleDepth) {
      const depthM = sampleDepth(midLat, midLng);
      const profile = normalizeSurfaceProfile(surface, depthM);
      segment.avgDepthM = depthM;
      segment.dangerous = depthM < 0.5;
      segment.blocked = depthM < 0.2;
      segment.hardSurface = profile.hard;
      segment.planingPossible = profile.planing;
      segment.riskScore = profile.risk;
    }
    return segment;
  };

  const segments: SurfaceSegment[] = [];
  for (let i = 1; i < coordinates.length; i++) {
    segments.push(buildSegment(coordinates[i - 1], coordinates[i]));
  }

  if (!segments.length) {
    return {
      nodeIds: ['auto-start', 'auto-end'],
      coordinates: [options.start, options.end],
      distanceKm: directDistanceKm,
      segments: [buildSegment(options.start, options.end)]
    };
  }

  return {
    nodeIds: coordinates.map((_, i) => `auto-${i + 1}`),
    coordinates,
    distanceKm: segments.reduce((sum, seg) => sum + seg.distanceKm, 0),
    segments
  };
}
