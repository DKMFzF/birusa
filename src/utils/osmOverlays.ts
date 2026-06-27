export type OsmPolygon = [number, number][];

type OsmOverlayResult = {
  swamps: OsmPolygon[];
  glaciers: OsmPolygon[];
  source: 'Overpass';
  fetchedAt: string;
};

const overlayCache = new Map<string, OsmOverlayResult>();

function bboxKey(north: number, south: number, east: number, west: number): string {
  return `${north.toFixed(2)}:${south.toFixed(2)}:${east.toFixed(2)}:${west.toFixed(2)}`;
}

function toPolygon(geometry: Array<{ lat: number; lon: number }> | undefined): OsmPolygon | null {
  if (!geometry || geometry.length < 3) return null;
  const polygon: OsmPolygon = geometry
    .map((point) => [point.lat, point.lon] as [number, number])
    .filter((point) => Number.isFinite(point[0]) && Number.isFinite(point[1]));
  return polygon.length >= 3 ? polygon : null;
}

export async function fetchOsmNaturalOverlays(bounds: {
  north: number;
  south: number;
  east: number;
  west: number;
}): Promise<OsmOverlayResult | null> {
  const key = bboxKey(bounds.north, bounds.south, bounds.east, bounds.west);
  const cached = overlayCache.get(key);
  if (cached) return cached;

  const overpassQuery = `[out:json][timeout:30];
(
  way["natural"="wetland"](${bounds.south},${bounds.west},${bounds.north},${bounds.east});
  relation["natural"="wetland"](${bounds.south},${bounds.west},${bounds.north},${bounds.east});
  way["natural"="glacier"](${bounds.south},${bounds.west},${bounds.north},${bounds.east});
  relation["natural"="glacier"](${bounds.south},${bounds.west},${bounds.north},${bounds.east});
);
out geom;`;

  try {
    const response = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain'
      },
      body: overpassQuery
    });
    if (!response.ok) return null;
    const json = await response.json();
    const elements: any[] = Array.isArray(json?.elements) ? json.elements : [];
    const swamps: OsmPolygon[] = [];
    const glaciers: OsmPolygon[] = [];

    for (const element of elements) {
      const natural = element?.tags?.natural;
      const polygon = toPolygon(element?.geometry);
      if (!polygon) continue;
      if (natural === 'wetland') {
        swamps.push(polygon);
      } else if (natural === 'glacier') {
        glaciers.push(polygon);
      }
    }

    const result: OsmOverlayResult = {
      swamps,
      glaciers,
      source: 'Overpass',
      fetchedAt: new Date().toISOString()
    };
    overlayCache.set(key, result);
    return result;
  } catch (_err) {
    return null;
  }
}
