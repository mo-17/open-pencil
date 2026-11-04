import * as v from 'valibot'

// The mock shell only echoes these fields. The sidecar's own tests validate the full wire payload.
const codePenMockRequestSchema = v.object({
  version: v.literal(1),
  requestId: v.string(),
  target: v.picklist(['react', 'vue']),
  packageName: v.string(),
  options: v.optional(v.object({ title: v.optional(v.string()) }))
})

export function parseCodePenMockRequest(text: string) {
  return v.parse(v.pipe(v.string(), v.parseJson(), codePenMockRequestSchema), text)
}
