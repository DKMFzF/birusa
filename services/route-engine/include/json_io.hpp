#pragma once

#include "boat_profiles.hpp"
#include "route_modes.hpp"
#include "types.hpp"

#include <nlohmann/json.hpp>
#include <vector>

namespace hydromap {

nlohmann::json toJson(const BlowerConfig& blower);
nlohmann::json toJson(const BoatRoutingContext& ctx);
nlohmann::json toJson(const CellRouteProfile& profile);
nlohmann::json toJson(const RouteMetrics& metrics);
nlohmann::json toJson(const RouteWarning& warning);
nlohmann::json toJson(const ModeAnalysis& analysis);
nlohmann::json toJson(const ConfigImpactDelta& delta);

BoatProfile parseBoatProfile(const nlohmann::json& json);
BlowerConfig parseBlowerConfig(const nlohmann::json& json);
SurfaceSegment parseSurfaceSegment(const nlohmann::json& json);
std::vector<SurfaceSegment> parseSegments(const nlohmann::json& json);

}
