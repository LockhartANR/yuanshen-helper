import { isObject } from '../features/player-stats/detail'
import { parseVideoCacheRequest, readSiteVideoCache, VIDEO_CACHE_MESSAGE } from '../features/player-stats/site-cache'

function isVideoCacheReader(sender: chrome.runtime.MessageSender, extensionId: string): boolean {
  if (sender.id !== extensionId || !sender.url) return false
  try {
    const url = new URL(sender.url)
    return url.protocol === 'chrome-extension:' && url.hostname === extensionId && url.pathname === '/player.html'
  } catch { return false }
}

export function registerVideoCache(): void {
  chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if (!isObject(message) || message.type !== VIDEO_CACHE_MESSAGE) return false
    const ids = parseVideoCacheRequest(message)
    if (!ids || !isVideoCacheReader(sender, chrome.runtime.id)) {
      sendResponse({ ok: false })
      return false
    }
    void readSiteVideoCache(ids).then(
      (details) => sendResponse(details === null ? { ok: false } : { ok: true, details }),
      () => sendResponse({ ok: false }),
    )
    return true
  })
}
