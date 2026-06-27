#include "json_io.hpp"

#include <stdexcept>

namespace hydromap {

namespace {

double readNumber(const nlohmann::json& json, const char* key, double fallback = 0.0) {
  if (!json.contains(key)) {
    return fallback;
  }
  return json.at(key).get<double>();
}

std::optional<double> readOptionalNumber(const nlohmann::json& json, const char* key) {
  if (!json.contains(key) || json.at(key).is_null()) {
    return std::nullopt;
  }
  return json.at(key).get<double>();
}

std::optional<bool> readOptionalBool(const nlohmann::json& json, const char* key) {
  if (!json.contains(key) || json.at(key).is_null()) {
    return std::nullopt;
  }
  return json.at(key).get<bool>();
}

}

nlohmann::json toJson(const BlowerConfig& blower) {
  return {
      {"mode", toString(blower.mode)},
      {"kLoad", blower.kLoad},
      {"allowHard", blower.allowHard},
  };
}

nlohmann::json toJson(const BoatRoutingContext& ctx) {
  return {
      {"fuelLitersPerKm", ctx.fuelLitersPerKm},
      {"blower", toJson(ctx.blower)},
      {"minDepthM", ctx.minDepthM},
      {"speedFactor", ctx.speedFactor},
      {"loadSpeedFactor", ctx.loadSpeedFactor},
      {"loadLevel", ctx.loadLevel},
      {"fuelMassKg", ctx.fuelMassKg},
      {"totalMassKg", ctx.totalMassKg},
      {"payloadKg", ctx.payloadKg},
      {"payloadKgMax", ctx.payloadKgMax},
      {"payloadKgMin", ctx.payloadKgMin},
      {"tankLiters", ctx.tankLiters},
      {"reserveRatio", ctx.reserveRatio},
  };
}

nlohmann::json toJson(const CellRouteProfile& profile) {
  return {
      {"surface", toString(profile.surface)},
      {"passable", profile.passable},
      {"depthM", profile.depthM},
      {"kSurf", profile.kSurf},
      {"risk", profile.risk},
      {"speedKmh", profile.speedKmh},
      {"planing", profile.planing},
      {"hard", profile.hard},
  };
}

nlohmann::json toJson(const RouteMetrics& metrics) {
  return {
      {"distanceKm", metrics.distanceKm},
      {"timeHours", metrics.timeHours},
      {"fuelLiters", metrics.fuelLiters},
      {"fuelLeftLiters", metrics.fuelLeftLiters},
      {"rangeKm", metrics.rangeKm},
      {"riskScore", metrics.riskScore},
      {"dangerousSegmentsCount", metrics.dangerousSegmentsCount},
      {"blockedSegmentsCount", metrics.blockedSegmentsCount},
      {"payloadKg", metrics.payloadKg},
      {"payloadKgMax", metrics.payloadKgMax},
  };
}

nlohmann::json toJson(const RouteWarning& warning) {
  return {
      {"type", toString(warning.type)},
      {"severity", warning.severity == WarningSeverity::Critical ? "critical" : "warning"},
      {"message", warning.message},
  };
}

nlohmann::json toJson(const ModeAnalysis& analysis) {
  nlohmann::json warnings = nlohmann::json::array();
  for (const auto& warning : analysis.warnings) {
    warnings.push_back(toJson(warning));
  }
  return {
      {"mode", toString(analysis.mode)},
      {"label", routeModeMeta(analysis.mode).label},
      {"metrics", toJson(analysis.metrics)},
      {"warnings", warnings},
      {"passable", analysis.metrics.blockedSegmentsCount == 0},
  };
}

nlohmann::json toJson(const ConfigImpactDelta& delta) {
  return {
      {"mode", toString(delta.mode)},
      {"timeHoursDelta", delta.timeHoursDelta},
      {"fuelLitersDelta", delta.fuelLitersDelta},
      {"riskScoreDelta", delta.riskScoreDelta},
      {"warningsAdded", delta.warningsAdded},
      {"warningsRemoved", delta.warningsRemoved},
      {"routePassabilityChanged", delta.routePassabilityChanged},
  };
}

BoatProfile parseBoatProfile(const nlohmann::json& json) {
  BoatProfile boat{};
  boat.id = json.value("id", "boat");
  boat.name = json.value("name", "Boat");
  boat.lengthM = readNumber(json, "lengthM", 6.9);
  boat.widthM = readNumber(json, "widthM", 2.45);
  boat.maxCrew = json.value("maxCrew", 6);
  boat.engineLabel = json.value("engineLabel", "");
  boat.engineHp = readNumber(json, "engineHp", 280.0);
  boat.tankLiters = readNumber(json, "tankLiters", 370.0);
  boat.fuelLitersPerKmMin = readNumber(json, "fuelLitersPerKmMin", 0.7);
  boat.fuelLitersPerKmMax = readNumber(json, "fuelLitersPerKmMax", 1.0);
  boat.payloadKgMin = readNumber(json, "payloadKgMin", 1000.0);
  boat.payloadKgMax = readNumber(json, "payloadKgMax", 1500.0);
  boat.reserveRatio = readNumber(json, "reserveRatio", 0.2);
  boat.hasBlower = json.value("hasBlower", false);
  return boat;
}

BlowerConfig parseBlowerConfig(const nlohmann::json& json) {
  if (json.is_null() || json.empty()) {
    return blowerConfigForMode(BlowerMode::Off);
  }
  BlowerConfig blower{};
  if (json.contains("mode")) {
    blower = blowerConfigForMode(parseBlowerMode(json.at("mode").get<std::string>()));
  }
  if (json.contains("kLoad")) {
    blower.kLoad = json.at("kLoad").get<double>();
  }
  if (json.contains("allowHard")) {
    blower.allowHard = json.at("allowHard").get<bool>();
  }
  return blower;
}

SurfaceSegment parseSurfaceSegment(const nlohmann::json& json) {
  SurfaceSegment segment{};
  segment.surface = parseSurfaceType(json.at("surface").get<std::string>());
  segment.distanceKm = json.at("distanceKm").get<double>();
  segment.avgDepthM = readOptionalNumber(json, "avgDepthM");
  segment.dangerous = readOptionalBool(json, "dangerous");
  segment.blocked = readOptionalBool(json, "blocked");
  segment.hardSurface = readOptionalBool(json, "hardSurface");
  segment.planingPossible = readOptionalBool(json, "planingPossible");
  segment.riskScore = readOptionalNumber(json, "riskScore");
  return segment;
}

std::vector<SurfaceSegment> parseSegments(const nlohmann::json& json) {
  if (!json.is_array()) {
    throw std::invalid_argument("segments must be an array");
  }
  std::vector<SurfaceSegment> segments;
  segments.reserve(json.size());
  for (const auto& item : json) {
    segments.push_back(parseSurfaceSegment(item));
  }
  return segments;
}

}
