import {
  applyFigmaNativeMotionTransaction,
  buildFigmaMotionPluginScript,
  createFigmaNativeMotionApplyRequest,
  createFigmaNativeMotionPlan,
  getFigmaNativeMotionTransactionSource,
  type FigmaNativeMotionEasing,
  type FigmaNativeMotionFieldName,
  type FigmaNativeMotionKeyframe,
  type FigmaNativeMotionOperation,
  type FigmaNativeMotionTransactionResult
} from '@open-pencil/fig'
import type { MotionSpec } from '@open-pencil/scene-graph/motion'

type ScriptResult = FigmaNativeMotionTransactionResult

type StoredKeyframe = FigmaNativeMotionKeyframe & { id: string; easing: FigmaNativeMotionEasing }

type StoredBinding = {
  id: string
  baseValue: { type: 'FLOAT'; value: number }
  keyframes: StoredKeyframe[]
}

type StoredTracks = Partial<Record<FigmaNativeMotionFieldName, StoredBinding>> &
  Record<string, unknown>

interface MockNodeSnapshot {
  animationStyles: Array<{ id: string; styleId: string; name: string }>
  manualKeyframeTracks: StoredTracks
  timelines: Array<{ id: string; duration: number }>
  shared: Array<[string, string]>
}

export class MockMotionNode {
  readonly id = '1:2'
  animationStyles: Array<{ id: string; styleId: string; name: string }> = []
  manualKeyframeTracks: StoredTracks = {}
  timelines: Array<{ id: string; duration: number }> = []
  failField?: FigmaNativeMotionFieldName
  corruptField?: FigmaNativeMotionFieldName
  ignoreRemoveField?: FigmaNativeMotionFieldName
  ignoreStyleRemoval = false
  failOwnershipWrite = false
  exposeTimeline = true
  exposeSecondTimeline = false
  timelineDurationAfterApply?: number
  private readonly shared = new Map<string, string>()

  applyManualKeyframeTrack(
    field: FigmaNativeMotionOperation['field'],
    track: FigmaNativeMotionOperation['track']
  ): void {
    if (this.failField === field.name) throw new Error(`apply failed for ${field.name}`)
    const keyframes = track.keyframes.map((frame, index) => ({
      ...structuredClone(frame),
      id: `${field.name}:${index}`,
      easing: structuredClone(frame.easing ?? { type: 'LINEAR' as const })
    }))
    if (this.corruptField === field.name && keyframes[0]) keyframes[0].value.value += 1
    this.manualKeyframeTracks[field.name] = {
      id: `binding:${field.name}`,
      baseValue: structuredClone(track.baseValue),
      keyframes
    }
    if (this.exposeTimeline) {
      const lastPosition = keyframes.at(-1)?.timelinePosition ?? 0.001
      if (!this.timelines[0]) this.timelines = [{ id: 'timeline:1', duration: lastPosition }]
      if (this.timelineDurationAfterApply !== undefined && this.timelines[0]) {
        this.timelines[0].duration = this.timelineDurationAfterApply
      }
      if (this.exposeSecondTimeline && this.timelines.length === 1) {
        this.timelines.push({ id: 'timeline:unexpected', duration: lastPosition })
      }
    }
  }

  removeManualKeyframeTrack(field: FigmaNativeMotionOperation['field']): void {
    if (this.ignoreRemoveField === field.name) return
    Reflect.deleteProperty(this.manualKeyframeTracks, field.name)
  }

  removeAnimationStyle(id: string): void {
    if (this.ignoreStyleRemoval) return
    this.animationStyles = this.animationStyles.filter((style) => style.id !== id)
  }

  setTimelineDuration(id: string, duration: number): void {
    const timeline = this.timelines.find((candidate) => candidate.id === id)
    if (!timeline) throw new Error(`timeline ${id} not found`)
    timeline.duration = duration
  }

  getSharedPluginData(namespace: string, key: string): string {
    return this.shared.get(`${namespace}:${key}`) ?? ''
  }

  setSharedPluginData(namespace: string, key: string, value: string): void {
    if (this.failOwnershipWrite) throw new Error('ownership marker write failed')
    this.shared.set(`${namespace}:${key}`, value)
  }

  snapshot(): MockNodeSnapshot {
    return structuredClone({
      animationStyles: this.animationStyles,
      manualKeyframeTracks: this.manualKeyframeTracks,
      timelines: this.timelines,
      shared: [...this.shared.entries()]
    })
  }

  restore(snapshot: MockNodeSnapshot): void {
    this.animationStyles = structuredClone(snapshot.animationStyles)
    this.manualKeyframeTracks = structuredClone(snapshot.manualKeyframeTracks)
    this.timelines = structuredClone(snapshot.timelines)
    this.shared.clear()
    for (const [key, value] of snapshot.shared) this.shared.set(key, value)
  }
}

export class MockFigma {
  readonly currentPage: { selection: MockMotionNode[] }
  commitCount = 0
  rollbackCount = 0
  failLookup = false
  skipUndoRestore = false
  private undoSnapshot?: MockNodeSnapshot

  constructor(readonly node: MockMotionNode) {
    this.currentPage = { selection: [node] }
  }

  async getNodeByIdAsync(id: string): Promise<MockMotionNode | null> {
    if (this.failLookup) throw new Error('lookup rejected')
    return id === this.node.id ? this.node : null
  }

  commitUndo(): void {
    this.commitCount++
    this.undoSnapshot = this.node.snapshot()
  }

  triggerUndo(): void {
    this.rollbackCount++
    if (this.skipUndoRestore) return
    if (!this.undoSnapshot) throw new Error('missing undo snapshot')
    this.node.restore(this.undoSnapshot)
  }
}

const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor as new (
  ...args: string[]
) => (...values: unknown[]) => Promise<unknown>

export function motion(channels: 'opacity' | 'slide' = 'slide', durationMs = 400): MotionSpec {
  return {
    version: 1,
    tracks: [
      {
        id: 'entrance',
        trigger: 'mount',
        keyframes:
          channels === 'slide'
            ? [
                { offset: 0, opacity: 0, x: -12 },
                { offset: 1, opacity: 1, x: 0 }
              ]
            : [
                { offset: 0, opacity: 0 },
                { offset: 1, opacity: 1 }
              ],
        timing: { durationMs, fill: 'both' },
        exit: 'none'
      }
    ]
  }
}

export async function runScript(
  spec: MotionSpec,
  node: MockMotionNode,
  options: Parameters<typeof buildFigmaMotionPluginScript>[1] = {}
): Promise<{ figma: MockFigma; result: ScriptResult }> {
  const plan = createFigmaNativeMotionPlan(spec)
  const script = buildFigmaMotionPluginScript(plan, options)
  const figma = new MockFigma(node)
  return { figma, result: await executeScript(script, figma) }
}

export async function executeScript(script: string, figma: MockFigma): Promise<ScriptResult> {
  const expression = script.startsWith(';') ? script.slice(1) : script
  const run = new AsyncFunction('figma', `return ${expression}`)
  return (await run(figma)) as ScriptResult
}

export function runDirect(
  spec: MotionSpec,
  node: MockMotionNode,
  options: Parameters<typeof createFigmaNativeMotionApplyRequest>[1] = {},
  serialized = false
): { figma: MockFigma; result: FigmaNativeMotionTransactionResult } {
  const request = createFigmaNativeMotionApplyRequest(createFigmaNativeMotionPlan(spec), options)
  const figma = new MockFigma(node)
  const apply = serialized
    ? (new Function(
        `return ${getFigmaNativeMotionTransactionSource()}`
      )() as typeof applyFigmaNativeMotionTransaction)
    : applyFigmaNativeMotionTransaction
  return { figma, result: apply(figma, node, request) }
}
