import { useRef, useState } from 'react'
import { useAuth } from '../../hooks/useAuth'
import { auth } from '../../lib/firebaseApp'
import { addActivityNote } from '../../lib/db'
import { prepareImageForUpload } from '../../lib/imageCompression'
import { localNoteDate, postPrivateNotePhoto, saveNoteWithPhoto, TimelinePhotoError } from '../../lib/timelineNoteSave'
import type { ToastMessage } from '../../types'

// The parent keys the Timeline by dog and account. Drafts never persist to storage.
export default function TimelineNoteComposer({ dogId, onSaved, toast }: {
  dogId: string
  onSaved: () => Promise<void>
  toast: (message: string, type?: ToastMessage['type']) => void
}) {
  const { user } = useAuth()
  const [note, setNote] = useState('')
  const [date, setDate] = useState(() => localNoteDate())
  const [photo, setPhoto] = useState<{ base64: string; mediaType: string } | null>(null)
  const [busy, setBusy] = useState<'preparing' | 'saving' | null>(null)
  const [photoError, setPhotoError] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const pending = useRef(false)

  async function select(file: File) {
    setBusy('preparing')
    setPhotoError(false)
    setPhoto(null)
    try {
      setPhoto(await prepareImageForUpload(file))
    } catch {
      setPhotoError(true)
    } finally { setBusy(null) }
  }

  async function save() {
    if (busy || pending.current || !note.trim() || !date || photoError) return
    pending.current = true
    setBusy('saving')
    try {
      if (!user || auth.currentUser?.uid !== user.uid) throw Error('Sign in again')
      await saveNoteWithPhoto(
        photo ? postPrivateNotePhoto(() => user.getIdToken(), dogId, photo.base64, photo.mediaType) : null,
        ref => {
          if (auth.currentUser?.uid !== user.uid) throw Error('Account changed')
          return addActivityNote(dogId, note.trim(), ref, date)
        },
      )
      setNote('')
      setPhoto(null)
      setDate(localNoteDate())
      try { await onSaved() } catch {
        toast('Note saved. Refresh to see it on the timeline.', 'info')
        return
      }
      toast('Note added')
    } catch (err) {
      toast(err instanceof TimelinePhotoError ? err.message : 'Could not save this note. Your draft is still here.', 'error')
    } finally { pending.current = false; setBusy(null) }
  }

  return <details className="card" style={{ padding: 16, marginBottom: 16 }}>
    <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Add a timeline note</summary>
    <p style={{ fontSize: 13, color: 'var(--mid)', margin: '8px 0' }}>Saved to this dog’s records. This won’t publish a Showcase update.</p>
    <input type="date" aria-label="Note date" className="form-input" value={date} disabled={!!busy} onChange={e => setDate(e.target.value)} style={{ maxWidth: 200 }} />
    <textarea className="form-textarea" aria-label="Timeline note" value={note} placeholder="What happened today?" disabled={!!busy} onChange={e => setNote(e.target.value)} style={{ width: '100%', margin: '10px 0' }} />
    <input type="file" accept="image/*,.heic,.heif" ref={input} style={{ display: 'none' }} disabled={!!busy} onChange={e => {
      const file = e.target.files?.[0]
      e.target.value = ''
      if (file) void select(file)
    }} />
    {photo && <img alt="Selected photo" src={`data:${photo.mediaType};base64,${photo.base64}`} style={{ display: 'block', maxWidth: '100%', maxHeight: 160, borderRadius: 10, marginBottom: 10 }} />}
    {photoError && <p role="alert">Could not prepare this photo. Choose another or remove it to save text only.</p>}
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      <button type="button" className="btn btn-secondary btn-sm" disabled={!!busy} onClick={() => input.current?.click()}>{busy === 'preparing' ? 'Preparing…' : photo ? 'Change photo' : '+ Add photo'}</button>
      {(photo || photoError) && <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => { setPhoto(null); setPhotoError(false) }}>Remove photo</button>}
      <button type="button" className="btn btn-primary btn-sm" disabled={!!busy || !note.trim() || !date || photoError} onClick={save}>{busy === 'saving' ? 'Saving…' : 'Add note'}</button>
    </div>
  </details>
}
