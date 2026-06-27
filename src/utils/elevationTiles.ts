const DEM_TILE_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const MIN_DEM_ZOOM = 3;
const MAX_DEM_ZOOM = 15;

export interface TileCoord {
  z: number;
  x: number;
  y: number;
}

export interface ViewportBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

export interface LoadedTileCoord extends TileCoord {
  key: string;
}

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
  return DEM_TILE_URL
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y));
}

function decodeTerrariumElevation(r: number, g: number, b: number): number {
  return (r * 256 + g + b / 256) - 32768;
}

export function formatElevationKey(lat: number, lng: number): string {
  return `${lat.toFixed(4)},${lng.toFixed(4)}`;
}

export function latLngToTilePixel(lat: number, lng: number, zoom: number): {
  tileX: number;
  tileY: number;
  pixelX: number;
  pixelY: number;
} {
  const safeZoom = clamp(Math.round(zoom), MIN_DEM_ZOOM, MAX_DEM_ZOOM);
  const n = Math.pow(2, safeZoom);
  const xTileFloat = ((lng + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const yTileFloat = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;

  const tileXRaw = Math.floor(xTileFloat);
  const tileYRaw = Math.floor(yTileFloat);
  const tileX = normalizeTileX(tileXRaw, safeZoom);
  const tileY = clampTileY(tileYRaw, safeZoom);

  const pixelX = Math.max(0, Math.min(255, Math.floor((xTileFloat - tileXRaw) * 256)));
  const pixelY = Math.max(0, Math.min(255, Math.floor((yTileFloat - tileYRaw) * 256)));

  return { tileX, tileY, pixelX, pixelY };
}

function decodeTileData(imgData: Uint8ClampedArray): Float32Array {
  const elevations = new Float32Array(256 * 256);
  for (let i = 0; i < elevations.length; i++) {
    const idx = i * 4;
    elevations[i] = decodeTerrariumElevation(imgData[idx], imgData[idx + 1], imgData[idx + 2]);
  }
  return elevations;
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
      } catch (error) {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export class DemTileStore {
  private readonly tileData = new Map<string, Float32Array>();
  private readonly loadingTiles = new Map<string, Promise<Float32Array | null>>();

  getNormalizedTileCoord(z: number, x: number, y: number): LoadedTileCoord {
    const safeZoom = clamp(Math.round(z), MIN_DEM_ZOOM, MAX_DEM_ZOOM);
    const safeX = normalizeTileX(Math.floor(x), safeZoom);
    const safeY = clampTileY(Math.floor(y), safeZoom);
    return {
      z: safeZoom,
      x: safeX,
      y: safeY,
      key: tileKey(safeZoom, safeX, safeY)
    };
  }

  async ensureTile(z: number, x: number, y: number): Promise<Float32Array | null> {
    const normalized = this.getNormalizedTileCoord(z, x, y);
    const { z: safeZoom, x: safeX, y: safeY, key } = normalized;

    const cached = this.tileData.get(key);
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
      const decoded = decodeTileData(pixels);
      this.tileData.set(key, decoded);
      return decoded;
    })();

    this.loadingTiles.set(key, promise);

    try {
      return await promise;
    } finally {
      this.loadingTiles.delete(key);
    }
  }

  getLoadedTile(z: number, x: number, y: number): Float32Array | null {
    const safeZoom = clamp(Math.round(z), MIN_DEM_ZOOM, MAX_DEM_ZOOM);
    const safeX = normalizeTileX(Math.floor(x), safeZoom);
    const safeY = clampTileY(Math.floor(y), safeZoom);
    return this.tileData.get(tileKey(safeZoom, safeX, safeY)) ?? null;
  }

  sampleLoaded(lat: number, lng: number, zoom: number): number | null {
    if (Math.abs(lat) > 85.0511) {
      return null;
    }
    const safeZoom = clamp(Math.round(zoom), MIN_DEM_ZOOM, MAX_DEM_ZOOM);
    const { tileX, tileY, pixelX, pixelY } = latLngToTilePixel(lat, lng, safeZoom);
    const tile = this.getLoadedTile(safeZoom, tileX, tileY);
    if (!tile) {
      return null;
    }
    const idx = pixelY * 256 + pixelX;
    const value = tile[idx];
    if (!Number.isFinite(value)) {
      return null;
    }
    return Math.round(value);
  }

  async sample(lat: number, lng: number, zoom: number): Promise<number | null> {
    if (Math.abs(lat) > 85.0511) {
      return null;
    }
    const safeZoom = clamp(Math.round(zoom), MIN_DEM_ZOOM, MAX_DEM_ZOOM);
    const { tileX, tileY, pixelX, pixelY } = latLngToTilePixel(lat, lng, safeZoom);
    const tile = await this.ensureTile(safeZoom, tileX, tileY);
    if (!tile) {
      return null;
    }
    const idx = pixelY * 256 + pixelX;
    const value = tile[idx];
    if (!Number.isFinite(value)) {
      return null;
    }
    return Math.round(value);
  }

  async prefetchTiles(tiles: TileCoord[]): Promise<void> {
    if (!tiles.length) {
      return;
    }
    await Promise.all(
      tiles.map(({ z, x, y }) => this.ensureTile(z, x, y).catch(() => null))
    );
  }

  prefetchTilesAsync(
    tiles: TileCoord[],
    onTileLoaded?: (tile: LoadedTileCoord) => void
  ): void {
    if (!tiles.length) {
      return;
    }
    for (const tile of tiles) {
      const normalized = this.getNormalizedTileCoord(tile.z, tile.x, tile.y);
      const hadTile = this.tileData.has(normalized.key);
      this.ensureTile(normalized.z, normalized.x, normalized.y)
        .then((loaded) => {
          if (!loaded || hadTile || !onTileLoaded) {
            return;
          }
          onTileLoaded(normalized);
        })
        .catch(() => {
          // Keep prefetch best-effort.
        });
    }
  }
}

export function getTilesForBounds(bounds: ViewportBounds, zoom: number, maxTiles = 120): TileCoord[] {
  const safeZoom = clamp(Math.round(zoom), MIN_DEM_ZOOM, MAX_DEM_ZOOM);
  const n = Math.pow(2, safeZoom);
  const latNorth = clamp(bounds.north, -85.0511, 85.0511);
  const latSouth = clamp(bounds.south, -85.0511, 85.0511);

  const northLeft = latLngToTilePixel(latNorth, bounds.west, safeZoom);
  const southRight = latLngToTilePixel(latSouth, bounds.east, safeZoom);

  const minX = Math.min(northLeft.tileX, southRight.tileX);
  const maxX = Math.max(northLeft.tileX, southRight.tileX);
  const minY = Math.min(northLeft.tileY, southRight.tileY);
  const maxY = Math.max(northLeft.tileY, southRight.tileY);

  const result: TileCoord[] = [];
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      result.push({
        z: safeZoom,
        x: normalizeTileX(x, safeZoom),
        y: clampTileY(y, safeZoom)
      });
      if (result.length >= maxTiles) {
        return result;
      }
    }
  }
  return result;
}
