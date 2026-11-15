#!/usr/bin/env bash
set -euo pipefail
actual_release_digest=$(shasum -a 256 npm-release/SHA512SUMS | awk '{print $1}')
if [ "$actual_release_digest" != "$EXPECTED_RELEASE_DIGEST" ]; then
  echo "Downloaded npm release artifact digest does not match the preparation job" >&2
  exit 1
fi
shasum -a 512 -c npm-release/SHA512SUMS
export RELEASE_VERSION="${GITHUB_REF_NAME#v}"
node <<'NODE'
const fs = require('node:fs')
const plan = require('./npm-release/release-plan.json')
const actual = fs.readdirSync('npm-release').sort()
const expected = [
  'SHA512SUMS',
  'release-plan.json',
  ...plan.packages.map(
    ({ name, version }) =>
      `${name.replace(/^@/, '').replaceAll('/', '-')}-${version}.tgz`
  )
].sort()
if (plan.version !== process.env.RELEASE_VERSION || JSON.stringify(actual) !== JSON.stringify(expected)) {
  throw new Error('Downloaded npm release artifact does not match the tag or release plan')
}
NODE
