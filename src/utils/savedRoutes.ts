import { SavedRoute } from '../types';

export const SAVED_ROUTES_STORAGE_KEY = 'hydromap.savedRoutes.v1';

export function loadSavedRoutes(): SavedRoute[] {
  try {
    const raw = localStorage.getItem(SAVED_ROUTES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedRoute[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item.id === 'string');
  } catch (_err) {
    return [];
  }
}

export function persistSavedRoutes(routes: SavedRoute[]): void {
  try {
    localStorage.setItem(SAVED_ROUTES_STORAGE_KEY, JSON.stringify(routes));
  } catch (_err) {
    // best effort
  }
}

export function exportSavedRoutes(routes: SavedRoute[]): void {
  const blob = new Blob([JSON.stringify(routes, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `saved-routes-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

export async function importSavedRoutesFromFile(file: File): Promise<SavedRoute[] | null> {
  try {
    const text = await file.text();
    const parsed = JSON.parse(text) as SavedRoute[];
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((item) => item && typeof item.id === 'string');
  } catch (_err) {
    return null;
  }
}
