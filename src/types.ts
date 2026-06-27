export interface WeatherData {
  temperature: number;
  windSpeed: number;
  windDirection: 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW';
  precipitation: 'none' | 'rain' | 'snow' | 'sleet';
  humidity: number;
  pressure: number;
}

export interface WaterLevelState {
  currentLevel: number;
  targetLevel: number;
  isGesGatesOpen: boolean;
  gesDischargeRate: number;
  levelsByBody: WaterLevelsByBody;
}

export type WaterBodyId = 'river' | 'reservoir' | 'lakeBele' | 'lakeShira' | 'lakeTagar';

export type WaterLevelsByBody = Record<WaterBodyId, number>;

export interface IceState {
  averageThickness: number;
  iceCoverage: number;
  iceType: 'none' | 'slush' | 'drift' | 'fast';
  crackRisk: 'low' | 'medium' | 'high';
}

export interface MonitoringStation {
  id: string;
  name: string;
  lat: number;
  lng: number;
  currentLevel: number;
  trend: 'up' | 'down' | 'stable';
  isCritical: boolean;
  stationType: 'river' | 'reservoir' | 'tributary';
  criticalLevelHigh: number;
  criticalLevelLow: number;
}

export type MapViewType = 'scheme' | 'satellite' | 'hybrid';

export interface MapLayerConfig {
  water: boolean;
  ice: boolean;
  weather: boolean;
  shipping: boolean;
  stations: boolean;
  depth: boolean;
  swamps: boolean;
  glaciers: boolean;
}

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
  avgDepthM?: number;
  dangerous?: boolean;
  blocked?: boolean;
  hardSurface?: boolean;
  planingPossible?: boolean;
  riskScore?: number;
}

export interface WaterRouteResult {
  nodeIds: string[];
  coordinates: [number, number][];
  distanceKm: number;
  segments: SurfaceSegment[];
}

export type RouteMode = 'fast' | 'economy' | 'shortest' | 'safe';

export type BlowerMode = 'off' | 'on';

export interface BlowerConfig {
  mode: BlowerMode;
  label: string;
  kLoad: number;
  allowHard: boolean;
}

export interface BoatRoutingContext {
  fuelLitersPerKm: number;
  blower: BlowerConfig;
  minDepthM: number;
  speedFactor: number;
  loadSpeedFactor: number;
  loadLevel: number;
  fuelMassKg: number;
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
  reserveRatio: number;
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

export interface ComputedRoute {
  mode: RouteMode;
  result: WaterRouteResult;
  metrics: RouteMetrics | null;
  warnings: RouteWarning[];
}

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
