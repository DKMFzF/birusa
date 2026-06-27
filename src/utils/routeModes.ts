import {
  BlowerConfig,
  BoatRoutingContext,
  MultiRouteComputation,
  RouteMetrics,
  RouteMode,
  RouteWarning,
  SurfaceType,
  WaterRouteResult
} from '../types';

export interface CellRouteProfile {
  surface: SurfaceType;
  passable: boolean;
  depthM: number;
  kSurf: number;
  risk: number;
  speedKmh: number;
  planing: boolean;
  hard: boolean;
}

export const BLOWER_CONFIGS: Record<'off' | 'on', BlowerConfig> = {
  off: {
    mode: 'off',
    label: 'без поддува',
    kLoad: 1.0,
    allowHard: false
  },
  on: {
    mode: 'on',
    label: 'с поддувом',
    kLoad: 1.12,
    allowHard: true
  }
};

export const ROUTE_MODE_META: Record<RouteMode, { label: string; color: string; modeFuelK: number }> = {
  fast: { label: 'Быстрый', color: '#2563eb', modeFuelK: 1.12 },
  economy: { label: 'Экономичный', color: '#16a34a', modeFuelK: 0.85 },
  shortest: { label: 'Кратчайший', color: '#f97316', modeFuelK: 1.0 },
  safe: { label: 'Безопасный', color: '#9333ea', modeFuelK: 1.18 }
};

const DEFAULT_MIN_DEPTH_M = 0.2;

export function normalizeSurfaceProfile(
  surface: SurfaceType,
  depthM: number,
  minDepthM: number = DEFAULT_MIN_DEPTH_M
): CellRouteProfile {
  const safeDepth = Number.isFinite(depthM) ? Math.max(0, depthM) : 0;
  const passable = safeDepth >= minDepthM;
  if (surface === 'shoal') {
    return {
      surface,
      passable,
      depthM: safeDepth,
      kSurf: 1.45,
      risk: safeDepth < 0.5 ? 8 : 5,
      speedKmh: safeDepth < 0.5 ? 9 : 16,
      planing: safeDepth >= 1.0,
      hard: true
    };
  }
  if (surface === 'flooded_bank') {
    return {
      surface,
      passable,
      depthM: safeDepth,
      kSurf: 1.3,
      risk: 4.5,
      speedKmh: 19,
      planing: safeDepth >= 0.9,
      hard: true
    };
  }
  if (surface === 'reservoir') {
    return {
      surface,
      passable,
      depthM: safeDepth,
      kSurf: 0.95,
      risk: 1.1,
      speedKmh: 48,
      planing: true,
      hard: false
    };
  }
  if (surface === 'lake') {
    return {
      surface,
      passable,
      depthM: safeDepth,
      kSurf: 1.0,
      risk: 1.3,
      speedKmh: 41,
      planing: true,
      hard: false
    };
  }
  return {
    surface: 'river',
    passable,
    depthM: safeDepth,
    kSurf: 1.0,
    risk: 1.7,
    speedKmh: 38,
    planing: true,
    hard: false
  };
}

export function getEdgeWeight(
  distanceKm: number,
  mode: RouteMode,
  blower: BlowerConfig,
  profile: CellRouteProfile,
  speedFactor: number = 1,
  loadSpeedFactor: number = 1
): number {
  if (!profile.passable) return Number.POSITIVE_INFINITY;
  if (profile.hard && !blower.allowHard) return Number.POSITIVE_INFINITY;
  if (distanceKm <= 0) return 0;

  const effectiveSpeed = Math.max(
    5,
    profile.speedKmh * Math.max(0.5, speedFactor) * Math.max(0.5, loadSpeedFactor)
  );

  if (mode === 'fast') {
    return distanceKm / effectiveSpeed;
  }
  if (mode === 'economy') {
    return distanceKm * profile.kSurf * blower.kLoad * ROUTE_MODE_META.economy.modeFuelK;
  }
  if (mode === 'safe') {
    return profile.risk + (profile.planing ? 0 : 3) + (profile.depthM < 0.5 ? 3 : 0);
  }
  return distanceKm;
}

export function computeRouteMetrics(
  route: WaterRouteResult | null,
  mode: RouteMode,
  ctx: BoatRoutingContext
): RouteMetrics | null {
  if (!route) return null;
  const modeFuelK = ROUTE_MODE_META[mode].modeFuelK;
  const {
    blower,
    fuelLitersPerKm,
    minDepthM,
    speedFactor,
    loadSpeedFactor,
    payloadKg,
    payloadKgMax,
    tankLiters
  } = ctx;
  let fuelLiters = 0;
  let timeHours = 0;
  let riskScore = 0;
  let dangerousSegmentsCount = 0;
  let blockedSegmentsCount = 0;

  const effectiveSpeedScale = Math.max(0.5, speedFactor) * Math.max(0.5, loadSpeedFactor);

  for (const segment of route.segments) {
    const depth = segment.avgDepthM ?? 2;
    const profile = normalizeSurfaceProfile(segment.surface, depth, minDepthM);
    const distance = segment.distanceKm;
    fuelLiters += distance * fuelLitersPerKm * profile.kSurf * blower.kLoad * modeFuelK;
    timeHours += distance / Math.max(5, profile.speedKmh * effectiveSpeedScale);
    riskScore += segment.riskScore ?? profile.risk;
    if (segment.dangerous || depth < 0.5) dangerousSegmentsCount += 1;
    if (segment.blocked || !profile.passable) blockedSegmentsCount += 1;
  }

  const fuelLeftLiters = tankLiters - fuelLiters;
  const averageFuelPerKm = route.distanceKm > 0 ? fuelLiters / route.distanceKm : 0;
  const rangeKm = averageFuelPerKm > 0 ? Math.max(0, fuelLeftLiters) / averageFuelPerKm : 0;

  return {
    distanceKm: route.distanceKm,
    timeHours,
    fuelLiters,
    fuelLeftLiters,
    rangeKm,
    riskScore,
    dangerousSegmentsCount,
    blockedSegmentsCount,
    payloadKg,
    payloadKgMax
  };
}

export function buildWarnings(
  metrics: RouteMetrics | null,
  route: WaterRouteResult | null,
  windMps: number | null,
  ctx: BoatRoutingContext
): RouteWarning[] {
  if (!metrics || !route) return [];
  const warnings: RouteWarning[] = [];
  const reserve = ctx.tankLiters * ctx.reserveRatio;

  if (ctx.payloadKg > ctx.payloadKgMax) {
    warnings.push({
      type: 'overload',
      severity: 'critical',
      message: `Перегруз: ${ctx.payloadKg} кг при допустимых ${ctx.payloadKgMax} кг`
    });
  } else if (ctx.payloadKg > ctx.payloadKgMax * 0.9) {
    warnings.push({
      type: 'near_capacity',
      severity: 'warning',
      message: `Загрузка близка к пределу: ${ctx.payloadKg} из ${ctx.payloadKgMax} кг`
    });
  }
  if (metrics.fuelLeftLiters < reserve) {
    warnings.push({
      type: 'low_fuel',
      severity: 'critical',
      message: 'Недостаточно топлива с учетом обязательного резерва'
    });
  }
  if (metrics.riskScore > Math.max(12, route.segments.length * 2.2)) {
    warnings.push({
      type: 'high_risk',
      severity: 'warning',
      message: 'Высокий суммарный риск по участкам маршрута'
    });
  }
  if (metrics.dangerousSegmentsCount > 0) {
    warnings.push({
      type: 'shoal',
      severity: 'warning',
      message: 'На маршруте есть мелководные опасные участки'
    });
  }
  if (route.segments.some((segment) => segment.hardSurface)) {
    warnings.push({
      type: 'rocks',
      severity: 'warning',
      message: 'На маршруте встречаются каменистые/жесткие участки'
    });
  }
  if (route.segments.some((segment) => segment.planingPossible === false)) {
    warnings.push({
      type: 'planing_loss',
      severity: 'warning',
      message: 'Возможна потеря глиссирования на части отрезков'
    });
  }
  if (windMps !== null && windMps >= 12) {
    warnings.push({
      type: 'strong_wind',
      severity: windMps >= 17 ? 'critical' : 'warning',
      message: `Сильный ветер ${windMps.toFixed(1)} м/с по данным Open-Meteo`
    });
  }

  return warnings;
}

export function summarizeDataSources(computation: MultiRouteComputation): string[] {
  const set = new Set<string>(computation.dataSources);
  if (computation.weatherWindMps !== null) {
    set.add('Open-Meteo');
  }
  set.add('OSM');
  set.add('Локальная модель глубины');
  return [...set];
}
