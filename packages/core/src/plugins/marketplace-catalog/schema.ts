import * as v from 'valibot'

import { isCanonicalPublicHttpsURL } from '#core/plugins/video'

export const marketplaceCatalogConfigSchema = v.strictObject({
  title: v.pipe(v.string(), v.minLength(1), v.maxLength(120)),
  sourceUrl: v.pipe(
    v.string(),
    v.check(isCanonicalPublicHttpsURL, 'Use a public HTTPS catalog URL')
  ),
  marketplaceUrl: v.pipe(
    v.string(),
    v.check(isCanonicalPublicHttpsURL, 'Use a public HTTPS marketplace URL')
  ),
  accentColor: v.pipe(
    v.string(),
    v.regex(/^#[\da-f]{6}$/i),
    v.transform((value) => value.toUpperCase())
  ),
  pageSize: v.pipe(v.number(), v.integer(), v.minValue(3), v.maxValue(24))
})
