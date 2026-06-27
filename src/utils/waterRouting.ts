import {
  SurfaceSegment,
  SurfaceType,
  WaterRouteEdge,
  WaterRouteNode,
  WaterRouteResult
} from '../types';

export interface WaterPointClassification {
  passable: boolean;
  surface: SurfaceType;
}

export interface WaterGraph {
  nodes: Map<string, WaterRouteNode>;
  edgesByNode: Map<string, WaterRouteEdge[]>;
}

interface BuildWaterGraphOptions {
  courses: [number, number][][];
  classifyPoint: (lat: number, lng: number) => WaterPointClassification;
}

export interface RenderedWaterTile {
  z: number;
  x: number;
  y: number;
  canvas: HTMLCanvasElement;
}

interface BuildWaterGraphFromTilesOptions {
  tiles: RenderedWaterTile[];
  classifyPoint: (lat: number, lng: number) => WaterPointClassification;
  stepPx?: number;
  minAlpha?: number;
  maxTiles?: number;
}

interface AutomaticWaterRouteOptions {
  start: [number, number];
  end: [number, number];
  classifyPoint: (lat: number, lng: number) => WaterPointClassification;
  stepKm?: number;
  paddingKm?: number;
  maxVisited?: number;
}

function toNodeKey(lat: number, lng: number): string {
  return `${lat.toFixed(5)},${lng.toFixed(5)}`;
}

export function pixelToLatLng(
  tileX: number,
  tileY: number,
  z: number,
  pixelX: number,
  pixelY: number
): { lat: number; lng: number } {
  const n = Math.pow(2, z);
  const worldX = tileX + pixelX / 256;
  const worldY = tileY + pixelY / 256;
  const lng = (worldX / n) * 360 - 180;
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * worldY) / n)));
  return {
    lat: (latRad * 180) / Math.PI,
    lng
  };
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

function ensureNode(
  graph: WaterGraph,
  nodeIndex: Map<string, string>,
  lat: number,
  lng: number,
  fallbackName: string
): string {
  const key = toNodeKey(lat, lng);
  const existing = nodeIndex.get(key);
  if (existing) return existing;
  const id = `n-${nodeIndex.size + 1}`;
  graph.nodes.set(id, { id, name: fallbackName, lat, lng });
  graph.edgesByNode.set(id, []);
  nodeIndex.set(key, id);
  return id;
}

function edgeKey(from: string, to: string): string {
  return from < to ? `${from}|${to}` : `${to}|${from}`;
}

function addUndirectedEdge(graph: WaterGraph, edge: WaterRouteEdge): void {
  const forward = graph.edgesByNode.get(edge.from);
  const backward = graph.edgesByNode.get(edge.to);
  if (!forward || !backward) return;
  forward.push(edge);
  backward.push({
    from: edge.to,
    to: edge.from,
    distanceKm: edge.distanceKm,
    surface: edge.surface
  });
}

function isSegmentPassable(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  classifyPoint: (lat: number, lng: number) => WaterPointClassification
): { passable: boolean; surface: SurfaceType } {
  const distanceKm = haversineKm(fromLat, fromLng, toLat, toLng);
  const sampleCount = Math.max(3, Math.min(80, Math.ceil(distanceKm / 0.25)));
  let dominantSurface: SurfaceType = 'river';
  const weights = new Map<SurfaceType, number>();

  for (let i = 0; i <= sampleCount; i++) {
    const t = i / sampleCount;
    const lat = fromLat + (toLat - fromLat) * t;
    const lng = fromLng + (toLng - fromLng) * t;
    const point = classifyPoint(lat, lng);
    if (!point.passable) {
      return { passable: false, surface: dominantSurface };
    }
    weights.set(point.surface, (weights.get(point.surface) ?? 0) + 1);
  }

  let bestWeight = 0;
  weights.forEach((value, key) => {
    if (value > bestWeight) {
      bestWeight = value;
      dominantSurface = key;
    }
  });
  return { passable: true, surface: dominantSurface };
}

export function buildWaterGraph(options: BuildWaterGraphOptions): WaterGraph {
  const graph: WaterGraph = {
    nodes: new Map(),
    edgesByNode: new Map()
  };
  const nodeIndex = new Map<string, string>();
  const seenEdges = new Set<string>();

  options.courses.forEach((course, courseIndex) => {
    for (let i = 0; i < course.length - 1; i++) {
      const a = course[i];
      const b = course[i + 1];

      const classA = options.classifyPoint(a[0], a[1]);
      const classB = options.classifyPoint(b[0], b[1]);
      if (!classA.passable || !classB.passable) {
        continue;
      }

      const segmentCheck = isSegmentPassable(a[0], a[1], b[0], b[1], options.classifyPoint);
      if (!segmentCheck.passable) {
        continue;
      }

      const from = ensureNode(graph, nodeIndex, a[0], a[1], `Водоузел ${courseIndex + 1}.${i + 1}`);
      const to = ensureNode(graph, nodeIndex, b[0], b[1], `Водоузел ${courseIndex + 1}.${i + 2}`);
      const key = edgeKey(from, to);
      if (seenEdges.has(key)) {
        continue;
      }
      seenEdges.add(key);

      const distanceKm = haversineKm(a[0], a[1], b[0], b[1]);
      addUndirectedEdge(graph, {
        from,
        to,
        distanceKm,
        surface: segmentCheck.surface
      });
    }
  });

  return graph;
}

export function buildWaterGraphFromTiles(options: BuildWaterGraphFromTilesOptions): WaterGraph {
  const graph: WaterGraph = {
    nodes: new Map(),
    edgesByNode: new Map()
  };
  if (!options.tiles.length) {
    return graph;
  }

  const stepPx = Math.max(2, Math.min(64, Math.round(options.stepPx ?? 8)));
  const minAlpha = Math.max(1, Math.min(255, Math.round(options.minAlpha ?? 1)));
  const maxTiles = Math.max(1, Math.round(options.maxTiles ?? 180));
  const nodeIndex = new Map<string, string>();
  const seenEdges = new Set<string>();

  for (let tileIndex = 0; tileIndex < options.tiles.length && tileIndex < maxTiles; tileIndex++) {
    const tile = options.tiles[tileIndex];
    const ctx = tile.canvas.getContext('2d');
    if (!ctx) continue;

    let imageData: ImageData;
    try {
      imageData = ctx.getImageData(0, 0, 256, 256);
    } catch (_err) {
      continue;
    }
    const rgba = imageData.data;
    const localNodes = new Map<string, { nodeId: string; surface: SurfaceType }>();
    const connectOffsets = [
      [-1, 0],
      [0, -1],
      [-1, -1],
      [1, -1]
    ];

    for (let py = 0; py < 256; py += stepPx) {
      for (let px = 0; px < 256; px += stepPx) {
        const alpha = rgba[(py * 256 + px) * 4 + 3];
        if (alpha < minAlpha) {
          continue;
        }

        const { lat, lng } = pixelToLatLng(tile.x, tile.y, tile.z, px + 0.5, py + 0.5);
        const pointClass = options.classifyPoint(lat, lng);
        if (!pointClass.passable) {
          continue;
        }

        const nodeId = ensureNode(
          graph,
          nodeIndex,
          lat,
          lng,
          `Водоузел рендера ${tileIndex + 1}`
        );
        const localKey = `${px}:${py}`;
        localNodes.set(localKey, { nodeId, surface: pointClass.surface });

        for (const [offsetX, offsetY] of connectOffsets) {
          const neighborKey = `${px + offsetX * stepPx}:${py + offsetY * stepPx}`;
          const neighbor = localNodes.get(neighborKey);
          if (!neighbor || neighbor.nodeId === nodeId) {
            continue;
          }

          const edgeUniqueKey = edgeKey(nodeId, neighbor.nodeId);
          if (seenEdges.has(edgeUniqueKey)) {
            continue;
          }
          seenEdges.add(edgeUniqueKey);

          const fromNode = graph.nodes.get(nodeId);
          const toNode = graph.nodes.get(neighbor.nodeId);
          if (!fromNode || !toNode) {
            continue;
          }

          addUndirectedEdge(graph, {
            from: nodeId,
            to: neighbor.nodeId,
            distanceKm: haversineKm(fromNode.lat, fromNode.lng, toNode.lat, toNode.lng),
            surface: pointClass.surface
          });
        }
      }
    }
  }

  return graph;
}

export function attachPassableNodeToGraph(
  graph: WaterGraph,
  node: WaterRouteNode,
  classifyPoint: (lat: number, lng: number) => WaterPointClassification,
  maxConnections = 4
): boolean {
  const selfClass = classifyPoint(node.lat, node.lng);
  if (!selfClass.passable) {
    return false;
  }
  graph.nodes.set(node.id, node);
  graph.edgesByNode.set(node.id, []);

  const candidates: Array<{ nodeId: string; distanceKm: number; surface: SurfaceType }> = [];
  graph.nodes.forEach((existing, existingId) => {
    if (existingId === node.id) return;
    const dist = haversineKm(node.lat, node.lng, existing.lat, existing.lng);
    if (dist <= 4) {
      const segmentCheck = isSegmentPassable(node.lat, node.lng, existing.lat, existing.lng, classifyPoint);
      if (segmentCheck.passable) {
        candidates.push({ nodeId: existingId, distanceKm: dist, surface: segmentCheck.surface });
      }
    }
  });

  candidates
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, maxConnections)
    .forEach((candidate) => {
      addUndirectedEdge(graph, {
        from: node.id,
        to: candidate.nodeId,
        distanceKm: candidate.distanceKm,
        surface: candidate.surface
      });
    });

  return (graph.edgesByNode.get(node.id)?.length ?? 0) > 0;
}

export function findNearestNodeId(graph: WaterGraph, lat: number, lng: number): string | null {
  let bestId: string | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  graph.nodes.forEach((node, nodeId) => {
    const distance = haversineKm(lat, lng, node.lat, node.lng);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestId = nodeId;
    }
  });
  return bestId;
}

function getEdgeWeight(edge: WaterRouteEdge): number {
  // В проекте нет числовой модели потерь по типам покрытия, поэтому используем
  // только фактическую длину существующего водного ребра.
  return edge.distanceKm;
}

export function dijkstra(graph: WaterGraph, startId: string, endId: string): WaterRouteResult | null {
  if (!graph.nodes.has(startId) || !graph.nodes.has(endId)) {
    return null;
  }

  const dist = new Map<string, number>();
  const prev = new Map<string, { nodeId: string; edge: WaterRouteEdge }>();
  const visited = new Set<string>();
  const queue = new Set<string>();

  graph.nodes.forEach((_node, id) => {
    dist.set(id, Number.POSITIVE_INFINITY);
    queue.add(id);
  });
  dist.set(startId, 0);

  while (queue.size > 0) {
    let currentId: string | null = null;
    let currentDist = Number.POSITIVE_INFINITY;
    queue.forEach((id) => {
      const candidate = dist.get(id) ?? Number.POSITIVE_INFINITY;
      if (candidate < currentDist) {
        currentDist = candidate;
        currentId = id;
      }
    });

    if (!currentId) break;
    queue.delete(currentId);
    visited.add(currentId);

    if (currentId === endId) {
      break;
    }

    const edges = graph.edgesByNode.get(currentId) ?? [];
    for (const edge of edges) {
      if (visited.has(edge.to)) continue;
      const alt = currentDist + getEdgeWeight(edge);
      if (alt < (dist.get(edge.to) ?? Number.POSITIVE_INFINITY)) {
        dist.set(edge.to, alt);
        prev.set(edge.to, { nodeId: currentId, edge });
      }
    }
  }

  if (!prev.has(endId) && startId !== endId) {
    return null;
  }

  const nodeIds: string[] = [endId];
  const segments: SurfaceSegment[] = [];
  let cursor = endId;
  while (cursor !== startId) {
    const meta = prev.get(cursor);
    if (!meta) {
      return null;
    }
    const fromNode = graph.nodes.get(meta.nodeId);
    const toNode = graph.nodes.get(cursor);
    if (!fromNode || !toNode) {
      return null;
    }
    nodeIds.push(meta.nodeId);
    segments.push({
      from: [fromNode.lat, fromNode.lng],
      to: [toNode.lat, toNode.lng],
      surface: meta.edge.surface,
      distanceKm: meta.edge.distanceKm
    });
    cursor = meta.nodeId;
  }

  nodeIds.reverse();
  segments.reverse();
  const coordinates = nodeIds
    .map((id) => graph.nodes.get(id))
    .filter((node): node is WaterRouteNode => Boolean(node))
    .map((node) => [node.lat, node.lng] as [number, number]);

  const distanceKm = segments.reduce((sum, s) => sum + s.distanceKm, 0);
  return {
    nodeIds,
    coordinates,
    distanceKm,
    segments
  };
}

export function buildRouteAcrossWaypoints(
  graph: WaterGraph,
  waypointNodeIds: string[]
): WaterRouteResult | null {
  if (waypointNodeIds.length < 2) {
    return null;
  }

  const allCoordinates: [number, number][] = [];
  const allNodeIds: string[] = [];
  const allSegments: SurfaceSegment[] = [];
  let totalDistanceKm = 0;

  for (let i = 0; i < waypointNodeIds.length - 1; i++) {
    const segmentRoute = dijkstra(graph, waypointNodeIds[i], waypointNodeIds[i + 1]);
    if (!segmentRoute) {
      return null;
    }
    totalDistanceKm += segmentRoute.distanceKm;
    if (i === 0) {
      allCoordinates.push(...segmentRoute.coordinates);
      allNodeIds.push(...segmentRoute.nodeIds);
    } else {
      allCoordinates.push(...segmentRoute.coordinates.slice(1));
      allNodeIds.push(...segmentRoute.nodeIds.slice(1));
    }
    allSegments.push(...segmentRoute.segments);
  }

  return {
    nodeIds: allNodeIds,
    coordinates: allCoordinates,
    distanceKm: totalDistanceKm,
    segments: allSegments
  };
}

export function findAutomaticWaterRoute(options: AutomaticWaterRouteOptions): WaterRouteResult | null {
  const [startLat, startLng] = options.start;
  const [endLat, endLng] = options.end;

  const startClass = options.classifyPoint(startLat, startLng);
  const endClass = options.classifyPoint(endLat, endLng);
  if (!startClass.passable || !endClass.passable) {
    return null;
  }

  const directDistanceKm = haversineKm(startLat, startLng, endLat, endLng);
  const stepKm =
    options.stepKm ??
    (directDistanceKm <= 12
      ? 0.12
      : directDistanceKm <= 40
        ? 0.2
        : directDistanceKm <= 120
          ? 0.35
          : 0.6);
  const paddingKm = options.paddingKm ?? Math.max(2, Math.min(26, directDistanceKm * 0.25));
  const maxVisited = options.maxVisited ?? 75000;

  const midLat = (startLat + endLat) / 2;
  const cosMidLat = Math.max(0.1, Math.cos((midLat * Math.PI) / 180));
  const latStepDeg = stepKm / 111.32;
  const lngStepDeg = stepKm / (111.32 * cosMidLat);
  const latPaddingDeg = paddingKm / 111.32;
  const lngPaddingDeg = paddingKm / (111.32 * cosMidLat);

  const minLat = Math.min(startLat, endLat) - latPaddingDeg;
  const maxLat = Math.max(startLat, endLat) + latPaddingDeg;
  const minLng = Math.min(startLng, endLng) - lngPaddingDeg;
  const maxLng = Math.max(startLng, endLng) + lngPaddingDeg;

  const width = Math.max(1, Math.ceil((maxLng - minLng) / lngStepDeg));
  const height = Math.max(1, Math.ceil((maxLat - minLat) / latStepDeg));
  if (width * height > 220000) {
    return null;
  }

  const toCell = (lat: number, lng: number): [number, number] => [
    Math.max(0, Math.min(width - 1, Math.round((lng - minLng) / lngStepDeg))),
    Math.max(0, Math.min(height - 1, Math.round((lat - minLat) / latStepDeg)))
  ];
  const toLatLng = (x: number, y: number): [number, number] => [
    minLat + y * latStepDeg,
    minLng + x * lngStepDeg
  ];
  const toCellKey = (x: number, y: number): string => `${x},${y}`;

  const startCell = toCell(startLat, startLng);
  const endCell = toCell(endLat, endLng);
  const startKey = toCellKey(startCell[0], startCell[1]);
  const endKey = toCellKey(endCell[0], endCell[1]);

  const passableCache = new Map<string, WaterPointClassification | null>();
  const getClass = (x: number, y: number): WaterPointClassification | null => {
    const key = toCellKey(x, y);
    if (passableCache.has(key)) {
      return passableCache.get(key) ?? null;
    }
    const [lat, lng] = toLatLng(x, y);
    const value = options.classifyPoint(lat, lng);
    passableCache.set(key, value.passable ? value : null);
    return value.passable ? value : null;
  };

  const corridorKm = Math.max(4, Math.min(28, directDistanceKm * 0.35));
  const isInCorridor = (lat: number, lng: number): boolean => {
    if (directDistanceKm < 1) return true;
    return distancePointToSegmentKm(lat, lng, startLat, startLng, endLat, endLng) <= corridorKm;
  };

  const open = new Set<string>([startKey]);
  const closed = new Set<string>();
  const gScore = new Map<string, number>([[startKey, 0]]);
  const fScore = new Map<string, number>([[startKey, directDistanceKm]]);
  const cameFrom = new Map<string, { prev: string; surface: SurfaceType }>();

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
  while (open.size > 0) {
    let currentKey: string | null = null;
    let bestF = Number.POSITIVE_INFINITY;
    open.forEach((key) => {
      const f = fScore.get(key) ?? Number.POSITIVE_INFINITY;
      if (f < bestF) {
        bestF = f;
        currentKey = key;
      }
    });
    if (!currentKey) {
      break;
    }
    if (currentKey === endKey) {
      break;
    }

    open.delete(currentKey);
    closed.add(currentKey);
    visitedCount++;
    if (visitedCount > maxVisited) {
      return null;
    }

    const [cx, cy] = currentKey.split(',').map(Number);
    const [currentLat, currentLng] = toLatLng(cx, cy);

    for (const [dx, dy] of offsets) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
        continue;
      }
      const neighborKey = toCellKey(nx, ny);
      if (closed.has(neighborKey)) {
        continue;
      }

      const [neighborLat, neighborLng] = toLatLng(nx, ny);
      if (neighborKey !== endKey && !isInCorridor(neighborLat, neighborLng)) {
        continue;
      }

      const neighborClass = getClass(nx, ny);
      if (!neighborClass) {
        continue;
      }

      const segment = isSegmentPassable(
        currentLat,
        currentLng,
        neighborLat,
        neighborLng,
        options.classifyPoint
      );
      if (!segment.passable) {
        continue;
      }

      const tentativeG =
        (gScore.get(currentKey) ?? Number.POSITIVE_INFINITY) +
        haversineKm(currentLat, currentLng, neighborLat, neighborLng);

      if (tentativeG < (gScore.get(neighborKey) ?? Number.POSITIVE_INFINITY)) {
        cameFrom.set(neighborKey, { prev: currentKey, surface: segment.surface });
        gScore.set(neighborKey, tentativeG);
        fScore.set(
          neighborKey,
          tentativeG + haversineKm(neighborLat, neighborLng, endLat, endLng)
        );
        open.add(neighborKey);
      }
    }
  }

  if (startKey !== endKey && !cameFrom.has(endKey)) {
    return null;
  }

  const cellPath: string[] = [endKey];
  let cursor = endKey;
  while (cursor !== startKey) {
    const prev = cameFrom.get(cursor)?.prev;
    if (!prev) {
      return null;
    }
    cellPath.push(prev);
    cursor = prev;
  }
  cellPath.reverse();

  const nodeIds: string[] = [];
  const coordinates: [number, number][] = [];
  const segments: SurfaceSegment[] = [];
  for (let i = 0; i < cellPath.length; i++) {
    const [x, y] = cellPath[i].split(',').map(Number);
    const coord = toLatLng(x, y);
    coordinates.push(coord);
    nodeIds.push(`auto-${i + 1}`);
    if (i > 0) {
      const from = coordinates[i - 1];
      const to = coordinates[i];
      const surface = cameFrom.get(cellPath[i])?.surface ?? 'river';
      segments.push({
        from,
        to,
        surface,
        distanceKm: haversineKm(from[0], from[1], to[0], to[1])
      });
    }
  }

  if (!segments.length) {
    return {
      nodeIds: ['auto-start', 'auto-end'],
      coordinates: [options.start, options.end],
      distanceKm: directDistanceKm,
      segments: [
        {
          from: options.start,
          to: options.end,
          surface: startClass.surface,
          distanceKm: directDistanceKm
        }
      ]
    };
  }

  return {
    nodeIds,
    coordinates,
    distanceKm: segments.reduce((sum, seg) => sum + seg.distanceKm, 0),
    segments
  };
}
