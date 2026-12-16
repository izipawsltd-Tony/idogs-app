export function localNoteDate(date = new Date()) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}

export class TimelinePhotoError extends Error {
  constructor() { super('Photo upload failed. Your note and selected photo are still here. Please retry.') }
}

// Do not commit a text-only note when the user explicitly attached a photo.
// New note photos are private: the server returns only an opaque photoRef
// (never a URL), and that is all the note stores.
export async function saveNoteWithPhoto(
  uploadPhoto: (() => Promise<Response>) | null,
  saveNote: (photoRef?: string) => Promise<unknown>,
) {
  let photoRef: string | undefined
  if (uploadPhoto) {
    try {
      const response = await uploadPhoto()
      if (!response.ok) throw new TimelinePhotoError()
      const data = await response.json()
      if (typeof data.photoRef !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(data.photoRef)) throw new TimelinePhotoError()
      photoRef = data.photoRef
    } catch { throw new TimelinePhotoError() }
  }
  await saveNote(photoRef)
}

// Private note-photo upload request shared by every caller that attaches a
// photo to a Timeline note. Pair with saveNoteWithPhoto so the note is only
// written after a valid photoRef comes back.
export function postPrivateNotePhoto(
  getIdToken: () => Promise<string>,
  dogId: string,
  base64: string,
  mediaType: string,
  fetchImpl: typeof fetch = fetch,
): () => Promise<Response> {
  return async () => {
    const idToken = await getIdToken()
    return fetchImpl('/api/upload?type=note', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      // Older upload handlers require "base64" and publish the object. With
      // this separate field they reject the request before any Storage write.
      body: JSON.stringify({ privateNoteBase64: base64, mediaType, dogId }),
    })
  }
}
