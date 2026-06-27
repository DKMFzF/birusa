# ГидроМониторинг Енисея

ссылка на деплой: http://45.80.71.44:3000/
ссылка на презу: https://disk.yandex.ru/d/Ni0OyqUv4TgzMQ 

Интерактивная карта гидрологического мониторинга Енисейского бассейна (Красноярский край): уровни воды, лёд, погода, глубины GEBCO, OSM-подложки и построение маршрутов по воде для аэролодки.

## Быстрый старт

```bash
npm install
npm run dev
```

Приложение: http://localhost:3000

| Команда | Назначение |
|---------|------------|
| `npm run dev` | Express + Vite (HMR) |
| `npm run build` | Сборка клиента и сервера в `dist/` |
| `npm start` | Продакшен-сервер |
| `npm run lint` | Проверка типов (`tsc --noEmit`) |

## Карта репозитория

```
zalupa2/
├── server.ts                 # Express: /api/health, раздача Vite или dist
├── index.html                # Точка входа SPA
├── metadata.json             # Метаданные приложения (название, описание)
│
├── src/
│   ├── main.tsx              # React root
│   ├── App.tsx               # Состояние сценария, связывает карту и сайдбар
│   ├── types.ts              # Доменные типы: гидрология, маршруты, лодки
│   ├── index.css             # Tailwind + глобальные стили
│   │
│   ├── components/
│   │   ├── HydroMap.tsx      # Leaflet-карта, слои, маршрутизация, UI карты
│   │   ├── SearchSidebar.tsx # Панель: сценарий, слои, лодки, сохранённые маршруты
│   │   └── RouteCards.tsx    # Карточки рассчитанных маршрутов
│   │
│   └── utils/
│       ├── waterRouting.ts   # A* по OSM-воде, batch-маршруты, коридоры
│       ├── waterTiles.ts     # WaterTileStore — тайлы OSM water layer
│       ├── elevationTiles.ts # DemTileStore — GEBCO/рельеф для глубин
│       ├── osmOverlays.ts    # Полигоны болот и ледников из OSM
│       ├── routeModes.ts     # Режимы (fast/economy/shortest/safe), метрики, предупреждения
│       ├── boatProfiles.ts   # Профили лодок, нагрузка, расход топлива
│       ├── depthPalettes.ts  # Цветовые схемы глубин
│       ├── savedRoutes.ts    # localStorage: сохранение / импорт / экспорт маршрутов
│       └── weather.ts        # Вспомогательные расчёты погоды
│
└── docs/
    ├── promt.md              # Исходное ТЗ прототипа «Цифровой штурман»
    └── newDate.json          # Справочные данные
```

## Поток данных

```
SearchSidebar ──state──► App ──props──► HydroMap
                              │
                              ├── WaterTileStore  ◄── OSM water tiles
                              ├── DemTileStore    ◄── GEBCO elevation tiles
                              ├── osmOverlays     ◄── wetland / glacier
                              │
                              └── waterRouting (A*)
                                    ▲
                                    │ isWater, sampleDepth, boat context
                                    └── routeModes + boatProfiles
```

1. **App** держит центральное состояние: уровни воды по водоёмам, лёд, погода, конфиг слоёв, профили лодок, сохранённые маршруты.
2. **HydroMap** рендерит Leaflet, подгружает тайлы, рисует оверлеи и по запросу вызывает `findAutomaticWaterRoutesBatch`.
3. **SearchSidebar** управляет сценарием (ГЭС, уровни, лёд) и настройками маршрутизации без прямой работы с картой.

## Ключевые модули

| Модуль | Ответственность |
|--------|-----------------|
| `types.ts` | `WaterLevelState`, `IceState`, `WaterRouteResult`, `BoatProfile`, `RouteMode` |
| `waterRouting.ts` | Поиск пути по водной сетке OSM; snap к воде; lateral corridor |
| `waterTiles.ts` | Декодирование пикселей OSM, кэш тайлов, выбор zoom для routing |
| `elevationTiles.ts` | DEM-тайлы, интерполяция высоты/глубины по координате |
| `routeModes.ts` | Веса рёбер A*, метрики маршрута, предупреждения (мелководье, лёд, ветер) |
| `boatProfiles.ts` | Черновик/груз/мощность → `BoatRoutingContext` для роутера |
| `HydroMap.tsx` | Вся карта: маркеры, построение, визуализация маршрутов и слоёв |
| `SearchSidebar.tsx` | Сценарий гидрологии, переключатели слоёв, CRUD лодок и маршрутов |

## Внешние источники данных

- **OpenStreetMap** — подложка карты, водная маска, болота, ледники
- **GEBCO** — батиметрия / рельеф дна (слой глубин)
- Расчёты выполняются **локально в браузере**; сервер только раздаёт статику и `/api/health`

## Стек

React 19 · TypeScript · Vite · Tailwind CSS 4 · Leaflet · Express · Motion · Lucide

## Переменные окружения

Скопируйте `.env.example` в `.env` при необходимости. Для локальной работы карты ключи не обязательны — приложение offline-first относительно маршрутизации и тайлов.
