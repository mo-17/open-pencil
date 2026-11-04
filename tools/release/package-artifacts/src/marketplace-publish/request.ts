import * as v from 'valibot'

import { MAX_UPLOAD_BYTES } from './candidate'

export class PublishRequestError extends Error {
  override name = 'PublishRequestError'
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
  }
}

export async function readPublishRequest(request: Request, origin: string): Promise<unknown> {
  if (
    request.headers.get('origin') !== origin ||
    request.headers.get('content-type') !== 'application/json' ||
    (request.headers.has('sec-fetch-site') &&
      request.headers.get('sec-fetch-site') !== 'same-origin')
  )
    throw new PublishRequestError('请求来源不正确，请使用本地发布台。', 403)
  const declared = Number(request.headers.get('content-length') ?? 0)
  if (declared > MAX_UPLOAD_BYTES || !Number.isFinite(declared))
    throw new PublishRequestError('文件超过 2 MiB 限制。', 413)
  const reader = request.body?.getReader()
  if (!reader) throw new PublishRequestError('请选择要发布的插件。', 400)
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    for (;;) {
      const part = await reader.read()
      if (part.done) break
      length += part.value.byteLength
      if (length > MAX_UPLOAD_BYTES) throw new PublishRequestError('文件超过 2 MiB 限制。', 413)
      chunks.push(part.value)
    }
  } finally {
    await reader.cancel()
    reader.releaseLock()
  }
  const parsed = v.safeParse(
    v.pipe(v.string(), v.parseJson(), v.unknown()),
    Buffer.concat(chunks).toString('utf8')
  )
  if (!parsed.success) throw new PublishRequestError('请求格式不正确。', 400)
  return parsed.output
}
