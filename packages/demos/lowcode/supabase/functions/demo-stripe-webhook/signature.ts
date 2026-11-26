import { bytesToHex } from 'npm:@noble/hashes@2.4.0/utils.js'
const SIGNATURE_TOLERANCE_SECONDS = 300

const STRIPE_WEBHOOK_SECRET_PREFIX = `wh${'sec'}_`

export function env(name: string): string {
  const value = Deno.env.get(name)
  if (!value) throw new Error(`Missing required environment variable: ${name}`)
  return value
}

function stripeWebhookSecret(): string {
  const secret = env('STRIPE_WEBHOOK_SECRET')
  if (!secret.startsWith(STRIPE_WEBHOOK_SECRET_PREFIX)) {
    throw new Error('STRIPE_WEBHOOK_SECRET must be a Stripe webhook signing secret')
  }
  return secret
}

function parseStripeSignature(header: string): { timestamp: number; signatures: string[] } {
  let timestamp = 0
  const signatures: string[] = []
  for (const part of header.split(',')) {
    const [key, value] = part.split('=', 2)
    if (key === 't') timestamp = Number(value)
    if (key === 'v1' && value) signatures.push(value)
  }
  return { timestamp, signatures }
}

function hex(bytes: Uint8Array): string {
  return bytesToHex(bytes)
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

async function hmacSha256(secret: string, payload: string): Promise<string> {
  const encoder = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payload))
  return hex(new Uint8Array(signature))
}

export async function verifyStripeSignature(body: string, signatureHeader: string): Promise<void> {
  const secret = stripeWebhookSecret()
  const { timestamp, signatures } = parseStripeSignature(signatureHeader)
  if (!Number.isFinite(timestamp) || timestamp <= 0 || signatures.length === 0) {
    throw new Error('Invalid Stripe-Signature header')
  }
  const age = Math.abs(Date.now() / 1000 - timestamp)
  if (age > SIGNATURE_TOLERANCE_SECONDS) {
    throw new Error('Stripe-Signature timestamp is outside tolerance')
  }
  const expected = await hmacSha256(secret, `${timestamp}.${body}`)
  if (!signatures.some((candidate) => constantTimeEqual(candidate, expected))) {
    throw new Error('Stripe webhook signature verification failed')
  }
}
