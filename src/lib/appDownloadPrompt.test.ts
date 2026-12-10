import { describe, expect, it } from 'vitest'
import { DEFAULT_IOS_APP_URL, getAppStoreLinks, shouldShowAppPrompt } from './appDownloadPrompt'

describe('app download prompt', () => {
  const links = { ios: 'https://apps.apple.com/app/x', android: undefined }
  it('shows on web with a link and not dismissed', () => {
    expect(shouldShowAppPrompt({ links, nativePlatform: undefined, dismissed: false })).toBe(true)
  })
  it('hidden inside native app, when dismissed, or with no links', () => {
    expect(shouldShowAppPrompt({ links, nativePlatform: 'android', dismissed: false })).toBe(false)
    expect(shouldShowAppPrompt({ links, nativePlatform: undefined, dismissed: true })).toBe(false)
    expect(shouldShowAppPrompt({ links: {}, nativePlatform: undefined, dismissed: false })).toBe(false)
  })
  it('accepts only https urls', () => {
    expect(getAppStoreLinks({ VITE_IDOGS_IOS_APP_URL: 'http://x.com', VITE_IDOGS_ANDROID_APP_URL: 'javascript:1' })).toEqual({ ios: DEFAULT_IOS_APP_URL, android: undefined })
  })
})
