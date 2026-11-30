import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const m = vi.hoisted(() => ({
  upload: vi.fn(),
  addNote: vi.fn(),
  prepare: vi.fn(),
}))
vi.mock('./db', () => ({ uploadShowcaseMediaDirect: m.upload, addActivityNote: m.addNote }))
vi.mock('./imageCompression', () => ({ prepareImageForUpload: m.prepare }))

import { uploadPuppyShowcaseMedia } from './puppyShowcaseUpload'
import ShowcasePhotoTimelineGuidance from '../components/ui/ShowcasePhotoTimelineGuidance'

const result = { mediaId: 'm1', photos: [{ id: 'm1', url: 'https://signed.test/p.jpg' }], videos: [] }

afterEach(() => { vi.clearAllMocks(); vi.unstubAllGlobals() })

describe('litter puppy media manager — Showcase only', () => {
  it('shows static guidance with no Timeline note fields', () => {
    const html = renderToStaticMarkup(createElement(ShowcasePhotoTimelineGuidance))
    expect(html).toContain('Showcase only')
    expect(html).toContain('save a text-only note')
    expect(html).not.toMatch(/<(input|textarea|button|a)\b/)
  })
  it('uploads a photo to the Showcase and nothing else', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    m.prepare.mockResolvedValue({ base64: 'BASE64' })
    m.upload.mockResolvedValue(result)
    await expect(uploadPuppyShowcaseMedia('pup', new File(['x'], 'p.jpg', { type: 'image/jpeg' }), 'photo')).resolves.toBe(result)
    expect(m.upload).toHaveBeenCalledTimes(1)
    expect(m.upload).toHaveBeenCalledWith('pup', 'photo', 'BASE64', 'image/jpeg')
    expect(m.addNote).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })
  it('still uploads a video to the Showcase unchanged', async () => {
    m.upload.mockResolvedValue(result)
    const video = new File(['v'], 'v.mp4', { type: 'video/mp4' })
    await uploadPuppyShowcaseMedia('pup', video, 'video')
    expect(m.prepare).not.toHaveBeenCalled()
    expect(m.upload).toHaveBeenCalledWith('pup', 'video', video, 'video/mp4')
    expect(m.addNote).not.toHaveBeenCalled()
  })
  it('surfaces a Showcase failure without any fallback note', async () => {
    m.prepare.mockResolvedValue({ base64: 'BASE64' })
    m.upload.mockRejectedValue(new Error('Upload failed'))
    await expect(uploadPuppyShowcaseMedia('pup', new File(['x'], 'p.jpg'), 'photo')).rejects.toThrow('Upload failed')
    expect(m.addNote).not.toHaveBeenCalled()
  })
})
