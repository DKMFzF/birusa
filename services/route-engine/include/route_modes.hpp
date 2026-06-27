#pragma once

#include "types.hpp"

#include <vector>

namespace hydromap {

struct RouteModeMeta {
  std::string label;
  double modeFuelK;
};

double modeFuelK(RouteMode mode);
RouteModeMeta routeModeMeta(RouteMode mode);

CellRouteProfile normalizeSurfaceProfile(
    SurfaceType surface,
    double depthM,
    double minDepthM = 0.2);

double getEdgeWeight(
    double distanceKm,
    RouteMode mode,
    const BlowerConfig& blower,
    const CellRouteProfile& profile,
    double speedFactor = 1.0,
    double loadSpeedFactor = 1.0);

RouteMetrics computeRouteMetrics(
    const std::vector<SurfaceSegment>& segments,
    RouteMode mode,
    const BoatRoutingContext& ctx);

std::vector<RouteWarning> buildWarnings(
    const RouteMetrics& metrics,
    const std::vector<SurfaceSegment>& segments,
    std::optional<double> windMps,
    const BoatRoutingContext& ctx);

ModeAnalysis analyzeRouteForMode(
    const std::vector<SurfaceSegment>& segments,
    RouteMode mode,
    const BoatRoutingContext& ctx,
    std::optional<double> windMps);

std::vector<ModeAnalysis> analyzeAllModes(
    const std::vector<SurfaceSegment>& segments,
    const BoatRoutingContext& ctx,
    std::optional<double> windMps);

ConfigImpactDelta compareConfigurations(
    const std::vector<SurfaceSegment>& segments,
    RouteMode mode,
    const BoatRoutingContext& baseline,
    const BoatRoutingContext& alternative,
    std::optional<double> windMps);

bool isRoutePassable(
    const std::vector<SurfaceSegment>& segments,
    RouteMode mode,
    const BoatRoutingContext& ctx);

}
