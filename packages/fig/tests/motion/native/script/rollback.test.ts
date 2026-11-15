import { describe, expect, test } from 'bun:test'

import {
  applyFigmaNativeMotionTransaction,
  createFigmaNativeMotionApplyRequest,
  createFigmaNativeMotionPlan
} from '@open-pencil/fig'

import { MockMotionNode, runScript, motion, runDirect, MockFigma } from './fixture'

describe('@open-pencil/fig native Motion script rollback', () => {
  test('rolls back a partial apply failure', async () => {
    const node = new MockMotionNode()
    node.failField = 'TRANSLATION_X'
    const before = node.snapshot()

    const { figma, result } = await runScript(motion(), node)
    expect(result).toMatchObject({ status: 'failed', code: 'apply-failed', rolledBack: true })
    expect(figma.rollbackCount).toBe(1)
    expect(node.snapshot()).toEqual(before)
  })

  test('rolls back when native readback differs', async () => {
    const node = new MockMotionNode()
    node.corruptField = 'OPACITY'
    const before = node.snapshot()

    const { result } = await runScript(motion('opacity'), node)
    expect(result).toMatchObject({ status: 'failed', code: 'apply-failed', rolledBack: true })
    expect(node.snapshot()).toEqual(before)
  })

  test('rolls back timeline growth when the ownership marker write fails', () => {
    const node = new MockMotionNode()
    node.timelines = [{ id: 'timeline:1', duration: 0.1 }]
    node.failOwnershipWrite = true
    const before = node.snapshot()

    const { figma, result } = runDirect(motion('opacity'), node, {
      allowTimelineGrowth: true
    })

    expect(result).toMatchObject({
      status: 'failed',
      code: 'apply-failed',
      rolledBack: true
    })
    expect(result.preflightFingerprint).toMatch(/^fnv1a32:[0-9a-f]{8}:\d+$/)
    expect(figma.rollbackCount).toBe(1)
    expect(node.snapshot()).toEqual(before)
    expect(node.timelines[0]?.duration).toBe(0.1)
  })

  test('reports rollback false when undo does not restore the preflight fingerprint', () => {
    const node = new MockMotionNode()
    node.failOwnershipWrite = true
    const before = node.snapshot()
    const request = createFigmaNativeMotionApplyRequest(
      createFigmaNativeMotionPlan(motion('opacity'))
    )
    const figma = new MockFigma(node)
    figma.skipUndoRestore = true

    const result = applyFigmaNativeMotionTransaction(figma, node, request)

    expect(result).toMatchObject({
      status: 'failed',
      code: 'apply-failed',
      rolledBack: false
    })
    expect(result.preflightFingerprint).toMatch(/^fnv1a32:[0-9a-f]{8}:\d+$/)
    expect(figma.rollbackCount).toBe(1)
    expect(node.snapshot()).not.toEqual(before)
  })

  test('rolls back when removal silently leaves a stale owned field', async () => {
    const node = new MockMotionNode()
    expect((await runScript(motion('slide'), node)).result.status).toBe('applied')
    node.ignoreRemoveField = 'TRANSLATION_X'
    const before = node.snapshot()

    const { result } = await runScript(motion('opacity'), node)
    expect(result).toMatchObject({ status: 'failed', code: 'apply-failed', rolledBack: true })
    expect(node.snapshot()).toEqual(before)
  })

  test('never shrinks a shared timeline and requires permission to grow one', async () => {
    const longer = new MockMotionNode()
    longer.timelines = [{ id: 'timeline:1', duration: 2 }]
    const longResult = await runScript(motion('opacity'), longer)
    expect(longResult.result.status).toBe('applied')
    expect(longer.timelines[0]?.duration).toBe(2)

    const shorter = new MockMotionNode()
    shorter.timelines = [{ id: 'timeline:1', duration: 0.1 }]
    const blocked = await runScript(motion('opacity'), shorter)
    expect(blocked.result).toMatchObject({
      status: 'conflict',
      code: 'timeline-growth-required'
    })
    expect(shorter.timelines[0]?.duration).toBe(0.1)

    const allowed = await runScript(motion('opacity'), shorter, { allowTimelineGrowth: true })
    expect(allowed.result.status).toBe('applied')
    expect(shorter.timelines[0]?.duration).toBe(0.4)

    const empty = new MockMotionNode()
    empty.timelines = [{ id: 'timeline:empty', duration: 0 }]
    const emptyBlocked = await runScript(motion('opacity'), empty)
    expect(emptyBlocked.result).toMatchObject({
      status: 'conflict',
      code: 'timeline-growth-required'
    })
    const emptyGrown = await runScript(motion('opacity'), empty, { allowTimelineGrowth: true })
    expect(emptyGrown.result.status).toBe('applied')
    expect(empty.timelines[0]?.duration).toBe(0.4)
  })

  test('fails closed for ambiguous timeline readback before or after mutation', async () => {
    const ambiguousBefore = new MockMotionNode()
    ambiguousBefore.timelines = [
      { id: 'timeline:1', duration: 0.4 },
      { id: 'timeline:2', duration: 0.4 }
    ]
    const before = ambiguousBefore.snapshot()
    const rejected = await runScript(motion('opacity'), ambiguousBefore)
    expect(rejected.result).toMatchObject({
      status: 'failed',
      code: 'apply-failed',
      rolledBack: false
    })
    expect(rejected.figma.commitCount).toBe(0)
    expect(ambiguousBefore.snapshot()).toEqual(before)

    const ambiguousAfter = new MockMotionNode()
    ambiguousAfter.exposeSecondTimeline = true
    const empty = ambiguousAfter.snapshot()
    const rolledBack = await runScript(motion('opacity'), ambiguousAfter)
    expect(rolledBack.result).toMatchObject({
      status: 'failed',
      code: 'apply-failed',
      rolledBack: true
    })
    expect(ambiguousAfter.snapshot()).toEqual(empty)
  })

  test('rolls back when Figma expands a newly created timeline beyond the exact expected duration', async () => {
    const node = new MockMotionNode()
    node.timelineDurationAfterApply = 60
    const before = node.snapshot()

    const { result } = await runScript(motion('opacity'), node)
    expect(result).toMatchObject({ status: 'failed', code: 'apply-failed', rolledBack: true })
    expect(node.snapshot()).toEqual(before)
  })

  test('rolls back when Figma does not expose a timeline after apply', async () => {
    const node = new MockMotionNode()
    node.exposeTimeline = false
    const before = node.snapshot()

    const { result } = await runScript(motion('opacity'), node)
    expect(result).toMatchObject({ status: 'failed', rolledBack: true })
    expect(node.snapshot()).toEqual(before)
  })

  test('rolls back replace-all when an animation style removal is a silent no-op', async () => {
    const node = new MockMotionNode()
    node.animationStyles = [{ id: 'style:1', styleId: 'fade', name: 'Fade' }]
    node.ignoreStyleRemoval = true
    const before = node.snapshot()

    const { result } = await runScript(motion('opacity'), node, {
      conflictPolicy: 'replace-all'
    })
    expect(result).toMatchObject({ status: 'failed', code: 'apply-failed', rolledBack: true })
    expect(node.snapshot()).toEqual(before)
  })
})
