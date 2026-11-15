#!/usr/bin/env bash
set -euo pipefail
npm_version=$(npm --version)
NPM_VERSION="$npm_version" node <<'NODE'
const raw = process.env.NPM_VERSION ?? ''
const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(raw)
if (!match) {
  throw new Error(`Cannot verify npm version for Trusted Publishing: ${raw || '<empty>'}`)
}
const [major, minor, patch] = match.slice(1).map(Number)
if (
  major < 11 ||
  (major === 11 && minor < 5) ||
  (major === 11 && minor === 5 && patch < 1)
) {
  throw new Error(`npm ${raw} is too old; Trusted Publishing requires npm >=11.5.1`)
}
NODE
echo "Verified npm ${npm_version} supports Trusted Publishing"
