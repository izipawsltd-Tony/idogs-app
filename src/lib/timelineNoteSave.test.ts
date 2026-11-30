import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { saveNoteWithPhoto, TimelinePhotoError, noteStoryEvent } from './timelineNoteSave'
import LegacyNotePhotoUnavailable from '../components/ui/LegacyNotePhotoUnavailable'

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

describe('legacy Timeline note photos', () => {
  const legacy = { id: 'n1', dogId: 'dog', note: 'First walk', photoUrl: 'https://must-not-load.test/notes/old.jpg', createdBy: 'owner', createdAt: '2026-01-01T00:00:00Z', noteDate: '2025-12-31' }
  it('keeps the note text and date but never carries the legacy URL into the story event', () => {
    const event = noteStoryEvent(legacy)
    expect(event).toMatchObject({ id: 'n1', title: 'First walk', date: '2025-12-31', kind: 'note', legacyPhotoUnavailable: true })
    expect(JSON.stringify(event)).not.toContain('must-not-load')
  })
  it('marks no placeholder for a text-only note', () => {
    const { photoUrl: _omit, ...textOnly } = legacy
    expect(noteStoryEvent(textOnly).legacyPhotoUnavailable).toBe(false)
  })
  it('renders an unavailable placeholder with no image or link', () => {
    let tree: ReactTestRenderer | undefined
    act(() => { tree = create(createElement(LegacyNotePhotoUnavailable)) })
    expect(JSON.stringify(tree!.toJSON())).toContain('Photo temporarily unavailable')
    expect(tree!.root.findAll(node => node.type === 'img' || node.type === 'a')).toHaveLength(0)
    act(() => tree!.unmount())
  })
})
