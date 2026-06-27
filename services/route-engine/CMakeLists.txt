cmake_minimum_required(VERSION 3.20)
project(route_engine VERSION 1.0.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

include(FetchContent)

FetchContent_Declare(
  httplib
  GIT_REPOSITORY https://github.com/yhirose/cpp-httplib.git
  GIT_TAG v0.18.3
)
FetchContent_Declare(
  json
  GIT_REPOSITORY https://github.com/nlohmann/json.git
  GIT_TAG v3.11.3
)

FetchContent_MakeAvailable(httplib json)

add_executable(route_engine
  route_engine/main.cpp
  route_engine/types.cpp
  route_engine/boat_profiles.cpp
  route_engine/route_modes.cpp
  route_engine/json_io.cpp
)

target_include_directories(route_engine PRIVATE include)

if(TARGET httplib::httplib)
  target_link_libraries(route_engine PRIVATE httplib::httplib)
else()
  target_include_directories(route_engine PRIVATE ${httplib_SOURCE_DIR})
endif()

if(TARGET nlohmann_json::nlohmann_json)
  target_link_libraries(route_engine PRIVATE nlohmann_json::nlohmann_json)
else()
  target_include_directories(route_engine PRIVATE ${json_SOURCE_DIR}/include)
endif()

if(MSVC)
  target_compile_options(route_engine PRIVATE /W4)
else()
  target_compile_options(route_engine PRIVATE -Wall -Wextra -Wpedantic)
endif()

install(TARGETS route_engine RUNTIME DESTINATION bin)
