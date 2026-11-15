#!/usr/bin/env bash
set -euo pipefail
test "$(bun --version)" = "$EXPECTED_BUN_VERSION"
test "$(bun -p 'process.platform')" = "win32"
test "$(bun -p 'process.arch')" = "$EXPECTED_BUN_ARCH"
bun_path="$(cygpath -u "$(bun -p 'process.execPath')")"
actual_sha256="$(sha256sum "$bun_path" | awk '{ print $1 }')"
test "$actual_sha256" = "$EXPECTED_BUN_SHA256"
