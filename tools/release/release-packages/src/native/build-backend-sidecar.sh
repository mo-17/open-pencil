#!/usr/bin/env bash
set -euo pipefail
sidecar_args=("--target=${OPENPENCIL_BUILD_TARGET}")
if [[ "${OPENPENCIL_BUILD_NATIVE_RUNTIME}" == "true" ]]; then
  sidecar_args+=(--native-runtime)
fi
bun run build:backend-compiler-sidecar "${sidecar_args[@]}"
bun run build:backend-compiler-sidecar "--target=${OPENPENCIL_BUILD_TARGET}" --verify-only
