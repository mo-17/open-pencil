import { resolve } from 'node:path'
import process from 'node:process'

import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import IconsResolver from 'unplugin-icons/resolver'
import Icons from 'unplugin-icons/vite'
import Components from 'unplugin-vue-components/vite'
import { defineConfig, loadEnv } from 'vite'

import { ensureBrandAssets } from '@open-pencil/brand-tools'
import { ensureDemoDocument } from '@open-pencil/demo-tools'

import packageJson from './package.json'
import { viteBuildTarget } from './src/app/shell/support/baseline'
import { createOpenPencilAliases } from './vite/aliases'
import {
  localAutomationRoute,
  localAutomationToken,
  openPencilAutomationPlugin
} from './vite/automation'
import { cloudSitePlugin } from './vite/cloud-site'
import { aiIconCollection } from './vite/icons'
import { metricsBrandPlugin } from './vite/metrics'
import { openPencilProjectRootDefineValue } from './vite/project-root'
import { openPencilPwaPlugin } from './vite/pwa'
import { rawMarkdownPlugin } from './vite/raw-markdown'
import { createDevServerOptions } from './vite/server'

const host = process.env.TAURI_DEV_HOST
const automationRoute = localAutomationRoute(host)

export default defineConfig(async ({ command, mode }) => {
  // `--mode cloud` builds what a Cloud server serves on its own address: the editor and the
  // server's own pages (`cloud.html`).
  const cloudSite = mode === 'cloud'
  // `--mode metrics` builds only the metrics dashboard (`metrics.html`) for the feedback Worker,
  // which serves it under /admin behind Cloudflare Access.
  const metrics = mode === 'metrics'
  const envDir = mode === 'test' ? false : __dirname
  const env = loadEnv(mode, envDir, 'VITE_')
  // `VITE_OPENPENCIL_CLOUD=off` builds the editor without OpenPencil Cloud.
  const cloud = env.VITE_OPENPENCIL_CLOUD !== 'off'
  await Promise.all([ensureBrandAssets(['web']), metrics ? undefined : ensureDemoDocument()])
  return {
    envDir,
    resolve: {
      alias: createOpenPencilAliases(__dirname, { cloud })
    },
    define: {
      __OPENPENCIL_APP_VERSION__: JSON.stringify(packageJson.version),
      __OPENPENCIL_CLOUD_SITE__: JSON.stringify(cloudSite),
      __OPENPENCIL_OFFICIAL_CLOUD_URL__: JSON.stringify(
        env.VITE_OPENPENCIL_OFFICIAL_CLOUD_URL ?? null
      ),
      __OPENPENCIL_LOCAL_AUTOMATION_TOKEN__: JSON.stringify(localAutomationToken(command)),
      // Tauri injects the project root so the desktop sidecar can resolve
      // workspace dependencies. Web builds must not disclose the build machine's
      // absolute path.
      __OPENPENCIL_PROJECT_ROOT__: openPencilProjectRootDefineValue(
        __dirname,
        process.env.TAURI_ENV_PLATFORM
      ),
      __OPENPENCIL_LOCAL_AUTOMATION_URL__: JSON.stringify(automationRoute.browserURL),
      __OPENPENCIL_LOCAL_AUTOMATION_HTTP_URL__: JSON.stringify(
        automationRoute.browserURL.replace(/^ws/, 'http')
      )
    },
    // Dynamic browser fixtures must not trigger a dependency-optimizer reload mid-test.
    // Shader/TypeGPU expressions must share their original module identity across lazy effects.
    optimizeDeps: { include: ['ai/test'], exclude: ['shaders/core', 'shaders/std'] },
    plugins: [
      rawMarkdownPlugin(),
      tailwindcss(),
      Icons({ compiler: 'vue3', customCollections: { ai: aiIconCollection() } }),
      Components({ resolvers: [IconsResolver({ prefix: 'icon', customCollections: ['ai'] })] }),
      metrics ? undefined : openPencilAutomationPlugin(command, host),
      vue(),
      metrics ? metricsBrandPlugin((outDir) => resolve(outDir, '..')) : openPencilPwaPlugin(),
      cloudSite ? cloudSitePlugin() : undefined
    ],
    clearScreen: false,
    publicDir: metrics ? false : 'public',
    base: metrics ? '/admin/' : '/',
    build: {
      // Lower syntax to the supported browser baseline; APIs remain checked separately.
      target: viteBuildTarget(),
      chunkSizeWarningLimit: 2500,
      outDir: metrics ? 'dist-metrics/admin' : cloudSite ? 'dist-cloud' : 'dist',
      rolldownOptions: {
        input: metrics
          ? { metrics: resolve(__dirname, 'metrics.html') }
          : {
              main: resolve(__dirname, 'index.html'),
              updater: resolve(__dirname, 'updater.html'),
              aiPopout: resolve(__dirname, 'ai-popout.html'),
              previewPopout: resolve(__dirname, 'preview-popout.html'),
              ...(cloudSite ? { cloud: resolve(__dirname, 'cloud.html') } : {})
            }
      }
    },
    worker: {
      format: 'es'
    },
    server: createDevServerOptions(host, __dirname)
  }
})
