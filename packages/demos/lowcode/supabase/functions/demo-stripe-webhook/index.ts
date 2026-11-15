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

import {
  type CheckoutSession,
  logBillingEventProjection,
  type Subscription,
  type Invoice,
  sumInvoiceTaxAmount,
  type PaymentIntent,
  stripeId,
  type Charge,
  type Dispute,
  recordBillingEvent,
  recordSubscriptionEvent,
  recordInvoiceEvent,
  recordPaymentEvent,
  recordRefundEvent,
  recordDisputeEvent
} from './billing.ts'
import { type StripeEvent, stripeEventJSONSchema } from './event.ts'
import { verifyStripeSignature } from './signature.ts'

function corsHeaders(): HeadersInit {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'stripe-signature, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(),
      'Content-Type': 'application/json'
    }
  })
}

async function handleCheckoutCompleted(session: CheckoutSession): Promise<void> {
  await logBillingEventProjection(
    session.id ?? 'unknown_checkout_session',
    'checkout.session.completed',
    {
      id: session.id,
      customer: session.customer,
      customer_email: session.customer_email,
      subscription: session.subscription,
      payment_status: session.payment_status,
      plan: session.metadata?.plan
    }
  )
}

async function handleSubscriptionEvent(type: string, subscription: Subscription): Promise<void> {
  await logBillingEventProjection(subscription.id ?? 'unknown_subscription', type, {
    id: subscription.id,
    customer: subscription.customer,
    status: subscription.status,
    current_period_end: subscription.current_period_end,
    cancel_at_period_end: subscription.cancel_at_period_end,
    plan: subscription.metadata?.plan
  })
}

async function handleInvoiceEvent(type: string, invoice: Invoice): Promise<void> {
  await logBillingEventProjection(invoice.id ?? 'unknown_invoice', type, {
    id: invoice.id,
    customer: invoice.customer,
    subscription: invoice.subscription,
    status: invoice.status,
    paid: invoice.paid,
    amount_due: invoice.amount_due,
    amount_paid: invoice.amount_paid,
    currency: invoice.currency,
    tax_amount: sumInvoiceTaxAmount(invoice.total_taxes)
  })
}

async function handlePaymentEvent(type: string, payment: PaymentIntent): Promise<void> {
  await logBillingEventProjection(payment.id ?? 'unknown_payment_intent', type, {
    id: payment.id,
    customer: payment.customer,
    status: payment.status,
    amount: payment.amount,
    currency: payment.currency,
    latest_charge: stripeId(payment.latest_charge)
  })
}

async function handleRefundEvent(type: string, charge: Charge): Promise<void> {
  await logBillingEventProjection(charge.id ?? 'unknown_charge', type, {
    id: charge.id,
    customer: charge.customer,
    payment_intent: stripeId(charge.payment_intent),
    refunded: charge.refunded,
    amount: charge.amount,
    amount_refunded: charge.amount_refunded,
    currency: charge.currency
  })
}

async function handleDisputeEvent(type: string, dispute: Dispute): Promise<void> {
  await logBillingEventProjection(dispute.id ?? 'unknown_dispute', type, {
    id: dispute.id,
    charge: stripeId(dispute.charge),
    payment_intent: stripeId(dispute.payment_intent),
    status: dispute.status,
    reason: dispute.reason,
    amount: dispute.amount,
    currency: dispute.currency
  })
}

async function projectRecordedEvent<T>(
  event: StripeEvent,
  object: T,
  record: (event: StripeEvent, object: T) => Promise<boolean>,
  project: (object: T) => Promise<void>,
  result: string
): Promise<string> {
  if (!(await record(event, object))) return 'duplicate'
  await project(object)
  return result
}

async function dispatchStripeEvent(event: StripeEvent): Promise<string> {
  if (!event.id) throw new Error('Stripe event is missing id')

  const object = event.data?.object ?? {}
  const type = event.type
  switch (type) {
    case 'checkout.session.completed':
      return projectRecordedEvent(
        event,
        object as CheckoutSession,
        recordBillingEvent,
        handleCheckoutCompleted,
        'checkout_completed'
      )
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      return projectRecordedEvent(
        event,
        object as Subscription,
        recordSubscriptionEvent,
        (subscription) => handleSubscriptionEvent(type, subscription),
        'subscription_event'
      )
    case 'invoice.paid':
    case 'invoice.payment_failed':
      return projectRecordedEvent(
        event,
        object as Invoice,
        recordInvoiceEvent,
        (invoice) => handleInvoiceEvent(type, invoice),
        'invoice_event'
      )
    case 'payment_intent.succeeded':
    case 'payment_intent.payment_failed':
      return projectRecordedEvent(
        event,
        object as PaymentIntent,
        recordPaymentEvent,
        (payment) => handlePaymentEvent(type, payment),
        'payment_event'
      )
    case 'charge.refunded':
      return projectRecordedEvent(
        event,
        object as Charge,
        recordRefundEvent,
        (charge) => handleRefundEvent(type, charge),
        'refund_event'
      )
    case 'charge.dispute.created':
    case 'charge.dispute.updated':
    case 'charge.dispute.closed':
      return projectRecordedEvent(
        event,
        object as Dispute,
        recordDisputeEvent,
        (dispute) => handleDisputeEvent(type, dispute),
        'dispute_event'
      )
    default:
      return (await recordBillingEvent(event, object)) ? 'ignored' : 'duplicate'
  }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders() })
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const signature = request.headers.get('Stripe-Signature') ?? ''
  const body = await request.text()
  try {
    await verifyStripeSignature(body, signature)
    const event = v.parse(stripeEventJSONSchema, body)
    const result = await dispatchStripeEvent(event)
    return json({ received: true, result })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Webhook failed'
    return json({ error: message }, 400)
  }
})
