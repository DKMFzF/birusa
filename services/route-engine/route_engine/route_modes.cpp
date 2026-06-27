#include "route_modes.hpp"

#include <algorithm>
#include <cmath>
#include <iomanip>
#include <limits>
#include <sstream>

namespace hydromap {

namespace {

constexpr double DEFAULT_MIN_DEPTH_M = 0.2;
constexpr double MIN_SPEED_KMH = 5.0;

}

double modeFuelK(RouteMode mode) {
  switch (mode) {
    case RouteMode::Fast:
      return 1.12;
    case RouteMode::Economy:
      return 0.85;
    case RouteMode::Shortest:
      return 1.0;
    case RouteMode::Safe:
      return 1.18;
  }
  return 1.0;
}

RouteModeMeta routeModeMeta(RouteMode mode) {
  switch (mode) {
    case RouteMode::Fast:
      return {"Быстрый", 1.12};
    case RouteMode::Economy:
      return {"Экономичный", 0.85};
    case RouteMode::Shortest:
      return {"Кратчайший", 1.0};
    case RouteMode::Safe:
      return {"Безопасный", 1.18};
  }
  return {"Быстрый", 1.12};
}

CellRouteProfile normalizeSurfaceProfile(
    SurfaceType surface,
    double depthM,
    double minDepthM) {
  const double safeDepth =
      std::isfinite(depthM) ? std::max(0.0, depthM) : 0.0;
  const bool passable = safeDepth >= minDepthM;

  CellRouteProfile profile{};
  profile.surface = surface;
  profile.passable = passable;
  profile.depthM = safeDepth;

  switch (surface) {
    case SurfaceType::Shoal:
      profile.kSurf = 1.45;
      profile.risk = safeDepth < 0.5 ? 8.0 : 5.0;
      profile.speedKmh = safeDepth < 0.5 ? 9.0 : 16.0;
      profile.planing = safeDepth >= 1.0;
      profile.hard = true;
      break;
    case SurfaceType::FloodedBank:
      profile.kSurf = 1.3;
      profile.risk = 4.5;
      profile.speedKmh = 19.0;
      profile.planing = safeDepth >= 0.9;
      profile.hard = true;
      break;
    case SurfaceType::Reservoir:
      profile.kSurf = 0.95;
      profile.risk = 1.1;
      profile.speedKmh = 48.0;
      profile.planing = true;
      profile.hard = false;
      break;
    case SurfaceType::Lake:
      profile.kSurf = 1.0;
      profile.risk = 1.3;
      profile.speedKmh = 41.0;
      profile.planing = true;
      profile.hard = false;
      break;
    case SurfaceType::River:
    default:
      profile.surface = SurfaceType::River;
      profile.kSurf = 1.0;
      profile.risk = 1.7;
      profile.speedKmh = 38.0;
      profile.planing = true;
      profile.hard = false;
      break;
  }

  return profile;
}

double getEdgeWeight(
    double distanceKm,
    RouteMode mode,
    const BlowerConfig& blower,
    const CellRouteProfile& profile,
    double speedFactor,
    double loadSpeedFactor) {
  if (!profile.passable) {
    return std::numeric_limits<double>::infinity();
  }
  if (profile.hard && !blower.allowHard) {
    return std::numeric_limits<double>::infinity();
  }
  if (distanceKm <= 0.0) {
    return 0.0;
  }

  const double effectiveSpeed = std::max(
      MIN_SPEED_KMH,
      profile.speedKmh * std::max(0.5, speedFactor) * std::max(0.5, loadSpeedFactor));

  switch (mode) {
    case RouteMode::Fast:
      return distanceKm / effectiveSpeed;
    case RouteMode::Economy:
      return distanceKm * profile.kSurf * blower.kLoad * modeFuelK(RouteMode::Economy);
    case RouteMode::Safe:
      return profile.risk + (profile.planing ? 0.0 : 3.0) +
             (profile.depthM < 0.5 ? 3.0 : 0.0);
    case RouteMode::Shortest:
    default:
      return distanceKm;
  }
}

RouteMetrics computeRouteMetrics(
    const std::vector<SurfaceSegment>& segments,
    RouteMode mode,
    const BoatRoutingContext& ctx) {
  RouteMetrics metrics{};
  const double modeK = modeFuelK(mode);
  const double effectiveSpeedScale =
      std::max(0.5, ctx.speedFactor) * std::max(0.5, ctx.loadSpeedFactor);

  for (const auto& segment : segments) {
    const double depth = segment.avgDepthM.value_or(2.0);
    const auto profile = normalizeSurfaceProfile(segment.surface, depth, ctx.minDepthM);
    const double distance = segment.distanceKm;

    metrics.distanceKm += distance;
    metrics.fuelLiters +=
        distance * ctx.fuelLitersPerKm * profile.kSurf * ctx.blower.kLoad * modeK;
    metrics.timeHours +=
        distance / std::max(MIN_SPEED_KMH, profile.speedKmh * effectiveSpeedScale);
    metrics.riskScore += segment.riskScore.value_or(profile.risk);

    if (segment.dangerous.value_or(depth < 0.5)) {
      metrics.dangerousSegmentsCount += 1;
    }
    if (segment.blocked.value_or(!profile.passable)) {
      metrics.blockedSegmentsCount += 1;
    }
  }

  metrics.fuelLeftLiters = ctx.tankLiters - metrics.fuelLiters;
  const double averageFuelPerKm =
      metrics.distanceKm > 0.0 ? metrics.fuelLiters / metrics.distanceKm : 0.0;
  metrics.rangeKm =
      averageFuelPerKm > 0.0 ? std::max(0.0, metrics.fuelLeftLiters) / averageFuelPerKm : 0.0;
  metrics.payloadKg = ctx.payloadKg;
  metrics.payloadKgMax = ctx.payloadKgMax;

  return metrics;
}

std::vector<RouteWarning> buildWarnings(
    const RouteMetrics& metrics,
    const std::vector<SurfaceSegment>& segments,
    std::optional<double> windMps,
    const BoatRoutingContext& ctx) {
  std::vector<RouteWarning> warnings;
  const double reserve = ctx.tankLiters * ctx.reserveRatio;

  if (ctx.payloadKg > ctx.payloadKgMax) {
    warnings.push_back({
        WarningType::Overload,
        WarningSeverity::Critical,
        "Перегруз: " + std::to_string(static_cast<int>(ctx.payloadKg)) +
            " кг при допустимых " + std::to_string(static_cast<int>(ctx.payloadKgMax)) + " кг"});
  } else if (ctx.payloadKg > ctx.payloadKgMax * 0.9) {
    warnings.push_back({
        WarningType::NearCapacity,
        WarningSeverity::Warning,
        "Загрузка близка к пределу: " + std::to_string(static_cast<int>(ctx.payloadKg)) +
            " из " + std::to_string(static_cast<int>(ctx.payloadKgMax)) + " кг"});
  }

  if (metrics.fuelLeftLiters < reserve) {
    warnings.push_back({
        WarningType::LowFuel,
        WarningSeverity::Critical,
        "Недостаточно топлива с учетом обязательного резерва"});
  }

  if (metrics.riskScore > std::max(12.0, static_cast<double>(segments.size()) * 2.2)) {
    warnings.push_back({
        WarningType::HighRisk,
        WarningSeverity::Warning,
        "Высокий суммарный риск по участкам маршрута"});
  }

  if (metrics.dangerousSegmentsCount > 0) {
    warnings.push_back({
        WarningType::Shoal,
        WarningSeverity::Warning,
        "На маршруте есть мелководные опасные участки"});
  }

  const bool hasHardSurface = std::any_of(
      segments.begin(),
      segments.end(),
      [](const SurfaceSegment& segment) { return segment.hardSurface.value_or(false); });
  if (hasHardSurface) {
    warnings.push_back({
        WarningType::Rocks,
        WarningSeverity::Warning,
        "На маршруте встречаются каменистые/жесткие участки"});
  }

  const bool planingLoss = std::any_of(
      segments.begin(),
      segments.end(),
      [](const SurfaceSegment& segment) { return segment.planingPossible == false; });
  if (planingLoss) {
    warnings.push_back({
        WarningType::PlaningLoss,
        WarningSeverity::Warning,
        "Возможна потеря глиссирования на части отрезков"});
  }

  if (windMps.has_value() && windMps.value() >= 12.0) {
    std::ostringstream message;
    message << "Сильный ветер " << std::fixed << windMps.value() << " м/с";
    warnings.push_back({
        WarningType::StrongWind,
        windMps.value() >= 17.0 ? WarningSeverity::Critical : WarningSeverity::Warning,
        message.str()});
  }

  return warnings;
}

ModeAnalysis analyzeRouteForMode(
    const std::vector<SurfaceSegment>& segments,
    RouteMode mode,
    const BoatRoutingContext& ctx,
    std::optional<double> windMps) {
  ModeAnalysis analysis{};
  analysis.mode = mode;
  analysis.metrics = computeRouteMetrics(segments, mode, ctx);
  analysis.warnings = buildWarnings(analysis.metrics, segments, windMps, ctx);
  return analysis;
}

std::vector<ModeAnalysis> analyzeAllModes(
    const std::vector<SurfaceSegment>& segments,
    const BoatRoutingContext& ctx,
    std::optional<double> windMps) {
  return {
      analyzeRouteForMode(segments, RouteMode::Fast, ctx, windMps),
      analyzeRouteForMode(segments, RouteMode::Economy, ctx, windMps),
      analyzeRouteForMode(segments, RouteMode::Shortest, ctx, windMps),
      analyzeRouteForMode(segments, RouteMode::Safe, ctx, windMps),
  };
}

bool isRoutePassable(
    const std::vector<SurfaceSegment>& segments,
    RouteMode mode,
    const BoatRoutingContext& ctx) {
  for (const auto& segment : segments) {
    const double depth = segment.avgDepthM.value_or(2.0);
    const auto profile = normalizeSurfaceProfile(segment.surface, depth, ctx.minDepthM);
    const double weight = getEdgeWeight(
        segment.distanceKm, mode, ctx.blower, profile, ctx.speedFactor, ctx.loadSpeedFactor);
    if (!std::isfinite(weight)) {
      return false;
    }
  }
  return true;
}

ConfigImpactDelta compareConfigurations(
    const std::vector<SurfaceSegment>& segments,
    RouteMode mode,
    const BoatRoutingContext& baseline,
    const BoatRoutingContext& alternative,
    std::optional<double> windMps) {
  const auto baseAnalysis = analyzeRouteForMode(segments, mode, baseline, windMps);
  const auto altAnalysis = analyzeRouteForMode(segments, mode, alternative, windMps);

  ConfigImpactDelta delta{};
  delta.mode = mode;
  delta.timeHoursDelta = altAnalysis.metrics.timeHours - baseAnalysis.metrics.timeHours;
  delta.fuelLitersDelta = altAnalysis.metrics.fuelLiters - baseAnalysis.metrics.fuelLiters;
  delta.riskScoreDelta = altAnalysis.metrics.riskScore - baseAnalysis.metrics.riskScore;
  delta.warningsAdded =
      static_cast<int>(altAnalysis.warnings.size()) - static_cast<int>(baseAnalysis.warnings.size());
  if (delta.warningsAdded < 0) {
    delta.warningsRemoved = -delta.warningsAdded;
    delta.warningsAdded = 0;
  }
  delta.routePassabilityChanged =
      isRoutePassable(segments, mode, baseline) != isRoutePassable(segments, mode, alternative);
  return delta;
}

}
