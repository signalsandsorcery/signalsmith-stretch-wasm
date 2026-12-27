#!/usr/bin/env bash
# Packages the headless Signalsmith Stretch stereo WebAssembly build into a deterministic web release bundle.
#
#   scripts/package-web-release.sh <version> [out-dir]

set -euo pipefail

VERSION="${1:?usage: package-web-release.sh <version> [out-dir]}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_TARGET="${2:-${ROOT_DIR}/dist-web}"
mkdir -p "${OUT_TARGET}"
OUT_DIR="$(cd "${OUT_TARGET}" && pwd)"
BUILD_DIR="${BUILD_DIR:-${ROOT_DIR}/build-wasm}"
NAME="signalsmith-stretch-web-${VERSION}"
STAGE="${OUT_DIR}/${NAME}"

for f in signalsmith_stretch.mjs signalsmith_stretch.wasm signalsmith_stretch.worklet.mjs; do
  [ -f "${BUILD_DIR}/${f}" ] || { echo "missing ${BUILD_DIR}/${f}: run scripts/build-wasm.sh first" >&2; exit 1; }
done

rm -rf "${STAGE}"
mkdir -p "${STAGE}/plugins"
cp "${BUILD_DIR}"/signalsmith_stretch.{mjs,wasm,worklet.mjs} "${STAGE}/plugins/"

cp "${ROOT_DIR}/LICENSE.txt" "${STAGE}/LICENSE"
COMMIT="$(git -C "${ROOT_DIR}" rev-parse HEAD 2>/dev/null || echo unknown)"
EMCC="$(emcc --version 2>/dev/null | head -1 || echo unknown)"
cat > "${STAGE}/SOURCE.md" <<EOF
# signalsmith-stretch-web ${VERSION}

Headless stereo WebAssembly build of Signalsmith Stretch polyphonic pitch-shift and time-stretch DSP (MIT).
Copyright Signalsmith Audio Ltd. Independent WebAssembly build by Signals & Sorcery.

- Source: https://github.com/signalsandsorcery/signalsmith-stretch-wasm/tree/${COMMIT}
- Commit: ${COMMIT}
- Compiler: ${EMCC}

Rebuild from that commit:

    ./scripts/build-wasm.sh
    ./scripts/package-web-release.sh ${VERSION}
EOF

(cd "${STAGE}" && find . -type f ! -name SHA256SUMS -print0 | LC_ALL=C sort -z | xargs -0 sha256sum > SHA256SUMS)
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime='@0' -C "${OUT_DIR}" -czf "${OUT_DIR}/${NAME}.tar.gz" "${NAME}"
(cd "${OUT_DIR}" && sha256sum "${NAME}.tar.gz" > "${NAME}.tar.gz.sha256")
echo "${OUT_DIR}/${NAME}.tar.gz"
