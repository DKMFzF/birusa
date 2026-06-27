
import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { 
  WaterLevelState, 
  WaterLevelsByBody,
  WaterBodyId,
  IceState, 
  WeatherData, 
  MonitoringStation, 
  MapLayerConfig, 
  MapViewType,
  NavigationMarker,
  NavigationMarkerType,
  SurfaceType,
  WaterRouteResult
} from '../types';
import { 
  Maximize2, 
  Minimize2, 
  Compass, 
  Layers, 
  Sliders,
  Activity,
  Wind,
  Snowflake,
  ShieldAlert,
  MapPin,
  Flame,
  PanelLeftOpen
} from 'lucide-react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  DemTileStore,
  formatElevationKey,
  getTilesForBounds
} from '../utils/elevationTiles';
import {
  findAutomaticWaterRoutesBatch,
  WaterPointClassification
} from '../utils/waterRouting';
import { pickRoutingZoom, WaterTileStore } from '../utils/waterTiles';
import { getDepthColor, DEPTH_PALETTES } from '../utils/depthPalettes';
import {
  ROUTE_MODE_META,
  computeRouteMetrics,
  buildWarnings,
  summarizeDataSources
} from '../utils/routeModes';
import { buildBoatRoutingContext, COMPETITION_BOAT_PRESET } from '../utils/boatProfiles';
import { fetchOsmNaturalOverlays } from '../utils/osmOverlays';
import { fetchWindFromOpenMeteo } from '../utils/weather';
import RouteCards from './RouteCards';
import {
  BlowerMode,
  BoatProfile,
  ComputedRoute,
  DepthPaletteId,
  RouteMode,
  SavedRoute
} from '../types';

interface HydroMapProps {
  waterState: WaterLevelState;
  iceState: IceState;
  weather: WeatherData;
  layers: MapLayerConfig;
  viewType: MapViewType;
  stations: MonitoringStation[];
  onStationSelect: (station: MonitoringStation) => void;
  selectedStationId: string | null;
  onWaterLevelChange?: (level: number) => void;
  depthPalette: DepthPaletteId;
  onSaveRoute?: (route: SavedRoute) => void;
  loadRouteRequest?: SavedRoute | null;
  onLoadRouteConsumed?: () => void;
  activeBoat?: BoatProfile;
  currentPayloadKg: number;
  isSidebarOpen?: boolean;
  onToggleSidebar?: () => void;
}

// Coordinates of flooding polygons near Yenisey River in Krasnoyarsk
const TATYSHEV_ISLAND_COORDS: [number, number][] = [
  [56.023, 92.905], [56.035, 92.935], [56.042, 92.965], [56.035, 92.985], 
  [56.015, 92.955], [56.010, 92.925], [56.018, 92.905]
];

const RECREATION_ISLAND_COORDS: [number, number][] = [
  [55.998, 92.885], [56.008, 92.898], [56.012, 92.895], [56.014, 92.875],
  [56.002, 92.855], [55.996, 92.870]
];

const LOWER_YENISEY_FLOODPLAIN: [number, number][] = [
  [58.43, 92.15], [58.46, 92.19], [58.49, 92.17], [58.52, 92.25],
  [58.48, 92.29], [58.44, 92.24], [58.42, 92.18]
];

// New Floodable areas (excess water zones)
const LEFT_BANK_EMBANKMENT_COORDS: [number, number][] = [
  [56.009, 92.868], [56.012, 92.880], [56.014, 92.890], [56.017, 92.885], 
  [56.014, 92.872], [56.010, 92.865]
];

const YARYGIN_EMBANKMENT_COORDS: [number, number][] = [
  [55.990, 92.895], [55.996, 92.908], [55.994, 92.915], [55.988, 92.902]
];

const UST_MANA_COORDS: [number, number][] = [
  [55.940, 92.468], [55.946, 92.482], [55.944, 92.492], [55.938, 92.478]
];

const KUBEKOVO_COORDS: [number, number][] = [
  [56.138, 93.178], [56.152, 93.202], [56.148, 93.212], [56.132, 93.188]
];

// Real known shoals (shallows / sandbanks / перекаты / мели) of the Yenisey from navigation charts
const REAL_SHALLOWS = [
  {
    id: 'ladeyskaya',
    name: 'Ладейская мель (Ладейский перекат)',
    location: 'г. Красноярск, ниже Октябрьского моста',
    coords: [
      [56.041, 92.965], [56.046, 92.978], [56.044, 92.988], [56.037, 92.972]
    ] as [number, number][],
    description: 'Опасное скалистое мелководье в черте Красноярска. При снижении уровня воды косы обнажаются, затрудняя судоходство и сужая фарватер.',
    criticalLevel: 120 // starts appearing at this waterLevel
  },
  {
    id: 'posadskaya',
    name: 'Посадская отмель (остров Посадный)',
    location: 'г. Красноярск, в районе исторического водозабора',
    coords: [
      [56.003, 92.842], [56.009, 92.855], [56.006, 92.862], [56.001, 92.848]
    ] as [number, number][],
    description: 'Историческая песчаная коса в центральной черте Красноярска. При низких расходах Красноярской ГЭС полностью обнажается, образуя обширный сухой пляж.',
    criticalLevel: 100
  },
  {
    id: 'kazachinsky',
    name: 'Казачинский порог (Казачинская мель)',
    location: 'Казачинский район, 223–224 км от Красноярска',
    coords: [
      [57.484, 93.000], [57.491, 93.012], [57.481, 93.008]
    ] as [number, number][],
    description: 'Самый сложный каменистый порог на Енисее. Образован выступом скальных пород. В межень глубины критически падают, требуя проводки судов специальным туером.',
    criticalLevel: 150
  },
  {
    id: 'prutovsky',
    name: 'Прутовский перекат',
    location: 'Енисейский район, ниже устья р. Кемь',
    coords: [
      [58.614, 92.162], [58.624, 92.172], [58.617, 92.178]
    ] as [number, number][],
    description: 'Песчаный перекат-лимитатор в районе Енисейска. В летнюю межень становится серьезной преградой, приводящей к простоям крупнотоннажного флота.',
    criticalLevel: 120
  },
  {
    id: 'barabanovsky',
    name: 'Барабановский перекат',
    location: 'Сухобузимский район, у села Барабаново',
    coords: [
      [56.324, 93.632], [56.329, 93.652], [56.321, 93.642]
    ] as [number, number][],
    description: 'Коварная отмель напротив старинной деревянной церкви Барабаново. Здесь река сильно расширяется, глубина падает, образуя песчаные банки.',
    criticalLevel: 110
  },
  {
    id: 'korkinsky',
    name: 'Коркинский перекат',
    location: 'Березовский район, район д. Коркино',
    coords: [
      [56.120, 93.300], [56.130, 93.315], [56.125, 93.325], [56.115, 93.310]
    ] as [number, number][],
    description: 'Каменистая мель выше устья р. Базаиха. Ограничивает судоходство судов с большой осадкой в осенний период спада воды.',
    criticalLevel: 100
  }
];

// Smooth centerline coordinates of the Krasnoyarsk Reservoir (Sayan waterbody)
const RESERVOIR_COURSE: [number, number][] = [
  [53.9000, 91.5000], // Abakan / start of reservoir
  [54.1000, 91.4000],
  [54.2500, 91.5500],
  [54.4000, 91.7000],
  [54.6000, 91.8000],
  [54.8000, 91.9500],
  [55.1000, 91.8500],
  [55.3000, 91.7500],
  [55.5000, 92.0000],
  [55.7000, 92.1500],
  [55.8500, 92.1000],
  [55.9341, 92.2923]  // Krasnoyarsk GES (confluence point)
];

// High-fidelity centerline coordinates of the Yenisey River in Krasnoyarsk Krai
const YENISEY_RIVER_COURSE: [number, number][] = [
  [55.9341, 92.2923], // Krasnoyarsk GES (243m elevation)
  [55.9385, 92.3020],
  [55.9430, 92.3150],
  [55.9520, 92.3250],
  [55.9575, 92.3450],
  [55.9597, 92.3688], // Divnogorsk
  [55.9620, 92.3850],
  [55.9580, 92.4050],
  [55.9510, 92.4250],
  [55.9430, 92.4450],
  [55.9416, 92.4764], // Ust-Mana
  [55.9460, 92.5100],
  [55.9520, 92.5350],
  [55.9580, 92.5600], // Ovsyanka
  [55.9650, 92.6100], // Sliznevo
  [55.9720, 92.6350],
  [55.9810, 92.6700], // Laletino
  [55.9880, 92.7150], // Borodino
  [55.9920, 92.7480], // Udachny
  [55.9960, 92.7750],
  [56.0010, 92.7950], // Gremyachiy Log
  [56.0035, 92.8180], // Railway Bridge
  [56.0050, 92.8400],
  [56.0084, 92.8680], // Kommunalny Bridge
  [56.0100, 92.8900], // Recreation Island
  [56.0150, 92.9150], // Tatyshev South
  [56.0272, 92.9430], // Oktyabrsky Bridge
  [56.0380, 92.9700], // Tatyshev North
  [56.0420, 92.9950], // Korshunovo
  [56.0350, 93.0400],
  [56.0320, 93.1120], // Berezovka
  [56.0500, 93.1400],
  [56.0950, 93.1600],
  [56.1420, 93.1850], // Kubekovo
  [56.1800, 93.2400],
  [56.2100, 93.3100],
  [56.2400, 93.4300],
  [56.2800, 93.5200],
  [56.3200, 93.6300], // Barabanovo
  [56.3600, 93.6800],
  [56.4170, 93.7020], // Atamanovo
  [56.4500, 93.6800],
  [56.4850, 93.6300], // Kononovo
  [56.5400, 93.5700],
  [56.5900, 93.5200],
  [56.6800, 93.4700],
  [56.7800, 93.4100], // Pavlovshchina
  [56.9100, 93.3500],
  [57.0500, 93.3000],
  [57.1500, 93.2200],
  [57.2500, 93.1500],
  [57.3800, 93.0600],
  [57.4840, 93.0040], // Kazachinsky Porog
  [57.6200, 93.0300],
  [57.8000, 93.1000],
  [57.9500, 93.0800],
  [58.1150, 92.9900], // Strelka (Angara confluence)
  [58.2000, 92.8000],
  [58.2800, 92.6000],
  [58.3600, 92.4000],
  [58.4520, 92.1830]  // Yeniseysk
];

// Catmull-Rom Spline Interpolation to smooth path curves and fully match physical geometry
function interpolateCatmullRom(points: [number, number][], segmentsPerLink = 12): [number, number][] {
  if (points.length < 2) return points;
  
  const p = [points[0], ...points, points[points.length - 1]];
  const result: [number, number][] = [];
  
  for (let i = 1; i < p.length - 2; i++) {
    const p0 = p[i - 1];
    const p1 = p[i];
    const p2 = p[i + 1];
    const p3 = p[i + 2];
    
    for (let j = 0; j < segmentsPerLink; j++) {
      const t = j / segmentsPerLink;
      const t2 = t * t;
      const t3 = t2 * t;
      
      const lat = 0.5 * (
        (2 * p1[0]) +
        (-p0[0] + p2[0]) * t +
        (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
        (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3
      );
      
      const lng = 0.5 * (
        (2 * p1[1]) +
        (-p0[1] + p2[1]) * t +
        (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
        (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3
      );
      
      result.push([lat, lng]);
    }
  }
  
  result.push(points[points.length - 1]);
  return result;
}

const SMOOTH_RESERVOIR_COURSE = interpolateCatmullRom(RESERVOIR_COURSE, 12);
const SMOOTH_YENISEY_COURSE = interpolateCatmullRom(YENISEY_RIVER_COURSE, 12);

const NORMAL_GAUGE_LEVEL = -400;
const DEFAULT_LEVELS_BY_BODY: WaterLevelsByBody = {
  river: NORMAL_GAUGE_LEVEL,
  reservoir: NORMAL_GAUGE_LEVEL,
  lakeBele: NORMAL_GAUGE_LEVEL,
  lakeShira: NORMAL_GAUGE_LEVEL,
  lakeTagar: NORMAL_GAUGE_LEVEL
};

const LAKE_BASE_SURFACE = {
  lakeBele: 236,
  lakeShira: 109,
  lakeTagar: 145
} as const;

const FLOOD_INFLUENCE_LIMIT_DEGREES = 0.055;
const RESERVOIR_INFLUENCE_LIMIT_DEGREES = 0.07;
const LAKE_INFLUENCE_LIMIT_DEGREES = 0.045;
const FLOOD_SURFACE_ATTENUATION_PER_DEGREE = 190;
const MIN_DEPTH_RENDER_ZOOM = 8;
const MARKERS_STORAGE_KEY = 'hydromap.navigationMarkers.v1';
const LAST_ROUTE_STORAGE_KEY = 'hydromap.lastRoute.v1';
const ROUTE_TILE_BUDGET = 80;
const ROUTE_REBUILD_DEBOUNCE_MS = 220;
// Assumed navigable depth (m) for cells covered by the rendered OSM water mask but not
// resolved by the analytic depth model, so such open water stays passable for routing.
const OSM_WATER_FALLBACK_DEPTH_M = 3;

const RIVER_SURFACE_PROFILE: Array<{ progress: number; elevation: number }> = [
  { progress: 0.0, elevation: 243.0 },
  { progress: 0.02, elevation: 220.0 },
  { progress: 0.05, elevation: 186.0 },
  { progress: 0.10, elevation: 152.0 },
  { progress: 0.18, elevation: 136.0 },
  { progress: 0.35, elevation: 121.0 },
  { progress: 0.60, elevation: 103.0 },
  { progress: 1.0, elevation: 76.0 }
];
const YENISEY_WATER_SURFACE_OFFSET_M = -8.0;

type SegmentDistanceResult = {
  distance: number;
  segmentIndex: number;
  t: number;
};

type SurfaceContext = {
  waterBodyId: WaterBodyId;
  waterSurfaceElevation: number;
  floodSurfaceElevation: number;
  shorelineDistance: number;
  riverProgress: number;
  reservoirProgress: number;
  riverLevelChange: number;
  reservoirLevelChange: number;
  rivResult: SegmentDistanceResult;
  resResult: SegmentDistanceResult;
};

function normalizeLevelsByBody(levelsByBody?: Partial<WaterLevelsByBody>, fallbackLevel = NORMAL_GAUGE_LEVEL): WaterLevelsByBody {
  return {
    river: levelsByBody?.river ?? fallbackLevel,
    reservoir: levelsByBody?.reservoir ?? fallbackLevel,
    lakeBele: levelsByBody?.lakeBele ?? fallbackLevel,
    lakeShira: levelsByBody?.lakeShira ?? fallbackLevel,
    lakeTagar: levelsByBody?.lakeTagar ?? fallbackLevel
  };
}

function getLakeLevelChange(levelsByBody: WaterLevelsByBody, bodyId: 'lakeBele' | 'lakeShira' | 'lakeTagar'): number {
  return (levelsByBody[bodyId] - NORMAL_GAUGE_LEVEL) / 200;
}

function interpolateProfile(profile: Array<{ progress: number; elevation: number }>, progress: number): number {
  const p = Math.max(0, Math.min(1, progress));
  if (p <= profile[0].progress) return profile[0].elevation;
  for (let i = 1; i < profile.length; i++) {
    const prev = profile[i - 1];
    const current = profile[i];
    if (p <= current.progress) {
      const t = (p - prev.progress) / Math.max(0.000001, current.progress - prev.progress);
      return prev.elevation + (current.elevation - prev.elevation) * t;
    }
  }
  return profile[profile.length - 1].elevation;
}

function getCalibratedRiverBaseElevation(progress: number): number {
  return interpolateProfile(RIVER_SURFACE_PROFILE, progress);
}

function getRiverWaterSurfaceElevation(progress: number, riverLevelCm: number): number {
  const baseRiverElevation = getCalibratedRiverBaseElevation(progress);
  const riverLevelChange = (riverLevelCm - NORMAL_GAUGE_LEVEL) / 100;
  return baseRiverElevation + riverLevelChange + YENISEY_WATER_SURFACE_OFFSET_M;
}

function buildCumulativeCourseLengths(points: [number, number][]): number[] {
  const cumulative: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    const dLat = points[i][0] - points[i - 1][0];
    const dLng = points[i][1] - points[i - 1][1];
    cumulative.push(cumulative[i - 1] + Math.sqrt(dLat * dLat + dLng * dLng));
  }
  return cumulative;
}

const YENISEY_CUMULATIVE_LENGTHS = buildCumulativeCourseLengths(SMOOTH_YENISEY_COURSE);
const RESERVOIR_CUMULATIVE_LENGTHS = buildCumulativeCourseLengths(SMOOTH_RESERVOIR_COURSE);

function getSegmentProgressFromLength(
  segmentIndex: number,
  t: number,
  cumulativeLengths: number[]
): number {
  const maxSegmentIndex = Math.max(0, Math.min(segmentIndex, cumulativeLengths.length - 2));
  const localT = Math.max(0, Math.min(1, t));
  const start = cumulativeLengths[maxSegmentIndex];
  const end = cumulativeLengths[maxSegmentIndex + 1];
  const total = cumulativeLengths[cumulativeLengths.length - 1];
  if (total <= 0) return 0;
  return (start + (end - start) * localT) / total;
}

function getDistanceToNamedLake(lat: number, lng: number): { id: 'lakeBele' | 'lakeShira' | 'lakeTagar'; distance: number } | null {
  const dLatTagar = lat - 53.59;
  const dLngTagar = lng - 92.25;
  const distTagar = Math.sqrt(dLatTagar * dLatTagar + dLngTagar * dLngTagar);
  if (distTagar < 0.08) {
    return { id: 'lakeTagar', distance: Math.max(0, distTagar - 0.012) };
  }

  const dLatShira = lat - 54.49;
  const dLngShira = lng - 90.21;
  const distShira = Math.sqrt(dLatShira * dLatShira + dLngShira * dLngShira);
  if (distShira < 0.12) {
    return { id: 'lakeShira', distance: Math.max(0, distShira - 0.02) };
  }

  const dLatB1 = lat - 54.66;
  const dLngB1 = lng - 90.10;
  const distB1 = Math.sqrt(dLatB1 * dLatB1 + dLngB1 * dLngB1);
  const dLatB2 = lat - 54.63;
  const dLngB2 = lng - 90.22;
  const distB2 = Math.sqrt(dLatB2 * dLatB2 + dLngB2 * dLngB2);
  const distBele = Math.min(distB1, distB2);
  if (distBele < 0.15) {
    return { id: 'lakeBele', distance: Math.max(0, distBele - 0.035) };
  }

  return null;
}

// Detects standard OpenStreetMap Mapnik water colors and OpenTopoMap water colors
function isOsmWater(r: number, g: number, b: number): boolean {
  // OSM water: rgb(170, 211, 223), OpenTopoMap water: rgb(179, 212, 240) / rgb(158, 202, 225)
  // B is dominant channel, with G close behind, and R significantly lower
  if (b >= 200 && g >= 175 && r >= 130 && r <= 212) {
    if (b > r + 15 && g > r + 10 && b >= g - 15) {
      return true;
    }
  }
  return false;
}

// Helper to convert tile coordinates to lat/lng
function tileToLatLng(x: number, y: number, z: number): { lat: number; lng: number } {
  const n = Math.pow(2, z);
  const lng = (x / n) * 360 - 180;
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y / n))));
  const lat = (latRad * 180) / Math.PI;
  return { lat, lng };
}

function getClosestSegmentDistanceFast(
  lat: number,
  lng: number,
  activeSegments: [number, number, number, number, number][] // [y1, x1, y2, x2, i]
) {
  let minSegDist = Infinity;
  let closestSegmentIndex = 0;
  let interpolationT = 0;

  for (let i = 0; i < activeSegments.length; i++) {
    const seg = activeSegments[i];
    const res = getDistanceToSegment([lat, lng], [seg[0], seg[1]], [seg[2], seg[3]]);
    if (res.distance < minSegDist) {
      minSegDist = res.distance;
      closestSegmentIndex = seg[4];
      interpolationT = res.t;
    }
  }

  return {
    distance: minSegDist,
    segmentIndex: closestSegmentIndex,
    t: interpolationT
  };
}

function getStaticLandElevationFast(
  lat: number,
  lng: number,
  activeReservoirSegments: [number, number, number, number, number][],
  activeYeniseySegments: [number, number, number, number, number][],
  levelsByBody: WaterLevelsByBody
): { groundElevation: number; rivResult: any; resResult: any } {
  const normalizedLevels = normalizeLevelsByBody(levelsByBody);
  // 1. Distance to reservoir
  let resResult = { distance: 999, segmentIndex: 0, t: 0 };
  let reservoirWidth = 0.05;
  const reservoirLevelChange = (normalizedLevels.reservoir - NORMAL_GAUGE_LEVEL) / 150;
  const reservoirWaterSurface = 243.0 + reservoirLevelChange;
  let resDistFromShore = 999;

  if (activeReservoirSegments.length > 0) {
    resResult = getClosestSegmentDistanceFast(lat, lng, activeReservoirSegments);
    const resProgress = getSegmentProgressFromLength(resResult.segmentIndex, resResult.t, RESERVOIR_CUMULATIVE_LENGTHS);
    reservoirWidth = getInterpolatedReservoirWidth(resProgress, normalizedLevels.reservoir);
    resDistFromShore = Math.max(0, resResult.distance - reservoirWidth);
  }

  // 2. Distance to river
  let rivResult = { distance: 999, segmentIndex: 0, t: 0 };
  let baseRivWidth = 0.005;
  let riverWaterSurface = 120;
  let rivDistFromShore = 999;
  let progress = 0;

  if (activeYeniseySegments.length > 0) {
    rivResult = getClosestSegmentDistanceFast(lat, lng, activeYeniseySegments);
    progress = getSegmentProgressFromLength(rivResult.segmentIndex, rivResult.t, YENISEY_CUMULATIVE_LENGTHS);
    baseRivWidth = getInterpolatedRiverWidth(progress);
    riverWaterSurface = getRiverWaterSurfaceElevation(progress, normalizedLevels.river);
    rivDistFromShore = Math.max(0, rivResult.distance - baseRivWidth);
  }

  // Determine closest main water body at base level
  let minDistFromShore = rivDistFromShore;
  let shoreWaterSurface = riverWaterSurface;

  if (resDistFromShore < rivDistFromShore && lat < 55.94) {
    minDistFromShore = resDistFromShore;
    shoreWaterSurface = reservoirWaterSurface;
  }

  // 3. Distance to region-specific lakes (Bele, Shira, Tagarskoye)
  let nearLake = false;
  let lakeSurface = 140;
  let lakeDist = 999;

  // Lake Tagarskoye
  const dLatT = lat - 53.59;
  const dLngT = lng - 92.25;
  const distT = Math.sqrt(dLatT * dLatT + dLngT * dLngT);
  if (distT < 0.08) {
    nearLake = true;
    lakeSurface = LAKE_BASE_SURFACE.lakeTagar + getLakeLevelChange(normalizedLevels, 'lakeTagar');
    lakeDist = Math.max(0, distT - 0.012);
  }

  // Lake Shira
  const dLatS = lat - 54.49;
  const dLngS = lng - 90.21;
  const distS = Math.sqrt(dLatS * dLatS + dLngS * dLngS);
  if (distS < 0.12) {
    nearLake = true;
    lakeSurface = LAKE_BASE_SURFACE.lakeShira + getLakeLevelChange(normalizedLevels, 'lakeShira');
    lakeDist = Math.max(0, distS - 0.02);
  }

  // Lake Bele
  const dLatB1 = lat - 54.66;
  const dLngB1 = lng - 90.10;
  const distB1 = Math.sqrt(dLatB1 * dLatB1 + dLngB1 * dLngB1);
  const dLatB2 = lat - 54.63;
  const dLngB2 = lng - 90.22;
  const distB2 = Math.sqrt(dLatB2 * dLatB2 + dLngB2 * dLngB2);
  const distB = Math.min(distB1, distB2);
  if (distB < 0.15) {
    nearLake = true;
    lakeSurface = LAKE_BASE_SURFACE.lakeBele + getLakeLevelChange(normalizedLevels, 'lakeBele');
    lakeDist = Math.max(0, distB - 0.035);
  }

  if (nearLake && lakeDist < minDistFromShore) {
    minDistFromShore = lakeDist;
    shoreWaterSurface = lakeSurface;
  }

  // Calculate raw regional terrain elevation baseline
  let rawTerrainHeight = 140;

  // Mountainous zones
  if (lng > 92.7 && lat < 56.1) {
    const dLat = lat - 55.9;
    const dLng = lng - 92.95;
    const mountainProximity = Math.max(0, 1 - Math.sqrt(dLat * dLat + dLng * dLng) / 0.5);
    rawTerrainHeight = 150 + mountainProximity * 650;
  }
  else if (lat < 55.96) {
    const dLat = lat - 55.90;
    const dLng = lng - 92.30;
    const mountainProximity = Math.max(0, 1 - Math.sqrt(dLat * dLat + dLng * dLng) / 0.4);
    rawTerrainHeight = 220 + mountainProximity * 550;
  }
  else if (lng > 93.0) {
    rawTerrainHeight = 180 + (lng - 93.0) * 120;
  }
  else if (lng < 92.2) {
    rawTerrainHeight = 110 + (lng - 91.0) * 40;
  } else {
    rawTerrainHeight = 140 + (lat - 56.0) * 30;
  }

  const noise = Math.sin(lat * 150) * Math.cos(lng * 150) * 12.0
              + Math.sin(lat * 380) * Math.cos(lng * 380) * 4.0
              + Math.sin(lat * 80) * Math.sin(lng * 80) * 22.0
              + Math.cos(lat * 25) * Math.sin(lng * 25) * 45.0;

  const transitionRange = 0.08;
  const t = Math.min(1.0, minDistFromShore / transitionRange);
  const smoothT = t * t * (3 - 2 * t);

  const shoreElevation = shoreWaterSurface + 1.5;
  const rawTerrainWithNoise = rawTerrainHeight + noise * smoothT;

  let terrainHeight = shoreElevation + smoothT * (rawTerrainWithNoise - shoreElevation);

  if (terrainHeight < shoreWaterSurface + 0.5) {
    terrainHeight = shoreWaterSurface + 0.5 + minDistFromShore * 1500.0;
  }

  return {
    groundElevation: Math.round(terrainHeight),
    rivResult,
    resResult
  };
}

function getWaterSurfaceElevationFast(
  lat: number,
  lng: number,
  levelsByBody: WaterLevelsByBody,
  rivResult: any,
  resResult: any
): number {
  const context = resolveSurfaceContext(
    lat,
    lng,
    normalizeLevelsByBody(levelsByBody),
    rivResult,
    resResult
  );
  return context.floodSurfaceElevation;
}

// Custom tile layer for pixel-perfect morphological flooding
const WaterOverlayClass = L.TileLayer.extend({
  createTile: function(coords: L.Coords, done: L.DoneCallback) {
    const tile = document.createElement('canvas');
    tile.width = 256;
    tile.height = 256;

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = this.getTileUrl(coords);

    const tileKey = `${coords.x}:${coords.y}:${coords.z}`;

    img.onload = () => {
      if (!this._activeTiles) {
        this._activeTiles = new Map();
      }
      this._activeTiles.set(tileKey, {
        canvas: tile,
        img,
        coords,
        hasWater: false,
        mask: null,
        renderQuality: 'preview',
        demPending: false,
        needsDemRedraw: false,
        tileGeometry: null
      });

      if (this._isMapInteracting()) {
        this._drawTileFastPreview(tileKey);
      } else {
        this._enqueueTileDraw(tileKey, true, false);
      }
      done(undefined, tile);
    };

    img.onerror = () => {
      done(undefined, tile);
    };

    return tile;
  },

  _isMapInteracting: function() {
    const interactionRef = this.options.isMapInteractingRef;
    return Boolean(interactionRef && interactionRef.current);
  },

  _ensureMask: function(tileData: any, ctx: CanvasRenderingContext2D, size: number): boolean {
    if (tileData.mask) {
      return tileData.hasWater;
    }
    ctx.drawImage(tileData.img, 0, 0);
    const imgData = ctx.getImageData(0, 0, 256, 256);
    const data = imgData.data;
    const mask = new Uint8Array(size * size);
    let hasWater = false;
    for (let i = 0; i < size * size; i++) {
      const idx = i * 4;
      if (isOsmWater(data[idx], data[idx + 1], data[idx + 2]) && data[idx + 3] > 0) {
        mask[i] = 1;
        hasWater = true;
      }
    }
    tileData.mask = mask;
    tileData.hasWater = hasWater;
    return hasWater;
  },

  _ensureTileGeometry: function(tileData: any, size: number) {
    if (tileData.tileGeometry) {
      return tileData.tileGeometry;
    }
    const coords = tileData.coords;
    const pMin = tileToLatLng(coords.x, coords.y, coords.z);
    const pMax = tileToLatLng(coords.x + 1, coords.y + 1, coords.z);
    const latMin = Math.min(pMin.lat, pMax.lat);
    const latMax = Math.max(pMin.lat, pMax.lat);
    const lngMin = Math.min(pMin.lng, pMax.lng);
    const lngMax = Math.max(pMin.lng, pMax.lng);
    const margin = 0.06;

    const activeYeniseySegments: [number, number, number, number, number][] = [];
    for (let i = 0; i < SMOOTH_YENISEY_COURSE.length - 1; i++) {
      const p1 = SMOOTH_YENISEY_COURSE[i];
      const p2 = SMOOTH_YENISEY_COURSE[i + 1];
      const minSegLat = Math.min(p1[0], p2[0]);
      const maxSegLat = Math.max(p1[0], p2[0]);
      const minSegLng = Math.min(p1[1], p2[1]);
      const maxSegLng = Math.max(p1[1], p2[1]);
      if (
        maxSegLat >= latMin - margin &&
        minSegLat <= latMax + margin &&
        maxSegLng >= lngMin - margin &&
        minSegLng <= lngMax + margin
      ) {
        activeYeniseySegments.push([p1[0], p1[1], p2[0], p2[1], i]);
      }
    }

    const activeReservoirSegments: [number, number, number, number, number][] = [];
    for (let i = 0; i < SMOOTH_RESERVOIR_COURSE.length - 1; i++) {
      const p1 = SMOOTH_RESERVOIR_COURSE[i];
      const p2 = SMOOTH_RESERVOIR_COURSE[i + 1];
      const minSegLat = Math.min(p1[0], p2[0]);
      const maxSegLat = Math.max(p1[0], p2[0]);
      const minSegLng = Math.min(p1[1], p2[1]);
      const maxSegLng = Math.max(p1[1], p2[1]);
      if (
        maxSegLat >= latMin - margin &&
        minSegLat <= latMax + margin &&
        maxSegLng >= lngMin - margin &&
        minSegLng <= lngMax + margin
      ) {
        activeReservoirSegments.push([p1[0], p1[1], p2[0], p2[1], i]);
      }
    }

    const n = Math.pow(2, coords.z);
    const tileLngMin = (coords.x / n) * 360 - 180;
    const tileLngMax = ((coords.x + 1) / n) * 360 - 180;
    const lngStep = (tileLngMax - tileLngMin) / size;

    const rowLats = new Float64Array(size);
    for (let py = 0; py < size; py++) {
      const ty = coords.y + py / size;
      const latRad = Math.atan(Math.sinh(Math.PI * (1 - 2 * (ty / n))));
      rowLats[py] = (latRad * 180) / Math.PI;
    }

    tileData.tileGeometry = {
      rowLats,
      tileLngMin,
      lngStep,
      activeReservoirSegments,
      activeYeniseySegments
    };
    return tileData.tileGeometry;
  },

  _drawTileFastPreview: function(tileKey: string) {
    if (!this._activeTiles) return;
    const tileData = this._activeTiles.get(tileKey);
    if (!tileData) return;
    const ctx = tileData.canvas.getContext('2d');
    if (!ctx) return;
    const size = 256;
    const baseAlpha = 205;
    try {
      if (!this._ensureMask(tileData, ctx, size)) {
        ctx.clearRect(0, 0, 256, 256);
        return;
      }
      const outputImgData = ctx.createImageData(size, size);
      const outData = outputImgData.data;
      const mask = tileData.mask as Uint8Array;
      for (let i = 0; i < size * size; i++) {
        const idx = i * 4;
        if (!mask[i]) continue;
        outData[idx] = 37;
        outData[idx + 1] = 99;
        outData[idx + 2] = 235;
        outData[idx + 3] = baseAlpha;
      }
      ctx.clearRect(0, 0, 256, 256);
      ctx.putImageData(outputImgData, 0, 0);
      tileData.renderQuality = 'preview';
      const tileCanvasCacheRef = this.options.tileCanvasCacheRef;
      if (tileCanvasCacheRef && tileCanvasCacheRef.current) {
        tileCanvasCacheRef.current.set(tileKey, tileData.canvas);
      }
    } catch (_err) {
      ctx.clearRect(0, 0, 256, 256);
    }
  },

  _getTilePriority: function(tileData: any): number {
    const mapRef = this.options.mapRef;
    const map: L.Map | null = mapRef ? mapRef.current : null;
    if (!map) return 0;
    const center = map.getCenter();
    const z = tileData.coords.z;
    const n = Math.pow(2, z);
    const centerX = ((center.lng + 180) / 360) * n;
    const latRad = (center.lat * Math.PI) / 180;
    const centerY = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
    return Math.abs(centerX - tileData.coords.x) + Math.abs(centerY - tileData.coords.y);
  },

  _processDrawQueue: function() {
    this._drawRaf = null;
    if (!this._activeTiles || !this._drawQueue || this._drawQueue.size === 0) {
      return;
    }

    const queueEntries = Array.from(this._drawQueue.entries());
    queueEntries.sort((a: any, b: any) => a[1].priority - b[1].priority);

    const batchSize = 3;
    for (let i = 0; i < Math.min(batchSize, queueEntries.length); i++) {
      const entry = queueEntries[i] as any;
      const tileKey = entry[0] as string;
      const meta = entry[1] as any;
      this._drawQueue.delete(tileKey);
      const tileData = this._activeTiles.get(tileKey);
      if (!tileData) continue;
      if (!meta.forceFull && tileData.renderQuality === 'full' && !tileData.needsDemRedraw) {
        continue;
      }
      if (this._isMapInteracting()) {
        this._drawTileFastPreview(tileKey);
      } else {
        this._drawTileInPlace(tileKey);
      }
    }

    if (this._drawQueue.size > 0) {
      this._drawRaf = window.requestAnimationFrame(() => this._processDrawQueue());
    }
  },

  _enqueueTileDraw: function(tileKey: string, forceFull = false, highPriority = false) {
    if (!this._activeTiles) return;
    const tileData = this._activeTiles.get(tileKey);
    if (!tileData) return;
    if (!this._drawQueue) {
      this._drawQueue = new Map();
    }
    if (!forceFull && tileData.renderQuality === 'full' && !tileData.needsDemRedraw) {
      return;
    }
    const existing = this._drawQueue.get(tileKey);
    const priority = highPriority ? -1 : this._getTilePriority(tileData);
    this._drawQueue.set(tileKey, {
      forceFull: forceFull || Boolean(existing && existing.forceFull),
      priority: existing ? Math.min(existing.priority, priority) : priority
    });
    if (this._drawRaf === null || this._drawRaf === undefined) {
      this._drawRaf = window.requestAnimationFrame(() => this._processDrawQueue());
    }
  },

  enqueueTileByCoords: function(coords: { z: number; x: number; y: number }) {
    if (!this._activeTiles) return;
    const tileKey = `${coords.x}:${coords.y}:${coords.z}`;
    const tileData = this._activeTiles.get(tileKey);
    if (!tileData) return;
    tileData.needsDemRedraw = true;
    this._enqueueTileDraw(tileKey, true, false);
  },

  cancelDrawQueue: function() {
    if (this._drawRaf !== null && this._drawRaf !== undefined) {
      window.cancelAnimationFrame(this._drawRaf);
      this._drawRaf = null;
    }
    if (this._drawQueue) {
      this._drawQueue.clear();
    }
  },

  _drawTileInPlace: function(tileKey: string) {
    if (!this._activeTiles) return;
    const tileData = this._activeTiles.get(tileKey);
    if (!tileData) return;
    if (this._isMapInteracting()) {
      this._drawTileFastPreview(tileKey);
      return;
    }

    const { canvas, coords } = tileData;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const size = 256;

    try {
      if (!this._ensureMask(tileData, ctx, size)) {
        ctx.clearRect(0, 0, 256, 256);
        return;
      }
      const mask = tileData.mask as Uint8Array;

      const levelsByBodyRef = this.options.levelsByBodyRef;
      const levelsByBody = levelsByBodyRef ? levelsByBodyRef.current : DEFAULT_LEVELS_BY_BODY;
      const normalizedLevels = normalizeLevelsByBody(levelsByBody);

      const demTileStoreRef = this.options.demTileStoreRef;
      const demStore: DemTileStore | undefined = demTileStoreRef ? demTileStoreRef.current : undefined;
      const demTileData = demStore ? demStore.getLoadedTile(coords.z, coords.x, coords.y) : null;

      if (!demTileData && demStore && !tileData.demPending) {
        tileData.demPending = true;
        demStore.ensureTile(coords.z, coords.x, coords.y)
          .then((loaded) => {
            tileData.demPending = false;
            if (!loaded) return;
            if (this._activeTiles && this._activeTiles.has(tileKey)) {
              const currentTile = this._activeTiles.get(tileKey);
              if (!currentTile) return;
              currentTile.needsDemRedraw = true;
              this._enqueueTileDraw(tileKey, true, false);
            }
          })
          .catch(() => {
            tileData.demPending = false;
          });
      }

      const tileGeometry = this._ensureTileGeometry(tileData, size);
      const rowLats = tileGeometry.rowLats as Float64Array;
      const tileLngMin = tileGeometry.tileLngMin as number;
      const lngStep = tileGeometry.lngStep as number;
      const activeReservoirSegments = tileGeometry.activeReservoirSegments as [number, number, number, number, number][];
      const activeYeniseySegments = tileGeometry.activeYeniseySegments as [number, number, number, number, number][];

      const outputImgData = ctx.createImageData(size, size);
      const outData = outputImgData.data;
      const baseAlpha = 205;
      const floodAlpha = 140;
      const shouldRenderDepth = coords.z >= MIN_DEPTH_RENDER_ZOOM;

      const floodedMask = new Uint8Array(size * size);
      const queue = new Int32Array(size * size);
      let qHead = 0;
      let qTail = 0;

      const floodDepthCache = new Float32Array(size * size);
      floodDepthCache.fill(Number.NaN);
      const floodThresholdCache = new Float32Array(size * size);
      floodThresholdCache.fill(Number.NaN);
      const channelDepthCache = new Float32Array(size * size);
      channelDepthCache.fill(Number.NaN);

      const ensurePixelValues = (pixelIndex: number) => {
        if (!Number.isNaN(floodDepthCache[pixelIndex]) && !Number.isNaN(floodThresholdCache[pixelIndex])) {
          return;
        }
        const px = pixelIndex % size;
        const py = Math.floor(pixelIndex / size);
        const lat = rowLats[py];
        const lng = tileLngMin + px * lngStep;
        const fastTerrain = getStaticLandElevationFast(
          lat,
          lng,
          activeReservoirSegments,
          activeYeniseySegments,
          levelsByBody
        );
        const floodContext = resolveSurfaceContext(
          lat,
          lng,
          normalizedLevels,
          fastTerrain.rivResult,
          fastTerrain.resResult
        );
        const waterSurface = floodContext.floodSurfaceElevation;
        if (!Number.isFinite(waterSurface)) {
          floodDepthCache[pixelIndex] = Number.NEGATIVE_INFINITY;
          floodThresholdCache[pixelIndex] = Number.POSITIVE_INFINITY;
          channelDepthCache[pixelIndex] = 0;
          return;
        }
        let groundElevation = fastTerrain.groundElevation;
        if (demTileData) {
          const demElevation = demTileData[pixelIndex];
          if (Number.isFinite(demElevation)) {
            groundElevation = Math.round(demElevation);
          }
        }
        floodDepthCache[pixelIndex] = waterSurface - groundElevation;
        floodThresholdCache[pixelIndex] = getFloodDepthThreshold(floodContext);
        channelDepthCache[pixelIndex] = Math.max(0, getLocalChannelDepth(floodContext));
      };

      const getFloodDepthForPixel = (pixelIndex: number): number => {
        ensurePixelValues(pixelIndex);
        return floodDepthCache[pixelIndex];
      };

      const getChannelDepthForPixel = (pixelIndex: number): number => {
        ensurePixelValues(pixelIndex);
        return channelDepthCache[pixelIndex];
      };

      const depthPaletteRef = this.options.depthPaletteRef;
      const activePalette: DepthPaletteId =
        depthPaletteRef && depthPaletteRef.current ? depthPaletteRef.current : 'classic';
      const getWaterColorByDepth = (depth: number): [number, number, number] => {
        return getDepthColor(depth, activePalette, shouldRenderDepth);
      };

      const pixelFloodPass = (pixelIndex: number): boolean => {
        const floodDepth = getFloodDepthForPixel(pixelIndex);
        if (!Number.isFinite(floodDepth)) {
          return false;
        }
        return floodDepth > floodThresholdCache[pixelIndex];
      };

      for (let i = 0; i < size * size; i++) {
        if (mask[i]) {
          floodedMask[i] = 1;
          queue[qTail++] = i;
        }
      }

      while (qHead < qTail) {
        const current = queue[qHead++];
        const x = current % size;
        const y = Math.floor(current / size);

        if (x > 0) {
          const left = current - 1;
          if (!floodedMask[left] && pixelFloodPass(left)) {
            floodedMask[left] = 1;
            queue[qTail++] = left;
          }
        }
        if (x < size - 1) {
          const right = current + 1;
          if (!floodedMask[right] && pixelFloodPass(right)) {
            floodedMask[right] = 1;
            queue[qTail++] = right;
          }
        }
        if (y > 0) {
          const up = current - size;
          if (!floodedMask[up] && pixelFloodPass(up)) {
            floodedMask[up] = 1;
            queue[qTail++] = up;
          }
        }
        if (y < size - 1) {
          const down = current + size;
          if (!floodedMask[down] && pixelFloodPass(down)) {
            floodedMask[down] = 1;
            queue[qTail++] = down;
          }
        }
      }

      for (let i = 0; i < size * size; i++) {
        const idx = i * 4;
        if (!floodedMask[i]) {
          outData[idx + 3] = 0;
          continue;
        }
        let depthForColor: number;
        if (mask[i]) {
          const channelDepth = getChannelDepthForPixel(i);
          const floodDepth = getFloodDepthForPixel(i);
          const safeFloodDepth = Number.isFinite(floodDepth) ? Math.max(0, floodDepth) : 0;
          depthForColor = channelDepth * 0.75 + safeFloodDepth * 0.25;
        } else {
          depthForColor = getFloodDepthForPixel(i);
        }
        const color = getWaterColorByDepth(depthForColor);
        outData[idx] = color[0];
        outData[idx + 1] = color[1];
        outData[idx + 2] = color[2];
        outData[idx + 3] = mask[i] ? baseAlpha : floodAlpha;
      }

      ctx.clearRect(0, 0, 256, 256);
      ctx.putImageData(outputImgData, 0, 0);
      tileData.renderQuality = 'full';
      tileData.needsDemRedraw = false;
      const tileCanvasCacheRef = this.options.tileCanvasCacheRef;
      if (tileCanvasCacheRef && tileCanvasCacheRef.current) {
        tileCanvasCacheRef.current.set(tileKey, canvas);
      }
      if (typeof this.options.onTileRendered === 'function') {
        this.options.onTileRendered(tileData.coords, tileKey, tileData.renderQuality);
      }
    } catch (_err) {
      ctx.clearRect(0, 0, 256, 256);
    }
  },

  redrawInPlace: function(forceFull = false) {
    if (!this._activeTiles) return;
    this._activeTiles.forEach((tileData: any, tileKey: string) => {
      if (forceFull) {
        tileData.renderQuality = 'preview';
      }
      if (this._isMapInteracting()) {
        this._drawTileFastPreview(tileKey);
      } else {
        this._enqueueTileDraw(tileKey, forceFull, true);
      }
    });
  },

  removeTile: function(coords: L.Coords) {
    if (!this._activeTiles) return;
    const tileKey = `${coords.x}:${coords.y}:${coords.z}`;
    this._activeTiles.delete(tileKey);
    if (this._drawQueue) {
      this._drawQueue.delete(tileKey);
    }

    const tileCanvasCacheRef = this.options.tileCanvasCacheRef;
    if (tileCanvasCacheRef && tileCanvasCacheRef.current) {
      tileCanvasCacheRef.current.delete(tileKey);
    }
    if (typeof this.options.onTileRemoved === 'function') {
      this.options.onTileRemoved(coords, tileKey);
    }
  }
});

// continuous physical width model for the reservoir
function getInterpolatedReservoirWidth(progress: number, currentWaterLevel: number): number {
  let baseWidth = 0.04;
  if (progress <= 0.3) {
    baseWidth = 0.02 + progress * 0.05; // 0.02 -> 0.035
  } else if (progress <= 0.8) {
    const t = (progress - 0.3) / 0.5;
    baseWidth = 0.035 + t * 0.025; // 0.035 -> 0.06
  } else {
    const t = (progress - 0.8) / 0.2;
    baseWidth = 0.06 + t * 0.02; // 0.06 -> 0.08 near GES
  }
  const levelChange = (currentWaterLevel - 120) / 150;
  return baseWidth + levelChange * 0.008;
}

// continuous physical depth model for the reservoir
function getInterpolatedReservoirDepth(progress: number): number {
  // Upper reservoir (Abakan / Shushenskoye end) is shallower: 5 - 30m
  // Middle reservoir (Daurskoye) is 30 - 60m
  // Lower reservoir (near the GES Dam) is 60 - 105m
  if (progress <= 0.3) {
    const t = progress / 0.3;
    return 5.0 + t * 25.0; // 5m -> 30m
  } else if (progress <= 0.7) {
    const t = (progress - 0.3) / 0.4;
    return 30.0 + t * 30.0; // 30m -> 60m
  } else {
    const t = (progress - 0.7) / 0.3;
    return 60.0 + t * 45.0; // 60m -> 105m
  }
}

// continuous physical width model for the Yenisey riverbed (in degrees)
function getInterpolatedRiverWidth(progress: number): number {
  if (progress <= 0.03) {
    // GES to Divnogorsk
    return 0.004 + (progress / 0.03) * 0.001;
  } else if (progress <= 0.12) {
    // Divnogorsk to Krasnoyarsk city
    const t = (progress - 0.03) / 0.09;
    return 0.005 + t * 0.007; // 0.005 -> 0.012
  } else if (progress <= 0.35) {
    // Krasnoyarsk to mid stream
    const t = (progress - 0.12) / 0.23;
    return 0.012 + t * 0.004; // 0.012 -> 0.016
  } else if (progress <= 0.65) {
    // Mid stream to below Angara confluence (Strelka)
    const t = (progress - 0.35) / 0.30;
    return 0.016 + t * 0.019; // 0.016 -> 0.035
  } else {
    // Strelka to Yeniseysk
    const t = (progress - 0.65) / 0.35;
    return 0.035 - t * 0.007; // 0.035 -> 0.028
  }
}

// continuous physical depth model for the Yenisey riverbed (authentic navigation data)
function getInterpolatedRiverDepth(progress: number): number {
  // Progress along Yenisey (0 = Krasnoyarsk GES tailwater, 1 = Yeniseysk)
  if (progress <= 0.05) {
    // Divnogorsk / GES Tailwater: very deep rocky channel
    const t = progress / 0.05;
    return 12.0 - t * 3.5; // 12.0m -> 8.5m
  } else if (progress <= 0.15) {
    // Krasnoyarsk City limits: dredged fairway
    const t = (progress - 0.05) / 0.10;
    return 8.5 - t * 2.5; // 8.5m -> 6.0m
  } else if (progress <= 0.35) {
    // Krasnoyarsk to near Kazachinskoye
    const t = (progress - 0.15) / 0.20;
    return 6.0 + t * 3.0; // 6.0m -> 9.0m
  } else if (progress <= 0.41) {
    // Kazachinsky Porog area (critical rocky section)
    const t = (progress - 0.35) / 0.06;
    const isPorogCenter = Math.abs(progress - 0.38) < 0.015;
    if (isPorogCenter) {
      return 3.5; // Rocky sill minimum depth in the channel
    }
    return 9.0 - t * 4.0; // 9.0m down towards 5.0m
  } else if (progress <= 0.60) {
    // Below Porog to Angara confluence (Strelka)
    const t = (progress - 0.41) / 0.19;
    return 7.0 + t * 5.0; // 7.0m -> 12.0m
  } else {
    // Lower Yenisey after Angara confluence: massive deep water river
    const t = (progress - 0.60) / 0.40;
    return 12.0 + t * 10.0; // 12.0m -> 22.0m
  }
}

// continuous human segment labeling
function getRiverSegmentName(progress: number): string {
  if (progress <= 0.03) return 'Енисей (Приплотинный участок)';
  if (progress <= 0.06) return 'Река Енисей (Район Дивногорска)';
  if (progress <= 0.12) return 'Река Енисей (Черта города Красноярск)';
  if (progress <= 0.40) return 'Река Енисей (Среднее течение)';
  if (progress <= 0.65) return 'Река Енисей (Район устья р. Ангара)';
  return 'Река Енисей (Нижнее течение, у Енисейска)';
}

// Mathematical 2D point-to-line segment distance helper
function getDistanceToSegment(p: [number, number], a: [number, number], b: [number, number]) {
  const x = p[1]; // longitude
  const y = p[0]; // latitude
  const x1 = a[1];
  const y1 = a[0];
  const x2 = b[1];
  const y2 = b[0];

  const A = x - x1;
  const B = y - y1;
  const C = x2 - x1;
  const D = y2 - y1;

  const dot = A * C + B * D;
  const lenSq = C * C + D * D;
  let param = -1;
  if (lenSq !== 0) {
    param = dot / lenSq;
  }

  let xx, yy;

  if (param < 0) {
    xx = x1;
    yy = y1;
  } else if (param > 1) {
    xx = x2;
    yy = y2;
  } else {
    xx = x1 + param * C;
    yy = y1 + param * D;
  }

  const dx = x - xx;
  const dy = y - yy;
  return {
    distance: Math.sqrt(dx * dx + dy * dy),
    closestPoint: [yy, xx] as [number, number],
    t: Math.max(0, Math.min(1, param))
  };
}

// Solves closest point and distance across a multi-segment line course
function getClosestSegmentDistance(lat: number, lng: number, course: [number, number][]) {
  let minSegDist = Infinity;
  let closestSegmentIndex = 0;
  let closestPointOnLine: [number, number] = course[0];
  let interpolationT = 0;

  for (let i = 0; i < course.length - 1; i++) {
    const a = course[i];
    const b = course[i + 1];
    const res = getDistanceToSegment([lat, lng], a, b);
    if (res.distance < minSegDist) {
      minSegDist = res.distance;
      closestSegmentIndex = i;
      closestPointOnLine = res.closestPoint;
      interpolationT = res.t;
    }
  }

  return {
    distance: minSegDist,
    segmentIndex: closestSegmentIndex,
    closestPoint: closestPointOnLine,
    t: interpolationT
  };
}

function resolveSurfaceContext(
  lat: number,
  lng: number,
  levelsByBody: WaterLevelsByBody,
  rivResultInput?: SegmentDistanceResult,
  resResultInput?: SegmentDistanceResult
): SurfaceContext {
  const rivResult = rivResultInput ?? getClosestSegmentDistance(lat, lng, SMOOTH_YENISEY_COURSE);
  const resResult = resResultInput ?? getClosestSegmentDistance(lat, lng, SMOOTH_RESERVOIR_COURSE);

  const riverProgress = rivResult.distance < 999
    ? getSegmentProgressFromLength(rivResult.segmentIndex, rivResult.t, YENISEY_CUMULATIVE_LENGTHS)
    : 0;
  const riverLevelChange = (levelsByBody.river - NORMAL_GAUGE_LEVEL) / 100;
  const riverWaterSurface = getRiverWaterSurfaceElevation(riverProgress, levelsByBody.river);
  const riverWidth = getInterpolatedRiverWidth(riverProgress) + Math.max(0, riverLevelChange) * (riverProgress < 0.12 ? 0.0018 : 0.0035);
  const riverShoreDistance = Math.max(0, rivResult.distance - riverWidth);

  const resProgress = getSegmentProgressFromLength(resResult.segmentIndex, resResult.t, RESERVOIR_CUMULATIVE_LENGTHS);
  const reservoirLevelChange = (levelsByBody.reservoir - NORMAL_GAUGE_LEVEL) / 150;
  const reservoirWaterSurface = 243.0 + reservoirLevelChange;
  const reservoirWidth = getInterpolatedReservoirWidth(resProgress, levelsByBody.reservoir);
  const reservoirShoreDistance = Math.max(0, resResult.distance - reservoirWidth);

  const lake = getDistanceToNamedLake(lat, lng);
  const lakeDistance = lake ? lake.distance : Infinity;

  let waterBodyId: WaterBodyId = 'river';
  let waterSurfaceElevation = riverWaterSurface;
  let shorelineDistance = riverShoreDistance;
  let influenceLimit = FLOOD_INFLUENCE_LIMIT_DEGREES;

  if (lat < 55.94 && reservoirShoreDistance < shorelineDistance) {
    shorelineDistance = reservoirShoreDistance;
    waterBodyId = 'reservoir';
    waterSurfaceElevation = reservoirWaterSurface;
    influenceLimit = RESERVOIR_INFLUENCE_LIMIT_DEGREES;
  }

  if (lake && lakeDistance < shorelineDistance) {
    waterBodyId = lake.id;
    shorelineDistance = lakeDistance;
    waterSurfaceElevation = LAKE_BASE_SURFACE[lake.id] + getLakeLevelChange(levelsByBody, lake.id);
    influenceLimit = LAKE_INFLUENCE_LIMIT_DEGREES;
  }

  const attenuation = Math.max(0, shorelineDistance) * FLOOD_SURFACE_ATTENUATION_PER_DEGREE;
  const floodSurfaceElevation = shorelineDistance > influenceLimit
    ? Number.NEGATIVE_INFINITY
    : waterSurfaceElevation - attenuation;

  return {
    waterBodyId,
    waterSurfaceElevation,
    floodSurfaceElevation,
    shorelineDistance,
    riverProgress,
    reservoirProgress: resProgress,
    riverLevelChange,
    reservoirLevelChange,
    rivResult,
    resResult
  };
}

function getLocalChannelDepth(context: SurfaceContext): number {
  switch (context.waterBodyId) {
    case 'reservoir':
      return Math.max(0.5, getInterpolatedReservoirDepth(context.reservoirProgress) + context.reservoirLevelChange);
    case 'lakeBele':
      return 48;
    case 'lakeShira':
      return 22;
    case 'lakeTagar':
      return 3.5;
    case 'river':
    default:
      return Math.max(0.5, getInterpolatedRiverDepth(context.riverProgress) + context.riverLevelChange);
  }
}

function getFloodedBankDepthCap(context: SurfaceContext): number {
  const channelDepth = getLocalChannelDepth(context);
  if (context.waterBodyId === 'river') {
    const bankEdgeDepth = Math.max(0.6, channelDepth * 0.33);
    const riseCompensation = Math.max(0, context.riverLevelChange) * 1.4;
    return Math.min(channelDepth * 0.9, bankEdgeDepth + riseCompensation);
  }
  if (context.waterBodyId === 'reservoir') {
    return Math.max(0.6, channelDepth * 0.45);
  }
  return Math.max(0.3, channelDepth * 0.55);
}

function getFloodDepthThreshold(context: SurfaceContext): number {
  switch (context.waterBodyId) {
    case 'river': {
      const rise = context.riverLevelChange;
      if (rise <= 0) return 1.15;
      return Math.max(0.25, 1.15 - rise * 0.65);
    }
    case 'reservoir': {
      const rise = context.reservoirLevelChange;
      if (rise <= 0) return 0.9;
      return Math.max(0.2, 0.9 - rise * 0.6);
    }
    default:
      return 0.35;
  }
}

function clampDepthForBody(rawDepth: number, context: SurfaceContext, zoneType: 'river' | 'flooded_bank'): number {
  if (!Number.isFinite(rawDepth) || rawDepth <= 0) {
    return 0;
  }

  switch (context.waterBodyId) {
    case 'reservoir': {
      const minDepth = zoneType === 'river' ? 0.5 : 0;
      const maxDepth = zoneType === 'river' ? 105 : 110;
      return Math.max(minDepth, Math.min(maxDepth, rawDepth));
    }
    case 'lakeBele':
      return Math.max(zoneType === 'river' ? 0.5 : 0, Math.min(48, rawDepth));
    case 'lakeShira':
      return Math.max(zoneType === 'river' ? 0.5 : 0, Math.min(22, rawDepth));
    case 'lakeTagar':
      return Math.max(zoneType === 'river' ? 0.3 : 0, Math.min(6, rawDepth));
    case 'river':
    default: {
      const channelDepth = getLocalChannelDepth(context);
      const maxDepth = zoneType === 'river'
        ? Math.max(6, channelDepth + 6)
        : Math.max(1.5, Math.min(channelDepth, getFloodedBankDepthCap(context)));
      const minDepth = zoneType === 'river' ? 0.5 : 0;
      return Math.max(minDepth, Math.min(maxDepth, rawDepth));
    }
  }
}

// Determines if point matches any water body (reservoir, river, lakes) and computes detailed GIS attributes
function getWaterBodyAttributes(lat: number, lng: number, levelsByBody: WaterLevelsByBody) {
  const levels = normalizeLevelsByBody(levelsByBody);
  const context = resolveSurfaceContext(lat, lng, levels);
  const levelFactorRiver = Math.max(0, (levels.river - NORMAL_GAUGE_LEVEL) / 100);

  const beleExpansion = 1.0 + Math.max(0, (levels.lakeBele - NORMAL_GAUGE_LEVEL) / 100) * 0.05;
  const dLatBeleW = (lat - 54.66) / (0.024 * beleExpansion);
  const dLngBeleW = (lng - 90.10) / (0.045 * beleExpansion);
  const distBeleWSq = dLatBeleW * dLatBeleW + dLngBeleW * dLngBeleW;
  const dLatBeleE = (lat - 54.63) / (0.022 * beleExpansion);
  const dLngBeleE = (lng - 90.22) / (0.055 * beleExpansion);
  const distBeleESq = dLatBeleE * dLatBeleE + dLngBeleE * dLngBeleE;

  if (distBeleWSq <= 1.0 || distBeleESq <= 1.0) {
    const ratio = distBeleWSq <= 1.0 ? 1.0 - Math.sqrt(distBeleWSq) : 1.0 - Math.sqrt(distBeleESq);
    const rawDepth = ratio * 48 + getLakeLevelChange(levels, 'lakeBele');
    const depth = clampDepthForBody(rawDepth, { ...context, waterBodyId: 'lakeBele' }, 'river');
    return {
      isWater: true,
      zoneType: 'river' as const,
      zoneName: distBeleWSq <= 1.0 ? 'Озеро Белё (Западный плес)' : 'Озеро Белё (Восточный плес)',
      waterSurfaceElevation: LAKE_BASE_SURFACE.lakeBele + getLakeLevelChange(levels, 'lakeBele'),
      depth,
      elevation: LAKE_BASE_SURFACE.lakeBele + getLakeLevelChange(levels, 'lakeBele') - depth
    };
  }

  const shiraExpansion = 1.0 + Math.max(0, (levels.lakeShira - NORMAL_GAUGE_LEVEL) / 100) * 0.05;
  const dLatShira = (lat - 54.49) / (0.026 * shiraExpansion);
  const dLngShira = (lng - 90.21) / (0.048 * shiraExpansion);
  const distShiraSq = dLatShira * dLatShira + dLngShira * dLngShira;
  if (distShiraSq <= 1.0) {
    const ratio = 1.0 - Math.sqrt(distShiraSq);
    const rawDepth = ratio * 22 + getLakeLevelChange(levels, 'lakeShira');
    const depth = clampDepthForBody(rawDepth, { ...context, waterBodyId: 'lakeShira' }, 'river');
    return {
      isWater: true,
      zoneType: 'river' as const,
      zoneName: 'Озеро Шира (Курортная зона)',
      waterSurfaceElevation: LAKE_BASE_SURFACE.lakeShira + getLakeLevelChange(levels, 'lakeShira'),
      depth,
      elevation: LAKE_BASE_SURFACE.lakeShira + getLakeLevelChange(levels, 'lakeShira') - depth
    };
  }

  const tagarExpansion = 1.0 + Math.max(0, (levels.lakeTagar - NORMAL_GAUGE_LEVEL) / 100) * 0.05;
  const dLatTagar = (lat - 53.59) / (0.008 * tagarExpansion);
  const dLngTagar = (lng - 92.25) / (0.015 * tagarExpansion);
  const distTagarSq = dLatTagar * dLatTagar + dLngTagar * dLngTagar;
  if (distTagarSq <= 1.0) {
    const ratio = 1.0 - Math.sqrt(distTagarSq);
    const rawDepth = ratio * 3.5 + getLakeLevelChange(levels, 'lakeTagar');
    const depth = clampDepthForBody(rawDepth, { ...context, waterBodyId: 'lakeTagar' }, 'river');
    return {
      isWater: true,
      zoneType: 'river' as const,
      zoneName: 'Озеро Тагарское (Лечебное)',
      waterSurfaceElevation: LAKE_BASE_SURFACE.lakeTagar + getLakeLevelChange(levels, 'lakeTagar'),
      depth,
      elevation: LAKE_BASE_SURFACE.lakeTagar + getLakeLevelChange(levels, 'lakeTagar') - depth
    };
  }

  const resResult = context.resResult;
  const resProgress = context.reservoirProgress;
  const reservoirWidth = getInterpolatedReservoirWidth(resProgress, levels.reservoir);
  if (resResult.distance < reservoirWidth && context.waterBodyId === 'reservoir') {
    const ratio = (reservoirWidth - resResult.distance) / Math.max(reservoirWidth, 0.000001);
    const maxDepth = getInterpolatedReservoirDepth(resProgress);
    const rawDepth = ratio * maxDepth + (levels.reservoir - NORMAL_GAUGE_LEVEL) / 150;
    const depth = clampDepthForBody(rawDepth, context, 'river');
    return {
      isWater: true,
      zoneType: 'river' as const,
      zoneName: 'Красноярское водохранилище (Красноярское море)',
      waterSurfaceElevation: context.waterSurfaceElevation,
      depth,
      elevation: context.waterSurfaceElevation - depth
    };
  }

  const rivResult = context.rivResult;
  const progress = context.riverProgress;
  const baseRivWidth = getInterpolatedRiverWidth(progress);
  const riverLevelChange = (levels.river - NORMAL_GAUGE_LEVEL) / 100;
  const currentRivWidth = baseRivWidth + Math.max(0, riverLevelChange) * (progress < 0.12 ? 0.0018 : 0.0035);

  if (rivResult.distance < currentRivWidth && context.waterBodyId === 'river') {
    const ratio = (currentRivWidth - rivResult.distance) / Math.max(currentRivWidth, 0.000001);
    const shapeProfile = Math.pow(ratio, 0.35);
    const maxRivDepth = getInterpolatedRiverDepth(progress);
    let depth = clampDepthForBody(shapeProfile * maxRivDepth + riverLevelChange, context, 'river');

    let isOnShoal = false;
    let activeShoalName = '';
    const shoals = [
      { name: 'Ладейская мель', coords: [56.041, 92.975] },
      { name: 'Посадская отмель', coords: [56.005, 92.852] },
      { name: 'Казачинский порог', coords: [57.485, 93.006] },
      { name: 'Прутовский перекат', coords: [58.619, 92.170] },
      { name: 'Барабановский перекат', coords: [56.324, 93.642] },
      { name: 'Коркинский перекат', coords: [56.122, 93.312] }
    ];

    for (const s of shoals) {
      const dLat = lat - s.coords[0];
      const dLng = lng - s.coords[1];
      if (Math.sqrt(dLat * dLat + dLng * dLng) < 0.015) {
        isOnShoal = true;
        activeShoalName = s.name;
        break;
      }
    }

    if (isOnShoal && levels.river < NORMAL_GAUGE_LEVEL) {
      depth = Math.max(0, depth - 4.0);
      if (depth <= 0) {
        return {
          isWater: true,
          zoneType: 'shoal' as const,
          zoneName: `Обнажившаяся коса (${activeShoalName})`,
          waterSurfaceElevation: context.waterSurfaceElevation,
          depth: 0,
          elevation: context.waterSurfaceElevation
        };
      }
      return {
        isWater: true,
        zoneType: 'shoal' as const,
        zoneName: `Опасное мелководье (${activeShoalName})`,
        waterSurfaceElevation: context.waterSurfaceElevation,
        depth,
        elevation: context.waterSurfaceElevation - depth
      };
    }

    return {
      isWater: true,
      zoneType: 'river' as const,
      zoneName: getRiverSegmentName(progress),
      waterSurfaceElevation: context.waterSurfaceElevation,
      depth,
      elevation: context.waterSurfaceElevation - depth
    };
  }

  const floodplainWidth = currentRivWidth * (3.0 + levelFactorRiver * 0.15);
  if (rivResult.distance < floodplainWidth && context.waterBodyId === 'river') {
    const ratio = (rivResult.distance - currentRivWidth) / Math.max(floodplainWidth - currentRivWidth, 0.000001);
    const baseRiverElevation = getCalibratedRiverBaseElevation(progress);
    const landElevation = baseRiverElevation + 0.6 + ratio * 5.2 + riverLevelChange * 0.2;
    const rawDepth = context.floodSurfaceElevation - landElevation;

    if (rawDepth > getFloodDepthThreshold(context)) {
      const monotonicCap = Math.max(0.3, getFloodedBankDepthCap(context));
      const depth = Math.min(clampDepthForBody(rawDepth, context, 'flooded_bank'), monotonicCap);
      return {
        isWater: true,
        zoneType: 'flooded_bank' as const,
        zoneName: 'Затопленное побережье (Пойма)',
        waterSurfaceElevation: context.waterSurfaceElevation,
        depth,
        elevation: landElevation
      };
    }

    return {
      isWater: false,
      zoneType: 'floodplain' as const,
      zoneName: 'Речная пойма (Низменность)',
      waterSurfaceElevation: 0,
      depth: 0,
      elevation: landElevation
    };
  }

  return null;
}

// Elevation and depth calculation model for each coordinate
// Static physical land elevation ONLY (as if there is no riverbed)
function getStaticLandElevation(lat: number, lng: number, levelsByBody: WaterLevelsByBody): number {
  const normalizedLevels = normalizeLevelsByBody(levelsByBody);
  // 1. Distance to the reservoir at level 120
  const resResult = getClosestSegmentDistance(lat, lng, SMOOTH_RESERVOIR_COURSE);
  const resProgress = getSegmentProgressFromLength(resResult.segmentIndex, resResult.t, RESERVOIR_CUMULATIVE_LENGTHS);
  const reservoirWidth = getInterpolatedReservoirWidth(resProgress, normalizedLevels.reservoir);
  const reservoirWaterSurface = 243.0 + (normalizedLevels.reservoir - NORMAL_GAUGE_LEVEL) / 150;
  const resDistFromShore = Math.max(0, resResult.distance - reservoirWidth);

  // 2. Distance to the river at level 120
  const rivResult = getClosestSegmentDistance(lat, lng, SMOOTH_YENISEY_COURSE);
  const progress = getSegmentProgressFromLength(rivResult.segmentIndex, rivResult.t, YENISEY_CUMULATIVE_LENGTHS);
  const baseRivWidth = getInterpolatedRiverWidth(progress);
  const riverWaterSurface = getRiverWaterSurfaceElevation(progress, normalizedLevels.river);
  const rivDistFromShore = Math.max(0, rivResult.distance - baseRivWidth);

  // Determine closest main water body (river vs reservoir) at base level
  let minDistFromShore = rivDistFromShore;
  let shoreWaterSurface = riverWaterSurface;

  if (resDistFromShore < rivDistFromShore && lat < 55.94) {
    minDistFromShore = resDistFromShore;
    shoreWaterSurface = reservoirWaterSurface;
  }

  // 3. Distance to region-specific lakes (Bele, Shira, Tagarskoye) at base level (levelFactor = 0)
  let nearLake = false;
  let lakeSurface = 140;
  let lakeDist = 999;

  // Lake Tagarskoye
  const dLatT = lat - 53.59;
  const dLngT = lng - 92.25;
  const distT = Math.sqrt(dLatT * dLatT + dLngT * dLngT);
  if (distT < 0.08) {
    nearLake = true;
    lakeSurface = LAKE_BASE_SURFACE.lakeTagar + getLakeLevelChange(normalizedLevels, 'lakeTagar');
    lakeDist = Math.max(0, distT - 0.012);
  }

  // Lake Shira
  const dLatS = lat - 54.49;
  const dLngS = lng - 90.21;
  const distS = Math.sqrt(dLatS * dLatS + dLngS * dLngS);
  if (distS < 0.12) {
    nearLake = true;
    lakeSurface = LAKE_BASE_SURFACE.lakeShira + getLakeLevelChange(normalizedLevels, 'lakeShira');
    lakeDist = Math.max(0, distS - 0.02);
  }

  // Lake Bele
  const dLatB1 = lat - 54.66;
  const dLngB1 = lng - 90.10;
  const distB1 = Math.sqrt(dLatB1 * dLatB1 + dLngB1 * dLngB1);
  const dLatB2 = lat - 54.63;
  const dLngB2 = lng - 90.22;
  const distB2 = Math.sqrt(dLatB2 * dLatB2 + dLngB2 * dLngB2);
  const distB = Math.min(distB1, distB2);
  if (distB < 0.15) {
    nearLake = true;
    lakeSurface = LAKE_BASE_SURFACE.lakeBele + getLakeLevelChange(normalizedLevels, 'lakeBele');
    lakeDist = Math.max(0, distB - 0.035);
  }

  if (nearLake && lakeDist < minDistFromShore) {
    minDistFromShore = lakeDist;
    shoreWaterSurface = lakeSurface;
  }

  // Calculate raw regional terrain elevation baseline
  let rawTerrainHeight = 140;

  // Mountainous zones
  if (lng > 92.7 && lat < 56.1) {
    // Sayan mountains range (foothills of Eastern Sayan)
    const dLat = lat - 55.9;
    const dLng = lng - 92.95;
    const mountainProximity = Math.max(0, 1 - Math.sqrt(dLat * dLat + dLng * dLng) / 0.5);
    rawTerrainHeight = 150 + mountainProximity * 650; // up to 800m
  }
  else if (lat < 55.96) {
    // Mountainous borders of the Krasnoyarsk Reservoir (e.g., near Biryusa karst and Divnogorsk)
    const dLat = lat - 55.90;
    const dLng = lng - 92.30;
    const mountainProximity = Math.max(0, 1 - Math.sqrt(dLat * dLat + dLng * dLng) / 0.4);
    rawTerrainHeight = 220 + mountainProximity * 550; // up to 770m
  }
  else if (lng > 93.0) {
    rawTerrainHeight = 180 + (lng - 93.0) * 120;
  }
  else if (lng < 92.2) {
    rawTerrainHeight = 110 + (lng - 91.0) * 40;
  } else {
    // Flat/rolling plains of Krasnoyarsk forest-steppe
    rawTerrainHeight = 140 + (lat - 56.0) * 30;
  }

  // Multi-frequency coherent topographic noise for realistic ridges and valleys
  const noise = Math.sin(lat * 150) * Math.cos(lng * 150) * 12.0
              + Math.sin(lat * 380) * Math.cos(lng * 380) * 4.0
              + Math.sin(lat * 80) * Math.sin(lng * 80) * 22.0
              + Math.cos(lat * 25) * Math.sin(lng * 25) * 45.0; // regional rolling hills

  // Smoothstep blend factor based on distance from the shore.
  // transitionRange of 0.08 degrees is roughly 8km, giving a natural rise.
  const transitionRange = 0.08;
  const t = Math.min(1.0, minDistFromShore / transitionRange);
  const smoothT = t * t * (3 - 2 * t);

  // The shore is just slightly above water level
  const shoreElevation = shoreWaterSurface + 1.5;

  // Apply noise primarily as we move into the rugged hills
  const rawTerrainWithNoise = rawTerrainHeight + noise * smoothT;

  // Blend elevation smoothly
  let terrainHeight = shoreElevation + smoothT * (rawTerrainWithNoise - shoreElevation);

  // Guarantee land elevation never drops below the adjacent water surface level
  if (terrainHeight < shoreWaterSurface + 0.5) {
    terrainHeight = shoreWaterSurface + 0.5 + minDistFromShore * 1500.0;
  }

  return Math.round(terrainHeight);
}

function calculateGeoProfile(
  lat: number,
  lng: number,
  levelsByBody: WaterLevelsByBody,
  zoom: number,
  tileCanvasCache: Map<string, HTMLCanvasElement>,
  getRealElevation?: (lat: number, lng: number) => number | null
) {
  const normalizedLevels = normalizeLevelsByBody(levelsByBody);
  // Convert coordinate to tile coordinate to check if pixel is water
  // We MUST round zoom to the nearest integer to align perfectly with cached Leaflet tiles!
  const intZoom = Math.round(zoom);
  const n = Math.pow(2, intZoom);
  const xTile = ((lng + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  
  let isWaterPixel = false;
  let isBaseWaterPixel = false;
  
  if (Math.abs(lat) <= 85.0511) {
    const yTile = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
    const tileX = Math.floor(xTile);
    const tileY = Math.floor(yTile);
    const pixelX = Math.max(0, Math.min(255, Math.floor((xTile - tileX) * 256)));
    const pixelY = Math.max(0, Math.min(255, Math.floor((yTile - tileY) * 256)));
    
    const tileKey = `${tileX}:${tileY}:${intZoom}`;
    const canvas = tileCanvasCache.get(tileKey);
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        try {
          const pixel = ctx.getImageData(pixelX, pixelY, 1, 1).data;
          const alpha = pixel[3];
          if (alpha > 0) {
            isWaterPixel = true;
            // baseAlpha is 205, floodAlpha is 140. We check if it was naturally water on OSM tile.
            isBaseWaterPixel = (alpha > 180);
          }
        } catch (e) {
          isWaterPixel = false;
          isBaseWaterPixel = false;
        }
      }
    }
  }

  const context = resolveSurfaceContext(lat, lng, normalizedLevels);
  const currentWaterSurface = context.waterSurfaceElevation;
  const floodComparableSurface = context.floodSurfaceElevation;
  const rivResult = context.rivResult;

  // Get real or base terrain elevation
  const realElev = getRealElevation ? getRealElevation(lat, lng) : null;
  let groundElevation = realElev !== null ? realElev : getStaticLandElevation(lat, lng, normalizedLevels);
  let depth = 0;
  let zoneType: 'river' | 'flooded_bank' | 'shoal' | 'floodplain' | 'land' = 'land';
  let zoneName = '';

  const baseWaterAttr = getWaterBodyAttributes(lat, lng, normalizedLevels);

  if (isWaterPixel) {
    if (isBaseWaterPixel) {
      // Natural OSM water body (riverbed!). This is the blue part drawn from the blue map.
      let modeledDepth = getLocalChannelDepth(context);
      if (baseWaterAttr && baseWaterAttr.isWater && (baseWaterAttr.zoneType === 'river' || baseWaterAttr.zoneType === 'shoal')) {
        modeledDepth = baseWaterAttr.depth;
      }
      modeledDepth = clampDepthForBody(modeledDepth, context, 'river');

      // Batymetry is authoritative in the channel; DEM only constrains impossible bed-above-surface cases.
      let modeledBedElevation = currentWaterSurface - modeledDepth;
      if (realElev !== null) {
        modeledBedElevation = Math.min(modeledBedElevation, realElev - 0.2);
      }

      groundElevation = Math.round(modeledBedElevation);
      depth = Number(clampDepthForBody(currentWaterSurface - groundElevation, context, 'river').toFixed(1));
      zoneType = (baseWaterAttr && baseWaterAttr.zoneType === 'shoal') ? 'shoal' : 'river';
      zoneName = baseWaterAttr ? baseWaterAttr.zoneName : getRiverSegmentName(context.riverProgress);
    } else {
      // Flooded land! (dilated water pixel)
      // Only considered flooded if water surface is physically higher than ground elevation!
      if (Number.isFinite(floodComparableSurface) && floodComparableSurface > groundElevation) {
        const boundedDepth = clampDepthForBody(floodComparableSurface - groundElevation, context, 'flooded_bank');
        const monotonicCap = Math.max(0.3, getFloodedBankDepthCap(context));
        if (boundedDepth <= getFloodDepthThreshold(context)) {
          depth = 0;
          zoneType = 'land';
          zoneName = groundElevation > 400 ? 'Горный хребет (Саяны)' : groundElevation > 250 ? 'Возвышенность' : 'Низменность (Суша)';
        } else {
          depth = Number(Math.min(boundedDepth, monotonicCap).toFixed(1));
          zoneType = 'flooded_bank';
          zoneName = 'Затопленная суша (Пойма)';
        }
      } else {
        // Otherwise, it is dry land even if within the dilated pixel radius
        depth = 0;
        zoneType = 'land';
        zoneName = groundElevation > 400 ? 'Горный хребет (Саяны)' : groundElevation > 250 ? 'Возвышенность' : 'Низменность (Суша)';
      }
    }
  } else {
    // Strictly dry land! No depth, zoneType is land
    depth = 0;
    zoneType = 'land';
    zoneName = groundElevation > 400 ? 'Горный хребет (Саяны)' : groundElevation > 250 ? 'Возвышенность' : 'Низменность (Суша)';
  }

  // Any water shallower than or equal to 2m is treated as shoal.
  if (depth > 0 && depth <= 2 && zoneType !== 'land') {
    zoneType = 'shoal';
    if (!zoneName.includes('Мель')) {
      zoneName = 'Мель (мелководье до 2 м)';
    }
  }

  return {
    lat: Number(lat.toFixed(4)),
    lng: Number(lng.toFixed(4)),
    elevation: groundElevation,
    depth: depth,
    zoneType: zoneType,
    zoneName: zoneName
  };
}

function getDefaultMarkerName(type: NavigationMarkerType, currentCount: number): string {
  if (type === 'start') return 'Старт';
  if (type === 'finish') return 'Финиш';
  if (type === 'graphNode') return `Узел ${currentCount + 1}`;
  return `Точка ${currentCount + 1}`;
}

function getMarkerColor(type: NavigationMarkerType): string {
  if (type === 'start') return '#22c55e';
  if (type === 'finish') return '#ef4444';
  if (type === 'via') return '#f59e0b';
  return '#3b82f6';
}

type RouteSelectionMode = 'start' | 'finish' | null;

function getSurfaceColor(surface: SurfaceType): string {
  switch (surface) {
    case 'shoal':
      return '#f59e0b';
    case 'flooded_bank':
      return '#e11d48';
    case 'reservoir':
      return '#0ea5e9';
    case 'lake':
      return '#8b5cf6';
    case 'river':
    default:
      return '#2563eb';
  }
}

// Collects river/reservoir centerline points within the A->B bounding box.
// Used only to size the lateral search corridor so river meanders stay inside it.
function buildCorridorCenterline(
  start: [number, number],
  end: [number, number]
): [number, number][] {
  const minLat = Math.min(start[0], end[0]) - 0.05;
  const maxLat = Math.max(start[0], end[0]) + 0.05;
  const minLng = Math.min(start[1], end[1]) - 0.05;
  const maxLng = Math.max(start[1], end[1]) + 0.05;

  const collected: [number, number][] = [];
  for (const course of [SMOOTH_YENISEY_COURSE, SMOOTH_RESERVOIR_COURSE]) {
    for (const point of course) {
      if (
        point[0] >= minLat &&
        point[0] <= maxLat &&
        point[1] >= minLng &&
        point[1] <= maxLng
      ) {
        collected.push([point[0], point[1]]);
      }
    }
  }
  return collected;
}

export default function HydroMap({
  waterState,
  iceState,
  weather,
  layers,
  viewType,
  stations,
  onStationSelect,
  selectedStationId,
  onWaterLevelChange,
  depthPalette,
  onSaveRoute,
  loadRouteRequest,
  onLoadRouteConsumed,
  activeBoat,
  currentPayloadKg,
  isSidebarOpen = true,
  onToggleSidebar
}: HydroMapProps) {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  
  // Layer groups to easily manage toggles
  const markersGroupRef = useRef<L.LayerGroup | null>(null);
  const floodGroupRef = useRef<L.LayerGroup | null>(null);
  const iceGroupRef = useRef<L.LayerGroup | null>(null);
  const flowGroupRef = useRef<L.LayerGroup | null>(null);
  const navMarkersGroupRef = useRef<L.LayerGroup | null>(null);
  const routeLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const swampGroupRef = useRef<L.LayerGroup | null>(null);
  const glacierGroupRef = useRef<L.LayerGroup | null>(null);

  const [hoverInfo, setHoverInfo] = useState<{
    lat: number;
    lng: number;
    elevation: number;
    depth: number;
    zoneType: string;
    zoneName: string;
    isLoading?: boolean;
  } | null>(null);

  const [zoom, setZoom] = useState<number>(5);
  const relativeWaterLevel = waterState.currentLevel - NORMAL_GAUGE_LEVEL;
  const [navigationMarkers, setNavigationMarkers] = useState<NavigationMarker[]>([]);
  const [routeSelectionMode, setRouteSelectionMode] = useState<RouteSelectionMode>('start');
  const [routesByMode, setRoutesByMode] = useState<Partial<Record<RouteMode, WaterRouteResult>>>({});
  const [selectedRouteMode, setSelectedRouteMode] = useState<RouteMode | null>(null);
  const [windMps, setWindMps] = useState<number | null>(null);
  const [windStatus, setWindStatus] = useState<'idle' | 'loading' | 'ok' | 'unavailable'>('idle');
  const [overlayStatus, setOverlayStatus] = useState<'idle' | 'loading' | 'ok' | 'unavailable'>('idle');
  const [routeError, setRouteError] = useState<string | null>(null);
  const [routeStatus, setRouteStatus] = useState<'idle' | 'building' | 'ready'>('idle');
  const navigationMarkersRef = useRef<NavigationMarker[]>([]);
  const routeSelectionModeRef = useRef<RouteSelectionMode>('start');
  const boatRoutingContextRef = useRef(buildBoatRoutingContext(COMPETITION_BOAT_PRESET, 1000));
  const waterTileStoreRef = useRef<WaterTileStore>(new WaterTileStore());
  const routeRequestIdRef = useRef(0);
  const routeDebounceRef = useRef<NodeJS.Timeout | null>(null);
  const depthPaletteRef = useRef<DepthPaletteId>(depthPalette);
  const overlayFetchRef = useRef(0);
  const resolvedBoat = activeBoat ?? COMPETITION_BOAT_PRESET;
  const boatRoutingContext = useMemo(
    () => buildBoatRoutingContext(resolvedBoat, currentPayloadKg),
    [
      resolvedBoat.id,
      resolvedBoat.name,
      resolvedBoat.lengthM,
      resolvedBoat.widthM,
      resolvedBoat.maxCrew,
      resolvedBoat.engineLabel,
      resolvedBoat.engineHp,
      resolvedBoat.tankLiters,
      resolvedBoat.fuelLitersPerKmMin,
      resolvedBoat.fuelLitersPerKmMax,
      resolvedBoat.payloadKgMin,
      resolvedBoat.payloadKgMax,
      resolvedBoat.reserveRatio,
      resolvedBoat.hasBlower,
      currentPayloadKg
    ]
  );
  const pathAllowHard = boatRoutingContext.blower.allowHard;
  const pathMinDepthM = boatRoutingContext.minDepthM;

  const [fetchedElevations, setFetchedElevations] = useState<Record<string, number>>({});
  const elevationCacheRef = useRef<Map<string, number>>(new Map());
  const elevationTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const interactionSettleTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const hoveredLatLngRef = useRef<{ lat: number; lng: number } | null>(null);
  const demTileStoreRef = useRef<DemTileStore>(new DemTileStore());
  const isMapInteractingRef = useRef(false);
  const currentZoomRef = useRef(zoom);
  const tileCanvasCacheRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const waterOverlayRef = useRef<L.TileLayer | null>(null);

  useEffect(() => {
    currentZoomRef.current = zoom;
  }, [zoom]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(MARKERS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as NavigationMarker[];
      if (!Array.isArray(parsed)) return;
      setNavigationMarkers(parsed.filter((item) => item && typeof item.id === 'string'));
    } catch (_err) {
      // Keep startup resilient if storage is malformed.
    }
  }, []);

  // Restored markers trigger an automatic recompute, so we do not persist geometry here.

  useEffect(() => {
    depthPaletteRef.current = depthPalette;
    const waterOverlay = waterOverlayRef.current as any;
    if (waterOverlay && layersRef.current.water) {
      waterOverlay.redrawInPlace(true);
    }
  }, [depthPalette]);

  useEffect(() => {
    boatRoutingContextRef.current = boatRoutingContext;
  }, [boatRoutingContext]);

  useEffect(() => {
    try {
      localStorage.setItem(MARKERS_STORAGE_KEY, JSON.stringify(navigationMarkers));
    } catch (_err) {
      // Keep updates best-effort.
    }
    navigationMarkersRef.current = navigationMarkers;
  }, [navigationMarkers]);

  useEffect(() => {
    routeSelectionModeRef.current = routeSelectionMode;
  }, [routeSelectionMode]);

  const getRealElevationValue = useCallback((lat: number, lng: number): number | null => {
    const key = formatElevationKey(lat, lng);
    if (fetchedElevations[key] !== undefined) {
      return fetchedElevations[key];
    }
    if (elevationCacheRef.current.has(key)) {
      return elevationCacheRef.current.get(key)!;
    }
    const demValue = demTileStoreRef.current.sampleLoaded(lat, lng, currentZoomRef.current);
    if (demValue !== null) {
      elevationCacheRef.current.set(key, demValue);
      return demValue;
    }
    return null;
  }, [fetchedElevations]);

  const fetchElevationOnHover = useCallback((lat: number, lng: number) => {
    if (elevationTimeoutRef.current) {
      clearTimeout(elevationTimeoutRef.current);
    }
    
    elevationTimeoutRef.current = setTimeout(async () => {
      const key = formatElevationKey(lat, lng);
      
      if (elevationCacheRef.current.has(key)) {
        return;
      }

      try {
        const demValue = await demTileStoreRef.current.sample(lat, lng, currentZoomRef.current);
        if (demValue !== null) {
          const val = Math.round(demValue);
          elevationCacheRef.current.set(key, val);
          setFetchedElevations(prev => ({
            ...prev,
            [key]: val
          }));
        }
      } catch (err) {
        console.error('Error loading DEM elevation:', err);
      }
    }, 150);
  }, []);

  useEffect(() => {
    return () => {
      if (elevationTimeoutRef.current) {
        clearTimeout(elevationTimeoutRef.current);
      }
      if (routeDebounceRef.current) {
        clearTimeout(routeDebounceRef.current);
      }
    };
  }, []);

  const levelsByBodyRef = useRef(normalizeLevelsByBody(waterState.levelsByBody, waterState.currentLevel));
  useEffect(() => {
    levelsByBodyRef.current = normalizeLevelsByBody(waterState.levelsByBody, waterState.currentLevel);
  }, [waterState.levelsByBody, waterState.currentLevel]);

  const layersRef = useRef(layers);
  useEffect(() => {
    layersRef.current = layers;
  }, [layers]);

  const classifyPoint = useCallback((lat: number, lng: number): WaterPointClassification => {
    const attrs = getWaterBodyAttributes(lat, lng, levelsByBodyRef.current);
    if (!attrs || !attrs.isWater || attrs.depth <= 0) {
      return {
        passable: false,
        surface: 'river'
      };
    }
    if (attrs.zoneType === 'shoal') {
      return { passable: true, surface: 'shoal' };
    }
    if (attrs.zoneType === 'flooded_bank') {
      return { passable: true, surface: 'flooded_bank' };
    }
    if (attrs.zoneName.includes('водохранилище')) {
      return { passable: true, surface: 'reservoir' };
    }
    if (attrs.zoneName.includes('Озеро')) {
      return { passable: true, surface: 'lake' };
    }
    return { passable: true, surface: 'river' };
  }, []);

  // Local depth model (meters) used both for routing cost and segment enrichment.
  const sampleDepth = useCallback((lat: number, lng: number): number => {
    const attrs = getWaterBodyAttributes(lat, lng, levelsByBodyRef.current);
    if (!attrs || !attrs.isWater) return 0;
    return Math.max(0, Number.isFinite(attrs.depth) ? attrs.depth : 0);
  }, []);

  const addNavigationMarker = useCallback((
    lat: number,
    lng: number,
    type: NavigationMarkerType,
    skipPrompt = false
  ) => {
    setNavigationMarkers((prev) => {
      const defaultName = getDefaultMarkerName(type, prev.length);
      const name = skipPrompt ? defaultName : window.prompt('Название точки', defaultName);
      if (!name) return prev;
      const marker: NavigationMarker = {
        id: `m-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
        name,
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        type
      };

      if (type === 'start' || type === 'finish') {
        return [...prev.filter((item) => item.type !== type), marker];
      }
      return [...prev, marker];
    });
  }, []);

  const selectRoutePoint = useCallback((lat: number, lng: number, preferredMode?: RouteSelectionMode) => {
    const currentMarkers = navigationMarkersRef.current;
    let markerType: NavigationMarkerType = 'start';

    if (preferredMode) {
      markerType = preferredMode;
    } else if (!currentMarkers.some((item) => item.type === 'start')) {
      markerType = 'start';
    } else {
      markerType = 'finish';
    }

    addNavigationMarker(lat, lng, markerType, true);
    setRouteSelectionMode(null);
  }, [addNavigationMarker]);

  const clearRouteSelection = useCallback(() => {
    setNavigationMarkers([]);
    setRoutesByMode({});
    setSelectedRouteMode(null);
    setRouteError(null);
    setRouteStatus('idle');
    setRouteSelectionMode('start');
  }, []);

  const prefetchVisibleDemTiles = useCallback((enqueueOnTileLoad = false) => {
    const map = mapRef.current;
    if (!map) return;

    const bounds = map.getBounds();
    const tiles = getTilesForBounds({
      north: bounds.getNorth(),
      south: bounds.getSouth(),
      east: bounds.getEast(),
      west: bounds.getWest()
    }, map.getZoom(), 120);

    if (!tiles.length) return;
    demTileStoreRef.current.prefetchTilesAsync(tiles, (loadedTile) => {
      if (!enqueueOnTileLoad || !layersRef.current.water) {
        return;
      }
      const waterOverlay = waterOverlayRef.current as any;
      if (!waterOverlay) return;
      waterOverlay.enqueueTileByCoords(loadedTile);
    });
  }, []);

  const fetchElevationOnHoverRef = useRef(fetchElevationOnHover);
  useEffect(() => {
    fetchElevationOnHoverRef.current = fetchElevationOnHover;
  }, [fetchElevationOnHover]);

  const getRealElevationValueRef = useRef(getRealElevationValue);
  useEffect(() => {
    getRealElevationValueRef.current = getRealElevationValue;
  }, [getRealElevationValue]);

  // Synchronize hover info when fetched elevations or other states update
  useEffect(() => {
    if (!hoveredLatLngRef.current) return;
    const { lat, lng } = hoveredLatLngRef.current;
    
    const realElev = getRealElevationValue(lat, lng);

    if (!layers.water) {
      const fallbackElevation = realElev !== null ? realElev : getStaticLandElevation(lat, lng, waterState.levelsByBody);
      setHoverInfo({
        lat: Number(lat.toFixed(4)),
        lng: Number(lng.toFixed(4)),
        elevation: fallbackElevation,
        depth: 0,
        zoneType: 'land',
        zoneName: fallbackElevation > 400 ? 'Горный хребет (Саяны)' : fallbackElevation > 250 ? 'Возвышенность' : 'Низменность (Суша)',
        isLoading: false
      });
      return;
    }

    const profile = calculateGeoProfile(
      lat,
      lng,
      waterState.levelsByBody,
      zoom,
      tileCanvasCacheRef.current,
      getRealElevationValue
    );
    setHoverInfo({
      ...profile,
      isLoading: false
    });
  }, [fetchedElevations, waterState.levelsByBody, zoom, layers.water, getRealElevationValue]);

  useEffect(() => {
    const startMarker = navigationMarkers.find((item) => item.type === 'start');
    const finishMarker = navigationMarkers.find((item) => item.type === 'finish');

    if (routeDebounceRef.current) {
      clearTimeout(routeDebounceRef.current);
    }

    if (!startMarker || !finishMarker) {
      routeRequestIdRef.current++;
      setRoutesByMode({});
      setSelectedRouteMode(null);
      setRouteError(null);
      setRouteStatus('idle');
      return;
    }

    if (!layers.water) {
      routeRequestIdRef.current++;
      setRoutesByMode({});
      setSelectedRouteMode(null);
      setRouteError('Включите слой воды для построения водного маршрута');
      setRouteStatus('idle');
      return;
    }

    const start: [number, number] = [startMarker.lat, startMarker.lng];
    const end: [number, number] = [finishMarker.lat, finishMarker.lng];
    const store = waterTileStoreRef.current;
    const requestId = ++routeRequestIdRef.current;
    setRouteStatus('building');
    setRouteError(null);

    // The overlay's "second layer" filled water = OSM water mask (the seed) grown by
    // the flood simulation. So routing navigates that SAME filled area: a cell is water
    // when the simulated depth model floods it, OR when the underlying rendered water
    // mask covers it. The simulated part makes the route react to the water level.
    const isSimulatedWater = (lat: number, lng: number) => {
      const attrs = getWaterBodyAttributes(lat, lng, levelsByBodyRef.current);
      return Boolean(attrs && attrs.isWater && attrs.depth > 0);
    };

    routeDebounceRef.current = setTimeout(() => {
      void (async () => {
        // Build the bounding box covering the A->B arc plus the river centerline, then pad it.
        const corridorCenterline = buildCorridorCenterline(start, end);
        const latValues = [start[0], end[0], ...corridorCenterline.map((p) => p[0])];
        const lngValues = [start[1], end[1], ...corridorCenterline.map((p) => p[1])];
        const padDeg = Math.min(
          0.25,
          Math.max(0.03, Math.hypot(start[0] - end[0], start[1] - end[1]) * 0.12)
        );
        const bounds = {
          north: Math.max(...latValues) + padDeg,
          south: Math.min(...latValues) - padDeg,
          east: Math.max(...lngValues) + padDeg,
          west: Math.min(...lngValues) - padDeg
        };

        const routingZoom = pickRoutingZoom(bounds, ROUTE_TILE_BUDGET);
        const tiles = getTilesForBounds(bounds, routingZoom, ROUTE_TILE_BUDGET);
        await store.prefetchTiles(tiles, () => routeRequestIdRef.current !== requestId);

        if (routeRequestIdRef.current !== requestId) {
          return;
        }

        // Navigable water = OSM blue mask when loaded; simulated flood only if tile missing.
        const isWater = (lat: number, lng: number) => {
          const osm = store.sampleLoaded(lat, lng, routingZoom);
          if (osm === true) return true;
          if (osm === false) return false;
          return isSimulatedWater(lat, lng);
        };

        if (typeof localStorage !== 'undefined' && localStorage.getItem('hydromap.routeDebug') === '1') {
          const midLat = (start[0] + end[0]) / 2;
          const midLng = (start[1] + end[1]) / 2;
          const probe = (lat: number, lng: number) => ({
            simulated: isSimulatedWater(lat, lng),
            osm: store.sampleLoaded(lat, lng, routingZoom),
            combined: isWater(lat, lng)
          });
          console.log('[hydromap:route:water]', {
            routingZoom,
            start: probe(start[0], start[1]),
            end: probe(end[0], end[1]),
            directMidpoint: probe(midLat, midLng)
          });
        }

        // Routing depth: prefer the simulated depth; where only the OSM mask covers a
        // cell (analytic model returns 0) assume a navigable default so the cell is not
        // wrongly treated as too shallow / impassable.
        const sampleRouteDepth = (lat: number, lng: number) => {
          const simulated = sampleDepth(lat, lng);
          if (simulated > 0) return simulated;
          return store.sampleLoaded(lat, lng, routingZoom) === true ? OSM_WATER_FALLBACK_DEPTH_M : 0;
        };

        const startOsm = await store.sample(start[0], start[1], routingZoom);
        const endOsm = await store.sample(end[0], end[1], routingZoom);
        if (routeRequestIdRef.current !== requestId) {
          return;
        }
        const startOnWater = startOsm === true || isSimulatedWater(start[0], start[1]);
        const endOnWater = endOsm === true || isSimulatedWater(end[0], end[1]);
        if (!startOnWater) {
          setRoutesByMode({});
          setSelectedRouteMode(null);
          setRouteError(`Точка "${startMarker.name}" находится вне водной глади`);
          setRouteStatus('idle');
          return;
        }
        if (!endOnWater) {
          setRoutesByMode({});
          setSelectedRouteMode(null);
          setRouteError(`Точка "${finishMarker.name}" находится вне водной глади`);
          setRouteStatus('idle');
          return;
        }

        const routingCtx = boatRoutingContextRef.current;
        const modes: RouteMode[] = ['shortest', 'fast', 'economy', 'safe'];
        const classifySurface = (lat: number, lng: number) => classifyPoint(lat, lng).surface;

        const routeOptions = {
          start,
          end,
          routingZoom,
          corridorCenterline,
          isWater,
          classifySurface,
          sampleDepth: sampleRouteDepth,
          blower: routingCtx.blower,
          minDepthM: routingCtx.minDepthM,
          speedFactor: routingCtx.speedFactor,
          loadSpeedFactor: routingCtx.loadSpeedFactor
        };

        const nextRoutes = findAutomaticWaterRoutesBatch(routeOptions, modes, (mode, result) => {
          if (routeRequestIdRef.current !== requestId) {
            return;
          }
          if (!result) {
            return;
          }
          setRoutesByMode((prev) => {
            const updated = { ...prev, [mode]: result };
            setSelectedRouteMode((sel) => (sel && updated[sel] ? sel : mode));
            return updated;
          });
          setRouteError(null);
          setRouteStatus('ready');
        });

        if (routeRequestIdRef.current !== requestId) {
          return;
        }

        const builtModes = modes.filter((mode) => nextRoutes[mode]);
        if (builtModes.length === 0) {
          setRoutesByMode({});
          setSelectedRouteMode(null);
          setRouteError(
            routingCtx.blower.allowHard
              ? 'Маршрут по воде между выбранными точками не найден'
              : 'Без поддува проходимый маршрут не найден — включите поддув в профиле лодки'
          );
          setRouteStatus('idle');
          return;
        }

        setRoutesByMode(nextRoutes);
        setSelectedRouteMode((prev) =>
          prev && nextRoutes[prev] ? prev : builtModes[0]
        );
        setRouteError(null);
        setRouteStatus('ready');
      })();
    }, ROUTE_REBUILD_DEBOUNCE_MS);
  }, [
    navigationMarkers,
    classifyPoint,
    sampleDepth,
    layers.water,
    pathAllowHard,
    pathMinDepthM,
    waterState.levelsByBody,
    waterState.currentLevel
  ]);

  // Metrics + warnings derive from the raw routes, boat profile and live wind.
  // Recomputed instantly when boat/payload changes — no need to rebuild the path.
  const computedRoutes = useMemo<ComputedRoute[]>(() => {
    const modes: RouteMode[] = ['fast', 'economy', 'shortest', 'safe'];
    const list: ComputedRoute[] = [];
    for (const mode of modes) {
      const result = routesByMode[mode];
      if (!result) continue;
      const metrics = computeRouteMetrics(result, mode, boatRoutingContext);
      const warnings = buildWarnings(metrics, result, windMps, boatRoutingContext);
      list.push({ mode, result, metrics, warnings });
    }
    return list;
  }, [
    routesByMode,
    windMps,
    boatRoutingContext.fuelLitersPerKm,
    boatRoutingContext.speedFactor,
    boatRoutingContext.loadSpeedFactor,
    boatRoutingContext.loadLevel,
    boatRoutingContext.fuelMassKg,
    boatRoutingContext.totalMassKg,
    boatRoutingContext.minDepthM,
    boatRoutingContext.tankLiters,
    boatRoutingContext.blower.kLoad,
    boatRoutingContext.blower.allowHard,
    boatRoutingContext.payloadKg,
    boatRoutingContext.payloadKgMax,
    boatRoutingContext.reserveRatio
  ]);

  const dataSources = useMemo(
    () =>
      summarizeDataSources({
        dataSources: overlayStatus === 'ok' ? ['Overpass'] : [],
        weatherWindMps: windMps
      }),
    [overlayStatus, windMps]
  );

  const selectedComputed = useMemo(
    () => computedRoutes.find((route) => route.mode === selectedRouteMode) ?? null,
    [computedRoutes, selectedRouteMode]
  );

  // Live wind for the route start point (Open-Meteo). No fabricated fallback.
  useEffect(() => {
    const startMarker = navigationMarkers.find((item) => item.type === 'start');
    if (!startMarker) {
      setWindStatus('idle');
      setWindMps(null);
      return;
    }
    let cancelled = false;
    setWindStatus('loading');
    fetchWindFromOpenMeteo(startMarker.lat, startMarker.lng)
      .then((point) => {
        if (cancelled) return;
        if (point) {
          setWindMps(point.windSpeedMps);
          setWindStatus('ok');
        } else {
          setWindMps(null);
          setWindStatus('unavailable');
        }
      })
      .catch(() => {
        if (cancelled) return;
        setWindMps(null);
        setWindStatus('unavailable');
      });
    return () => {
      cancelled = true;
    };
  }, [navigationMarkers]);

  // Persist the selected route geometry (best-effort, single latest route).
  useEffect(() => {
    if (!selectedComputed) return;
    try {
      localStorage.setItem(LAST_ROUTE_STORAGE_KEY, JSON.stringify(selectedComputed.result));
    } catch (_err) {
      // best-effort
    }
  }, [selectedComputed]);

  // Apply a saved route loaded from the sidebar: restore markers, fit bounds.
  useEffect(() => {
    if (!loadRouteRequest) return;
    setNavigationMarkers(loadRouteRequest.markers);
    setSelectedRouteMode(loadRouteRequest.mode);
    const map = mapRef.current;
    const coords = loadRouteRequest.result?.coordinates;
    if (map && Array.isArray(coords) && coords.length > 1) {
      try {
        map.fitBounds(L.latLngBounds(coords as L.LatLngExpression[]), { padding: [40, 40] });
      } catch (_err) {
        // ignore invalid bounds
      }
    }
    onLoadRouteConsumed?.();
  }, [loadRouteRequest, onLoadRouteConsumed]);

  const handleSaveRoute = useCallback(() => {
    if (!selectedComputed || !onSaveRoute) return;
    const startMarker = navigationMarkersRef.current.find((m) => m.type === 'start');
    const finishMarker = navigationMarkersRef.current.find((m) => m.type === 'finish');
    const defaultName =
      startMarker && finishMarker
        ? `${startMarker.name} → ${finishMarker.name}`
        : `Маршрут ${new Date().toLocaleString('ru-RU')}`;
    const name = window.prompt('Название маршрута', defaultName);
    if (!name) return;
    const saved: SavedRoute = {
      id: `route-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
      name,
      createdAt: new Date().toISOString(),
      mode: selectedComputed.mode,
      blowerMode: resolvedBoat.hasBlower ? 'on' : 'off',
      boatId: resolvedBoat.id,
      payloadKg: currentPayloadKg,
      distanceKm: selectedComputed.result.distanceKm,
      markers: navigationMarkersRef.current,
      result: selectedComputed.result,
      metrics: selectedComputed.metrics,
      warnings: selectedComputed.warnings,
      dataSources
    };
    onSaveRoute(saved);
  }, [selectedComputed, onSaveRoute, resolvedBoat, currentPayloadKg, dataSources]);

  // Initialize Map
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    // Center on Krasnoyarsk Krai along the Yenisey River
    const map = L.map(mapContainerRef.current, {
      center: [58.5, 91.5], // Centered between Krasnoyarsk and Yeniseysk
      zoom: 5,
      minZoom: 3,
      maxZoom: 15,
      zoomControl: false, // Custom zoom buttons in top right
      attributionControl: false // Cleaner interface like Yandex
    });

    mapRef.current = map;

    // Vertical scale line with distance label on the right.
    const scaleHeightPx = 72;
    let scaleLabelEl: HTMLDivElement | null = null;
    const verticalScaleControl = new L.Control({ position: 'topleft' });
    (verticalScaleControl as any).onAdd = () => {
      const container = L.DomUtil.create('div');
      container.style.background = 'transparent';
      container.style.border = 'none';
      container.style.borderRadius = '0';
      container.style.padding = '0';
      container.style.display = 'flex';
      container.style.alignItems = 'center';
      container.style.gap = '8px';
      container.style.boxShadow = 'none';
      container.style.pointerEvents = 'none';

      const line = document.createElement('div');
      line.style.width = '2px';
      line.style.height = `${scaleHeightPx}px`;
      line.style.background = '#64748b';
      line.style.borderRadius = '999px';
      container.appendChild(line);

      scaleLabelEl = document.createElement('div');
      scaleLabelEl.style.fontSize = '11px';
      scaleLabelEl.style.fontWeight = '700';
      scaleLabelEl.style.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
      scaleLabelEl.style.color = '#64748b';
      scaleLabelEl.style.textShadow = 'none';
      scaleLabelEl.textContent = '—';
      container.appendChild(scaleLabelEl);

      return container;
    };
    verticalScaleControl.addTo(map);

    const formatScaleDistance = (meters: number): string => {
      if (meters >= 10000) return `${Math.round(meters / 1000)} км`;
      if (meters >= 1000) return `${(meters / 1000).toFixed(1)} км`;
      return `${Math.round(meters)} м`;
    };

    const updateVerticalScale = () => {
      if (!scaleLabelEl) return;
      const size = map.getSize();
      const x = 16;
      const yBottom = size.y - 34;
      const yTop = yBottom - scaleHeightPx;
      const bottom = map.containerPointToLatLng([x, yBottom]);
      const top = map.containerPointToLatLng([x, yTop]);
      const meters = map.distance(top, bottom);
      scaleLabelEl.textContent = formatScaleDistance(meters);
    };
    updateVerticalScale();
    map.on('zoom', updateVerticalScale);
    map.on('move', updateVerticalScale);

    const recenterVerticalScale = () => {
      const mapContainer = map.getContainer();
      const controlContainer = (verticalScaleControl as any).getContainer?.() as HTMLElement | undefined;
      if (!mapContainer || !controlContainer) return;
      const top = (mapContainer.clientHeight - scaleHeightPx) / 2;
      controlContainer.style.marginTop = '0';
      controlContainer.style.marginLeft = '6px';
      controlContainer.style.transform = `translateY(${Math.round(top)}px)`;
    };
    recenterVerticalScale();
    map.on('resize', recenterVerticalScale);
    map.on('zoom', recenterVerticalScale);

    // Add Layer Groups
    markersGroupRef.current = L.layerGroup().addTo(map);
    floodGroupRef.current = L.layerGroup().addTo(map);
    iceGroupRef.current = L.layerGroup().addTo(map);
    flowGroupRef.current = L.layerGroup().addTo(map);
    navMarkersGroupRef.current = L.layerGroup().addTo(map);
    swampGroupRef.current = L.layerGroup().addTo(map);
    glacierGroupRef.current = L.layerGroup().addTo(map);
    routeLayerGroupRef.current = L.layerGroup().addTo(map);

    // Persistent Water Overlay
    const waterOverlay = new (WaterOverlayClass as any)('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      crossOrigin: 'anonymous',
      opacity: layers.water ? 1.0 : 0.0,
      levelsByBodyRef: levelsByBodyRef,
      depthPaletteRef: depthPaletteRef,
      tileCanvasCacheRef: tileCanvasCacheRef,
      demTileStoreRef: demTileStoreRef,
      mapRef: mapRef,
      isMapInteractingRef: isMapInteractingRef,
      zIndex: 100
    });
    waterOverlayRef.current = waterOverlay;

    waterOverlay.on('tileunload', (e: any) => {
      const coords = e.coords;
      if (coords) {
        waterOverlay.removeTile(coords);
      }
    });

    waterOverlay.addTo(map);
    void prefetchVisibleDemTiles(false);

    const startInteraction = () => {
      isMapInteractingRef.current = true;
      (waterOverlay as any).cancelDrawQueue();
    };

    const settleInteraction = () => {
      if (interactionSettleTimeoutRef.current) {
        clearTimeout(interactionSettleTimeoutRef.current);
      }
      interactionSettleTimeoutRef.current = setTimeout(() => {
        isMapInteractingRef.current = false;
        if (!layersRef.current.water) return;
        void prefetchVisibleDemTiles(true);
        (waterOverlay as any).redrawInPlace(false);
      }, 100);
    };

    map.on('click', (e: L.LeafletMouseEvent) => {
      const preferredMode: RouteSelectionMode = e.originalEvent.altKey
        ? 'finish'
        : e.originalEvent.shiftKey
          ? 'start'
          : routeSelectionModeRef.current;
      selectRoutePoint(e.latlng.lat, e.latlng.lng, preferredMode);
    });

    // Track mouse coordinates for dynamic depth & elevation profile
    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      const lat = e.latlng.lat;
      const lng = e.latlng.lng;
      hoveredLatLngRef.current = { lat, lng };

      // Trigger debounced DEM point sampling
      fetchElevationOnHoverRef.current(lat, lng);

      const realElev = getRealElevationValueRef.current(lat, lng);

      if (!layersRef.current.water) {
        const fallbackElevation = realElev !== null ? realElev : getStaticLandElevation(lat, lng, levelsByBodyRef.current);
        // If water layer is disabled, treat everything as dry land
        setHoverInfo({
          lat: Number(lat.toFixed(4)),
          lng: Number(lng.toFixed(4)),
          elevation: fallbackElevation,
          depth: 0,
          zoneType: 'land',
          zoneName: fallbackElevation > 400 ? 'Горный хребет (Саяны)' : fallbackElevation > 250 ? 'Возвышенность' : 'Низменность (Суша)',
          isLoading: false
        });
        return;
      }

      const profile = calculateGeoProfile(
        lat,
        lng,
        levelsByBodyRef.current,
        currentZoomRef.current,
        tileCanvasCacheRef.current,
        getRealElevationValueRef.current
      );
      setHoverInfo({
        ...profile,
        isLoading: false
      });
    });

    map.on('mouseout', () => {
      hoveredLatLngRef.current = null;
      setHoverInfo(null);
    });

    map.on('zoomstart', startInteraction);
    map.on('movestart', startInteraction);

    // Handle zoomend to dynamically scale river widths
    map.on('zoomend', () => {
      setZoom(map.getZoom());
      settleInteraction();
    });

    map.on('moveend', () => {
      settleInteraction();
    });

    return () => {
      if (interactionSettleTimeoutRef.current) {
        clearTimeout(interactionSettleTimeoutRef.current);
      }
      if (mapRef.current) {
        map.off('resize', recenterVerticalScale);
        map.off('zoom', recenterVerticalScale);
        map.off('zoom', updateVerticalScale);
        map.off('move', updateVerticalScale);
        map.off('zoomstart', startInteraction);
        map.off('movestart', startInteraction);
        map.off('click');
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, [prefetchVisibleDemTiles, selectRoutePoint]);

  // Sync Base Tile Layer based on viewType
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }

    let url = '';
    let options: L.TileLayerOptions = {};

    if (viewType === 'scheme') {
      // Standard clean OpenStreetMap schema
      url = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
      options = {
        maxZoom: 19,
        className: 'osm-tiles'
      };
    } else if (viewType === 'satellite') {
      // Esri World Imagery (Real Satellite images)
      url = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
      options = {
        maxZoom: 18
      };
    } else {
      // OpenTopoMap (Shows depth/topography very elegantly, perfect substitute for GEBCO / Relief)
      url = 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png';
      options = {
        maxZoom: 17
      };
    }

    tileLayerRef.current = L.tileLayer(url, { ...options, zIndex: 1 }).addTo(map);
  }, [viewType]);

  // Sync Water Overlay TileLayer Redraw and Visibility
  useEffect(() => {
    const waterOverlay = waterOverlayRef.current as any;
    if (!waterOverlay) return;
    
    // Toggle opacity based on layers.water
    waterOverlay.setOpacity(layers.water ? 1.0 : 0.0);
    
    if (layers.water) {
      void prefetchVisibleDemTiles(true);
      waterOverlay.redrawInPlace(true);
    } else {
      waterOverlay.cancelDrawQueue();
      waterOverlay.redrawInPlace(false);
    }
  }, [layers.water, waterState.levelsByBody, prefetchVisibleDemTiles]);

  // Sync Vector Flooding and Shallows Features
  useEffect(() => {
    if (floodGroupRef.current) floodGroupRef.current.clearLayers();
  }, [layers.water, waterState.levelsByBody]);

  // Sync Ice Cover Layers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (iceGroupRef.current) iceGroupRef.current.clearLayers();

    if (layers.ice && iceState.averageThickness > 0) {
      const isSolid = iceState.iceType === 'fast';
      const iceOpacity = Math.min(0.7, iceState.iceCoverage / 100);
      const iceColor = isSolid ? '#e0f2fe' : '#bae6fd';

      const iceBoundary: [number, number][] = [
        [58.45, 92.18], [69.40, 86.18], [71.50, 83.50], [72.00, 100.0],
        [60.00, 105.0], [58.00, 95.0]
      ];

      L.polygon(iceBoundary, {
        color: '#60a5fa',
        fillColor: iceColor,
        fillOpacity: iceOpacity * 0.6,
        weight: 1,
        dashArray: '5, 5'
      })
      .bindPopup(`<b>Ледовый щит Сибири</b><br/>Толщина льда: ${iceState.averageThickness} см<br/>Покрытие: ${iceState.iceCoverage}%<br/>Тип: ${iceState.iceType === 'fast' ? 'Сплошной припай' : 'Дрейфующий лед'}`)
      .addTo(iceGroupRef.current!);
    }
  }, [layers.ice, iceState]);

  // Sync Monitoring Stations Markers
  useEffect(() => {
    if (markersGroupRef.current) markersGroupRef.current.clearLayers();
    // Hydropost map info is intentionally hidden.
  }, [layers.stations, stations, selectedStationId]);

  useEffect(() => {
    if (!navMarkersGroupRef.current) return;
    navMarkersGroupRef.current.clearLayers();

    navigationMarkers.forEach((marker, index) => {
      const icon = L.divIcon({
        className: 'custom-nav-marker',
        html: `<div style="
          width: 14px;
          height: 14px;
          border-radius: 9999px;
          background: ${getMarkerColor(marker.type)};
          border: 2px solid #ffffff;
          box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.25);
        "></div>`,
        iconSize: [14, 14],
        iconAnchor: [7, 7]
      });
      const markerLayer = L.marker([marker.lat, marker.lng], { icon }).addTo(navMarkersGroupRef.current!);
      const order = marker.type === 'via' ? ` №${index + 1}` : '';
      markerLayer.bindPopup(
        `<b>${marker.name}</b><br/>Тип: ${marker.type}${order}<br/>Удаление: клик по маркеру`
      );
      markerLayer.on('click', () => {
        if (window.confirm(`Удалить точку "${marker.name}"?`)) {
          setNavigationMarkers((prev) => prev.filter((item) => item.id !== marker.id));
        }
      });
    });
  }, [navigationMarkers]);

  useEffect(() => {
    if (!routeLayerGroupRef.current) return;
    const group = routeLayerGroupRef.current;
    group.clearLayers();

    if (computedRoutes.length === 0) {
      return;
    }

    // Draw non-selected routes first (thin, dimmed), so the selected one stays on top.
    const ordered = [...computedRoutes].sort((a, b) => {
      const aSel = a.mode === selectedRouteMode ? 1 : 0;
      const bSel = b.mode === selectedRouteMode ? 1 : 0;
      return aSel - bSel;
    });

    ordered.forEach((route) => {
      const isSelected = route.mode === selectedRouteMode;
      const meta = ROUTE_MODE_META[route.mode];
      const line = L.polyline(route.result.coordinates, {
        color: meta.color,
        weight: isSelected ? 6 : 3,
        opacity: isSelected ? 0.95 : 0.45,
        dashArray: isSelected ? undefined : '6, 8'
      }).addTo(group);
      line.on('click', () => setSelectedRouteMode(route.mode));
      line.bindTooltip(`${meta.label}: ${route.result.distanceKm.toFixed(2)} км`, {
        sticky: true
      });

      // Highlight dangerous sections on the selected route.
      if (isSelected) {
        route.result.segments.forEach((segment) => {
          if (segment.dangerous || segment.blocked) {
            L.polyline([segment.from, segment.to], {
              color: segment.blocked ? '#dc2626' : '#f59e0b',
              weight: 8,
              opacity: 0.9
            })
              .bindPopup(
                `<b>${segment.blocked ? 'Запрещённый участок (< 0.2 м)' : 'Опасный участок (< 0.5 м)'}</b>` +
                  `<br/>Поверхность: ${segment.surface}` +
                  `<br/>Глубина: ${(segment.avgDepthM ?? 0).toFixed(2)} м`
              )
              .addTo(group);
          }
        });
      }
    });
  }, [computedRoutes, selectedRouteMode]);

  // Sync Shipping and Krasnoyarsk GES Layers
  useEffect(() => {
    if (flowGroupRef.current) flowGroupRef.current.clearLayers();
    // GES map info is intentionally hidden.
  }, [layers.shipping, waterState.isGesGatesOpen, waterState.gesDischargeRate, waterState.currentLevel]);

  // Fetch + draw OSM wetlands (swamps) and glaciers via Overpass for the current view.
  const refreshNaturalOverlays = useCallback(async () => {
    const map = mapRef.current;
    if (!map) return;
    const wantSwamps = layersRef.current.swamps;
    const wantGlaciers = layersRef.current.glaciers;
    if (!wantSwamps && !wantGlaciers) {
      swampGroupRef.current?.clearLayers();
      glacierGroupRef.current?.clearLayers();
      setOverlayStatus('idle');
      return;
    }
    // Overpass returns too much data at low zoom; only query closer views.
    if (map.getZoom() < 7) {
      return;
    }
    const bounds = map.getBounds();
    const fetchId = ++overlayFetchRef.current;
    setOverlayStatus('loading');
    const result = await fetchOsmNaturalOverlays({
      north: bounds.getNorth(),
      south: bounds.getSouth(),
      east: bounds.getEast(),
      west: bounds.getWest()
    });
    if (fetchId !== overlayFetchRef.current) return;
    if (!result) {
      setOverlayStatus('unavailable');
      return;
    }
    setOverlayStatus('ok');

    if (swampGroupRef.current) {
      swampGroupRef.current.clearLayers();
      if (wantSwamps) {
        result.swamps.forEach((poly) => {
          L.polygon(poly, {
            color: '#000000',
            weight: 1.5,
            fillColor: '#6b7d3a',
            fillOpacity: 0.45
          })
            .bindPopup('Болото (OSM natural=wetland)')
            .addTo(swampGroupRef.current!);
        });
      }
    }

    if (glacierGroupRef.current) {
      glacierGroupRef.current.clearLayers();
      if (wantGlaciers) {
        result.glaciers.forEach((poly) => {
          L.polygon(poly, {
            color: '#38bdf8',
            weight: 2,
            fillColor: '#ffffff',
            fillOpacity: 0.7
          })
            .bindPopup('Ледник (OSM natural=glacier)')
            .addTo(glacierGroupRef.current!);
        });
      }
    }
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    void refreshNaturalOverlays();
    const handler = () => {
      void refreshNaturalOverlays();
    };
    map.on('moveend', handler);
    return () => {
      map.off('moveend', handler);
    };
  }, [layers.swamps, layers.glaciers, refreshNaturalOverlays]);

  // Zoom control triggers
  const handleZoomIn = () => mapRef.current?.zoomIn();
  const handleZoomOut = () => mapRef.current?.zoomOut();
  const handleResetView = () => {
    mapRef.current?.setView([58.5, 91.5], 5);
  };

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const timer = window.setTimeout(() => map.invalidateSize(), 320);
    return () => window.clearTimeout(timer);
  }, [isSidebarOpen]);

  return (
    <div className={`relative w-full h-full min-h-0 bg-slate-50 overflow-hidden shadow-inner flex flex-col transition-all duration-300 ${isSidebarOpen ? 'border border-slate-200 rounded-2xl' : 'border-0 rounded-none'}`}>
      
      {/* 1. MAP CANVAS HOLDER */}
      <div
        ref={mapContainerRef}
        className="w-full h-full z-10"
      />

      {!isSidebarOpen && onToggleSidebar && (
        <button
          onClick={onToggleSidebar}
          className="absolute left-3 top-1/2 -translate-y-1/2 z-30 p-2.5 bg-white border border-slate-200 rounded-xl shadow-md text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors"
          title="Показать панель управления"
        >
          <PanelLeftOpen size={18} />
        </button>
      )}

      {/* 2. DYNAMIC PROFILE HUD (Real-time depth & elevation data on hover) */}
      <div className="absolute top-4 left-4 p-4 bg-white/95 backdrop-blur-md border border-slate-200/80 rounded-2xl shadow-lg z-20 w-[280px] text-left transition-all duration-200 pointer-events-none">
        <h4 className="text-[10px] font-extrabold uppercase text-slate-400 tracking-wider mb-2 flex items-center gap-1.5">
          <Activity size={13} className="text-blue-500 animate-pulse" /> 
          Профиль высот и глубин (HUD)
        </h4>
        
        {hoverInfo ? (
          <div className="space-y-2.5">
            <div className="flex items-start gap-2">
              <span className={`px-2 py-0.5 rounded text-[9px] font-extrabold uppercase ${
                hoverInfo.zoneType === 'river' ? 'bg-blue-500 text-white' :
                hoverInfo.zoneType === 'flooded_bank' ? 'bg-rose-500 text-white animate-pulse' :
                hoverInfo.zoneType === 'shoal' ? 'bg-amber-500 text-white' :
                'bg-slate-100 text-slate-600'
              }`}>
                {hoverInfo.zoneType === 'river' ? 'Русло' :
                 hoverInfo.zoneType === 'flooded_bank' ? 'ЗАТOПЛЕНO' :
                 hoverInfo.zoneType === 'shoal' ? 'МЕЛЬ' : 'СУША'}
              </span>
              <span className="text-xs font-bold text-slate-800 line-clamp-1">
                {hoverInfo.zoneName}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-2 text-xs">
              <div>
                <div className="text-[9px] text-slate-400 font-bold uppercase">Рельеф суши</div>
                {hoverInfo.isLoading ? (
                  <div className="h-5 w-16 bg-slate-200 animate-pulse rounded mt-0.5"></div>
                ) : (
                  <div className="font-extrabold text-slate-800 font-mono text-sm mt-0.5">
                    {hoverInfo.elevation} м
                  </div>
                )}
                <div className="text-[8px] text-slate-400">высота над морем</div>
              </div>
              <div>
                <div className="text-[9px] text-slate-400 font-bold uppercase">Глубина воды</div>
                {hoverInfo.isLoading ? (
                  <div className="h-5 w-16 bg-slate-200 animate-pulse rounded mt-0.5"></div>
                ) : (
                  <div className={`font-extrabold font-mono text-sm mt-0.5 ${zoom >= MIN_DEPTH_RENDER_ZOOM && hoverInfo.depth > 0 ? 'text-blue-600' : 'text-slate-400'}`}>
                    {zoom >= MIN_DEPTH_RENDER_ZOOM && hoverInfo.depth > 0 ? `${hoverInfo.depth} м` : '—'}
                  </div>
                )}
                <div className="text-[8px] text-slate-400">
                  {zoom >= MIN_DEPTH_RENDER_ZOOM ? 'толща водоема' : `приблизьте карту (z${MIN_DEPTH_RENDER_ZOOM}+)`}
                </div>
              </div>
            </div>

            <div className="text-[9px] font-mono text-slate-400 flex justify-between pt-1 border-t border-slate-100">
              <span>Ш: {hoverInfo.lat}°</span>
              <span>Д: {hoverInfo.lng}°</span>
            </div>

            <div className="text-[10px] pt-1 border-t border-slate-100">
              {routeStatus === 'building' ? (
                <div className="text-blue-600 font-semibold animate-pulse">
                  Строю маршрут по воде...
                </div>
              ) : routeError ? (
                <div className="text-rose-600 font-semibold">{routeError}</div>
              ) : selectedComputed ? (
                <div className="text-emerald-600 font-semibold">
                  {ROUTE_MODE_META[selectedComputed.mode].label}: {selectedComputed.result.distanceKm.toFixed(2)} км
                </div>
              ) : (
                <div className="text-slate-400">
                  Выберите режим точки и кликните по воде
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="py-2">
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Наведите курсор на любую точку карты для замера высот и глубины в реальном времени
            </p>
          </div>
        )}
      </div>

      {/* 3. COMPASS AND NORTH WIND INDICATOR */}
      <div className="absolute bottom-4 left-4 p-3 bg-white border border-slate-200/80 rounded-xl shadow-md pointer-events-none z-20 flex items-center gap-3">
        <div className="relative w-9 h-9 border border-slate-200 rounded-full flex items-center justify-center bg-slate-50">
          <Compass className="text-slate-600 animate-pulse" size={20} />
          <span className="absolute top-0 text-[7px] font-extrabold text-rose-500 leading-none">N</span>
          <span className="absolute bottom-0 text-[7px] font-bold text-slate-400 leading-none">S</span>
        </div>
        <div className="text-left leading-none">
          <div className="text-[9px] text-slate-400 font-bold uppercase tracking-wider">Направление ветра</div>
          <div className="text-xs font-bold text-slate-800 uppercase flex items-center gap-1 mt-0.5 font-mono">
            <Wind size={11} className="text-blue-500" />
            {weather.windDirection} • {weather.windSpeed} м/с
          </div>
        </div>
      </div>

      {/* 3. NAVIGATION BUTTONS (Yandex Maps Clean White Style) */}
      <div className="absolute top-4 right-4 flex flex-col gap-2 z-20 w-[260px] max-h-[calc(100%-2rem)] overflow-y-auto">
        <div className="bg-white border border-slate-200 rounded-xl shadow-md p-2.5">
          <div className="text-[10px] font-extrabold uppercase text-slate-500 tracking-wider mb-2">
            Водный навигатор
          </div>
          <div className="grid grid-cols-2 gap-2 mb-2">
            <button
              onClick={() => setRouteSelectionMode('start')}
              className={`px-2 py-1.5 rounded-md text-[11px] font-bold transition-colors ${
                routeSelectionMode === 'start'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
              }`}
              title="Выбрать старт маршрута"
            >
              Старт
            </button>
            <button
              onClick={() => setRouteSelectionMode('finish')}
              className={`px-2 py-1.5 rounded-md text-[11px] font-bold transition-colors ${
                routeSelectionMode === 'finish'
                  ? 'bg-rose-600 text-white'
                  : 'bg-rose-50 text-rose-700 hover:bg-rose-100'
              }`}
              title="Выбрать финиш маршрута"
            >
              Финиш
            </button>
          </div>

          {/* Active boat (read-only — configure in sidebar) */}
          <div className="mb-2 p-2 bg-slate-50 rounded-lg border border-slate-100">
            <div className="text-[9px] font-bold uppercase text-slate-400 mb-1">Лодка</div>
            <div className="text-[11px] font-bold text-slate-800 truncate">{resolvedBoat.name}</div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              {resolvedBoat.engineLabel} {resolvedBoat.engineHp} л.с. • {resolvedBoat.tankLiters} л
            </div>
            <div className="text-[10px] text-slate-500">
              Загрузка {currentPayloadKg} / {resolvedBoat.payloadKgMax} кг •{' '}
              {resolvedBoat.hasBlower ? 'поддув вкл' : 'поддув выкл'}
            </div>
          </div>

          <button
            onClick={clearRouteSelection}
            className="w-full px-2 py-1.5 rounded-md text-[11px] font-bold bg-slate-100 text-slate-700 hover:bg-slate-200 transition-colors"
            title="Очистить точки маршрута"
          >
            Очистить маршрут
          </button>
          <div className="mt-2 text-[10px] text-slate-500">
            Активный режим: {routeSelectionMode === 'start' ? 'старт' : routeSelectionMode === 'finish' ? 'финиш' : 'авто'}
          </div>
        </div>

        {(computedRoutes.length > 0 || routeStatus === 'building') && (
          <RouteCards
            routes={computedRoutes}
            selectedMode={selectedRouteMode}
            onSelect={setSelectedRouteMode}
            onSave={onSaveRoute ? handleSaveRoute : undefined}
            isBuilding={routeStatus === 'building'}
            windMps={windMps}
            windStatus={windStatus}
            dataSources={dataSources}
            activeBoat={resolvedBoat}
            currentPayloadKg={currentPayloadKg}
          />
        )}

        <div className="flex flex-col bg-white border border-slate-200 rounded-xl shadow-md overflow-hidden">
          <button 
            onClick={handleZoomIn}
            className="p-2.5 hover:bg-slate-50 border-b border-slate-100 text-slate-600 transition-colors"
            title="Приблизить карту"
          >
            <Maximize2 size={15} />
          </button>
          <button 
            onClick={handleZoomOut}
            className="p-2.5 hover:bg-slate-50 border-b border-slate-100 text-slate-600 transition-colors"
            title="Отдалить карту"
          >
            <Minimize2 size={15} />
          </button>
          <button 
            onClick={handleResetView}
            className="py-1.5 text-[9px] font-bold text-slate-500 hover:bg-slate-50 text-center transition-colors font-mono"
            title="Сбросить на Сибирь"
          >
            ЦЕНТР
          </button>
        </div>

      </div>

      {/* 4. DYNAMIC ACCESSIBLE SLIDER ON MAP (Ручной переключатель уровня воды) */}
      <div className="absolute bottom-4 right-4 bg-white p-3 border border-slate-200 rounded-xl shadow-md z-20 w-[240px] text-left">
        <div className="flex justify-between items-center text-xs mb-1">
          <span className="font-bold text-slate-700 flex items-center gap-1">
            <Activity size={13} className="text-blue-500 animate-pulse" /> Уровень воды (ручной)
          </span>
          <span className="font-mono font-bold text-blue-600 text-xs">
            {relativeWaterLevel > 0 ? `+${relativeWaterLevel}` : relativeWaterLevel} см
          </span>
        </div>
        
        {onWaterLevelChange && (
          <input 
            type="range"
            min="-900"
            max="600"
            value={waterState.currentLevel}
            onChange={(e) => onWaterLevelChange(parseInt(e.target.value))}
            className="w-full h-1 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-blue-500"
          />
        )}
        
        <div className="flex justify-between text-[8px] text-slate-400 font-mono font-bold mt-1">
          <span>-500см</span>
          <span>0см (База)</span>
          <span className="text-rose-500">+1000см</span>
        </div>
      </div>
    </div>
  );
}
