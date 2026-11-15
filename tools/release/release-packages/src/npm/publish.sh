#!/usr/bin/env bash
set -euo pipefail
readonly NPM_REGISTRY=https://registry.npmjs.org/
if [ -n "${NPM_BOOTSTRAP_TOKEN:-}" ]; then
  export NODE_AUTH_TOKEN="$NPM_BOOTSTRAP_TOKEN"
  unset NPM_BOOTSTRAP_TOKEN
  echo "Using temporary npm bootstrap token authentication"
  npm whoami --registry "$NPM_REGISTRY" >/dev/null
else
  unset NODE_AUTH_TOKEN NPM_BOOTSTRAP_TOKEN
  echo "Using npm Trusted Publishing (OIDC)"
fi

registry_state() {
  local name=$1
  local version=$2
  local output
  if output=$(npm view "${name}@${version}" version --registry "$NPM_REGISTRY" 2>&1); then
    if [ "$output" != "$version" ]; then
      echo "Registry returned unexpected version for ${name}@${version}: ${output}" >&2
      exit 1
    fi
    REGISTRY_STATE=exists
  elif [[ "$output" == *"E404"* ]]; then
    REGISTRY_STATE=missing
  else
    echo "npm registry lookup failed for ${name}@${version}" >&2
    echo "$output" >&2
    exit 1
  fi
}
publish_packages=$(node -p "require('./npm-release/release-plan.json').packages.map(({ dir }) => dir).join(' ')")
for dir in $publish_packages; do
  name=$(node -p "require('./npm-release/release-plan.json').packages.find(({ dir }) => dir === '$dir').name")
  version=$(node -p "require('./npm-release/release-plan.json').packages.find(({ dir }) => dir === '$dir').version")
  tarball=${name#@}
  tarball="npm-release/${tarball//\//-}-${version}.tgz"
  registry_state "$name" "$version"
  if [ "$REGISTRY_STATE" = exists ]; then
    remote_integrity=$(npm view "${name}@${version}" dist.integrity --registry "$NPM_REGISTRY")
    local_integrity=$(node -e "const fs=require('node:fs'),crypto=require('node:crypto'); console.log('sha512-'+crypto.createHash('sha512').update(fs.readFileSync(process.argv[1])).digest('base64'))" "$tarball")
    if [ "$remote_integrity" != "$local_integrity" ]; then
      echo "Published ${name}@${version} differs from the audited tarball" >&2
      exit 1
    fi
    echo "${name}@${version} already published with matching integrity"
  else
    npm publish "./${tarball}" --access public --provenance --tag latest --registry "$NPM_REGISTRY"
  fi
done
