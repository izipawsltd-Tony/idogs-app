// api/_lib/showcase-media-delivery.js — same-origin byte delivery for PUBLIC
// Litter Showcase media (IGV1-SHOWCASE-CUTOFF-LOCAL-01).
//
// api/showcase-media.js used to answer with a 302 to a 60-second Storage signed
// URL, which kept working after the breeder closed the share. This module
// streams the bytes from the function instead: no signed URL, no redirect, no
// Storage locator ever reaches the browser, and every fresh GET, HEAD and Range
// request is a new authorization decision made by the caller BEFORE this module
// is invoked (so a denied request makes zero Storage calls).
//
// What is NOT covered: a response already streaming when the share closes is
// not cancelled (bounded by MAX_SHOWCASE_MEDIA_BYTES), and bytes already
// delivered cannot be recalled.
//
// Never streams from an arbitrary object path: the dog document's media `path`
// is only a locator (that document is user-writable), so it must be exactly
// dogs/{showcase tenant}/{resolved puppy}/{photos|videos}/{uuid}.{allowed ext}
// before any Storage call is made.

import { pipeline } from 'node:stream/promises'
import { videoRange } from './video-delivery.js'

// Product ceiling shared with MAX_DIRECT_VIDEO_UPLOAD_BYTES (direct-upload.js).
export const MAX_SHOWCASE_MEDIA_BYTES = 20 * 1024 * 1024

const CONTENT_TYPES = {
  photo: { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' },
  video: { mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' },
}
const OBJECT_NAME_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.([a-z0-9]+)$/
const GENERATION_RE = /^\d{1,32}$/
const NO_STORE = 'private, no-store'

// Pure. Returns { contentType } when `path` is exactly this puppy's own
// Showcase media location for `kind`, else null.
export function parseShowcaseMediaPath(path, { tenantId, dogId, kind }) {
  if (typeof path !== 'string' || typeof tenantId !== 'string' || typeof dogId !== 'string' || !tenantId || !dogId) return null
  const types = CONTENT_TYPES[kind]
  if (!types) return null
  const parts = path.split('/')
  if (parts.length !== 5 || parts[0] !== 'dogs' || parts[1] !== tenantId || parts[2] !== dogId || parts[3] !== `${kind}s`) return null
  const match = OBJECT_NAME_RE.exec(parts[4])
  const contentType = match && Object.prototype.hasOwnProperty.call(types, match[1]) ? types[match[1]] : null
  return contentType ? { contentType } : null
}

function notFound(res) {
  res.setHeader('Cache-Control', NO_STORE)
  return res.status(404).json({ error: 'Not found' })
}

// `item` = { path, kind, tenantId, dogId }, all from the already-authorized
// request. Provider errors other than "object not found" propagate so the
// caller can answer a sanitized 500; nothing here logs a path or raw error.
export function createShowcaseMediaDelivery(getBucket) {
  return async (req, res, item) => {
    const parsed = parseShowcaseMediaPath(item.path, item)
    if (!parsed) return notFound(res)

    const bucket = getBucket()
    let metadata
    try {
      ;[metadata] = await bucket.file(item.path).getMetadata()
    } catch (err) {
      if (err?.code === 404) return notFound(res)
      throw err
    }
    const size = typeof metadata?.size === 'string' || typeof metadata?.size === 'number' ? Number(metadata.size) : NaN
    const generation = String(metadata?.generation ?? '')
    if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_SHOWCASE_MEDIA_BYTES || !GENERATION_RE.test(generation)) {
      return notFound(res)
    }

    res.setHeader('Cache-Control', NO_STORE)
    res.setHeader('Accept-Ranges', 'bytes')
    res.setHeader('Content-Type', parsed.contentType)
    res.setHeader('Content-Disposition', 'inline')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")

    // HEAD: metadata only, never opens a read stream.
    if (req.method === 'HEAD') {
      res.setHeader('Content-Length', String(size))
      return res.status(200).end()
    }

    const range = videoRange(req.headers?.range, size)
    if (range === false) {
      res.setHeader('Content-Range', `bytes */${size}`)
      return res.status(416).end()
    }
    const start = range?.start ?? 0
    const end = range?.end ?? size - 1
    res.status(range ? 206 : 200)
    res.setHeader('Content-Length', String(end - start + 1))
    if (range) res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`)

    // Pinned to the generation whose size was just validated, so Content-Length
    // always matches the bytes. Piped (backpressure, no in-memory buffer).
    const stream = bucket.file(item.path, { generation }).createReadStream({ start, end })
    const close = () => { if (!res.writableFinished) stream.destroy() }
    res.once('close', close)
    try {
      await pipeline(stream, res)
    } catch {
      // Player seek/close or a mid-stream provider failure: headers are
      // already sent, so end the connection without logging the raw error.
      if (!res.destroyed) res.destroy()
    } finally {
      res.off('close', close)
    }
  }
}
