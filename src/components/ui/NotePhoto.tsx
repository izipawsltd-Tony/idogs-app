import { useEffect, useState } from 'react'
import { auth } from '../../lib/firebase'

// The API returns a short-lived link or a validated inline legacy image.
// Never open a URL from the note directly.
export default function NotePhoto({ noteId, hasPhotoRef, snapshotId }: { noteId: string; hasPhotoRef: boolean; snapshotId?: string }) {
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    setUrl(null); setFailed(false)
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
        if (typeof data.url !== 'string' || (hasPhotoRef ? !data.url.startsWith('https://') :
          !/^data:image\/(jpeg|png|webp);base64,/.test(data.url))) throw Error('Unavailable')
        if (active) setUrl(data.url)
      } catch { if (active) setFailed(true) }
    })()
    return () => { active = false }
  }, [noteId, hasPhotoRef, snapshotId, attempt])

  if (failed) return <div role="status" style={{ fontSize: 13, color: 'var(--mid)', marginBottom: 10 }}>
    Photo unavailable. <button type="button" className="btn btn-ghost btn-sm" onClick={() => {
      setUrl(null)
      setFailed(false)
      setAttempt(n => n + 1)
    }}>Retry photo</button>
  </div>
  if (!url) return <div role="status" style={{ fontSize: 13, color: 'var(--mid)', marginBottom: 10 }}>Loading photo…</div>
  return <img src={url} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)}
    style={{ width: '100%', maxHeight: 320, objectFit: 'contain', background: 'var(--sand)', borderRadius: 8, marginBottom: 10 }} />
}
