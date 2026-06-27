#include "boat_profiles.hpp"
#include "json_io.hpp"
#include "route_modes.hpp"
#include "types.hpp"

#include <httplib.h>
#include <nlohmann/json.hpp>

#include <cmath>
#include <cstdlib>
#include <iostream>
#include <optional>
#include <string>
#include <vector>

namespace {

using json = nlohmann::json;

json errorResponse(int code, const std::string& message) {
  return {{"error", message}, {"code", code}};
}

std::optional<double> readWind(const json& body) {
  if (!body.contains("windMps") || body.at("windMps").is_null()) {
    return std::nullopt;
  }
  return body.at("windMps").get<double>();
}

hydromap::BoatRoutingContext buildContextFromRequest(const json& body) {
  const auto boat = hydromap::parseBoatProfile(body.at("boat"));
  const double payloadKg = body.value("payloadKg", 0.0);
  hydromap::BlowerMode blowerMode = hydromap::BlowerMode::Off;
  if (body.contains("blowerMode")) {
    blowerMode = hydromap::parseBlowerMode(body.at("blowerMode").get<std::string>());
  }
  return hydromap::buildBoatRoutingContext(boat, payloadKg, blowerMode);
}

}

namespace hydromap {

void registerRoutes(httplib::Server& server) {
  server.Get("/health", [](const httplib::Request&, httplib::Response& res) {
    res.set_content(
        json({{"status", "ok"}, {"service", "route-engine"}, {"version", "1.0.0"}}).dump(),
        "application/json");
  });

  server.Get("/api/v1/capabilities", [](const httplib::Request&, httplib::Response& res) {
    json modes = json::array({
        {{"id", "fast"}, {"label", "Быстрый"}, {"modeFuelK", modeFuelK(RouteMode::Fast)}},
        {{"id", "economy"}, {"label", "Экономичный"}, {"modeFuelK", modeFuelK(RouteMode::Economy)}},
        {{"id", "shortest"}, {"label", "Кратчайший"}, {"modeFuelK", modeFuelK(RouteMode::Shortest)}},
        {{"id", "safe"}, {"label", "Безопасный"}, {"modeFuelK", modeFuelK(RouteMode::Safe)}},
    });
    json surfaces = json::array({"river", "reservoir", "lake", "shoal", "flooded_bank"});
    res.set_content(
        json({
                 {"modes", modes},
                 {"surfaces", surfaces},
                 {"blowerModes", json::array({"off", "on"})},
                 {"endpoints",
                  json::array({
                      "POST /api/v1/boat/context",
                      "POST /api/v1/route/edge-weight",
                      "POST /api/v1/route/surface-profile",
                      "POST /api/v1/route/metrics",
                      "POST /api/v1/route/analyze",
                      "POST /api/v1/route/compare-config",
                  })},
             })
            .dump(),
        "application/json");
  });

  server.Post("/api/v1/boat/context", [](const httplib::Request& req, httplib::Response& res) {
    try {
      const json body = json::parse(req.body);
      const auto ctx = buildContextFromRequest(body);
      res.set_content(toJson(ctx).dump(), "application/json");
    } catch (const std::exception& ex) {
      res.status = 400;
      res.set_content(errorResponse(400, ex.what()).dump(), "application/json");
    }
  });

  server.Post("/api/v1/route/surface-profile", [](const httplib::Request& req, httplib::Response& res) {
    try {
      const json body = json::parse(req.body);
      const auto surface = parseSurfaceType(body.at("surface").get<std::string>());
      const double depthM = body.value("depthM", 2.0);
      const double minDepthM = body.value("minDepthM", 0.2);
      const auto profile = normalizeSurfaceProfile(surface, depthM, minDepthM);
      res.set_content(toJson(profile).dump(), "application/json");
    } catch (const std::exception& ex) {
      res.status = 400;
      res.set_content(errorResponse(400, ex.what()).dump(), "application/json");
    }
  });

  server.Post("/api/v1/route/edge-weight", [](const httplib::Request& req, httplib::Response& res) {
    try {
      const json body = json::parse(req.body);
      const double distanceKm = body.at("distanceKm").get<double>();
      const auto mode = parseRouteMode(body.at("mode").get<std::string>());
      const auto blower = parseBlowerConfig(body.value("blower", json::object()));
      const auto surface = parseSurfaceType(body.at("surface").get<std::string>());
      const double depthM = body.value("depthM", 2.0);
      const double minDepthM = body.value("minDepthM", 0.2);
      const double speedFactor = body.value("speedFactor", 1.0);
      const double loadSpeedFactor = body.value("loadSpeedFactor", 1.0);

      const auto profile = normalizeSurfaceProfile(surface, depthM, minDepthM);
      const double weight =
          getEdgeWeight(distanceKm, mode, blower, profile, speedFactor, loadSpeedFactor);

      res.set_content(
          json({
                   {"weight", weight},
                   {"passable", std::isfinite(weight)},
                   {"profile", toJson(profile)},
               })
              .dump(),
          "application/json");
    } catch (const std::exception& ex) {
      res.status = 400;
      res.set_content(errorResponse(400, ex.what()).dump(), "application/json");
    }
  });

  server.Post("/api/v1/route/metrics", [](const httplib::Request& req, httplib::Response& res) {
    try {
      const json body = json::parse(req.body);
      const auto segments = parseSegments(body.at("segments"));
      const auto mode = parseRouteMode(body.at("mode").get<std::string>());
      const auto ctx = buildContextFromRequest(body);
      const auto metrics = computeRouteMetrics(segments, mode, ctx);
      res.set_content(toJson(metrics).dump(), "application/json");
    } catch (const std::exception& ex) {
      res.status = 400;
      res.set_content(errorResponse(400, ex.what()).dump(), "application/json");
    }
  });

  server.Post("/api/v1/route/analyze", [](const httplib::Request& req, httplib::Response& res) {
    try {
      const json body = json::parse(req.body);
      const auto segments = parseSegments(body.at("segments"));
      const auto ctx = buildContextFromRequest(body);
      const auto windMps = readWind(body);

      json modes = json::array();
      for (const auto& analysis : analyzeAllModes(segments, ctx, windMps)) {
        modes.push_back(toJson(analysis));
      }

      res.set_content(json({{"context", toJson(ctx)}, {"routes", modes}}).dump(), "application/json");
    } catch (const std::exception& ex) {
      res.status = 400;
      res.set_content(errorResponse(400, ex.what()).dump(), "application/json");
    }
  });

  server.Post("/api/v1/route/compare-config", [](const httplib::Request& req, httplib::Response& res) {
    try {
      const json body = json::parse(req.body);
      const auto segments = parseSegments(body.at("segments"));
      const auto mode = parseRouteMode(body.value("mode", "fast"));
      const auto windMps = readWind(body);

      if (!body.contains("baseline") || !body.contains("alternative")) {
        throw std::invalid_argument("baseline and alternative configurations are required");
      }

      const auto baseline = buildContextFromRequest(body.at("baseline"));
      const auto alternative = buildContextFromRequest(body.at("alternative"));
      const auto delta = compareConfigurations(segments, mode, baseline, alternative, windMps);

      json baselineAnalysis = toJson(analyzeRouteForMode(segments, mode, baseline, windMps));
      json alternativeAnalysis = toJson(analyzeRouteForMode(segments, mode, alternative, windMps));

      res.set_content(
          json({
                   {"mode", toString(mode)},
                   {"delta", toJson(delta)},
                   {"baseline", baselineAnalysis},
                   {"alternative", alternativeAnalysis},
               })
              .dump(),
          "application/json");
    } catch (const std::exception& ex) {
      res.status = 400;
      res.set_content(errorResponse(400, ex.what()).dump(), "application/json");
    }
  });
}

int runServer(int argc, char** argv) {
  const char* host = std::getenv("ROUTE_ENGINE_HOST");
  const char* portEnv = std::getenv("ROUTE_ENGINE_PORT");
  const std::string bindHost = host != nullptr ? host : "0.0.0.0";
  const int port = portEnv != nullptr ? std::stoi(portEnv) : 8080;

  httplib::Server server;
  registerRoutes(server);

  std::cout << "route-engine listening on " << bindHost << ":" << port << std::endl;
  if (!server.listen(bindHost, port)) {
    std::cerr << "failed to bind " << bindHost << ":" << port << std::endl;
    return 1;
  }
  return 0;
}

}

int main(int argc, char** argv) {
  return hydromap::runServer(argc, argv);
}
