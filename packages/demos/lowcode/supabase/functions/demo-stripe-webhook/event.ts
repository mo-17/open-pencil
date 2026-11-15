// Supabase Edge Function example for Stripe webhook handling.
//
// Deploy this as a server-side endpoint and register its URL in the Stripe
// dashboard. Stripe webhook secrets must stay in Edge Function environment
// variables; never copy them into .fig files, generated SPA source,
// screenshots, or logs.
//
// Production note: apply `supabase/schema/billing.sql` or your own equivalent
// schema before live use. This template records every Stripe event in
// `billing_events`; if you also update orders/subscriptions, prefer a database
// RPC so the event insert and business updates happen in one transaction.
import * as v from 'npm:valibot@1.5.0'

const stripeEventSchema = v.looseObject({
  id: v.optional(v.string()),
  type: v.optional(v.string()),
  data: v.nullish(v.looseObject({ object: v.nullish(v.record(v.string(), v.unknown())) }))
})

export const stripeEventJSONSchema = v.pipe(v.string(), v.parseJson(), stripeEventSchema)

export const recordResultSchema = v.pipe(v.string(), v.parseJson(), v.string())

export type StripeEvent = v.InferOutput<typeof stripeEventSchema>
