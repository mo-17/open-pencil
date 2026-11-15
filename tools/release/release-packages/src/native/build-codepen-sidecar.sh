#!/usr/bin/env bash
set -eo pipefail
build_log="$RUNNER_TEMP/codepen-sidecar-build.log"
sidecar_args=("--target=${OPENPENCIL_BUILD_TARGET}")
if [[ "${OPENPENCIL_BUILD_NATIVE_RUNTIME}" == "true" ]]; then
  sidecar_args+=(--native-runtime)
fi
if ! bun run build:codepen-sidecar "${sidecar_args[@]}" 2>&1 | tee "$build_log"; then
  bun_version="$(bun --version)"
  expected_error="Failed to extract executable for '${CODEPEN_BUN_RUNTIME_CACHE_NAME}-v${bun_version}'. The download may be incomplete."
  if ! grep -Fq -- "$expected_error" "$build_log"; then
    exit 1
  fi
  if [[ ! "$bun_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+([-.][0-9A-Za-z.]+)?$ ]]; then
    echo "Refusing to clear a Bun runtime cache entry for an invalid version." >&2
    exit 1
  fi
  cache_entry="$HOME/.bun/install/cache/${CODEPEN_BUN_RUNTIME_CACHE_NAME}-v${bun_version}"
  case "$cache_entry" in
    "$HOME"/.bun/install/cache/*) ;;
    *)
      echo "Refusing to clear a Bun runtime cache entry outside the install cache." >&2
      exit 1
      ;;
  esac
  echo "Retrying after clearing the incomplete runtime cache entry."
  rm -rf -- "$cache_entry"
  sleep 5
  bun run build:codepen-sidecar "${sidecar_args[@]}"
fi
bun run build:codepen-sidecar "--target=${OPENPENCIL_BUILD_TARGET}" --verify-only
