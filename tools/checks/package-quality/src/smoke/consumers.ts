import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import * as v from 'valibot'

import { run } from './process'

export function buildFrameworkConsumers(cwd: string): void {
  const viteBin = join(
    cwd,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'vite.cmd' : 'vite'
  )
  const reactDir = join(cwd, 'react-vite-consumer')
  const vueDir = join(cwd, 'vue-vite-consumer')
  mkdirSync(join(reactDir, 'src'), { recursive: true })
  mkdirSync(join(vueDir, 'src'), { recursive: true })

  writeFileSync(
    join(reactDir, 'index.html'),
    '<!doctype html><html><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>\n',
    'utf8'
  )
  writeFileSync(
    join(reactDir, 'vite.config.mjs'),
    "import react from '@vitejs/plugin-react'\nimport { defineConfig } from 'vite'\n\nexport default defineConfig({ plugins: [react()], build: { assetsInlineLimit: 0 } })\n",
    'utf8'
  )
  writeFileSync(
    join(reactDir, 'src/main.tsx'),
    `import '@open-pencil-lowcode/core/runtime-assets/install'
import { fontManager } from '@open-pencil-lowcode/core/text'
import { sampleMotionSpec } from '@open-pencil-lowcode/motion'
import { SceneGraph } from '@open-pencil-lowcode/scene-graph'
import React from 'react'
import { createRoot } from 'react-dom/client'

void fontManager.ensureNodeFont('Inter', 400)
const graph = new SceneGraph()
const sample = sampleMotionSpec(
  {
    version: 1,
    tracks: [
      {
        id: 'move',
        trigger: 'mount',
        keyframes: [
          { offset: 0, x: 0 },
          { offset: 1, x: 10 }
        ],
        timing: { durationMs: 100, easing: 'linear' }
      }
    ]
  },
  50
)
const root = document.getElementById('root')
if (!root) throw new Error('React smoke root is missing')
createRoot(root).render(
  <React.StrictMode>
    <div>{graph.getPages().length}:{sample.visual.x}</div>
  </React.StrictMode>
)
`,
    'utf8'
  )

  writeFileSync(
    join(vueDir, 'index.html'),
    '<!doctype html><html><body><div id="app"></div><script type="module" src="/src/main.ts"></script></body></html>\n',
    'utf8'
  )
  writeFileSync(
    join(vueDir, 'vite.config.mjs'),
    "import vue from '@vitejs/plugin-vue'\nimport { defineConfig } from 'vite'\n\nexport default defineConfig({ plugins: [vue()] })\n",
    'utf8'
  )
  writeFileSync(
    join(vueDir, 'src/main.ts'),
    "import { createApp } from 'vue'\nimport App from './App.vue'\n\ncreateApp(App).mount('#app')\n",
    'utf8'
  )
  writeFileSync(
    join(vueDir, 'src/App.vue'),
    `<script setup lang="ts">
import { SceneGraph } from '@open-pencil-lowcode/scene-graph'
import { testIdSelector } from '@open-pencil-lowcode/vue'

const pageCount = new SceneGraph().getPages().length
const selector = testIdSelector('framework-smoke')
</script>

<template>
  <main data-test-id="framework-smoke">{{ pageCount }}:{{ selector }}</main>
</template>
`,
    'utf8'
  )

  run([viteBin, 'build', '--config', 'vite.config.mjs'], reactDir)
  const emittedAssets = readdirSync(join(reactDir, 'dist', 'assets'))
  const fontFiles = readdirSync(
    join(cwd, 'node_modules', '@open-pencil-lowcode', 'core', 'assets')
  ).filter((name) => /\.(ttf|woff2)$/.test(name))
  for (const name of [
    'canvaskit',
    'harfbuzz',
    ...fontFiles.map((file) => file.slice(0, file.lastIndexOf('.')))
  ]) {
    if (!emittedAssets.some((file) => file.startsWith(`${name}-`))) {
      throw new Error(`Installed Core runtime asset was not emitted by Vite: ${name}`)
    }
  }
  run([viteBin, 'build', '--config', 'vite.config.mjs'], vueDir)
}

const packedCLIBuildReportSchema = v.looseObject({
  files: v.array(v.string()),
  outDir: v.string(),
  packageName: v.string(),
  target: v.string()
})

const packedCLIBuildMarkerSchema = v.looseObject({
  files: v.array(v.string()),
  version: v.number()
})

export function buildPackedCLIConsumers(cwd: string): void {
  const penPath = join(cwd, 'packed-cli-smoke.pen')
  const helperTempDir = join(cwd, 'packed-cli-helper-temp')
  const leakedWorkspaceRoot = join(cwd, 'packages', 'compiler', '.preview-root')
  mkdirSync(helperTempDir, { recursive: true })
  writeFileSync(
    penPath,
    `${JSON.stringify(
      {
        version: '2.8',
        children: [
          {
            id: 'packed-cli-smoke-frame',
            type: 'frame',
            name: 'Packed CLI Smoke',
            width: 320,
            height: 180,
            fill: '#336699'
          }
        ]
      },
      null,
      2
    )}\n`,
    'utf8'
  )

  for (const target of ['react', 'vue'] as const) {
    const outDir = join(cwd, `packed-cli-${target}-build`)
    const packageName = `openpencil-packed-cli-${target}-smoke`
    const stdout = run(
      [
        'bun',
        'node_modules/.bin/openpencil',
        'build',
        penPath,
        '--target',
        target,
        '--package-name',
        packageName,
        '--out',
        outDir,
        '--json'
      ],
      cwd,
      {
        OPENPENCIL_DEPLOY_RUNTIME_MODE: '',
        OPENPENCIL_DEPLOY_SUPABASE_ANON_KEY: '',
        OPENPENCIL_DEPLOY_SUPABASE_SCHEMA: '',
        OPENPENCIL_DEPLOY_SUPABASE_URL: '',
        TEMP: helperTempDir,
        TMP: helperTempDir,
        TMPDIR: helperTempDir,
        VITE_SUPABASE_ANON_KEY: '',
        VITE_SUPABASE_SCHEMA: '',
        VITE_SUPABASE_URL: ''
      }
    )
    let report: v.InferOutput<typeof packedCLIBuildReportSchema>
    try {
      report = v.parse(v.pipe(v.string(), v.parseJson(), packedCLIBuildReportSchema), stdout)
    } catch {
      throw new Error(`Packed CLI ${target} build did not return a JSON report: ${stdout}`)
    }
    if (
      report.target !== target ||
      report.outDir !== outDir ||
      report.packageName !== packageName ||
      !Array.isArray(report.files)
    ) {
      throw new Error(`Packed CLI ${target} build returned an invalid report`)
    }
    if (
      !report.files.includes('index.html') ||
      !report.files.some((path) => typeof path === 'string' && /^assets\/.*\.js$/.test(path)) ||
      !report.files.some((path) => typeof path === 'string' && /^assets\/.*\.css$/.test(path))
    ) {
      throw new Error(`Packed CLI ${target} build did not emit browser entry points`)
    }
    for (const path of report.files) {
      if (typeof path !== 'string' || !existsSync(join(outDir, path))) {
        throw new Error(
          `Packed CLI ${target} build report contains a missing output: ${String(path)}`
        )
      }
    }

    const marker = v.parse(
      v.pipe(v.string(), v.parseJson(), packedCLIBuildMarkerSchema),
      readFileSync(join(outDir, '.openpencil-build-output.json'), 'utf8')
    )
    if (
      marker.version !== 1 ||
      !Array.isArray(marker.files) ||
      JSON.stringify(marker.files) !== JSON.stringify(report.files)
    ) {
      throw new Error(`Packed CLI ${target} build output marker does not match its report`)
    }
  }

  if (existsSync(leakedWorkspaceRoot)) {
    throw new Error('Packed CLI build wrote its compiler VFS root into the consumer workspace')
  }
  const leakedHelperRoots = readdirSync(helperTempDir).filter((name) =>
    name.startsWith('openpencil-cli-build-')
  )
  if (leakedHelperRoots.length > 0) {
    throw new Error(`Packed CLI build leaked compiler roots: ${leakedHelperRoots.join(', ')}`)
  }
}
