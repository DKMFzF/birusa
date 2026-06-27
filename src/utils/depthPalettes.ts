import { DepthPaletteId } from '../types';

export type Rgb = [number, number, number];

export interface DepthPaletteOption {
  id: DepthPaletteId;
  label: string;
  description: string;
  // Legend stops shown in the UI (top-down, deepest first).
  legend: Array<{ color: string; label: string }>;
}

// Flat color used while panning/zooming or below the depth-render zoom threshold.
export const FLAT_WATER_COLOR: Rgb = [37, 99, 235];

// Depth (m) below which a section is considered dangerous, and below which it is forbidden.
export const DANGEROUS_DEPTH_M = 0.5;
export const FORBIDDEN_DEPTH_M = 0.2;

export const DEPTH_PALETTES: DepthPaletteOption[] = [
  {
    id: 'classic',
    label: 'Классическая',
    description: 'Плавный градиент от мелководья к глубине',
    legend: [
      { color: 'rgb(15,43,143)', label: 'глубоко' },
      { color: 'rgb(37,99,235)', label: 'умеренно' },
      { color: 'rgb(153,233,255)', label: 'мелко' }
    ]
  },
  {
    id: 'navigator',
    label: 'Навигационная',
    description: 'Зоны глубин с порогами опасности 0.5 и 0.2 м',
    legend: [
      { color: 'rgb(15,43,143)', label: '> 8 м' },
      { color: 'rgb(37,99,235)', label: '3–8 м' },
      { color: 'rgb(56,189,248)', label: '1–3 м' },
      { color: 'rgb(250,204,21)', label: '0.5–1 м' },
      { color: 'rgb(239,68,68)', label: '< 0.5 м (опасно)' }
    ]
  }
];

function blend(a: Rgb, b: Rgb, t: number): Rgb {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t)
  ];
}

// Original smooth gradient kept as the "classic" palette.
function classicColor(safeDepth: number): Rgb {
  const shoal: Rgb = [153, 233, 255];
  const blue: Rgb = [37, 99, 235];
  const deepBlue: Rgb = [15, 43, 143];
  if (safeDepth <= 2) {
    return shoal;
  }
  if (safeDepth <= 8) {
    return blend(shoal, blue, (safeDepth - 2) / 6);
  }
  return blend(blue, deepBlue, Math.max(0, Math.min(1, (safeDepth - 8) / 12)));
}

// Discrete navigation bands: depth thresholds map to distinct danger-aware colors.
function navigatorColor(safeDepth: number): Rgb {
  if (safeDepth > 8) return [15, 43, 143]; // тёмно-синий
  if (safeDepth >= 3) return [37, 99, 235]; // синий
  if (safeDepth >= 1) return [56, 189, 248]; // голубой
  if (safeDepth >= DANGEROUS_DEPTH_M) return [250, 204, 21]; // жёлтый
  return [239, 68, 68]; // красный — опасный участок
}

export function getDepthColor(
  depth: number,
  paletteId: DepthPaletteId,
  shouldRenderDepth: boolean
): Rgb {
  if (!shouldRenderDepth) {
    return FLAT_WATER_COLOR;
  }
  const safeDepth = Math.max(0, Number.isFinite(depth) ? depth : 0);
  return paletteId === 'navigator' ? navigatorColor(safeDepth) : classicColor(safeDepth);
}
