// Opens the Privacy Preferences dialog (rendered by components/MarketingMeasurement) from any link.
// Kept separate from lib/metaPixel.ts so the consent/tracking logic there is untouched.
export const OPEN_PRIVACY_PREFERENCES_EVENT = 'idogs:open-privacy-preferences'

/** True on the public website, false in the native app (which has no Meta measurement). */
export function isWebsiteContext(): boolean {
  if (typeof window === 'undefined') return false
  const w = window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }
  return !import.meta.env.VITE_IDOGS_NATIVE_PLATFORM && !w.Capacitor?.isNativePlatform?.()
}

export function openPrivacyPreferences() {
  window.dispatchEvent(new Event(OPEN_PRIVACY_PREFERENCES_EVENT))
}
