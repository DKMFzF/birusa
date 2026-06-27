import { useState, useMemo, useEffect } from 'react';
import { 
  WaterLevelState, 
  WaterLevelsByBody,
  IceState, 
  WeatherData, 
  MapLayerConfig, 
  MapViewType, 
  MonitoringStation,
  DepthPaletteId,
  SavedRoute,
  BoatProfile
} from './types';
import HydroMap from './components/HydroMap';
import SearchSidebar from './components/SearchSidebar';
import {
  loadSavedRoutes,
  persistSavedRoutes,
  exportSavedRoutes,
  importSavedRoutesFromFile
} from './utils/savedRoutes';
import {
  loadBoatProfiles,
  loadSelectedBoatId,
  persistBoatProfiles,
  persistSelectedBoatId,
  DEFAULT_BOAT_ID,
  COMPETITION_BOAT_PRESET
} from './utils/boatProfiles';
import { 
  ShieldAlert
} from 'lucide-react';

const BASE_SCENARIO_LEVEL = -400;

const DEFAULT_WATER_LEVELS_BY_BODY: WaterLevelsByBody = {
  river: BASE_SCENARIO_LEVEL,
  reservoir: BASE_SCENARIO_LEVEL,
  lakeBele: BASE_SCENARIO_LEVEL,
  lakeShira: BASE_SCENARIO_LEVEL,
  lakeTagar: BASE_SCENARIO_LEVEL
};

function applyGlobalLevel(level: number, levelsByBody: WaterLevelsByBody = DEFAULT_WATER_LEVELS_BY_BODY): WaterLevelsByBody {
  return {
    ...levelsByBody,
    river: level,
    reservoir: level,
    lakeBele: level,
    lakeShira: level,
    lakeTagar: level
  };
}

export default function App() {
  // 1. Central Hydrology and Environmental States (Yenisey / Krasnoyarsk context)
  const [waterState, setWaterState] = useState<WaterLevelState>({
    currentLevel: BASE_SCENARIO_LEVEL,
    targetLevel: BASE_SCENARIO_LEVEL,
    isGesGatesOpen: false,
    gesDischargeRate: 2600, // starting discharge in m³/s
    levelsByBody: DEFAULT_WATER_LEVELS_BY_BODY
  });

  const [iceState, setIceState] = useState<IceState>({
    averageThickness: 0,
    iceCoverage: 0,
    iceType: 'none',
    crackRisk: 'low'
  });

  const [weather, setWeather] = useState<WeatherData>({
    temperature: 22,
    windSpeed: 3,
    windDirection: 'SW',
    precipitation: 'none',
    humidity: 55,
    pressure: 745
  });

  const [layers, setLayers] = useState<MapLayerConfig>({
    water: true,
    ice: true,
    weather: true,
    shipping: true,
    stations: true,
    depth: true,
    swamps: false,
    glaciers: false
  });

  const [viewType, setViewType] = useState<MapViewType>('scheme');
  const [selectedStation, setSelectedStation] = useState<MonitoringStation | null>(null);
  const [depthPalette, setDepthPalette] = useState<DepthPaletteId>('classic');
  const [savedRoutes, setSavedRoutes] = useState<SavedRoute[]>([]);
  const [routeToLoad, setRouteToLoad] = useState<SavedRoute | null>(null);
  const [boats, setBoats] = useState<BoatProfile[]>([]);
  const [selectedBoatId, setSelectedBoatId] = useState<string>(DEFAULT_BOAT_ID);
  const [currentPayloadKg, setCurrentPayloadKg] = useState(1000);
  const [previewBoat, setPreviewBoat] = useState<BoatProfile | null>(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);

  useEffect(() => {
    setSavedRoutes(loadSavedRoutes());
    const loadedBoats = loadBoatProfiles();
    setBoats(loadedBoats);
    setSelectedBoatId(loadSelectedBoatId(loadedBoats));
  }, []);

  const handleSaveRoute = (route: SavedRoute) => {
    setSavedRoutes((prev) => {
      const next = [route, ...prev];
      persistSavedRoutes(next);
      return next;
    });
  };

  const handleDeleteRoute = (id: string) => {
    setSavedRoutes((prev) => {
      const next = prev.filter((item) => item.id !== id);
      persistSavedRoutes(next);
      return next;
    });
  };

  const handleImportRoutes = async (file: File) => {
    const imported = await importSavedRoutesFromFile(file);
    if (!imported) return;
    setSavedRoutes((prev) => {
      const existingIds = new Set(prev.map((item) => item.id));
      const merged = [...imported.filter((item) => !existingIds.has(item.id)), ...prev];
      persistSavedRoutes(merged);
      return merged;
    });
  };

  const handleSaveBoats = (nextBoats: BoatProfile[]) => {
    setBoats(nextBoats);
    persistBoatProfiles(nextBoats);
  };

  const handleSelectBoatId = (id: string) => {
    setSelectedBoatId(id);
    persistSelectedBoatId(id);
  };

  const handleLoadSavedRoute = (route: SavedRoute) => {
    if (route.boatId && boats.some((b) => b.id === route.boatId)) {
      handleSelectBoatId(route.boatId);
    }
    if (route.payloadKg != null) {
      setCurrentPayloadKg(route.payloadKg);
    }
    setRouteToLoad(route);
  };

  const activeBoat = useMemo(
    () => boats.find((b) => b.id === selectedBoatId) ?? boats[0],
    [boats, selectedBoatId]
  );

  const effectiveBoat = useMemo(
    () => previewBoat ?? activeBoat ?? COMPETITION_BOAT_PRESET,
    [previewBoat, activeBoat]
  );

  // 2. Monitoring Stations Data Synchronization with real-world Yenisey physics
  const getRecalculatedStations = (): MonitoringStation[] => {
    const baseLevel = waterState.levelsByBody.river;
    const discharge = waterState.gesDischargeRate;

    // We calculate levels at different gauge stations along the Yenisey river:
    return [
      {
        id: 'divnogorsk',
        name: 'г. Дивногорск (ниже Красноярской ГЭС)',
        lat: 55.9597,
        lng: 92.3688,
        // Extremely dependent on the direct GES discharge
        currentLevel: Math.round((discharge - 2000) * 0.05 + baseLevel * 0.3),
        trend: discharge > 3500 ? 'up' : discharge < 2200 ? 'down' : 'stable',
        isCritical: Math.round((discharge - 2000) * 0.05 + baseLevel * 0.3) >= 450,
        stationType: 'river',
        criticalLevelHigh: 450,
        criticalLevelLow: -30
      },
      {
        id: 'krasnoyarsk',
        name: 'г. Красноярск (остров Отдыха)',
        lat: 56.0090,
        lng: 92.8970,
        // Highly dependent on GES discharge + tributary inputs
        currentLevel: Math.round((discharge - 2000) * 0.042 + baseLevel * 0.45),
        trend: discharge > 3000 ? 'up' : discharge < 2400 ? 'down' : 'stable',
        isCritical: Math.round((discharge - 2000) * 0.042 + baseLevel * 0.45) >= 500,
        stationType: 'river',
        criticalLevelHigh: 500,
        criticalLevelLow: -50
      },
      {
        id: 'yeniseysk',
        name: 'г. Енисейск (Средний Енисей)',
        lat: 58.4520,
        lng: 92.1830,
        // Spring thaw and ice jams cause extreme water level rises here (up to 8-10 meters!)
        currentLevel: Math.round(
          baseLevel * 1.1 + 
          (iceState.averageThickness > 35 && weather.temperature > -5 ? 280 : 0) // Ice jam water pileup effect
        ),
        trend: baseLevel > 200 ? 'up' : baseLevel < 50 ? 'down' : 'stable',
        isCritical: Math.round(baseLevel * 1.1 + (iceState.averageThickness > 35 && weather.temperature > -5 ? 280 : 0)) >= 800,
        stationType: 'river',
        criticalLevelHigh: 800,
        criticalLevelLow: -100
      },
      {
        id: 'igarka',
        name: 'г. Игарка (Заполярный Енисей)',
        lat: 67.4667,
        lng: 86.5333,
        currentLevel: Math.round(baseLevel * 1.25),
        trend: baseLevel > 250 ? 'up' : 'stable',
        isCritical: Math.round(baseLevel * 1.25) >= 1200,
        stationType: 'river',
        criticalLevelHigh: 1200,
        criticalLevelLow: -150
      },
      {
        id: 'dudinka',
        name: 'г. Дудинка (Устье Енисея)',
        lat: 69.4000,
        lng: 86.1833,
        currentLevel: Math.round(baseLevel * 1.4),
        trend: baseLevel > 300 ? 'up' : 'stable',
        isCritical: Math.round(baseLevel * 1.4) >= 1400,
        stationType: 'river',
        criticalLevelHigh: 1400,
        criticalLevelLow: -200
      }
    ];
  };

  const stations = useMemo(() => getRecalculatedStations(), [
    waterState.levelsByBody.river,
    waterState.gesDischargeRate,
    iceState.averageThickness,
    weather.temperature
  ]);
  const currentSelectedStationObj = selectedStation 
    ? stations.find(s => s.id === selectedStation.id) || null 
    : null;

  return (
    <div className="h-screen w-screen overflow-hidden bg-[#f8fafc] text-slate-800 font-sans flex flex-col transition-colors duration-300">
      <main className={`flex-1 min-h-0 w-full flex flex-col transition-all duration-300 ${isSidebarOpen ? 'p-2 lg:p-3 gap-3' : 'p-0 gap-0'}`}>
        
        {/* Dynamic warning banner if flooding or severe GES discharges are active */}
        {waterState.gesDischargeRate >= 7000 && (
          <div className="p-4 bg-rose-500/5 border border-rose-500/20 text-rose-700 rounded-2xl text-xs flex gap-3.5 items-start text-left shadow-sm">
            <ShieldAlert className="shrink-0 text-rose-500 mt-0.5" size={20} />
            <div>
              <strong className="font-extrabold text-rose-800 text-sm">Внимание! Чрезвычайный холостой водосброс Красноярской ГЭС</strong> 
              <p className="mt-1 text-slate-600">
                Расход воды через плотину увеличен до <strong className="text-rose-700">{waterState.gesDischargeRate} м³/с</strong>. Открыты водосбросные пролеты. 
                Угроза подтопления пониженных участков Красноярска, Дивногорска и прибрежных дачных поселков ниже по течению Енисея. Набережные города залиты водой!
              </p>
            </div>
          </div>
        )}

        {/* TOP LEVEL: SIDEPANEL & INTERACTIVE LEAFLET GEO-MAP CONTAINER */}
        <div className={`flex-1 min-h-0 flex flex-col md:flex-row transition-all duration-300 ${isSidebarOpen ? 'gap-3' : 'gap-0'}`}>
          {/* Yandex Maps-style side search & presets console */}
          {isSidebarOpen && (
          <SearchSidebar
            onCollapse={() => setIsSidebarOpen(false)}
            waterState={waterState}
            setWaterState={setWaterState}
            iceState={iceState}
            setIceState={setIceState}
            weather={weather}
            setWeather={setWeather}
            layers={layers}
            setLayers={setLayers}
            viewType={viewType}
            setViewType={setViewType}
            stations={stations}
            selectedStation={currentSelectedStationObj}
            onStationSelect={setSelectedStation}
            depthPalette={depthPalette}
            setDepthPalette={setDepthPalette}
            savedRoutes={savedRoutes}
            onLoadSavedRoute={handleLoadSavedRoute}
            onDeleteSavedRoute={handleDeleteRoute}
            onExportSavedRoutes={() => exportSavedRoutes(savedRoutes)}
            onImportSavedRoutes={handleImportRoutes}
            boats={boats}
            selectedBoatId={selectedBoatId}
            onSelectBoatId={handleSelectBoatId}
            onSaveBoats={handleSaveBoats}
            currentPayloadKg={currentPayloadKg}
            setCurrentPayloadKg={setCurrentPayloadKg}
            onPreviewBoatChange={setPreviewBoat}
          />
          )}

          {/* Interactive OSM Geo Map */}
          <div className="flex-1 min-h-0 flex flex-col">
            <HydroMap
              isSidebarOpen={isSidebarOpen}
              onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)}
              waterState={waterState}
              iceState={iceState}
              weather={weather}
              layers={layers}
              viewType={viewType}
              stations={stations}
              onStationSelect={setSelectedStation}
              selectedStationId={selectedStation ? selectedStation.id : null}
              depthPalette={depthPalette}
              onSaveRoute={handleSaveRoute}
              loadRouteRequest={routeToLoad}
              onLoadRouteConsumed={() => setRouteToLoad(null)}
              onWaterLevelChange={(level) => setWaterState(prev => ({
                ...prev,
                currentLevel: level,
                levelsByBody: applyGlobalLevel(level, prev.levelsByBody)
              }))}
              activeBoat={effectiveBoat}
              currentPayloadKg={currentPayloadKg}
            />
          </div>
        </div>

      </main>
    </div>
  );
}
