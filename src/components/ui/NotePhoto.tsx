import { useEffect, useState } from 'react'
import { auth } from '../../lib/firebase'

// Private Timeline note photo. Requests a short-lived signed link for this
// exact note on mount (never stored, never cached by the API), and shows
// "unavailable" for legacy URL-only notes without ever opening that URL.
export default function NotePhoto({ noteId, hasPhotoRef, snapshotId }: { noteId: string; hasPhotoRef: boolean; snapshotId?: string }) {
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(!hasPhotoRef)
  useEffect(() => {
    let active = true
    setUrl(null); setFailed(!hasPhotoRef)
    if (!hasPhotoRef) return () => { active = false }
    ;(async () => {
      try {
        const user = auth.currentUser
        if (!user) throw Error('Sign in required')
        const res = await fetch('/api/get-note-photo-url', {
          method: 'POST', cache: 'no-store',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
          body: JSON.stringify({ noteId, ...(snapshotId ? { snapshotId } : {}) }),
        })
        if (!res.ok) throw Error('Unavailable')
        const data = await res.json()
        if (active) setUrl(data.url)
      } catch { if (active) setFailed(true) }
    })()
    return () => { active = false }
  }, [noteId, hasPhotoRef, snapshotId])

  if (failed) return <div role="status" style={{ fontSize: 13, color: 'var(--mid)', marginBottom: 10 }}>Photo unavailable</div>
  if (!url) return <div role="status" style={{ fontSize: 13, color: 'var(--mid)', marginBottom: 10 }}>Loading photo…</div>
  return <img src={url} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)}
    style={{ width: '100%', maxHeight: 320, objectFit: 'contain', background: 'var(--sand)', borderRadius: 8, marginBottom: 10 }} />
}
