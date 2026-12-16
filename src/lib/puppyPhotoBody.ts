// Capacitor 8.5.2 converts File to base64 with dataType=file. A bare Blob
// falls through to JSON, which the iOS binary PUT handler cannot serialize.
export function puppyPhotoBody(base64: string, contentType: string): Blob {
  const bytes = Uint8Array.from(atob(base64), ch => ch.charCodeAt(0))
  const native = typeof document !== 'undefined' && document.documentElement?.dataset?.idogsNativePlatform
  if (native === 'ios' || native === 'android') {
    return new File([bytes], 'puppy-photo', { type: contentType })
  }
  return new Blob([bytes], { type: contentType })
}
