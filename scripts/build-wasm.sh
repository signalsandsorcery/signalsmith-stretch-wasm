#!/usr/bin/env bash
# Reproducible Emscripten build script for Signalsmith Stretch headless WebAssembly (MIT).

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUILD_DIR="${BUILD_DIR:-${ROOT_DIR}/build-wasm}"

if ! command -v emcmake >/dev/null 2>&1; then
  EMSDK_ENV="${EMSDK:-${HOME}/emsdk}/emsdk_env.sh"
  if [ -f "${EMSDK_ENV}" ]; then
    # shellcheck source=/dev/null
    source "${EMSDK_ENV}" >/dev/null
  else
    echo "Error: emcmake not found on PATH. Source your emsdk_env.sh first." >&2
    exit 1
  fi
fi

emcmake cmake -S "${ROOT_DIR}" -B "${BUILD_DIR}" \
  -DCMAKE_BUILD_TYPE=Release \
  -DSIGNALSMITH_BUILD_WASM=ON \
  -DSIGNALSMITH_WASM_SOURCE_COMMIT="$(git -C "${ROOT_DIR}" rev-parse HEAD 2>/dev/null || echo unknown)"

cmake --build "${BUILD_DIR}" --target signalsmith_stretch -j"$(nproc)"
