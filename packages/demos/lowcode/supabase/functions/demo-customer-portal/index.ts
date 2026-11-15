// Supabase Edge Function example for creating a Stripe Customer Portal session.
//
// Point a lowcode `stripeCustomerPortal` action at this server-side endpoint.
// Stripe secrets must stay in Edge Function environment variables; never copy
// them into .fig files, generated SPA source, screenshots, or logs.
//
// Production note: do not trust a customerId sent from the browser. Authenticate
// the current user, look up their Stripe customer id in your own database, and
// use that server-side value when creating the portal session. This template
// verifies the caller with Supabase Auth and reads `billing_customers` using a
// service role key. See `supabase/schema/billing.sql` for the matching schema.

import * as v from 'npm:valibot@1.5.0'

const STRIPE_API_BASE = 'https://api.stripe.com/v1'

const customerPortalRequestSchema = v.object({ returnPath: v.optional(v.unknown()) })
const requestJSONSchema = v.pipe(v.string(), v.parseJson(), customerPortalRequestSchema)
const supabaseUserSchema = v.object({
  id: v.pipe(v.string(), v.nonEmpty()),
  email: v.nullish(v.string())
})
const supabaseUserJSONSchema = v.pipe(v.string(), v.parseJson(), supabaseUserSchema)
const billingCustomerRowsJSONSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.array(v.object({ stripe_customer_id: v.nullish(v.string()) }))
)
const stripeResponseJSONSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.object({
    id: v.optional(v.string()),
    url: v.optional(v.string()),
    error: v.optional(v.object({ message: v.optional(v.string()) }))
  })
)
type CustomerPortalRequest = v.InferOutput<typeof customerPortalRequestSchema>
type SupabaseUser = v.InferOutput<typeof supabaseUserSchema>

function corsHeaders(): HeadersInit {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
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

function env(name: string): string {
  const value = Deno.env.get(name)
  if (!value) throw new Error(`Missing required environment variable: ${name}`)
  return value
}

function stripeSecretKey(): string {
  const secretKey = env('STRIPE_SECRET_KEY')
  if (!secretKey.startsWith('sk_')) {
    throw new Error('STRIPE_SECRET_KEY must be a Stripe secret key')
  }
  return secretKey
}

function publicSiteURL(): string {
  const siteURL = new URL(env('PUBLIC_SITE_URL'))
  if (siteURL.protocol !== 'http:' && siteURL.protocol !== 'https:') {
    throw new Error('PUBLIC_SITE_URL must be an http(s) URL')
  }
  return siteURL.origin
}

function supabaseRestConfig(): { url: string; headers: Record<string, string> } {
  const url = new URL(env('SUPABASE_URL'))
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('SUPABASE_URL must be an http(s) URL')
  }
  const serviceRoleKey = env('SUPABASE_SERVICE_ROLE_KEY')
  return {
    url: url.origin,
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      'Content-Type': 'application/json'
    }
  }
}

async function requireAuthenticatedUser(request: Request): Promise<SupabaseUser> {
  const auth = request.headers.get('Authorization') ?? ''
  if (!auth.startsWith('Bearer ')) {
    throw new Error('Authorization bearer token required')
  }
  const supabase = supabaseRestConfig()
  const response = await fetch(`${supabase.url}/auth/v1/user`, {
    headers: {
      apikey: supabase.headers.apikey,
      Authorization: auth
    }
  })
  const user = v.safeParse(supabaseUserJSONSchema, await response.text())
  if (!response.ok || !user.success) {
    throw new Error('Authenticated Supabase user required')
  }
  return user.output
}

async function lookupStripeCustomerId(user: SupabaseUser): Promise<string> {
  const supabase = supabaseRestConfig()
  const query = new URLSearchParams({
    select: 'stripe_customer_id',
    user_id: `eq.${user.id}`,
    limit: '1'
  })
  const response = await fetch(`${supabase.url}/rest/v1/billing_customers?${query}`, {
    headers: {
      apikey: supabase.headers.apikey,
      Authorization: supabase.headers.Authorization,
      Accept: 'application/json'
    }
  })
  const rows = v.safeParse(billingCustomerRowsJSONSchema, await response.text())
  const customerId = rows.success ? (rows.output[0]?.stripe_customer_id?.trim() ?? '') : ''
  if (!response.ok || !customerId.startsWith('cus_')) {
    throw new Error('A server-side Stripe customer id mapping is required')
  }
  return customerId
}

function portalReturnURL(input: CustomerPortalRequest): string {
  const siteURL = publicSiteURL()
  const returnPath = typeof input.returnPath === 'string' ? input.returnPath.trim() : ''
  if (!returnPath) return new URL('/account', siteURL).toString()
  if (!returnPath.startsWith('/') || returnPath.startsWith('//')) {
    throw new Error('returnPath must be a root-relative path')
  }
  return new URL(returnPath, siteURL).toString()
}

async function createCustomerPortalSession(
  input: CustomerPortalRequest,
  customerId: string
): Promise<string> {
  const secretKey = stripeSecretKey()
  const body = new URLSearchParams({
    customer: customerId,
    return_url: portalReturnURL(input)
  })
  const configuration = Deno.env.get('STRIPE_PORTAL_CONFIGURATION')?.trim()
  if (configuration) {
    if (!configuration.startsWith('bpc_')) {
      throw new Error(
        'STRIPE_PORTAL_CONFIGURATION must be a Stripe billing portal configuration id'
      )
    }
    body.set('configuration', configuration)
  }

  const response = await fetch(`${STRIPE_API_BASE}/billing_portal/sessions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body
  })
  const data = v.parse(stripeResponseJSONSchema, await response.text())
  if (!response.ok) {
    const message = data?.error?.message ?? 'Stripe customer portal session failed'
    throw new Error(message)
  }
  if (typeof data?.url !== 'string' || data.url === '') {
    throw new Error('Stripe response did not include a customer portal URL')
  }
  return data.url
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders() })
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  try {
    const input = v.parse(requestJSONSchema, await request.text())
    const user = await requireAuthenticatedUser(request)
    const customerId = await lookupStripeCustomerId(user)
    const url = await createCustomerPortalSession(input, customerId)
    return json({ url })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Customer portal failed'
    return json({ error: message }, 400)
  }
})
