import type { IRStripeCheckoutHandler, IRStripeCustomerPortalHandler } from '#compiler/ir/types'

import { emitExpression } from '@open-pencil/lowcode'

export function emitStripeCheckout(h: IRStripeCheckoutHandler): string {
  return emitStripeRedirect(h, 'checkoutUrl', 'stripeCheckout')
}

export function emitStripeCustomerPortal(h: IRStripeCustomerPortalHandler): string {
  return emitStripeRedirect(h, 'portalUrl', 'stripeCustomerPortal')
}

function emitStripeRedirect(
  h: IRStripeCheckoutHandler | IRStripeCustomerPortalHandler,
  namedURLKey: 'checkoutUrl' | 'portalUrl',
  actionName: 'stripeCheckout' | 'stripeCustomerPortal'
): string {
  const endpoint = emitExpression(h.endpoint)
  const payload = h.payloadEntries?.length
    ? `{ ${h.payloadEntries
        .map((entry) => `${JSON.stringify(entry.key)}: ${emitExpression(entry.ast)}`)
        .join(', ')} }`
    : '{}'
  const errorWrite = h.errorTarget ? `setDocState(${JSON.stringify(h.errorTarget)}, err); ` : ''
  const urlLocal = namedURLKey
  const authSession = h.includeAuthToken
    ? 'const { data: { session } } = await getSupabaseClient().auth.getSession(); '
    : ''
  const authHeaders = h.includeAuthToken
    ? 'const authHeaders = session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}; '
    : ''
  const headers = h.includeAuthToken
    ? `{ "Content-Type": "application/json", ...authHeaders }`
    : '{ "Content-Type": "application/json" }'
  return (
    `try { ` +
    authSession +
    authHeaders +
    `const res = await fetch(${endpoint}, { method: "POST", headers: ${headers}, body: JSON.stringify(${payload}) }); ` +
    `const data = await res.json(); ` +
    `if (!res.ok) throw data; ` +
    `const ${urlLocal} = data?.url ?? data?.${namedURLKey}; ` +
    `if (typeof ${urlLocal} !== "string" || ${urlLocal} === "") throw new Error("${actionName} response missing url"); ` +
    `const nextUrl = new URL(${urlLocal}, window.location.href); ` +
    `if (nextUrl.protocol !== "https:" && nextUrl.protocol !== "http:") throw new Error("${actionName} response url must be http(s)"); ` +
    `window.location.assign(nextUrl.toString()) ` +
    `} catch (err) { ${errorWrite}console.error("${actionName} failed:", err) }`
  )
}
