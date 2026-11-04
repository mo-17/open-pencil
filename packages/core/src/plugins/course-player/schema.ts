import * as v from 'valibot'

import { isCanonicalPublicHttpsURL } from '#core/plugins/video'

import { COURSE_PLAYER_LIMITS } from './limits'

const optionalURLSchema = v.pipe(
  v.string(),
  v.check(
    (value) => value === '' || isCanonicalPublicHttpsURL(value),
    'Use an empty or public HTTPS URL'
  )
)
const chapterSchema = v.strictObject({
  title: v.pipe(v.string(), v.minLength(1), v.maxLength(COURSE_PLAYER_LIMITS.chapterTitle)),
  seconds: v.pipe(v.number(), v.finite(), v.minValue(0), v.maxValue(COURSE_PLAYER_LIMITS.seconds))
})
export const coursePlayerConfigSchema = v.strictObject({
  title: v.pipe(v.string(), v.minLength(1), v.maxLength(120)),
  src: optionalURLSchema,
  poster: optionalURLSchema,
  resourceUrl: optionalURLSchema,
  resourceLabel: v.pipe(v.string(), v.minLength(1), v.maxLength(80)),
  remember: v.boolean(),
  progressKey: v.pipe(v.string(), v.minLength(1), v.maxLength(100), v.regex(/^[\w.-]+$/)),
  accentColor: v.pipe(
    v.string(),
    v.regex(/^#[\da-f]{6}$/i),
    v.transform((value) => value.toUpperCase())
  ),
  chapters: v.pipe(
    v.array(chapterSchema),
    v.minLength(1),
    v.maxLength(COURSE_PLAYER_LIMITS.chapters),
    v.check(
      (chapters) =>
        chapters[0]?.seconds === 0 &&
        chapters.every(
          (chapter, index) => index === 0 || chapter.seconds > (chapters[index - 1]?.seconds ?? 0)
        ),
      'Chapters must start at zero and increase strictly'
    )
  )
})
