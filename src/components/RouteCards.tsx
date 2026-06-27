import type { ReactNode } from 'react';
import { BoatProfile, ComputedRoute, RouteMode } from '../types';
import { ROUTE_MODE_META } from '../utils/routeModes';
import { getBoatFuelRate } from '../utils/boatProfiles';
import {
  AlertTriangle,
  Clock,
  Fuel,
  Gauge,
  Route as RouteIcon,
  ShieldAlert,
  Save,
  Loader2,
  Ship
} from 'lucide-react';

interface RouteCardsProps {
  routes: ComputedRoute[];
  selectedMode: RouteMode | null;
  onSelect: (mode: RouteMode) => void;
  onSave?: () => void;
  isBuilding: boolean;
  windMps: number | null;
  windStatus: 'idle' | 'loading' | 'ok' | 'unavailable';
  dataSources: string[];
  activeBoat: BoatProfile;
  currentPayloadKg: number;
}

function formatHours(hours: number): string {
  if (!Number.isFinite(hours) || hours <= 0) return '—';
  const totalMinutes = Math.round(hours * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h <= 0) return `${m} мин`;
  return `${h} ч ${m} мин`;
}

function MetricRow({
  icon,
  label,
  value
}: {
  icon: ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-center justify-between gap-2 text-[11px]">
      <span className="flex items-center gap-1.5 text-slate-500">
        {icon}
        {label}
      </span>
      <span className="font-bold font-mono text-slate-800">{value}</span>
    </div>
  );
}

export default function RouteCards({
  routes,
  selectedMode,
  onSelect,
  onSave,
  isBuilding,
  windMps,
  windStatus,
  dataSources,
  activeBoat,
  currentPayloadKg
}: RouteCardsProps) {
  const fuelRate = getBoatFuelRate(activeBoat, currentPayloadKg);

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-md p-2.5">
      <div className="flex items-center justify-between mb-2">
        <div className="text-[10px] font-extrabold uppercase text-slate-500 tracking-wider flex items-center gap-1.5">
          <RouteIcon size={12} className="text-blue-500" />
          Результат расчёта
        </div>
        {isBuilding && (
          <Loader2 size={13} className="text-blue-500 animate-spin" />
        )}
      </div>

      <div className="mb-2 p-2 bg-slate-50 rounded-lg border border-slate-100">
        <div className="flex items-center gap-1.5 text-[10px] font-bold text-slate-700 mb-1">
          <Ship size={11} className="text-blue-500" />
          {activeBoat.name}
        </div>
        <div className="text-[9px] text-slate-500 leading-relaxed">
          Расход {activeBoat.fuelLitersPerKmMin}–{activeBoat.fuelLitersPerKmMax} л/км
          (≈{fuelRate.toFixed(2)} в расчёте) • бак {activeBoat.tankLiters} л
        </div>
        <div className="text-[9px] text-slate-500 leading-relaxed">
          Загрузка {currentPayloadKg} / {activeBoat.payloadKgMax} кг •{' '}
          {activeBoat.hasBlower ? 'с поддувом' : 'без поддува'}
        </div>
      </div>

      <div className="space-y-2">
        {routes.map((route) => {
          const meta = ROUTE_MODE_META[route.mode];
          const metrics = route.metrics;
          const isSelected = route.mode === selectedMode;
          return (
            <button
              key={route.mode}
              onClick={() => onSelect(route.mode)}
              className={`w-full text-left rounded-lg border p-2 transition-all ${
                isSelected
                  ? 'border-blue-400 bg-blue-50/60 shadow-sm'
                  : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between mb-1.5">
                <span className="flex items-center gap-1.5 text-xs font-extrabold text-slate-800">
                  <span
                    className="inline-block w-2.5 h-2.5 rounded-full"
                    style={{ backgroundColor: meta.color }}
                  />
                  {meta.label}
                </span>
                <span className="font-mono font-bold text-[11px] text-slate-600">
                  {route.result.distanceKm.toFixed(2)} км
                </span>
              </div>

              {metrics ? (
                <div className="space-y-1">
                  <MetricRow
                    icon={<Clock size={11} />}
                    label="Время"
                    value={formatHours(metrics.timeHours)}
                  />
                  <MetricRow
                    icon={<Fuel size={11} />}
                    label="Расход"
                    value={`${metrics.fuelLiters.toFixed(0)} л`}
                  />
                  <MetricRow
                    icon={<Fuel size={11} />}
                    label="Остаток топлива"
                    value={`${metrics.fuelLeftLiters.toFixed(0)} л`}
                  />
                  <MetricRow
                    icon={<Gauge size={11} />}
                    label="Запас хода"
                    value={`${metrics.rangeKm.toFixed(0)} км`}
                  />
                  <MetricRow
                    icon={<ShieldAlert size={11} />}
                    label="Риск"
                    value={metrics.riskScore.toFixed(1)}
                  />
                  <MetricRow
                    icon={<AlertTriangle size={11} />}
                    label="Опасные участки"
                    value={`${metrics.dangerousSegmentsCount}`}
                  />
                </div>
              ) : (
                <div className="text-[10px] text-slate-400">Нет данных по метрикам</div>
              )}

              {route.warnings.length > 0 && (
                <div className="mt-1.5 space-y-1 border-t border-slate-100 pt-1.5">
                  {route.warnings.map((warning) => (
                    <div
                      key={`${route.mode}-${warning.type}`}
                      className={`flex items-start gap-1 text-[10px] leading-tight ${
                        warning.severity === 'critical' ? 'text-rose-600' : 'text-amber-600'
                      }`}
                    >
                      <AlertTriangle size={10} className="shrink-0 mt-0.5" />
                      <span>{warning.message}</span>
                    </div>
                  ))}
                </div>
              )}
            </button>
          );
        })}
      </div>

      <div className="mt-2 pt-2 border-t border-slate-100 text-[9px] text-slate-400 leading-relaxed">
        <div>
          Ветер (старт):{' '}
          {windStatus === 'ok' && windMps !== null
            ? `${windMps.toFixed(1)} м/с (Open-Meteo)`
            : windStatus === 'loading'
              ? 'загрузка…'
              : windStatus === 'unavailable'
                ? 'нет данных'
                : '—'}
        </div>
        {dataSources.length > 0 && <div>Источники: {dataSources.join(', ')}</div>}
      </div>

      {onSave && (
        <button
          onClick={onSave}
          disabled={!selectedMode}
          className="mt-2 w-full flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-md text-[11px] font-bold bg-blue-600 text-white hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 transition-colors"
        >
          <Save size={12} />
          Сохранить маршрут
        </button>
      )}
    </div>
  );
}
