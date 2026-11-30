import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { saveNoteWithPhoto, TimelinePhotoError } from './timelineNoteSave'

const src = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')

describe('Timeline photo persistence', () => {
  it('rejects an attached photo before any note write', async () => {
    const save = vi.fn()
    await expect(saveNoteWithPhoto(true, save)).rejects.toBeInstanceOf(TimelinePhotoError)
    expect(save).not.toHaveBeenCalled()
  })
  it('tells the user the draft and photo are retained and how to save text only', () => {
    expect(new TimelinePhotoError().message).toMatch(/still here/)
    expect(new TimelinePhotoError().message).toMatch(/remove the photo/)
  })
  it('still saves a deliberate text-only note', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    await saveNoteWithPhoto(false, save)
    expect(save).toHaveBeenCalledTimes(1)
  })
  it('no client caller uploads a note photo or persists a note photoUrl', () => {
    for (const path of ['../pages/DogDetailPage.tsx', '../pages/LittersPage.tsx']) {
      expect(src(path)).not.toContain('/api/upload?type=note')
    }
    expect(src('./db.ts')).not.toMatch(/\.\.\.\(photoUrl \? \{ photoUrl \} : \{\}\)/)
  })
})
