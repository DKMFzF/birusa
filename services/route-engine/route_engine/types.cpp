#include "types.hpp"

#include <stdexcept>

namespace hydromap {

RouteMode parseRouteMode(const std::string& value) {
  if (value == "fast") return RouteMode::Fast;
  if (value == "economy") return RouteMode::Economy;
  if (value == "shortest") return RouteMode::Shortest;
  if (value == "safe") return RouteMode::Safe;
  throw std::invalid_argument("unknown route mode: " + value);
}

BlowerMode parseBlowerMode(const std::string& value) {
  if (value == "off") return BlowerMode::Off;
  if (value == "on") return BlowerMode::On;
  throw std::invalid_argument("unknown blower mode: " + value);
}

SurfaceType parseSurfaceType(const std::string& value) {
  if (value == "river") return SurfaceType::River;
  if (value == "reservoir") return SurfaceType::Reservoir;
  if (value == "lake") return SurfaceType::Lake;
  if (value == "shoal") return SurfaceType::Shoal;
  if (value == "flooded_bank") return SurfaceType::FloodedBank;
  throw std::invalid_argument("unknown surface type: " + value);
}

std::string toString(RouteMode mode) {
  switch (mode) {
    case RouteMode::Fast:
      return "fast";
    case RouteMode::Economy:
      return "economy";
    case RouteMode::Shortest:
      return "shortest";
    case RouteMode::Safe:
      return "safe";
  }
  return "fast";
}

std::string toString(BlowerMode mode) {
  return mode == BlowerMode::On ? "on" : "off";
}

std::string toString(SurfaceType surface) {
  switch (surface) {
    case SurfaceType::River:
      return "river";
    case SurfaceType::Reservoir:
      return "reservoir";
    case SurfaceType::Lake:
      return "lake";
    case SurfaceType::Shoal:
      return "shoal";
    case SurfaceType::FloodedBank:
      return "flooded_bank";
  }
  return "river";
}

std::string toString(WarningType type) {
  switch (type) {
    case WarningType::LowFuel:
      return "low_fuel";
    case WarningType::HighRisk:
      return "high_risk";
    case WarningType::Shoal:
      return "shoal";
    case WarningType::Rocks:
      return "rocks";
    case WarningType::PlaningLoss:
      return "planing_loss";
    case WarningType::StrongWind:
      return "strong_wind";
    case WarningType::Overload:
      return "overload";
    case WarningType::NearCapacity:
      return "near_capacity";
  }
  return "low_fuel";
}

}
