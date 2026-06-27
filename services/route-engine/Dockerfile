# syntax=docker/dockerfile:1

FROM gcc:14-bookworm AS builder

RUN apt-get update && apt-get install -y --no-install-recommends \
    cmake \
    git \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /src
COPY CMakeLists.txt ./
COPY include/ include/
COPY route_engine/ route_engine/

RUN cmake -S . -B build -DCMAKE_BUILD_TYPE=Release \
    && cmake --build build --parallel \
    && strip build/route_engine

FROM debian:bookworm-slim AS runtime

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --no-create-home --uid 10001 routeengine

WORKDIR /app
COPY --from=builder /src/build/route_engine /app/route_engine

ENV ROUTE_ENGINE_HOST=0.0.0.0 \
    ROUTE_ENGINE_PORT=8080

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD curl -fsS http://127.0.0.1:${ROUTE_ENGINE_PORT}/health || exit 1

USER routeengine
ENTRYPOINT ["/app/route_engine"]
