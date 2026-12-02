// src/lib/dogProfileMedia.ts — display source for a dog's profile photo.
// A private photo is shown to a signed-in owner through an authenticated
// dogId grant, and otherwise through the same-origin /api/dog-profile-photo
// route (keyed by the dog's passportId, the same audience as the QR
// Passport), which re-authorizes on every request and redirects to a
// short-lived link. Nothing here ever stores or builds a signed URL. Legacy
// dogs keep their stored public URL unchanged.

import { useEffect, useState } from 'react'
import type { Dog } from '../types'

type ProfilePhotoFields = Pick<Dog, 'profilePhoto' | 'profilePhotoPath' | 'profilePhotoVersion'> & { passportId?: string }

const PASSPORT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/
const VERSION_RE = /^\d{1,24}$/

// Authenticated owner display: asks the server (bearer token, entitlement
// re-checked per call) for a short-lived link by dogId, independent of the
// Passport ID format or whether the Passport resolves publicly. The link
// lives only in memory here — never in Firestore, storage or the dog object —
// and is refreshed before it can expire. Reuse is keyed by signed-in uid so one
// user's link is never handed to another; without a uid nothing is reused.
const GRANT_REUSE_MS = 40_000
const grants = new Map<string, { at: number; url: Promise<string> }>()

export function fetchOwnerProfilePhotoUrl(getToken: () => Promise<string>, dogId: string, version?: string, uid?: string): Promise<string> {
  const key = `${uid ?? ''}:${dogId}:${version ?? ''}`
  const hit = uid ? grants.get(key) : undefined
  if (hit && Date.now() - hit.at < GRANT_REUSE_MS) return hit.url
  const url = (async () => {
    const res = await fetch('/api/dog-profile-photo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await getToken()}` },
      body: JSON.stringify({ dogId }),
    })
    if (!res.ok) return ''
    const data = await res.json()
    return typeof data?.url === 'string' ? data.url : ''
  })().catch(() => '')
  if (uid) {
    grants.set(key, { at: Date.now(), url })
    void url.then(u => { if (!u) grants.delete(key) })
  }
  return url
}

// Signed-in owner with a private photo: the authenticated dogId grant. When
// there is no signed-in user (or no private photo) the sync route/legacy source
// is used unchanged. `user` is the signed-in Firebase user (passed in so this
// module stays free of the auth/Firebase client import).
export function useDogProfilePhotoSrc(
  dog: (Partial<ProfilePhotoFields> & { id?: string }) | null | undefined,
  user: { uid?: string; getIdToken: () => Promise<string> } | null | undefined,
): string {
  const direct = dogProfilePhotoSrc(dog)
  const dogId = dog?.id
  const version = dog?.profilePhotoVersion
  const needsGrant = Boolean(dogId && dog?.profilePhotoPath && user)
  const uid = user?.uid
  // The result is tagged with the user/dog/version it was fetched for, so a
  // render after any of them changes can never show the previous one's link.
  // Not settled for the current key = pending; '' = no grant available.
  const key = `${uid ?? ''}:${dogId ?? ''}:${version ?? ''}`
  const [result, setResult] = useState<{ key: string; url: string } | null>(null)
  const granted = result && result.key === key ? result.url : null
  useEffect(() => {
    if (!needsGrant || !user || !dogId) return
    let live = true
    void fetchOwnerProfilePhotoUrl(() => user.getIdToken(), dogId, version, uid).then(url => { if (live) setResult({ key, url }) })
    return () => { live = false }
  }, [needsGrant, user, uid, dogId, version, key])
  if (!needsGrant) return direct
  if (granted) return granted
  // While pending only the stored legacy URL (if any) shows, so no public
  // Passport route is requested for a private photo; if the grant is
  // unavailable, fall back to the route/legacy source as before.
  if (granted === null) return typeof dog?.profilePhoto === 'string' ? dog.profilePhoto.trim() : ''
  return direct
}

export function dogProfilePhotoSrc(dog: Partial<ProfilePhotoFields> | null | undefined): string {
  if (!dog) return ''
  const { passportId, profilePhotoPath, profilePhotoVersion } = dog
  if (typeof profilePhotoPath === 'string' && profilePhotoPath && typeof passportId === 'string' && PASSPORT_ID_RE.test(passportId)) {
    const version = typeof profilePhotoVersion === 'string' && VERSION_RE.test(profilePhotoVersion) ? `&v=${profilePhotoVersion}` : ''
    return `/api/dog-profile-photo?passportId=${encodeURIComponent(passportId)}${version}`
  }
  return typeof dog.profilePhoto === 'string' ? dog.profilePhoto.trim() : ''
}
