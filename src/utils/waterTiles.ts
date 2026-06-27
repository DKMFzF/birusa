import { getTilesForBounds, latLngToTilePixel, TileCoord, ViewportBounds } from './elevationTiles';

const OSM_TILE_URL = 'https://a.tile.openstreetmap.org/{z}/{x}/{y}.png';
const MIN_WATER_ZOOM = 6;
const MAX_WATER_ZOOM = 15;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function normalizeTileX(x: number, zoom: number): number {
  const n = Math.pow(2, zoom);
  return ((x % n) + n) % n;
}

function clampTileY(y: number, zoom: number): number {
  const n = Math.pow(2, zoom);
  return clamp(y, 0, n - 1);
}

function tileKey(z: number, x: number, y: number): string {
  return `${z}:${x}:${y}`;
}

function replaceTileUrl(z: number, x: number, y: number): string {
  return OSM_TILE_URL
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y));
}

// Detects standard OpenStreetMap Mapnik water colors (kept in sync with HydroMap rendering).
export function isOsmWater(r: number, g: number, b: number): boolean {
  if (b >= 200 && g >= 175 && r >= 130 && r <= 212) {
    if (b > r + 15 && g > r + 10 && b >= g - 15) {
      return true;
    }
  }
  return false;
}

function decodeWaterMask(imgData: Uint8ClampedArray): Uint8Array {
  const mask = new Uint8Array(256 * 256);
  for (let i = 0; i < mask.length; i++) {
    const idx = i * 4;
    if (imgData[idx + 3] > 0 && isOsmWater(imgData[idx], imgData[idx + 1], imgData[idx + 2])) {
      mask[i] = 1;
    }
  }
  return mask;
}

async function loadImagePixels(url: string): Promise<Uint8ClampedArray | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 256;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0);
        resolve(ctx.getImageData(0, 0, 256, 256).data);
      } catch (_error) {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

// Tile cache holding boolean water masks decoded from OSM raster tiles.
// Decoupled from the Leaflet viewport so routing can sample water anywhere along a corridor.
export class WaterTileStore {
  private readonly tileMasks = new Map<string, Uint8Array>();
  private readonly loadingTiles = new Map<string, Promise<Uint8Array | null>>();

  getNormalizedTileCoord(z: number, x: number, y: number): { z: number; x: number; y: number; key: string } {
    const safeZoom = clamp(Math.round(z), MIN_WATER_ZOOM, MAX_WATER_ZOOM);
    const safeX = normalizeTileX(Math.floor(x), safeZoom);
    const safeY = clampTileY(Math.floor(y), safeZoom);
    return { z: safeZoom, x: safeX, y: safeY, key: tileKey(safeZoom, safeX, safeY) };
  }

  async ensureTile(z: number, x: number, y: number): Promise<Uint8Array | null> {
    const { z: safeZoom, x: safeX, y: safeY, key } = this.getNormalizedTileCoord(z, x, y);

    const cached = this.tileMasks.get(key);
    if (cached) {
      return cached;
    }

    const inFlight = this.loadingTiles.get(key);
    if (inFlight) {
      return inFlight;
    }

    const promise = (async () => {
      const url = replaceTileUrl(safeZoom, safeX, safeY);
      const pixels = await loadImagePixels(url);
      if (!pixels) {
        return null;
      }
      const mask = decodeWaterMask(pixels);
      this.tileMasks.set(key, mask);
      return mask;
    })();

    this.loadingTiles.set(key, promise);
    try {
      return await promise;
    } finally {
      this.loadingTiles.delete(key);
    }
  }

  getLoadedTile(z: number, x: number, y: number): Uint8Array | null {
    const { key } = this.getNormalizedTileCoord(z, x, y);
    return this.tileMasks.get(key) ?? null;
  }

  // Synchronous sampling against already-loaded tiles. Returns null when the tile is missing.
  sampleLoaded(lat: number, lng: number, zoom: number): boolean | null {
    if (Math.abs(lat) > 85.0511) {
      return null;
    }
    const safeZoom = clamp(Math.round(zoom), MIN_WATER_ZOOM, MAX_WATER_ZOOM);
    const { tileX, tileY, pixelX, pixelY } = latLngToTilePixel(lat, lng, safeZoom);
    const mask = this.getLoadedTile(safeZoom, tileX, tileY);
    if (!mask) {
      return null;
    }
    return mask[pixelY * 256 + pixelX] === 1;
  }

  async sample(lat: number, lng: number, zoom: number): Promise<boolean | null> {
    if (Math.abs(lat) > 85.0511) {
      return null;
    }
    const safeZoom = clamp(Math.round(zoom), MIN_WATER_ZOOM, MAX_WATER_ZOOM);
    const { tileX, tileY, pixelX, pixelY } = latLngToTilePixel(lat, lng, safeZoom);
    const mask = await this.ensureTile(safeZoom, tileX, tileY);
    if (!mask) {
      return null;
    }
    return mask[pixelY * 256 + pixelX] === 1;
  }

  async prefetchTiles(tiles: TileCoord[], shouldAbort?: () => boolean): Promise<void> {
    if (!tiles.length) {
      return;
    }
    const concurrency = 8;
    let cursor = 0;
    const workers: Promise<void>[] = [];
    for (let w = 0; w < concurrency; w++) {
      workers.push(
        (async () => {
          while (cursor < tiles.length) {
            if (shouldAbort && shouldAbort()) {
              return;
            }
            const tile = tiles[cursor++];
            await this.ensureTile(tile.z, tile.x, tile.y).catch(() => null);
          }
        })()
      );
    }
    await Promise.all(workers);
  }
}

// Picks the highest routing zoom whose corridor bounding box stays within the tile budget,
// so short routes get fine detail and long river routes stay performant.
export function pickRoutingZoom(bounds: ViewportBounds, tileBudget = 64): number {
  for (let z = MAX_WATER_ZOOM; z >= MIN_WATER_ZOOM; z--) {
    const tiles = getTilesForBounds(bounds, z, tileBudget + 1);
    if (tiles.length <= tileBudget) {
      return z;
    }
  }
  return MIN_WATER_ZOOM;
}

export function metersPerPixel(lat: number, zoom: number): number {
  return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
}

export { MIN_WATER_ZOOM, MAX_WATER_ZOOM };
