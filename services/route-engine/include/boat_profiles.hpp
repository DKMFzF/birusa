#pragma once

#include "types.hpp"

namespace hydromap {

constexpr double FUEL_DENSITY_KG_PER_L = 0.75;
constexpr double LOAD_MASS_SPEED_COEFF = 0.4;
constexpr double MIN_LOAD_SPEED_FACTOR = 0.55;
constexpr double REFERENCE_TANK_LITERS = 370.0;
constexpr double FUEL_TANK_RATE_COEFF = 0.08;
constexpr double REFERENCE_ENGINE_HP = 280.0;

BlowerConfig blowerConfigForMode(BlowerMode mode);
BlowerConfig blowerConfigFromBoat(const BoatProfile& boat, BlowerMode mode);

double computeLoadLevel(double payloadKg, double payloadKgMax);
double computeFuelMassKg(double tankLiters);
double computeTotalMassKg(double payloadKg, double tankLiters);
double computeReferenceMassKg(double payloadKgMin, double tankLiters);
double computeLoadSpeedFactor(
    double payloadKg,
    double payloadKgMin,
    double payloadKgMax,
    double tankLiters);
double getBoatFuelRate(const BoatProfile& boat, double payloadKg);
BoatRoutingContext buildBoatRoutingContext(
    const BoatProfile& boat,
    double payloadKg,
    BlowerMode blowerMode);

}
