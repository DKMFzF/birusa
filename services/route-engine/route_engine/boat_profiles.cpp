#include "boat_profiles.hpp"

#include <algorithm>
#include <cmath>

namespace hydromap {

BlowerConfig blowerConfigForMode(BlowerMode mode) {
  if (mode == BlowerMode::On) {
    return {BlowerMode::On, 1.12, true};
  }
  return {BlowerMode::Off, 1.0, false};
}

BlowerConfig blowerConfigFromBoat(const BoatProfile& boat, BlowerMode mode) {
  if (mode == BlowerMode::On && !boat.hasBlower) {
    return blowerConfigForMode(BlowerMode::Off);
  }
  return blowerConfigForMode(mode);
}

double computeLoadLevel(double payloadKg, double payloadKgMax) {
  return std::max(0.0, payloadKg) / std::max(1.0, payloadKgMax);
}

double computeFuelMassKg(double tankLiters) {
  return std::max(0.0, tankLiters) * FUEL_DENSITY_KG_PER_L;
}

double computeTotalMassKg(double payloadKg, double tankLiters) {
  return std::max(0.0, payloadKg) + computeFuelMassKg(tankLiters);
}

double computeReferenceMassKg(double payloadKgMin, double tankLiters) {
  return std::max(1.0, payloadKgMin) + computeFuelMassKg(tankLiters);
}

double computeLoadSpeedFactor(
    double payloadKg,
    double payloadKgMin,
    double payloadKgMax,
    double tankLiters) {
  const double totalMassKg = computeTotalMassKg(payloadKg, tankLiters);
  const double referenceMassKg = computeReferenceMassKg(payloadKgMin, tankLiters);
  const double massRatio = totalMassKg / referenceMassKg;
  const double raw = 1.0 / (1.0 + LOAD_MASS_SPEED_COEFF * std::max(0.0, massRatio - 1.0));
  return std::max(MIN_LOAD_SPEED_FACTOR, std::min(1.0, raw));
}

double getBoatFuelRate(const BoatProfile& boat, double payloadKg) {
  const double loadLevel =
      std::min(1.5, computeLoadLevel(payloadKg, boat.payloadKgMax));
  const double baseRate = boat.fuelLitersPerKmMin +
                          (boat.fuelLitersPerKmMax - boat.fuelLitersPerKmMin) * loadLevel;
  const double tankFactor =
      1.0 + FUEL_TANK_RATE_COEFF * (boat.tankLiters / REFERENCE_TANK_LITERS - 1.0);
  return baseRate * std::max(0.85, tankFactor);
}

BoatRoutingContext buildBoatRoutingContext(
    const BoatProfile& boat,
    double payloadKg,
    BlowerMode blowerMode) {
  const double clampedPayload = std::max(0.0, payloadKg);
  const double payloadKgMax = std::max(1.0, boat.payloadKgMax);
  const double loadLevel = computeLoadLevel(clampedPayload, payloadKgMax);
  const double fuelMassKg = computeFuelMassKg(boat.tankLiters);
  const double totalMassKg = computeTotalMassKg(clampedPayload, boat.tankLiters);
  const double loadSpeedFactor = computeLoadSpeedFactor(
      clampedPayload, boat.payloadKgMin, payloadKgMax, boat.tankLiters);
  const double speedFactor = boat.engineHp / REFERENCE_ENGINE_HP;

  BoatRoutingContext ctx{};
  ctx.fuelLitersPerKm = getBoatFuelRate(boat, clampedPayload);
  ctx.blower = blowerConfigFromBoat(boat, blowerMode);
  ctx.minDepthM = 0.15 + (clampedPayload / payloadKgMax) * 0.12;
  ctx.speedFactor = speedFactor;
  ctx.loadSpeedFactor = loadSpeedFactor;
  ctx.loadLevel = loadLevel;
  ctx.fuelMassKg = fuelMassKg;
  ctx.totalMassKg = totalMassKg;
  ctx.payloadKg = clampedPayload;
  ctx.payloadKgMax = payloadKgMax;
  ctx.payloadKgMin = boat.payloadKgMin;
  ctx.tankLiters = boat.tankLiters;
  ctx.reserveRatio = boat.reserveRatio;
  return ctx;
}

}
