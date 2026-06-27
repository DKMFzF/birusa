import { BoatProfile, BoatRoutingContext } from '../types';

export const DEFAULT_BOAT_ID = 'competition-default';

export const COMPETITION_BOAT_PRESET: BoatProfile = {
  id: DEFAULT_BOAT_ID,
  name: 'Соревновательная 6.9 м',
  lengthM: 6.9,
  widthM: 2.45,
  maxCrew: 6,
  engineLabel: 'Honda J35',
  engineHp: 280,
  tankLiters: 370,
  fuelLitersPerKmMin: 0.7,
  fuelLitersPerKmMax: 1.0,
  payloadKgMin: 1000,
  payloadKgMax: 1500,
  reserveRatio: 0.2,
  hasBlower: false,
  isPreset: true
};

export const BOAT_PROFILES_STORAGE_KEY = 'hydromap.boatProfiles.v1';
export const SELECTED_BOAT_STORAGE_KEY = 'hydromap.selectedBoatId.v1';

/** Плотность топлива для перевода литров в массу, кг/л */
export const FUEL_DENSITY_KG_PER_L = 0.75;

/** Доля падения скорости на каждые 100% превышения базовой массы над номиналом */
export const LOAD_MASS_SPEED_COEFF = 0.4;

/** Нижняя граница коэффициента скорости от перегруза */
export const MIN_LOAD_SPEED_FACTOR = 0.55;

/** Эталонный объём бака для поправки удельного расхода (л) */
export const REFERENCE_TANK_LITERS = 370;

/** Доп. расход топлива на каждые 100% отклонения объёма бака от эталона */
export const FUEL_TANK_RATE_COEFF = 0.08;

/**
 * Уровень загрузки экипажа и груза (0…1 при номинале, >1 при перегрузе).
 * loadLevel = payloadKg / payloadKgMax
 */
export function computeLoadLevel(payloadKg: number, payloadKgMax: number): number {
  return Math.max(0, payloadKg) / Math.max(1, payloadKgMax);
}

/**
 * Масса топлива в полном баке на старте маршрута.
 * fuelMassKg = tankLiters × FUEL_DENSITY_KG_PER_L
 */
export function computeFuelMassKg(tankLiters: number): number {
  return Math.max(0, tankLiters) * FUEL_DENSITY_KG_PER_L;
}

/**
 * Суммарная масса на старте: груз/экипаж + топливо в баке.
 * totalMassKg = payloadKg + fuelMassKg
 */
export function computeTotalMassKg(payloadKg: number, tankLiters: number): number {
  return Math.max(0, payloadKg) + computeFuelMassKg(tankLiters);
}

/**
 * Базовая (номинальная) масса для соревновательной конфигурации:
 * минимальный груз + полный бак текущего объёма.
 * referenceMassKg = payloadKgMin + tankLiters × FUEL_DENSITY_KG_PER_L
 */
export function computeReferenceMassKg(payloadKgMin: number, tankLiters: number): number {
  return Math.max(1, payloadKgMin) + computeFuelMassKg(tankLiters);
}

/**
 * Коэффициент скорости от суммарной массы (влияет на время в пути).
 *
 * massRatio = totalMassKg / referenceMassKg
 * loadSpeedFactor = 1 / (1 + LOAD_MASS_SPEED_COEFF × max(0, massRatio − 1))
 * ограничен диапазоном [MIN_LOAD_SPEED_FACTOR, 1]
 *
 * effectiveSpeedKmh = surfaceSpeed × engineFactor × loadSpeedFactor
 * timeHours = Σ distanceKm / max(5, effectiveSpeedKmh)
 */
export function computeLoadSpeedFactor(
  payloadKg: number,
  payloadKgMin: number,
  payloadKgMax: number,
  tankLiters: number
): number {
  const totalMassKg = computeTotalMassKg(payloadKg, tankLiters);
  const referenceMassKg = computeReferenceMassKg(payloadKgMin, tankLiters);
  const massRatio = totalMassKg / referenceMassKg;
  const raw = 1 / (1 + LOAD_MASS_SPEED_COEFF * Math.max(0, massRatio - 1));
  return Math.max(MIN_LOAD_SPEED_FACTOR, Math.min(1, raw));
}

/**
 * Базовый удельный расход с учётом уровня загрузки и объёма бака.
 *
 * loadLevel = payloadKg / payloadKgMax
 * baseRate = fuelMin + (fuelMax − fuelMin) × min(1.5, loadLevel)
 * tankFactor = 1 + FUEL_TANK_RATE_COEFF × (tankLiters / REFERENCE_TANK_LITERS − 1)
 * fuelLitersPerKm = baseRate × tankFactor
 */
export function getBoatFuelRate(boat: BoatProfile, payloadKg: number): number {
  const loadLevel = Math.min(1.5, computeLoadLevel(payloadKg, boat.payloadKgMax));
  const baseRate =
    boat.fuelLitersPerKmMin +
    (boat.fuelLitersPerKmMax - boat.fuelLitersPerKmMin) * loadLevel;
  const tankFactor = 1 + FUEL_TANK_RATE_COEFF * (boat.tankLiters / REFERENCE_TANK_LITERS - 1);
  return baseRate * Math.max(0.85, tankFactor);
}

export function buildBoatRoutingContext(boat: BoatProfile, payloadKg: number): BoatRoutingContext {
  const clampedPayload = Math.max(0, payloadKg);
  const payloadKgMax = Math.max(1, boat.payloadKgMax);
  const loadLevel = computeLoadLevel(clampedPayload, payloadKgMax);
  const fuelMassKg = computeFuelMassKg(boat.tankLiters);
  const totalMassKg = computeTotalMassKg(clampedPayload, boat.tankLiters);
  const loadSpeedFactor = computeLoadSpeedFactor(
    clampedPayload,
    boat.payloadKgMin,
    payloadKgMax,
    boat.tankLiters
  );
  const speedFactor = boat.engineHp / 280;

  return {
    fuelLitersPerKm: getBoatFuelRate(boat, clampedPayload),
    blower: boat.hasBlower
      ? { mode: 'on', label: 'с поддувом', kLoad: 1.12, allowHard: true }
      : { mode: 'off', label: 'без поддува', kLoad: 1.0, allowHard: false },
    minDepthM: 0.15 + (clampedPayload / payloadKgMax) * 0.12,
    speedFactor,
    loadSpeedFactor,
    loadLevel,
    fuelMassKg,
    totalMassKg,
    payloadKg: clampedPayload,
    payloadKgMax,
    payloadKgMin: boat.payloadKgMin,
    tankLiters: boat.tankLiters,
    reserveRatio: boat.reserveRatio
  };
}

function isValidBoatProfile(value: unknown): value is BoatProfile {
  if (!value || typeof value !== 'object') return false;
  const boat = value as BoatProfile;
  return (
    typeof boat.id === 'string' &&
    typeof boat.name === 'string' &&
    typeof boat.tankLiters === 'number' &&
    typeof boat.fuelLitersPerKmMin === 'number' &&
    typeof boat.fuelLitersPerKmMax === 'number'
  );
}

function migrateLegacyBoat(raw: Record<string, unknown>): BoatProfile | null {
  if (typeof raw.name !== 'string' || typeof raw.tankLiters !== 'number') return null;
  if (typeof raw.baseFuelLitersPerKm === 'number') {
    const rate = raw.baseFuelLitersPerKm;
    return {
      ...COMPETITION_BOAT_PRESET,
      id: typeof raw.id === 'string' ? raw.id : `legacy-${Date.now()}`,
      name: raw.name,
      tankLiters: raw.tankLiters,
      fuelLitersPerKmMin: rate,
      fuelLitersPerKmMax: rate,
      reserveRatio: typeof raw.reserveRatio === 'number' ? raw.reserveRatio : 0.2,
      hasBlower: raw.hasBlower === true,
      isPreset: false
    };
  }
  return null;
}

export function loadBoatProfiles(): BoatProfile[] {
  try {
    const raw = localStorage.getItem(BOAT_PROFILES_STORAGE_KEY);
    if (!raw) return [COMPETITION_BOAT_PRESET];
    const parsed = JSON.parse(raw) as unknown[];
    if (!Array.isArray(parsed) || parsed.length === 0) return [COMPETITION_BOAT_PRESET];

    const boats: BoatProfile[] = [];
    for (const item of parsed) {
      if (isValidBoatProfile(item)) {
        boats.push(item);
      } else if (item && typeof item === 'object') {
        const migrated = migrateLegacyBoat(item as Record<string, unknown>);
        if (migrated) boats.push(migrated);
      }
    }

    if (!boats.some((b) => b.id === DEFAULT_BOAT_ID)) {
      boats.unshift(COMPETITION_BOAT_PRESET);
    }
    return boats;
  } catch (_err) {
    return [COMPETITION_BOAT_PRESET];
  }
}

export function loadSelectedBoatId(boats: BoatProfile[]): string {
  try {
    const raw = localStorage.getItem(SELECTED_BOAT_STORAGE_KEY);
    if (raw && boats.some((b) => b.id === raw)) return raw;
  } catch (_err) {
    // best effort
  }
  return DEFAULT_BOAT_ID;
}

export function persistBoatProfiles(boats: BoatProfile[]): void {
  try {
    localStorage.setItem(BOAT_PROFILES_STORAGE_KEY, JSON.stringify(boats));
  } catch (_err) {
    // best effort
  }
}

export function persistSelectedBoatId(id: string): void {
  try {
    localStorage.setItem(SELECTED_BOAT_STORAGE_KEY, id);
  } catch (_err) {
    // best effort
  }
}

export function createEmptyBoatProfile(): BoatProfile {
  return {
    id: `boat-${Date.now()}`,
    name: 'Новая лодка',
    lengthM: 6.9,
    widthM: 2.45,
    maxCrew: 6,
    engineLabel: 'Honda J35',
    engineHp: 280,
    tankLiters: 370,
    fuelLitersPerKmMin: 0.7,
    fuelLitersPerKmMax: 1.0,
    payloadKgMin: 1000,
    payloadKgMax: 1500,
    reserveRatio: 0.2,
    hasBlower: false,
    isPreset: false
  };
}
