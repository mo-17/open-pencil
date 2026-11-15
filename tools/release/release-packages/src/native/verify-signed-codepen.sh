#!/usr/bin/env bash
set -eo pipefail
app_path="desktop/target/${OPENPENCIL_BUILD_TARGET}/release/bundle/macos/OpenPencil.app"
sidecar_path="$app_path/Contents/MacOS/openpencil-codepen-sidecar"
codesign --verify --deep --strict "$app_path"
codesign --verify --strict "$sidecar_path"
bun run smoke:codepen-sidecar "--target=${OPENPENCIL_BUILD_TARGET}" --binary="$sidecar_path"
