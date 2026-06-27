export interface WeatherData {
  temperature: number; // in Celsius
  windSpeed: number; // in m/s
  windDirection: 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW'; // wind source
  precipitation: 'none' | 'rain' | 'snow' | 'sleet';
  humidity: number; // percentage
  pressure: number; // mm Hg
}

export interface WaterLevelState {
  currentLevel: number; // relative to normal river level standard (в см от нуля гидропоста)
  targetLevel: number; // for smooth animation transitions
  isGesGatesOpen: boolean; // whether the Krasnoyarsk Hydroelectric Station spillway gates are open
  gesDischargeRate: number; // water discharge rate in m³/s (e.g. 2000 to 12000)
  levelsByBody: WaterLevelsByBody;
}

export type WaterBodyId = 'river' | 'reservoir' | 'lakeBele' | 'lakeShira' | 'lakeTagar';

export type WaterLevelsByBody = Record<WaterBodyId, number>;

export interface IceState {
  averageThickness: number; // average thickness in cm (0 to 150)
  iceCoverage: number; // percentage of surface frozen (0 to 100)
  iceType: 'none' | 'slush' | 'drift' | 'fast'; // шуга, дрейфующий лед, припай
  crackRisk: 'low' | 'medium' | 'high'; // safety factor for walkers/fishers
}

export interface MonitoringStation {
  id: string;
  name: string;
  lat: number;
  lng: number;
  currentLevel: number; // calculated water level at station in cm
  trend: 'up' | 'down' | 'stable';
  isCritical: boolean;
  stationType: 'river' | 'reservoir' | 'tributary';
  criticalLevelHigh: number; // Critical high level in cm
  criticalLevelLow: number; // Critical low level in cm
}

export type MapViewType = 'scheme' | 'satellite' | 'hybrid';

export interface MapLayerConfig {
  water: boolean;
  ice: boolean;
  weather: boolean;
  shipping: boolean; // фарватер, судоходные знаки
  stations: boolean; // гидропосты мониторинга
  depth: boolean; // GEBCO/Рельеф дна
  swamps: boolean; // болота (OSM natural=wetland)
  glaciers: boolean; // ледники (OSM natural=glacier)
}

// Selectable color scheme for the water depth overlay.
export type DepthPaletteId = 'classic' | 'navigator';

export type NavigationMarkerType = 'start' | 'finish' | 'via' | 'graphNode';

export interface NavigationMarker {
  id: string;
  name: string;
  lat: number;
  lng: number;
  type: NavigationMarkerType;
}

export type SurfaceType =
  | 'river'
  | 'reservoir'
  | 'lake'
  | 'shoal'
  | 'flooded_bank';

export interface WaterRouteEdge {
  from: string;
  to: string;
  distanceKm: number;
  surface: SurfaceType;
}

export interface WaterRouteNode {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

export interface SurfaceSegment {
  from: [number, number];
  to: [number, number];
  surface: SurfaceType;
  distanceKm: number;
  // Enriched routing metadata (optional for backward compatibility).
  avgDepthM?: number;
  dangerous?: boolean; // depth < 0.5 m
  blocked?: boolean; // depth < 0.2 m (route forbidden)
  hardSurface?: boolean; // shoal / flooded bank requiring blower
  planingPossible?: boolean;
  riskScore?: number;
}

export interface WaterRouteResult {
  nodeIds: string[];
  coordinates: [number, number][];
  distanceKm: number;
  segments: SurfaceSegment[];
}

// ---- Multi-mode routing, blower and boat profiles ----

export type RouteMode = 'fast' | 'economy' | 'shortest' | 'safe';

export type BlowerMode = 'off' | 'on';

export interface BlowerConfig {
  mode: BlowerMode;
  label: string;
  kLoad: number; // extra fuel factor when blower (поддув) is on
  allowHard: boolean; // whether hard surfaces (shoals/flooded banks) may be traversed
}

export interface BoatRoutingContext {
  fuelLitersPerKm: number;
  blower: BlowerConfig;
  minDepthM: number;
  /** engineHp / 280 */
  speedFactor: number;
  /** 1 / (1 + 0.4 × max(0, totalMass/referenceMass − 1)), см. boatProfiles.ts */
  loadSpeedFactor: number;
  /** payloadKg / payloadKgMax */
  loadLevel: number;
  /** tankLiters × 0.75 */
  fuelMassKg: number;
  /** payloadKg + fuelMassKg */
  totalMassKg: number;
  payloadKg: number;
  payloadKgMin: number;
  payloadKgMax: number;
  tankLiters: number;
  reserveRatio: number;
}

export interface BoatProfile {
  id: string;
  name: string;
  lengthM: number;
  widthM: number;
  maxCrew: number;
  engineLabel: string;
  engineHp: number;
  tankLiters: number;
  fuelLitersPerKmMin: number;
  fuelLitersPerKmMax: number;
  payloadKgMin: number;
  payloadKgMax: number;
  reserveRatio: number; // mandatory fuel reserve as a fraction of tank
  hasBlower: boolean;
  isPreset?: boolean;
}

export interface RouteMetrics {
  distanceKm: number;
  timeHours: number;
  fuelLiters: number;
  fuelLeftLiters: number;
  rangeKm: number;
  riskScore: number;
  dangerousSegmentsCount: number;
  blockedSegmentsCount: number;
  payloadKg: number;
  payloadKgMax: number;
}

export type RouteWarningType =
  | 'low_fuel'
  | 'high_risk'
  | 'shoal'
  | 'rocks'
  | 'planing_loss'
  | 'strong_wind'
  | 'overload'
  | 'near_capacity';

export interface RouteWarning {
  type: RouteWarningType;
  severity: 'warning' | 'critical';
  message: string;
}

export interface MultiRouteComputation {
  dataSources: string[];
  weatherWindMps: number | null;
}

// A fully computed route for one mode, ready for display in a card.
export interface ComputedRoute {
  mode: RouteMode;
  result: WaterRouteResult;
  metrics: RouteMetrics | null;
  warnings: RouteWarning[];
}

// A route persisted by the user (JSON / localStorage).
export interface SavedRoute {
  id: string;
  name: string;
  createdAt: string;
  mode: RouteMode;
  blowerMode: BlowerMode;
  distanceKm: number;
  markers: NavigationMarker[];
  result: WaterRouteResult;
  metrics: RouteMetrics | null;
  warnings: RouteWarning[];
  dataSources?: string[];
  boatId?: string;
  payloadKg?: number;
}
