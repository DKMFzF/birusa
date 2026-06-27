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
  // Minimum depth (m) for passability — derived from boat draft / payload.
  minDepthM?: number;
  // Engine power factor relative to reference 280 hp.
  speedFactor?: number;
  // Mass/load speed factor (payload + fuel mass).
  loadSpeedFactor?: number;
  // Local depth (meters) at a coordinate, used for cost + segment enrichment.
  sampleDepth?: (lat: number, lng: number) => number;
}

function modeHeuristicWeightPerKm(mode: RouteMode): number {
  switch (mode) {
    case 'fast':
      return 1 / 60;
    case 'economy':
      return 0.7;
    case 'shortest':
      return 1.0;
    case 'safe':
      return 0.15;
    default:
      return 1.0;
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
  const scaleY = 111.32;
  const scaleX = scaleY * cosMidLat;
  const py = (pointLat - aLat) * scaleY;
  const px = (pointLng - aLng) * scaleX;
  const by = (bLat - aLat) * scaleY;
  const bx = (bLng - aLng) * scaleX;
  const lenSq = bx * bx + by * by;
  if (lenSq <= 1e-9) {
    return Math.sqrt(px * px + py * py);
  }
  const t = Math.max(0, Math.min(1, (px * bx + py * by) / lenSq));
  const dx = px - bx * t;
  const dy = py - by * t;
  return Math.sqrt(dx * dx + dy * dy);
}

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

interface RouteGridContext {
  options: AutomaticWaterRouteOptions;
  routingZoom: number;
  step: number;
  worldSize: number;
  cellSizeKm: number;
  diagonalCellKm: number;
  startLat: number;
  startLng: number;
  endLat: number;
  endLng: number;
  directDistanceKm: number;
  startCell: [number, number];
  endCell: [number, number];
  startKey: number;
  endKey: number;
  endCellLat: number;
  endCellLng: number;
  maxCorridorCells: number;
  waterCache: Map<number, boolean>;
  depthCache: Map<number, number>;
  cellToLatLng: (cx: number, cy: number) => [number, number];
  latLngToCell: (lat: number, lng: number) => [number, number];
  cellKey: (cx: number, cy: number) => number;
  isWaterCell: (cx: number, cy: number) => boolean;
  depthForCell: (cx: number, cy: number) => number;
  isInCorridorCells: (cx: number, cy: number) => boolean;
}

function buildRouteGridContext(options: AutomaticWaterRouteOptions): RouteGridContext | null {
  const [startLat, startLng] = options.start;
  const [endLat, endLng] = options.end;
  const routingZoom = Math.round(options.routingZoom);
  const step = Math.max(1, Math.round(options.cellStepPx ?? 2));
  const snapRadiusPx = Math.max(0, Math.round(options.snapRadiusPx ?? 6));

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

  const KEY_STRIDE = 16_777_216;
  const cellKey = (cx: number, cy: number): number => cx * KEY_STRIDE + cy;
  const waterCache = new Map<number, boolean>();
  const depthCache = new Map<number, number>();
  const sampleDepth = options.sampleDepth;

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

  const [pxLat, pxLng] = cellToLatLng(0, 0);
  const [pxLat2, pxLng2] = cellToLatLng(1, 1);
  const cellSizeKm = haversineKm(pxLat, pxLng, pxLat2, pxLng2);
  const maxCorridorCells = corridorKm / Math.max(cellSizeKm, 1e-6);

  const startCx = startCell[0];
  const startCy = startCell[1];
  const endCx = endCell[0];
  const endCy = endCell[1];
  const lineDx = endCx - startCx;
  const lineDy = endCy - startCy;
  const lineLen = Math.hypot(lineDx, lineDy);

  const isInCorridorCells = (cx: number, cy: number): boolean => {
    if (directDistanceKm < 1) return true;
    if (cx === endCx && cy === endCy) return true;
    if (lineLen < 1) return true;
    const perpDist = Math.abs((cx - startCx) * lineDy - (cy - startCy) * lineDx) / lineLen;
    return perpDist <= maxCorridorCells;
  };

  const [endCellLat, endCellLng] = cellToLatLng(endCell[0], endCell[1]);

  return {
    options,
    routingZoom,
    step,
    worldSize,
    cellSizeKm,
    diagonalCellKm: cellSizeKm * Math.SQRT2,
    startLat,
    startLng,
    endLat,
    endLng,
    directDistanceKm,
    startCell,
    endCell,
    startKey: cellKey(startCell[0], startCell[1]),
    endKey: cellKey(endCell[0], endCell[1]),
    endCellLat,
    endCellLng,
    maxCorridorCells,
    waterCache,
    depthCache,
    cellToLatLng,
    latLngToCell,
    cellKey,
    isWaterCell,
    depthForCell,
    isInCorridorCells
  };
}

function runWaterAStar(
  ctx: RouteGridContext,
  mode: RouteMode
): { cellPath: number[]; cellOf: Map<number, [number, number]> } | null {
  const { options, startKey, endKey, startCell, endCell, cellKey, cellToLatLng, isWaterCell, depthForCell, isInCorridorCells } =
    ctx;
  const endCx = endCell[0];
  const endCy = endCell[1];
  const maxVisited = options.maxVisited ?? 600000;
  const modeAware = Boolean(options.blower && options.sampleDepth && options.classifySurface);
  const blower = options.blower;
  const classifySurface = options.classifySurface;
  const minDepthM = options.minDepthM ?? 0.2;
  const speedFactor = options.speedFactor ?? 1;
  const loadSpeedFactor = options.loadSpeedFactor ?? 1;
  const hWeightPerKm = modeHeuristicWeightPerKm(mode);
  const endHeuristicKm =
    haversineKm(ctx.startLat, ctx.startLng, ctx.endCellLat, ctx.endCellLng) * hWeightPerKm;

  const cellOf = new Map<number, [number, number]>();
  cellOf.set(startKey, startCell);
  cellOf.set(endKey, endCell);

  const gScore = new Map<number, number>([[startKey, 0]]);
  const cameFrom = new Map<number, number>();
  const closed = new Set<number>();
  const heap = new MinHeap();
  heap.push(startKey, endHeuristicKm || ctx.directDistanceKm);

  const offsets = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1]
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
      if (neighborKey !== endKey && !isInCorridorCells(nx, ny)) {
        continue;
      }

      const stepKm = ctx.cellSizeKm;
      let stepCost = stepKm;
      if (modeAware && neighborKey !== endKey) {
        const [neighborLat, neighborLng] = cellToLatLng(nx, ny);
        const surface = classifySurface!(neighborLat, neighborLng);
        const profile = normalizeSurfaceProfile(surface, depthForCell(nx, ny), minDepthM);
        stepCost = getEdgeWeight(stepKm, mode, blower!, profile, speedFactor, loadSpeedFactor);
        if (!Number.isFinite(stepCost)) {
          continue;
        }
      }

      const tentativeG = currentG + stepCost;
      if (tentativeG < (gScore.get(neighborKey) ?? Number.POSITIVE_INFINITY)) {
        cameFrom.set(neighborKey, currentKey);
        gScore.set(neighborKey, tentativeG);
        cellOf.set(neighborKey, [nx, ny]);
        const h = Math.hypot(nx - endCx, ny - endCy) * ctx.cellSizeKm * hWeightPerKm;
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
  return { cellPath, cellOf };
}

function segmentGeoOnWater(
  a: [number, number],
  b: [number, number],
  isWater: (lat: number, lng: number) => boolean,
  sampleStepKm: number
): boolean {
  const distKm = haversineKm(a[0], a[1], b[0], b[1]);
  if (distKm <= 1e-9) {
    return isWater(a[0], a[1]);
  }
  const stepKm = Math.max(0.002, sampleStepKm);
  const samples = Math.max(2, Math.ceil(distKm / stepKm));
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const lat = a[0] + (b[0] - a[0]) * t;
    const lng = a[1] + (b[1] - a[1]) * t;
    if (!isWater(lat, lng)) {
      return false;
    }
  }
  return true;
}

function cellPathToCoordinates(
  path: number[],
  cellOf: Map<number, [number, number]>,
  cellToLatLng: (cx: number, cy: number) => [number, number]
): [number, number][] {
  return path.map((key) => {
    const cell = cellOf.get(key)!;
    return cellToLatLng(cell[0], cell[1]);
  });
}

function attachClickEndpoint(
  coordinates: [number, number][],
  click: [number, number],
  side: 'start' | 'end',
  isWater: (lat: number, lng: number) => boolean,
  sampleStepKm: number
): [number, number][] {
  if (coordinates.length < 2) {
    return coordinates.slice();
  }
  const neighbor = side === 'start' ? coordinates[1] : coordinates[coordinates.length - 2];
  if (!segmentGeoOnWater(click, neighbor, isWater, sampleStepKm)) {
    return coordinates.slice();
  }
  const next = coordinates.slice();
  if (side === 'start') {
    next[0] = click;
  } else {
    next[next.length - 1] = click;
  }
  return next;
}

function coordinatesStayOnWater(
  coordinates: [number, number][],
  isWater: (lat: number, lng: number) => boolean,
  sampleStepKm: number
): boolean {
  for (let i = 0; i < coordinates.length - 1; i++) {
    if (!segmentGeoOnWater(coordinates[i], coordinates[i + 1], isWater, sampleStepKm)) {
      return false;
    }
  }
  return true;
}

function buildRouteResult(
  ctx: RouteGridContext,
  cellPath: number[],
  cellOf: Map<number, [number, number]>
): WaterRouteResult {
  const {
    options,
    cellToLatLng,
    startLat,
    startLng,
    endLat,
    endLng,
    directDistanceKm,
    cellSizeKm
  } = ctx;
  const classifySurface = options.classifySurface;
  const sampleDepth = options.sampleDepth;
  const minDepthM = options.minDepthM ?? 0.2;
  const geoSampleStepKm = Math.max(0.002, cellSizeKm / 4);

  // One coordinate per A* cell — each segment is a single grid step, never a chord
  // across land (unlike bresenham shortcuts that skipped dry cells).
  let coordinates = cellPathToCoordinates(cellPath, cellOf, cellToLatLng);

  coordinates = attachClickEndpoint(coordinates, [startLat, startLng], 'start', options.isWater, geoSampleStepKm);
  coordinates = attachClickEndpoint(coordinates, [endLat, endLng], 'end', options.isWater, geoSampleStepKm);

  if (!coordinatesStayOnWater(coordinates, options.isWater, geoSampleStepKm)) {
    coordinates = cellPathToCoordinates(cellPath, cellOf, cellToLatLng);
  }

  if (typeof localStorage !== 'undefined' && localStorage.getItem('hydromap.routeDebug') === '1') {
    const landSegments: Array<{ index: number; mid: [number, number]; distKm: number }> = [];
    for (let i = 0; i < coordinates.length - 1; i++) {
      const from = coordinates[i];
      const to = coordinates[i + 1];
      const mid: [number, number] = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
      if (!options.isWater(mid[0], mid[1])) {
        landSegments.push({ index: i, mid, distKm: haversineKm(from[0], from[1], to[0], to[1]) });
      }
    }
    console.log('[hydromap:route]', {
      cellPathLen: cellPath.length,
      coordinateLen: coordinates.length,
      gridStep: ctx.step,
      landSegmentCount: landSegments.length,
      landSegments: landSegments.slice(0, 5)
    });
  }

  const buildSegment = (from: [number, number], to: [number, number]): SurfaceSegment => {
    const midLat = (from[0] + to[0]) / 2;
    const midLng = (from[1] + to[1]) / 2;
    const surface: SurfaceType = classifySurface ? classifySurface(midLat, midLng) : 'river';
    const distanceKm = haversineKm(from[0], from[1], to[0], to[1]);
    const segment: SurfaceSegment = { from, to, surface, distanceKm };
    if (sampleDepth) {
      const depthM = sampleDepth(midLat, midLng);
      const profile = normalizeSurfaceProfile(surface, depthM, minDepthM);
      segment.avgDepthM = depthM;
      segment.dangerous = depthM < 0.5;
      segment.blocked = depthM < minDepthM;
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

// Routes strictly across real water (OSM pixel mask) using A* over the tile pixel grid.
export function findAutomaticWaterRoute(options: AutomaticWaterRouteOptions): WaterRouteResult | null {
  const ctx = buildRouteGridContext(options);
  if (!ctx) {
    return null;
  }
  const mode = options.mode ?? 'shortest';
  const path = runWaterAStar(ctx, mode);
  if (!path) {
    return null;
  }
  return buildRouteResult(ctx, path.cellPath, path.cellOf);
}

// Builds several mode variants reusing the same water grid cache (much faster than
// calling findAutomaticWaterRoute repeatedly from scratch).
export function findAutomaticWaterRoutesBatch(
  options: AutomaticWaterRouteOptions,
  modes: RouteMode[],
  onModeComplete?: (mode: RouteMode, result: WaterRouteResult | null) => void
): Partial<Record<RouteMode, WaterRouteResult>> {
  const ctx = buildRouteGridContext(options);
  if (!ctx) {
    for (const mode of modes) {
      onModeComplete?.(mode, null);
    }
    return {};
  }
  const results: Partial<Record<RouteMode, WaterRouteResult>> = {};
  for (const mode of modes) {
    const path = runWaterAStar(ctx, mode);
    const result = path ? buildRouteResult(ctx, path.cellPath, path.cellOf) : null;
    if (result) {
      results[mode] = result;
    }
    onModeComplete?.(mode, result);
  }
  return results;
}
