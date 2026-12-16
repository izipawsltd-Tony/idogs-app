import { describe, expect, it, vi } from 'vitest'
import { saveNoteWithPhoto, postPrivateNotePhoto, TimelinePhotoError, localNoteDate } from './timelineNoteSave'

it('uses the device day for early morning notes in Adelaide', () => {
  const date = new Date('2026-12-16T13:45:00Z')
  vi.spyOn(date, 'getTimezoneOffset').mockReturnValue(-630)
  expect(localNoteDate(date)).toBe('2026-12-17')
})

describe('Timeline photo persistence', () => {
  it.each([401, 403, 500, 504])('does not write a photo-less note after upload HTTP %s', async status => {
    const save = vi.fn()
    await expect(saveNoteWithPhoto(async () => new Response('', { status }), save)).rejects.toBeInstanceOf(TimelinePhotoError)
    expect(save).not.toHaveBeenCalled()
  })
  it('does not write after a network failure or malformed success', async () => {
    for (const upload of [
      async (): Promise<Response> => { throw new Error('offline') },
      async () => Response.json({ success: true }),
      async () => Response.json({ fileUrl: 'https://storage.googleapis.com/qa/photo.jpg' }),
      async () => Response.json({ photoRef: 'https://evil.example/x' }),
    ]) {
      const save = vi.fn()
      await expect(saveNoteWithPhoto(upload, save)).rejects.toBeInstanceOf(TimelinePhotoError)
      expect(save).not.toHaveBeenCalled()
    }
  })
  it('persists only the opaque photoRef and supports deliberate text-only notes', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    await saveNoteWithPhoto(async () => Response.json({ photoRef: 'abc-123', fileUrl: 'https://x.example/leak.jpg' }), save)
    expect(save).toHaveBeenLastCalledWith('abc-123')
    await saveNoteWithPhoto(null, save)
    expect(save).toHaveBeenLastCalledWith(undefined)
  })
})

// Litter Showcase optional Timeline attachment uses the same helper pair.
describe('Litter Showcase Timeline attachment (synthetic)', () => {
  const run = (fetchImpl: typeof fetch, save: (ref?: string) => Promise<unknown>, events: string[] = []) =>
    saveNoteWithPhoto(
      postPrivateNotePhoto(async () => 'tok', 'puppy-1', 'QkFTRTY0', 'image/jpeg', async (...args) => {
        events.push('upload')
        return fetchImpl(...args)
      }),
      save,
    )

  it('uploads first, then writes the note with only the photoRef', async () => {
    const events: string[] = []
    const save = vi.fn(async () => { events.push('note') })
    let request: { url: string; init?: RequestInit } | undefined
    await run(async (url, init) => {
      request = { url: String(url), init }
      return Response.json({ photoRef: 'ref_1' })
    }, save, events)
    expect(events).toEqual(['upload', 'note'])
    expect(save).toHaveBeenCalledWith('ref_1')
    expect(request?.url).toBe('/api/upload?type=note')
    expect(JSON.parse(String(request?.init?.body))).toEqual({ privateNoteBase64: 'QkFTRTY0', mediaType: 'image/jpeg', dogId: 'puppy-1' })
  })

  it.each([
    ['non-OK', () => new Response('', { status: 500 })],
    ['missing photoRef', () => Response.json({})],
    ['invalid photoRef', () => Response.json({ photoRef: 'https://evil.example/x' })],
    ['non-JSON body', () => new Response('<html>', { status: 200 })],
  ])('creates no Timeline note on %s upload', async (_name, respond) => {
    const save = vi.fn()
    await expect(run(async () => respond(), save)).rejects.toBeInstanceOf(TimelinePhotoError)
    expect(save).not.toHaveBeenCalled()
  })

  it('creates no note when the token or network fails', async () => {
    const save = vi.fn()
    await expect(run(async () => { throw new Error('offline') }, save)).rejects.toBeInstanceOf(TimelinePhotoError)
    await expect(saveNoteWithPhoto(
      postPrivateNotePhoto(async () => { throw new Error('no token') }, 'p', 'x', 'image/jpeg'), save,
    )).rejects.toBeInstanceOf(TimelinePhotoError)
    expect(save).not.toHaveBeenCalled()
  })
})
