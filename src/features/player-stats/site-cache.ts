import { isObject, parseCachedVideoDetail } from './detail'
import type { VideoDetail } from './model'

export const VIDEO_CACHE_MESSAGE = 'YUANSHEN_PUBLIC_VIDEO_CACHE'
export const VIDEO_CACHE_BATCH_SIZE = 200
const DATABASE = 'saolei-cache'

export function parseVideoCacheRequest(value: unknown): number[] | null {
  if (!isObject(value) || value.type !== VIDEO_CACHE_MESSAGE || !Array.isArray(value.ids) ||
    value.ids.length === 0 || value.ids.length > VIDEO_CACHE_BATCH_SIZE ||
    !value.ids.every((id: unknown) => typeof id === 'number' && Number.isSafeInteger(id) && id > 0)) return null
  return [...new Set<number>(value.ids)]
}

/** 只读网站 v2 公开字段。空数组表示未命中，null 表示缓存不可用，应停止本次扫描。 */
export function readSiteVideoCache(ids: number[], factory: IDBFactory = indexedDB): Promise<VideoDetail[] | null> {
  return new Promise((resolve) => {
    let db: IDBDatabase | undefined
    let transaction: IDBTransaction | undefined
    let finished = false
    const finish = (details: VideoDetail[] | null = null) => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      db?.close()
      resolve(details)
    }
    const timer = setTimeout(() => {
      finish()
      try { transaction?.abort() }
      catch { /* 事务可能已完成，完成事件尚未分发。 */ }
    }, 1200)
    try {
      const opening = factory.open(DATABASE)
      opening.onupgradeneeded = () => { opening.transaction?.abort() }
      opening.onerror = () => finish()
      opening.onblocked = () => finish()
      opening.onsuccess = () => {
        db = opening.result
        if (finished) { db.close(); return }
        db.onversionchange = () => finish()
        if (db.version !== 2 || !db.objectStoreNames.contains('meta') || !db.objectStoreNames.contains('video-info')) {
          finish(); return
        }
        try {
          transaction = db.transaction(['meta', 'video-info'], 'readonly')
          const store = transaction.objectStore('video-info')
          const keys = store.keyPath
          if (!Array.isArray(keys) || keys.length !== 2 || keys[0] !== 'scope' || keys[1] !== 'id') {
            finish(); return
          }
          let compatible = false
          const details: VideoDetail[] = []
          const version = transaction.objectStore('meta').get('storeVersions')
          version.onsuccess = () => {
            const value: unknown = version.result
            compatible = isObject(value) && value['video-info'] === 2
          }
          for (const id of new Set(ids)) {
            const reading = store.get(['public', id])
            reading.onsuccess = () => {
              const row: unknown = reading.result
              if (!isObject(row) || row.scope !== 'public' || row.id !== id) return
              const detail = parseCachedVideoDetail(row.data)
              if (detail?.id === id) details.push(detail)
            }
          }
          transaction.oncomplete = () => finish(compatible ? details : null)
          transaction.onabort = () => finish()
          transaction.onerror = () => finish()
        } catch { finish() }
      }
    } catch { finish() }
  })
}
