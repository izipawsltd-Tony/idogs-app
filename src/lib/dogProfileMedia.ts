// src/lib/dogProfileMedia.ts — display source for a dog's profile photo.
// A private photo is shown to a signed-in owner through an authenticated
// dogId fetch, and otherwise through the same-origin /api/dog-profile-photo
// route (keyed by the dog's passportId, the same audience as the QR
// Passport), which re-authorizes on every request and serves the image bytes
// itself. Nothing here ever stores or builds a signed URL. Legacy dogs keep
// their stored public URL unchanged.

import { useEffect, useRef, useState } from 'react'
import type { Dog } from '../types'

type ProfilePhotoFields = Pick<Dog, 'profilePhoto' | 'profilePhotoPath' | 'profilePhotoVersion'> & { passportId?: string }

const PASSPORT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/
const VERSION_RE = /^\d{1,24}$/

// Authenticated owner display: fetches the photo bytes from the same-origin
// route with the bearer token (entitlement re-checked per call) by dogId,
// independent of the Passport ID format or whether the Passport resolves
// publicly. The bytes live only in memory here as a Blob (shown through a
// local blob: URL owned and revoked by the hook) — never in Firestore,
// storage or the dog object. Nothing is cached or shared: every hook mount
// fetches its own bytes, so a Blob can never be reused across users,
// identities or view remounts.
// Mirrors the server bound (MAX_PROFILE_PHOTO_BYTES); anything larger is dropped.
const MAX_PHOTO_BYTES = 3 * 1024 * 1024

export function fetchOwnerProfilePhotoBlob(getToken: () => Promise<string>, dogId: string): Promise<Blob | null> {
  return (async () => {
    const res = await fetch('/api/dog-profile-photo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await getToken()}` },
      body: JSON.stringify({ dogId }),
    })
    if (!res.ok) return null
    const data = await res.blob()
    return /^image\/(jpeg|png|webp)$/.test(data.type) && data.size > 0 && data.size <= MAX_PHOTO_BYTES ? data : null
  })().catch(() => null)
}

type PhotoUser = { uid?: string; getIdToken: () => Promise<string> }

// Owns the blob: URL for one (user, dog, version) view. null = pending for the
// current key, '' = unavailable, otherwise the local URL. The result is tagged
// with the user/dog/version it was fetched for, so a render after any of them
// changes can never show the previous one's image, and the URL is revoked on
// unmount or key change.
function useOwnerPhotoBlobUrl(user: PhotoUser | null | undefined, dogId: string | undefined, version: string | undefined, enabled: boolean): string | null {
  const uid = user?.uid
  const key = `${uid ?? ''}:${dogId ?? ''}:${version ?? ''}`
  const [result, setResult] = useState<{ key: string; url: string } | null>(null)
  const granted = result && result.key === key ? result.url : null
  // Latest user without making a new user object re-trigger the fetch.
  const userRef = useRef(user)
  userRef.current = user
  useEffect(() => {
    if (!enabled || !dogId) return
    let live = true
    let objectUrl = ''
    void fetchOwnerProfilePhotoBlob(async () => {
      const current = userRef.current
      if (!current || current.uid !== uid) throw new Error('identity changed')
      return current.getIdToken()
    }, dogId).then(blob => {
      if (!live) return
      objectUrl = blob ? URL.createObjectURL(blob) : ''
      setResult({ key, url: objectUrl })
    })
    return () => {
      live = false
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl)
        const revoked = objectUrl
        setResult(prev => (prev && prev.url === revoked ? null : prev))
      }
    }
  }, [enabled, uid, dogId, version, key])
  return granted
}

// Signed-in owner with a private photo: the authenticated dogId fetch. When
// there is no signed-in user (or no private photo) the sync route/legacy source
// is used unchanged. `user` is the signed-in Firebase user (passed in so this
// module stays free of the auth/Firebase client import).
export function useDogProfilePhotoSrc(
  dog: (Partial<ProfilePhotoFields> & { id?: string }) | null | undefined,
  user: PhotoUser | null | undefined,
): string {
  const direct = dogProfilePhotoSrc(dog)
  const dogId = dog?.id
  const needsGrant = Boolean(dogId && dog?.profilePhotoPath && user)
  const granted = useOwnerPhotoBlobUrl(user, dogId, dog?.profilePhotoVersion, needsGrant)
  if (!needsGrant) return direct
  if (granted) return granted
  // While pending only the stored legacy URL (if any) shows, so no public
  // Passport route is requested for a private photo; if the fetch is
  // unavailable, fall back to the route/legacy source as before.
  if (granted === null) return typeof dog?.profilePhoto === 'string' ? dog.profilePhoto.trim() : ''
  return direct
}

// Verified transfer claimant (Claim Dogs page): the claim check says whether the
// dog has a private photo (`hasPrivatePhoto`, a boolean — never a locator). The
// photo is then fetched through the same bearer dogId POST, which re-derives
// the exact pending-transfer verified-email entitlement server-side, so it
// works even when the dog has no usable Passport ID. Pending shows nothing; if
// unavailable the claim response's own `profilePhoto` (stable route or valid
// legacy URL) is used.
export function useClaimantProfilePhotoSrc(
  dog: { id?: string; hasPrivatePhoto?: boolean; profilePhoto?: string | null } | null | undefined,
  user: PhotoUser | null | undefined,
): string {
  const fallback = typeof dog?.profilePhoto === 'string' ? dog.profilePhoto.trim() : ''
  const needsFetch = Boolean(dog?.id && dog.hasPrivatePhoto === true && user)
  const granted = useOwnerPhotoBlobUrl(user, dog?.id, undefined, needsFetch)
  if (!needsFetch) return fallback
  if (granted === null) return ''
  return granted || fallback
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
