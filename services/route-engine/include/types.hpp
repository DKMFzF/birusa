#pragma once

#include <optional>
#include <string>
#include <vector>

namespace hydromap {

enum class RouteMode { Fast, Economy, Shortest, Safe };

enum class BlowerMode { Off, On };

enum class SurfaceType { River, Reservoir, Lake, Shoal, FloodedBank };

enum class WarningType {
  LowFuel,
  HighRisk,
  Shoal,
  Rocks,
  PlaningLoss,
  StrongWind,
  Overload,
  NearCapacity
};

enum class WarningSeverity { Warning, Critical };

RouteMode parseRouteMode(const std::string& value);
BlowerMode parseBlowerMode(const std::string& value);
SurfaceType parseSurfaceType(const std::string& value);
std::string toString(RouteMode mode);
std::string toString(BlowerMode mode);
std::string toString(SurfaceType surface);
std::string toString(WarningType type);

struct BlowerConfig {
  BlowerMode mode = BlowerMode::Off;
  double kLoad = 1.0;
  bool allowHard = false;
};

struct BoatProfile {
  std::string id;
  std::string name;
  double lengthM = 6.9;
  double widthM = 2.45;
  int maxCrew = 6;
  std::string engineLabel;
  double engineHp = 280.0;
  double tankLiters = 370.0;
  double fuelLitersPerKmMin = 0.7;
  double fuelLitersPerKmMax = 1.0;
  double payloadKgMin = 1000.0;
  double payloadKgMax = 1500.0;
  double reserveRatio = 0.2;
  bool hasBlower = false;
};

struct BoatRoutingContext {
  double fuelLitersPerKm = 0.0;
  BlowerConfig blower{};
  double minDepthM = 0.2;
  double speedFactor = 1.0;
  double loadSpeedFactor = 1.0;
  double loadLevel = 0.0;
  double fuelMassKg = 0.0;
  double totalMassKg = 0.0;
  double payloadKg = 0.0;
  double payloadKgMax = 0.0;
  double payloadKgMin = 0.0;
  double tankLiters = 0.0;
  double reserveRatio = 0.2;
};

struct CellRouteProfile {
  SurfaceType surface = SurfaceType::River;
  bool passable = true;
  double depthM = 0.0;
  double kSurf = 1.0;
  double risk = 0.0;
  double speedKmh = 38.0;
  bool planing = true;
  bool hard = false;
};

struct SurfaceSegment {
  SurfaceType surface = SurfaceType::River;
  double distanceKm = 0.0;
  std::optional<double> avgDepthM;
  std::optional<bool> dangerous;
  std::optional<bool> blocked;
  std::optional<bool> hardSurface;
  std::optional<bool> planingPossible;
  std::optional<double> riskScore;
};

struct RouteMetrics {
  double distanceKm = 0.0;
  double timeHours = 0.0;
  double fuelLiters = 0.0;
  double fuelLeftLiters = 0.0;
  double rangeKm = 0.0;
  double riskScore = 0.0;
  int dangerousSegmentsCount = 0;
  int blockedSegmentsCount = 0;
  double payloadKg = 0.0;
  double payloadKgMax = 0.0;
};

struct RouteWarning {
  WarningType type = WarningType::LowFuel;
  WarningSeverity severity = WarningSeverity::Warning;
  std::string message;
};

struct ModeAnalysis {
  RouteMode mode = RouteMode::Fast;
  RouteMetrics metrics{};
  std::vector<RouteWarning> warnings;
};

struct ConfigImpactDelta {
  RouteMode mode = RouteMode::Fast;
  double timeHoursDelta = 0.0;
  double fuelLitersDelta = 0.0;
  double riskScoreDelta = 0.0;
  int warningsAdded = 0;
  int warningsRemoved = 0;
  bool routePassabilityChanged = false;
};

}
