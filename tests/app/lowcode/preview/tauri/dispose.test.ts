import { test } from 'bun:test'

import { verifyImmediateDisconnect } from '#tests/helpers/lowcode/preview/tauri/dispose/helpers'

test(
  'native local preview disconnect kills before a pending update ACK completes',
  verifyImmediateDisconnect
)
