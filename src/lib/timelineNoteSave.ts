import type { ActivityNote } from '../types'

export class TimelinePhotoError extends Error {
  constructor() { super('Timeline photos are temporarily unavailable. Your note and selected photo are still here — remove the photo to save the note as text only.') }
}

// IGV1-PRIVATE-CONTAINMENT-01: Timeline/Activity Note photos are private,
// but the only existing note-photo storage path published them. Until a
// private delivery path exists, an attached photo is rejected before any
// upload or note write. Never commit a text-only note when the user
// explicitly attached a photo — they must remove it and save again.
export async function saveNoteWithPhoto(
  hasPhoto: boolean,
  saveNote: () => Promise<unknown>,
) {
  if (hasPhoto) throw new TimelinePhotoError()
  await saveNote()
}

// Legacy notes can still carry a photoUrl from that published path. The
// Timeline shows an unavailable placeholder instead, so the URL is dropped
// here and never reaches rendering (no load, no link). Text is unchanged.
export function noteStoryEvent(n: ActivityNote) {
  return { date: n.noteDate || n.createdAt, id: n.id, icon: '📝', title: n.note, legacyPhotoUnavailable: !!n.photoUrl, kind: 'note' as const }
}
