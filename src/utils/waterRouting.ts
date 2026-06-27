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

function toNodeKey(lat: number, lng: number): string {
  return `${lat.toFixed(5)},${lng.toFixed(5)}`;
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
