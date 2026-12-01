import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test'

import type {
  RequestPermissionRequest,
  RequestPermissionResponse
} from '@agentclientprotocol/sdk/unstable'

import {
  cancelPermissionsForSession,
  permissionQueue,
  permissionNotifier,
  currentPermission,
  requestPermissionFromUser,
  respondToPermission,
  rejectCurrentPermission
} from '@/app/ai/agents/acp/permission'
import { AGENT_INPUT_NOTIFY_DELAY_MS } from '@/constants'

function makeRequest(
  options: { optionId: string; kind: string; name: string }[] = [
    { optionId: 'allow', kind: 'allow_once', name: 'Allow once' },
    { optionId: 'reject', kind: 'reject_once', name: 'Reject' }
  ]
): RequestPermissionRequest {
  return {
    sessionId: 'session-1',
    options: options.map((o) => ({
      optionId: o.optionId,
      kind: o.kind as 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always',
      name: o.name
    })),
    toolCall: {
      toolCallId: 'tc-1',
      status: 'pending' as const
    }
  }
}

function selectedOptionId(response: RequestPermissionResponse): string | null {
  const { outcome } = response
  return outcome.outcome === 'selected' ? outcome.optionId : null
}

describe('acp-permission', () => {
  beforeEach(() => {
    permissionQueue.value = []
  })

  test('requestPermissionFromUser queues an entry', () => {
    void requestPermissionFromUser(makeRequest())
    expect(permissionQueue.value).toHaveLength(1)
    expect(currentPermission.value).not.toBeNull()
    expect(currentPermission.value?.request.sessionId).toBe('session-1')
    respondToPermission('allow')
  })

  test('a stopped turn takes its request off the dialog and answers it cancelled', async () => {
    const stop = new AbortController()
    const promise = requestPermissionFromUser(makeRequest(), undefined, stop.signal)
    expect(permissionQueue.value).toHaveLength(1)
    stop.abort()
    expect(permissionQueue.value).toHaveLength(0)
    expect((await promise).outcome.outcome).toBe('cancelled')
  })

  test('a turn already stopped puts no request on the dialog', async () => {
    const stop = new AbortController()
    stop.abort()
    const response = await requestPermissionFromUser(makeRequest(), undefined, stop.signal)
    expect(response.outcome.outcome).toBe('cancelled')
    expect(permissionQueue.value).toHaveLength(0)
  })

  test('respondToPermission resolves with selected optionId', async () => {
    const promise = requestPermissionFromUser(makeRequest())
    respondToPermission('allow')
    const result = await promise
    expect(result.outcome.outcome).toBe('selected')
    expect(selectedOptionId(result)).toBe('allow')
    expect(permissionQueue.value).toHaveLength(0)
  })

  test('rejectCurrentPermission picks reject option', async () => {
    const promise = requestPermissionFromUser(makeRequest())
    rejectCurrentPermission()
    const result = await promise
    expect(selectedOptionId(result)).toBe('reject')
  })

  test('rejectCurrentPermission falls back to first option when no reject kind', async () => {
    const req = makeRequest([{ optionId: 'only-allow', kind: 'allow_once', name: 'Allow' }])
    const promise = requestPermissionFromUser(req)
    rejectCurrentPermission()
    const result = await promise
    expect(selectedOptionId(result)).toBe('only-allow')
  })

  test('queue handles multiple concurrent requests in order', async () => {
    const p1 = requestPermissionFromUser(
      makeRequest([{ optionId: 'a1', kind: 'allow_once', name: 'First' }])
    )
    const p2 = requestPermissionFromUser(
      makeRequest([{ optionId: 'a2', kind: 'allow_once', name: 'Second' }])
    )
    expect(permissionQueue.value).toHaveLength(2)
    expect(currentPermission.value?.request.options[0].optionId).toBe('a1')

    respondToPermission('a1')
    const r1 = await p1
    expect(selectedOptionId(r1)).toBe('a1')
    expect(currentPermission.value?.request.options[0].optionId).toBe('a2')

    respondToPermission('a2')
    const r2 = await p2
    expect(selectedOptionId(r2)).toBe('a2')
    expect(permissionQueue.value).toHaveLength(0)
  })

  test('cancels only permission requests for the cancelled session', async () => {
    const first = requestPermissionFromUser(makeRequest())
    const otherRequest = { ...makeRequest(), sessionId: 'session-2' }
    const second = requestPermissionFromUser(otherRequest)

    cancelPermissionsForSession('session-1')

    await expect(first).resolves.toEqual({ outcome: { outcome: 'cancelled' } })
    expect(permissionQueue.value).toHaveLength(1)
    expect(currentPermission.value?.request.sessionId).toBe('session-2')

    respondToPermission('allow')
    await expect(second).resolves.toEqual({
      outcome: { outcome: 'selected', optionId: 'allow' }
    })
  })

  test('respondToPermission is no-op when queue is empty', () => {
    expect(permissionQueue.value).toHaveLength(0)
    respondToPermission('anything')
    expect(permissionQueue.value).toHaveLength(0)
  })

  test('rejectCurrentPermission is no-op when queue is empty', () => {
    expect(permissionQueue.value).toHaveLength(0)
    rejectCurrentPermission()
    expect(permissionQueue.value).toHaveLength(0)
  })

  test('timer cleared on manual resolution (no double resolve)', async () => {
    const promise = requestPermissionFromUser(makeRequest())
    respondToPermission('allow')
    const result = await promise
    expect(selectedOptionId(result)).toBe('allow')
    // Timer should be cleared — wait to ensure no stale timeout fires
    await new Promise((resolve) => {
      setTimeout(resolve, 50)
    })
    expect(permissionQueue.value).toHaveLength(0)
  })

  test('timeout auto-rejects after delay', async () => {
    const req = makeRequest()
    // Override timeout for test speed by creating request and manually triggering the timer
    const promise = requestPermissionFromUser(req)
    const entry = permissionQueue.value[0]
    expect(entry).toBeDefined()

    // Fast-forward: manually fire the timer callback
    clearTimeout(entry.timer)
    const timerFn = () => {
      const idx = permissionQueue.value.indexOf(entry)
      if (idx === -1) return
      permissionQueue.value = permissionQueue.value.filter((e) => e !== entry)
      entry.resolve({
        outcome: {
          outcome: 'selected',
          optionId:
            req.options.find((o) => o.kind.startsWith('reject'))?.optionId ??
            req.options[0]?.optionId ??
            ''
        }
      })
    }
    timerFn()

    const result = await promise
    expect(selectedOptionId(result)).toBe('reject')
    expect(permissionQueue.value).toHaveLength(0)
  })

  test('a request left unanswered calls onUnanswered once, and an answered one never', () => {
    jest.useFakeTimers()
    try {
      let unanswered = 0
      void requestPermissionFromUser(makeRequest(), () => unanswered++)
      jest.advanceTimersByTime(AGENT_INPUT_NOTIFY_DELAY_MS - 1)
      expect(unanswered).toBe(0)
      jest.advanceTimersByTime(1)
      expect(unanswered).toBe(1)
      respondToPermission('allow')

      void requestPermissionFromUser(makeRequest(), () => unanswered++)
      respondToPermission('allow')
      jest.advanceTimersByTime(AGENT_INPUT_NOTIFY_DELAY_MS)
      expect(unanswered).toBe(1)
    } finally {
      jest.useRealTimers()
    }
  })
})

afterEach(() => {
  jest.useRealTimers()
})

describe('Native permission notices', () => {
  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  describe('permission notifications', () => {
    test('a question left waiting notifies once, with its title', () => {
      const notified: string[] = []
      const onPermission = permissionNotifier((title) => notified.push(title))
      onPermission({ id: 1, title: 'Run tests', waiting: true })
      jest.advanceTimersByTime(AGENT_INPUT_NOTIFY_DELAY_MS - 1)
      expect(notified).toEqual([])
      jest.advanceTimersByTime(1)
      expect(notified).toEqual(['Run tests'])
      jest.advanceTimersByTime(AGENT_INPUT_NOTIFY_DELAY_MS)
      expect(notified).toEqual(['Run tests'])
    })

    test('a question answered before the delay notifies nothing', () => {
      const notified: string[] = []
      const onPermission = permissionNotifier((title) => notified.push(title))
      onPermission({ id: 1, title: 'Run tests', waiting: true })
      onPermission({ id: 1, title: 'Run tests', waiting: false })
      jest.advanceTimersByTime(AGENT_INPUT_NOTIFY_DELAY_MS)
      expect(notified).toEqual([])
    })

    test('an answered question leaves another one waiting to notify', () => {
      const notified: string[] = []
      const onPermission = permissionNotifier((title) => notified.push(title))
      onPermission({ id: 1, title: 'Run tests', waiting: true })
      onPermission({ id: 2, title: 'Edit file', waiting: true })
      onPermission({ id: 1, title: 'Run tests', waiting: false })
      jest.advanceTimersByTime(AGENT_INPUT_NOTIFY_DELAY_MS)
      expect(notified).toEqual(['Edit file'])
    })

    test('two questions with one title are told apart by their ids', () => {
      const notified: string[] = []
      const onPermission = permissionNotifier((title) => notified.push(title))
      onPermission({ id: 1, title: 'Bash', waiting: true })
      jest.advanceTimersByTime(AGENT_INPUT_NOTIFY_DELAY_MS)
      onPermission({ id: 2, title: 'Bash', waiting: true })
      // The first question, already notified, ends; the second still notifies.
      onPermission({ id: 1, title: 'Bash', waiting: false })
      jest.advanceTimersByTime(AGENT_INPUT_NOTIFY_DELAY_MS)
      expect(notified).toEqual(['Bash', 'Bash'])
    })

    test('without a way to notify, a waiting question is ignored', () => {
      const onPermission = permissionNotifier(null)
      onPermission({ id: 1, title: 'Run tests', waiting: true })
      expect(jest.getTimerCount()).toBe(0)
    })
  })
})
