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

import { type StripeEvent, recordResultSchema } from './event.ts'
import { env } from './signature.ts'

export interface CheckoutSession {
  id?: string
  customer?: string
  customer_email?: string
  subscription?: string
  payment_status?: string
  metadata?: Record<string, string>
}

export interface Subscription {
  id?: string
  customer?: string
  status?: string
  current_period_end?: number
  cancel_at_period_end?: boolean
  metadata?: Record<string, string>
}

export interface Invoice {
  id?: string
  customer?: string
  subscription?: string
  automatic_tax?: {
    enabled?: boolean
    status?: string
    provider?: string
  }
  status?: string
  paid?: boolean
  amount_due?: number
  amount_paid?: number
  currency?: string
  hosted_invoice_url?: string
  invoice_pdf?: string
  period_start?: number
  period_end?: number
  total_taxes?: Array<{
    amount?: number
    tax_behavior?: string
    tax_rate_details?: {
      tax_rate?: string
    }
    taxability_reason?: string
    taxable_amount?: number
    type?: string
  }>
  lines?: {
    data?: InvoiceLineItem[]
  }
  metadata?: Record<string, string>
}

interface InvoiceLineItem {
  id?: string
  amount?: number
  currency?: string
  description?: string
  metadata?: Record<string, string>
  parent?: {
    type?: string
    subscription_item_details?: {
      subscription?: string
      subscription_item?: string
    }
  }
  period?: {
    start?: number
    end?: number
  }
  pricing?: {
    price_details?: {
      price?: string
      product?: string
    }
    type?: string
  }
  quantity?: number
  quantity_decimal?: string
}

export interface PaymentIntent {
  id?: string
  customer?: string
  status?: string
  amount?: number
  currency?: string
  latest_charge?: string | { id?: string }
  receipt_email?: string
  metadata?: Record<string, string>
}

export interface Charge {
  id?: string
  customer?: string
  payment_intent?: string | { id?: string }
  refunded?: boolean
  amount?: number
  amount_refunded?: number
  currency?: string
  receipt_url?: string
  metadata?: Record<string, string>
}

export interface Dispute {
  id?: string
  charge?: string | { id?: string }
  payment_intent?: string | { id?: string }
  amount?: number
  currency?: string
  reason?: string
  status?: string
  created?: number
  evidence_details?: {
    due_by?: number
  }
  metadata?: Record<string, string>
}

type SupabaseHeaders = Record<string, string>

function stripeObjectId(object: unknown): string | null {
  return typeof object === 'object' && object !== null
    ? ((object as { id?: string }).id ?? null)
    : null
}

function supabaseURL(): string {
  const url = new URL(env('SUPABASE_URL'))
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('SUPABASE_URL must be an http(s) URL')
  }
  return url.origin
}

function supabaseRestConfig(): { url: string; headers: SupabaseHeaders } {
  const serviceRoleKey = env('SUPABASE_SERVICE_ROLE_KEY')
  return {
    url: supabaseURL(),
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      'Content-Type': 'application/json'
    }
  }
}

function stripeTimestampToIso(seconds: number | undefined): string | null {
  if (!seconds || !Number.isFinite(seconds)) return null
  return new Date(seconds * 1000).toISOString()
}

export function stripeId(value: string | { id?: string } | undefined): string | null {
  if (typeof value === 'string') return value
  return value?.id ?? null
}

export function sumInvoiceTaxAmount(totalTaxes: Invoice['total_taxes']): number | null {
  if (!Array.isArray(totalTaxes)) return null
  return totalTaxes.reduce((sum, tax) => {
    const amount = typeof tax.amount === 'number' && Number.isFinite(tax.amount) ? tax.amount : 0
    return sum + amount
  }, 0)
}

function invoiceUsageLines(invoice: Invoice): Record<string, unknown>[] {
  const lines = invoice.lines?.data ?? []
  return lines.filter((line) => line.id).map((line) => invoiceUsageLine(line, invoice))
}

function invoiceLineReferences(line: InvoiceLineItem, invoice: Invoice) {
  const item = line.parent?.subscription_item_details
  const price = line.pricing?.price_details
  return {
    parentType: line.parent?.type ?? null,
    subscription: item?.subscription ?? invoice.subscription ?? null,
    subscriptionItem: item?.subscription_item ?? null,
    price: price?.price ?? null,
    product: price?.product ?? null,
    pricingType: line.pricing?.type ?? null
  }
}

function invoiceUsageLine(line: InvoiceLineItem, invoice: Invoice): Record<string, unknown> {
  return {
    id: line.id,
    amount: line.amount ?? null,
    currency: line.currency ?? invoice.currency ?? null,
    description: line.description ?? null,
    metadata: line.metadata ?? {},
    ...invoiceLineReferences(line, invoice),
    periodStart: stripeTimestampToIso(line.period?.start),
    periodEnd: stripeTimestampToIso(line.period?.end),
    quantity: line.quantity ?? null,
    quantityDecimal: line.quantity_decimal ?? null
  }
}

export async function recordBillingEvent(event: StripeEvent, object: unknown): Promise<boolean> {
  const eventId = event.id ?? ''
  if (!eventId) throw new Error('Stripe event is missing id')

  const supabase = supabaseRestConfig()
  const response = await fetch(`${supabase.url}/rest/v1/billing_events`, {
    method: 'POST',
    headers: {
      ...supabase.headers,
      Prefer: 'return=minimal'
    },
    body: JSON.stringify({
      stripe_event_id: eventId,
      event_type: event.type ?? 'unknown',
      object_id: stripeObjectId(object),
      payload: event
    })
  })

  if (response.status === 409) return false
  if (!response.ok) {
    const details = await response.text()
    throw new Error(`Failed to record Stripe event: ${response.status} ${details}`)
  }
  return true
}

export async function recordSubscriptionEvent(
  event: StripeEvent,
  subscription: Subscription
): Promise<boolean> {
  const eventId = event.id ?? ''
  if (!eventId) throw new Error('Stripe event is missing id')
  if (!subscription.id || !subscription.customer || !subscription.status) {
    throw new Error('Stripe subscription event is missing id, customer, or status')
  }

  const supabase = supabaseRestConfig()
  const response = await fetch(`${supabase.url}/rest/v1/rpc/record_stripe_subscription_event`, {
    method: 'POST',
    headers: supabase.headers,
    body: JSON.stringify({
      p_stripe_event_id: eventId,
      p_event_type: event.type ?? 'unknown',
      p_object_id: subscription.id,
      p_payload: event,
      p_stripe_subscription_id: subscription.id,
      p_stripe_customer_id: subscription.customer,
      p_status: subscription.status,
      p_current_period_end: stripeTimestampToIso(subscription.current_period_end),
      p_cancel_at_period_end: subscription.cancel_at_period_end ?? false,
      p_plan: subscription.metadata?.plan ?? null,
      p_metadata: subscription.metadata ?? {}
    })
  })

  if (!response.ok) {
    const details = await response.text()
    throw new Error(`Failed to record Stripe subscription event: ${response.status} ${details}`)
  }
  const result = v.parse(recordResultSchema, await response.text())
  return result !== 'duplicate'
}

function invoiceTaxProjection(invoice: Invoice) {
  return {
    p_automatic_tax_enabled: invoice.automatic_tax?.enabled ?? null,
    p_automatic_tax_status: invoice.automatic_tax?.status ?? null,
    p_automatic_tax_provider: invoice.automatic_tax?.provider ?? null,
    p_tax_amount: sumInvoiceTaxAmount(invoice.total_taxes),
    p_total_taxes: invoice.total_taxes ?? []
  }
}

export async function recordInvoiceEvent(event: StripeEvent, invoice: Invoice): Promise<boolean> {
  const eventId = event.id ?? ''
  if (!eventId) throw new Error('Stripe event is missing id')
  if (!invoice.id || !invoice.customer) {
    throw new Error('Stripe invoice event is missing id or customer')
  }

  const supabase = supabaseRestConfig()
  const response = await fetch(`${supabase.url}/rest/v1/rpc/record_stripe_invoice_event`, {
    method: 'POST',
    headers: supabase.headers,
    body: JSON.stringify({
      p_stripe_event_id: eventId,
      p_event_type: event.type ?? 'unknown',
      p_object_id: invoice.id,
      p_payload: event,
      p_stripe_invoice_id: invoice.id,
      p_stripe_customer_id: invoice.customer,
      p_stripe_subscription_id: invoice.subscription ?? null,
      p_status: invoice.status ?? null,
      p_paid: invoice.paid ?? false,
      p_amount_due: invoice.amount_due ?? null,
      p_amount_paid: invoice.amount_paid ?? null,
      p_currency: invoice.currency ?? null,
      ...invoiceTaxProjection(invoice),
      p_usage_lines: invoiceUsageLines(invoice),
      p_hosted_invoice_url: invoice.hosted_invoice_url ?? null,
      p_invoice_pdf: invoice.invoice_pdf ?? null,
      p_period_start: stripeTimestampToIso(invoice.period_start),
      p_period_end: stripeTimestampToIso(invoice.period_end),
      p_metadata: invoice.metadata ?? {}
    })
  })

  if (!response.ok) {
    const details = await response.text()
    throw new Error(`Failed to record Stripe invoice event: ${response.status} ${details}`)
  }
  const result = v.parse(recordResultSchema, await response.text())
  return result !== 'duplicate'
}

export async function recordPaymentEvent(
  event: StripeEvent,
  payment: PaymentIntent
): Promise<boolean> {
  const eventId = event.id ?? ''
  if (!eventId) throw new Error('Stripe event is missing id')
  if (!payment.id || !payment.customer) {
    throw new Error('Stripe payment event is missing id or customer')
  }

  const supabase = supabaseRestConfig()
  const response = await fetch(`${supabase.url}/rest/v1/rpc/record_stripe_payment_event`, {
    method: 'POST',
    headers: supabase.headers,
    body: JSON.stringify({
      p_stripe_event_id: eventId,
      p_event_type: event.type ?? 'unknown',
      p_object_id: payment.id,
      p_payload: event,
      p_stripe_payment_intent_id: payment.id,
      p_stripe_customer_id: payment.customer,
      p_status: payment.status ?? null,
      p_amount: payment.amount ?? null,
      p_currency: payment.currency ?? null,
      p_latest_charge_id: stripeId(payment.latest_charge),
      p_receipt_email: payment.receipt_email ?? null,
      p_metadata: payment.metadata ?? {}
    })
  })

  if (!response.ok) {
    const details = await response.text()
    throw new Error(`Failed to record Stripe payment event: ${response.status} ${details}`)
  }
  const result = v.parse(recordResultSchema, await response.text())
  return result !== 'duplicate'
}

export async function recordRefundEvent(event: StripeEvent, charge: Charge): Promise<boolean> {
  const eventId = event.id ?? ''
  if (!eventId) throw new Error('Stripe event is missing id')
  if (!charge.id || !charge.customer) {
    throw new Error('Stripe refund event is missing charge id or customer')
  }

  const supabase = supabaseRestConfig()
  const response = await fetch(`${supabase.url}/rest/v1/rpc/record_stripe_refund_event`, {
    method: 'POST',
    headers: supabase.headers,
    body: JSON.stringify({
      p_stripe_event_id: eventId,
      p_event_type: event.type ?? 'unknown',
      p_object_id: charge.id,
      p_payload: event,
      p_stripe_charge_id: charge.id,
      p_stripe_customer_id: charge.customer,
      p_stripe_payment_intent_id: stripeId(charge.payment_intent),
      p_refunded: charge.refunded ?? false,
      p_amount: charge.amount ?? null,
      p_amount_refunded: charge.amount_refunded ?? null,
      p_currency: charge.currency ?? null,
      p_receipt_url: charge.receipt_url ?? null,
      p_metadata: charge.metadata ?? {}
    })
  })

  if (!response.ok) {
    const details = await response.text()
    throw new Error(`Failed to record Stripe refund event: ${response.status} ${details}`)
  }
  const result = v.parse(recordResultSchema, await response.text())
  return result !== 'duplicate'
}

export async function recordDisputeEvent(event: StripeEvent, dispute: Dispute): Promise<boolean> {
  const eventId = event.id ?? ''
  if (!eventId) throw new Error('Stripe event is missing id')
  if (!dispute.id || !dispute.charge) {
    throw new Error('Stripe dispute event is missing dispute id or charge')
  }

  const supabase = supabaseRestConfig()
  const response = await fetch(`${supabase.url}/rest/v1/rpc/record_stripe_dispute_event`, {
    method: 'POST',
    headers: supabase.headers,
    body: JSON.stringify({
      p_stripe_event_id: eventId,
      p_event_type: event.type ?? 'unknown',
      p_object_id: dispute.id,
      p_payload: event,
      p_stripe_dispute_id: dispute.id,
      p_stripe_charge_id: stripeId(dispute.charge),
      p_stripe_payment_intent_id: stripeId(dispute.payment_intent),
      p_status: dispute.status ?? null,
      p_reason: dispute.reason ?? null,
      p_amount: dispute.amount ?? null,
      p_currency: dispute.currency ?? null,
      p_created_at: stripeTimestampToIso(dispute.created),
      p_evidence_due_by: stripeTimestampToIso(dispute.evidence_details?.due_by),
      p_metadata: dispute.metadata ?? {}
    })
  })

  if (!response.ok) {
    const details = await response.text()
    throw new Error(`Failed to record Stripe dispute event: ${response.status} ${details}`)
  }
  const result = v.parse(recordResultSchema, await response.text())
  return result !== 'duplicate'
}

export async function logBillingEventProjection(
  eventId: string,
  type: string,
  object: unknown
): Promise<void> {
  // oxlint-disable-next-line eslint/no-console -- Edge Function logs carry event metadata only.
  console.log('stripe webhook handled', {
    eventId,
    type,
    objectId: stripeObjectId(object)
  })
}
