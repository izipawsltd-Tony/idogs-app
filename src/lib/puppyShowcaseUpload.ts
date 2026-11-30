import { prepareImageForUpload } from './imageCompression'
import { uploadShowcaseMediaDirect } from './db'

// IGV1-PRIVATE-CONTAINMENT-01: the litter puppy media manager uploads to
// the Showcase only — it never mirrors a photo into the Timeline and never
// writes a note on the user's behalf.
export async function uploadPuppyShowcaseMedia(puppyId: string, file: File, kind: 'photo' | 'video') {
  if (kind === 'photo') {
    const { base64 } = await prepareImageForUpload(file)
    return uploadShowcaseMediaDirect(puppyId, 'photo', base64, 'image/jpeg')
  }
  return uploadShowcaseMediaDirect(puppyId, 'video', file, file.type || 'video/mp4')
}
