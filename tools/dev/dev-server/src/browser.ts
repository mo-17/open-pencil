import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import process from 'node:process'

import { omitBy } from 'es-toolkit'

const root = process.env.OPENPENCIL_TEST_ROOT
if (!root) throw new Error('The browser test server requires OPENPENCIL_TEST_ROOT')

const child = spawn(
  'node',
  [resolve(root, 'node_modules/vite/bin/vite.js'), '--mode', 'test', ...process.argv.slice(2)],
  {
    cwd: root,
    env: omitBy(process.env, (_value, name) => name.startsWith('VITE_')),
    stdio: 'inherit'
  }
)

process.on('SIGINT', () => child.kill('SIGINT'))
process.on('SIGTERM', () => child.kill('SIGTERM'))
child.on('error', (error) => {
  console.error('Could not start the browser test server:', error)
  process.exitCode = 1
})
child.on('exit', (code) => {
  process.exitCode = code ?? 1
})
