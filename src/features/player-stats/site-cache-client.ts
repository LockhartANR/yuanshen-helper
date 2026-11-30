import { SITE_ORIGIN } from '../../shared/constants'
import { isObject, parseCachedVideoDetail } from './detail'
import type { VideoDetail } from './model'
import { VIDEO_CACHE_BATCH_SIZE, VIDEO_CACHE_MESSAGE } from './site-cache'

/** 可选的站点桥接均限时；取消必须中止加载，其他故障由调用方联网补齐。 */
async function bounded<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted()
  let timer: ReturnType<typeof setTimeout> | undefined
  let abort: (() => void) | undefined
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('站点缓存读取超时')), 2000)
        abort = () => reject(new DOMException('已取消', 'AbortError'))
        signal?.addEventListener('abort', abort, { once: true })
      }),
    ])
  } finally {
    clearTimeout(timer)
    if (abort) signal?.removeEventListener('abort', abort)
  }
}

export async function readAvailableSiteVideoCache(ids: number[], signal?: AbortSignal): Promise<VideoDetail[]> {
  signal?.throwIfAborted()
  if (ids.length === 0 || typeof chrome === 'undefined' || !chrome.tabs) return []
  const collected = new Map<number, VideoDetail>()
  try {
    const tabs = await bounded(chrome.tabs.query({ url: `${SITE_ORIGIN}/*` }), signal)
    signal?.throwIfAborted()
    // 所有普通站点标签页共享同一数据库，优先使用活跃页，不额外打开标签页。
    const tab = tabs.find((tab) => tab.active && tab.id !== undefined) ?? tabs.find((tab) => tab.id !== undefined)
    if (tab?.id === undefined) return []
    const unique = [...new Set(ids)]
    for (let offset = 0; offset < unique.length; offset += VIDEO_CACHE_BATCH_SIZE) {
      signal?.throwIfAborted()
      const batch = unique.slice(offset, offset + VIDEO_CACHE_BATCH_SIZE)
      const response: unknown = await bounded(chrome.tabs.sendMessage(tab.id,
        { type: VIDEO_CACHE_MESSAGE, ids: batch }, { frameId: 0 }), signal)
      signal?.throwIfAborted()
      if (!isObject(response) || response.ok !== true || !Array.isArray(response.details) || response.details.length > batch.length) break
      const wanted = new Set(batch)
      for (const value of response.details) {
        const detail = parseCachedVideoDetail(value)
        if (detail && wanted.has(detail.id)) collected.set(detail.id, detail)
      }
    }
  } catch {
    signal?.throwIfAborted()
  }
  return [...collected.values()]
}
