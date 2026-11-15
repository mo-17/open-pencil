#!/usr/bin/env bash
set -euo pipefail
mkdir -p npm-release
root_dir="$PWD"
publish_packages=$(node -p "require('./.publish/release-plan.json').packages.map(({ dir }) => dir).join(' ')")
for dir in $publish_packages; do
  (cd ".publish/${dir}" && npm pack --pack-destination "$root_dir/npm-release")
done
bun tools/release/release-packages/src/validate-tarballs.ts npm-release .publish/release-plan.json
cp .publish/release-plan.json npm-release/release-plan.json
shasum -a 512 npm-release/release-plan.json npm-release/*.tgz > npm-release/SHA512SUMS
release_digest=$(shasum -a 256 npm-release/SHA512SUMS | awk '{print $1}')
printf 'digest=%s\n' "$release_digest" >> "$GITHUB_OUTPUT"
