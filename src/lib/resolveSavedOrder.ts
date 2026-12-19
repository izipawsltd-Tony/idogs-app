// The mutation has committed. A missing signed URL can trigger one read, never a second write.
export async function resolveSavedOrder<T extends { id: string; url: string }>(
  expected: readonly string[],
  inline: T[] | undefined,
  read: () => Promise<T[]>,
): Promise<T[]> {
  function matches(items: T[] | undefined): items is T[] {
    return Array.isArray(items) && items.length === expected.length &&
      items.every((item, i) => {
        if (!item || item.id !== expected[i] || typeof item.url !== 'string') return false
        try {
          const url = new URL(item.url)
          return url.protocol === 'https:' && !!url.hostname
        } catch { return false }
      })
  }

  if (matches(inline)) return inline
  const fresh = await read().catch(() => undefined)
  if (matches(fresh)) return fresh
  throw new Error('Changes saved. Reopen the gallery to refresh the media before editing again.')
}
