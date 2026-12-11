// Web-only "get the mobile app" prompt. Store URLs come from build-time env
// (VITE_IDOGS_IOS_APP_URL / VITE_IDOGS_ANDROID_APP_URL) so no unverified
// link ships. iOS defaults to the real listing; Android shows only when set.
export const APP_PROMPT_DISMISS_KEY = 'idogs.appDownloadPrompt.dismissed.v1'

export interface AppStoreLinks { ios?: string; android?: string }

function httpsUrl(v: string | undefined): string | undefined {
  const t = v?.trim()
  if (!t) return undefined
  try {
    const u = new URL(t)
    return u.protocol === 'https:' ? u.toString() : undefined
  } catch { return undefined }
}

// Owner-supplied App Store listing (2026-12-10). Env var overrides it.
export const DEFAULT_IOS_APP_URL = 'https://apps.apple.com/au/app/idogs/id6823094602'

export function getAppStoreLinks(env: Record<string, string | undefined> = import.meta.env): AppStoreLinks {
  return {
    ios: httpsUrl(env.VITE_IDOGS_IOS_APP_URL) ?? DEFAULT_IOS_APP_URL,
    android: httpsUrl(env.VITE_IDOGS_ANDROID_APP_URL),
  }
}

export function shouldShowAppPrompt(opts: {
  links: AppStoreLinks
  nativePlatform: string | undefined
  dismissed: boolean
}): boolean {
  if (opts.nativePlatform) return false
  if (opts.dismissed) return false
  return Boolean(opts.links.ios || opts.links.android)
}
