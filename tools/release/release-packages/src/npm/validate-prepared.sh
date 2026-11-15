#!/usr/bin/env bash
set -euo pipefail
export RELEASE_VERSION="${GITHUB_REF_NAME#v}"
if [[ "$RELEASE_VERSION" == *-* ]]; then
  echo "Prerelease tags require an explicit npm dist-tag policy" >&2
  exit 1
fi
node <<'NODE'
const fs = require('node:fs')
const plan = require('./.publish/release-plan.json')
const expectedRepository = 'git+https://github.com/mo-17/open-pencil.git'
if (
  plan.version !== process.env.RELEASE_VERSION ||
  plan.repository !== expectedRepository ||
  plan.packages.length !== 16
) {
  throw new Error(`Prepared release plan does not match v${process.env.RELEASE_VERSION}`)
}
const positions = new Map(plan.packages.map((item, index) => [item.name, index]))
const directories = new Set(plan.packages.map(({ dir }) => dir))
if (positions.size !== plan.packages.length || directories.size !== plan.packages.length) {
  throw new Error('Prepared release plan contains duplicate packages')
}
for (const [index, item] of plan.packages.entries()) {
  const manifest = JSON.parse(fs.readFileSync(`.publish/${item.dir}/package.json`, 'utf8'))
  if (
    item.version !== plan.version ||
    manifest.name !== item.name ||
    manifest.version !== item.version
  ) {
    throw new Error(`${item.dir}: prepared manifest identity does not match release plan`)
  }
  if (item.name !== `@open-pencil-lowcode/${item.dir}`) {
    throw new Error(`${item.dir}: unexpected publish name ${item.name}`)
  }
  for (const field of ['dependencies', 'peerDependencies', 'optionalDependencies']) {
    for (const dependencyName of Object.keys(manifest[field] ?? {})) {
      const dependencyIndex = positions.get(dependencyName)
      if (dependencyIndex !== undefined && dependencyIndex >= index) {
        throw new Error(
          `Release plan must publish ${dependencyName} before ${item.name}`
        )
      }
    }
  }
}
const mcpIndex = positions.get('@open-pencil-lowcode/mcp')
const cliIndex = positions.get('@open-pencil-lowcode/cli')
if (mcpIndex === undefined || cliIndex === undefined || mcpIndex >= cliIndex) {
  throw new Error('Release plan must publish MCP before CLI')
}
NODE
bun tools/checks/package-quality/src/checks/metadata.ts
bun tools/checks/package-quality/src/checks/publint.ts
bun tools/checks/package-quality/src/checks/attw.ts
