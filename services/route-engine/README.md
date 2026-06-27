# Route Engine (C++)

Микросервис математического анализа маршрутов для «ГидроМониторинг Енисея». Портирование логики из `src/utils/routeModes.ts` и `src/utils/boatProfiles.ts`.

A* и работа с OSM-тайлами остаются в браузере; этот сервис отвечает за **расчёт влияния конфигурации** (лодка, загрузка, поддув, режим) на стоимость рёбер, метрики и предупреждения.

## Запуск

```bash
# только route-engine
docker compose up route-engine --build

# route-engine + веб-приложение
docker compose --profile full up --build
```

Сервис: http://localhost:8080

## API

| Метод | Путь | Назначение |
|-------|------|------------|
| GET | `/health` | Проверка живости |
| GET | `/api/v1/capabilities` | Режимы, поверхности, список эндпоинтов |
| POST | `/api/v1/boat/context` | Контекст лодки: расход, скорость, minDepth |
| POST | `/api/v1/route/surface-profile` | Профиль ячейки по типу поверхности и глубине |
| POST | `/api/v1/route/edge-weight` | Вес ребра для A* (время / топливо / риск / длина) |
| POST | `/api/v1/route/metrics` | Метрики одного маршрута в заданном режиме |
| POST | `/api/v1/route/analyze` | Анализ сразу для 4 режимов |
| POST | `/api/v1/route/compare-config` | Дельта при смене конфигурации |

### Пример: анализ маршрута

```bash
curl -s http://localhost:8080/api/v1/route/analyze \
  -H 'Content-Type: application/json' \
  -d '{
    "boat": {
      "engineHp": 280,
      "tankLiters": 370,
      "fuelLitersPerKmMin": 0.7,
      "fuelLitersPerKmMax": 1.0,
      "payloadKgMin": 1000,
      "payloadKgMax": 1500,
      "reserveRatio": 0.2,
      "hasBlower": false
    },
    "payloadKg": 1200,
    "blowerMode": "off",
    "windMps": 8,
    "segments": [
      {"surface": "river", "distanceKm": 12.5, "avgDepthM": 2.1},
      {"surface": "shoal", "distanceKm": 1.2, "avgDepthM": 0.45, "hardSurface": true}
    ]
  }' | jq
```

### Пример: сравнение конфигураций (без поддува vs с поддувом)

```bash
curl -s http://localhost:8080/api/v1/route/compare-config \
  -H 'Content-Type: application/json' \
  -d '{
    "mode": "economy",
    "segments": [
      {"surface": "shoal", "distanceKm": 3.0, "avgDepthM": 0.6, "hardSurface": true}
    ],
    "baseline": {
      "boat": {"engineHp": 280, "tankLiters": 370, "fuelLitersPerKmMin": 0.7, "fuelLitersPerKmMax": 1.0, "payloadKgMax": 1500, "payloadKgMin": 1000, "hasBlower": true},
      "payloadKg": 1100,
      "blowerMode": "off"
    },
    "alternative": {
      "boat": {"engineHp": 280, "tankLiters": 370, "fuelLitersPerKmMin": 0.7, "fuelLitersPerKmMax": 1.0, "payloadKgMax": 1500, "payloadKgMin": 1000, "hasBlower": true},
      "payloadKg": 1100,
      "blowerMode": "on"
    }
  }' | jq
```

## Математическая модель

- **Вес ребра** (`getEdgeWeight`): зависит от режима (`fast` → время, `economy` → топливо, `safe` → риск, `shortest` → расстояние), поддува (`kLoad`, `allowHard`) и профиля поверхности.
- **Контекст лодки**: `speedFactor = engineHp/280`, `loadSpeedFactor` от массы, `minDepthM` от загрузки, `fuelLitersPerKm` от loadLevel и объёма бака.
- **Метрики**: Σ расхода, Σ времени, запас хода, суммарный риск, счётчики опасных/заблокированных сегментов.
- **Предупреждения**: перегруз, низкое топливо, мелководье, жёсткие участки, потеря глиссирования, сильный ветер.

## Переменные окружения

| Переменная | По умолчанию | Описание |
|------------|--------------|----------|
| `ROUTE_ENGINE_HOST` | `0.0.0.0` | Адрес bind |
| `ROUTE_ENGINE_PORT` | `8080` | Порт HTTP |

## Локальная сборка (без Docker)

```bash
cd services/route-engine
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build
./build/route_engine
```
