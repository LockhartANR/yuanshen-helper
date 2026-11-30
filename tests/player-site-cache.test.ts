import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerVideoCache } from '../src/content/video-cache'
import { readSiteVideoCache, VIDEO_CACHE_MESSAGE } from '../src/features/player-stats/site-cache'
import { readAvailableSiteVideoCache } from '../src/features/player-stats/site-cache-client'
import { ensureDetails, loadPlayer } from '../src/features/player-stats/service'
import { readUserRows } from '../src/features/player-stats/store'
import type { VideoDetail } from '../src/features/player-stats/model'
import { fetchVideoDetails } from '../src/features/player-stats/api'

function detail(id: number, patch: Partial<VideoDetail> = {}): VideoDetail {
  return { id, software: 'a', level: 'b', mode: '00', end_time: '2026-11-20T12:00:00Z',
    timems: 1500, bv: 10, left: 10, right: 0, double: 0, left_ce: 10, right_ce: 0, double_ce: 0,
    path: 640, op: 2, isl: 3, ...patch }
}

let factory: IDBFactory
beforeEach(() => { factory = new IDBFactory() })
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

type MessageListener = Parameters<typeof chrome.runtime.onMessage.addListener>[0]
type CacheMessage = { type: string; ids: number[] }
const reader = { id: 'ext', url: 'chrome-extension://ext/player.html?id=16&embed=analysis' }

/** 默认走实际消息处理器，只有测试响应校验和消息故障时才替换发送逻辑。 */
function bridge(options: {
  beforeRead?: (batchNumber: number) => Promise<void>
  sendMessage?: (tab: number, message: CacheMessage) => Promise<unknown>
} = {}) {
  vi.stubGlobal('indexedDB', factory)
  let listener: MessageListener | undefined
  let batches = 0
  const query = vi.fn(async () => [{ id: 7, active: true }])
  const sendMessage = vi.fn(options.sendMessage ?? (async (_tab: number, message: CacheMessage): Promise<unknown> => {
    await options.beforeRead?.(++batches)
    return new Promise((resolve, reject) => {
      if (!listener) { reject(new Error('未注册缓存读取')); return }
      listener(message, reader, resolve)
    })
  }))
  vi.stubGlobal('chrome', {
    runtime: { id: 'ext', onMessage: { addListener: (handle: MessageListener) => { listener = handle } } },
    tabs: { query, sendMessage },
  })
  registerVideoCache()
  if (!listener) throw new Error('未注册缓存读取')
  return { query, sendMessage, handle: listener }
}

async function seed(values: unknown[], { version = 2, fieldVersion = 2, keyPath = ['scope', 'id'] }:
  { version?: number; fieldVersion?: number; keyPath?: string | string[] } = {}): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = factory.open('saolei-cache', version)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('meta')
      request.result.createObjectStore('video-info', { keyPath })
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction(['meta', 'video-info'], 'readwrite')
      tx.objectStore('meta').put({ 'video-info': fieldVersion }, 'storeVersions')
      for (const value of values) tx.objectStore('video-info').put(value)
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  })
}

describe('站点录像缓存只读访问', () => {
  it('缺少数据库时不留下新库', async () => {
    expect(await readSiteVideoCache([1], factory)).toBeNull()
    expect(await factory.databases()).toEqual([])
  })

  it('只读取指定 ID 的 public 完整字段，跳过私有、坏数据和部分字段', async () => {
    await seed([
      { scope: 'public', id: 1, data: { ...detail(1), identifier: 'ignored' } },
      { scope: 'user:16', id: 2, data: detail(2) },
      { scope: 'public', id: 3, data: detail(33) },
      { scope: 'public', id: 4, data: detail(4, { path: null }) },
      { scope: 'public', id: 5, data: { ...detail(5), right_ce: '0' } },
      { scope: 'public', id: 6, data: detail(6) },
    ])
    expect(await readSiteVideoCache([1, 1, 2, 3, 4, 5], factory)).toEqual([detail(1)])
    expect(await readSiteVideoCache([6], factory)).toEqual([detail(6)])
  })

  it.each([
    { version: 1 }, { version: 3 }, { fieldVersion: 1 }, { fieldVersion: 3 }, { keyPath: 'id' },
  ])('未知结构或字段版本回退，不升级或清空：%j', async (options) => {
    await seed([{ scope: 'public', id: 1, data: detail(1) }], options)
    expect(await readSiteVideoCache([1], factory)).toBeNull()
    expect((await factory.databases())[0]?.version).toBe(options.version ?? 2)
    const db = await new Promise<IDBDatabase>((resolve) => {
      const opening = factory.open('saolei-cache')
      opening.onsuccess = () => resolve(opening.result)
    })
    const count = db.transaction('video-info').objectStore('video-info').count()
    expect(await new Promise((resolve) => { count.onsuccess = () => resolve(count.result) })).toBe(1)
    db.close()
  })

  it('消息桥只允许自己的玩家页发送有界 ID 请求', () => {
    const { handle } = bridge()
    const respond = vi.fn()
    for (const sender of [
      { id: 'other', url: 'chrome-extension://ext/player.html' },
      { id: 'ext', url: 'https://openms.top/player.html' },
      { id: 'ext', url: 'chrome-extension://ext/popup.html' },
      { id: 'ext', url: 'chrome-extension://ext/player.html/extra' }, {},
    ]) {
      expect(handle({ type: VIDEO_CACHE_MESSAGE, ids: [1] }, sender, respond)).toBe(false)
      expect(respond).toHaveBeenLastCalledWith({ ok: false })
    }
    for (const ids of [[], [0], [1.5], ['1'], [NaN], Array(201).fill(1)]) {
      expect(handle({ type: VIDEO_CACHE_MESSAGE, ids }, reader, respond)).toBe(false)
      expect(respond).toHaveBeenLastCalledWith({ ok: false })
    }
  })
})

describe('站点缓存客户端与加载流程', () => {
  function network(metas: unknown[], details: VideoDetail[]) {
    const calls: URL[] = []
    vi.stubGlobal('fetch', async (input: string) => {
      const url = new URL(input)
      calls.push(url)
      const ids = new Set(url.searchParams.get('ids')?.split(',').map(Number))
      return new Response(JSON.stringify(url.pathname.endsWith('videolist') ? metas : details.filter((row) => ids.has(row.id))))
    })
    return calls
  }

  const meta = (id: number, patch = {}) => ({ id, state: 'c', ongoing_tournament: false, upload_time: '2026-11-21T12:00:00Z', ...patch })
  const options = { baseUrl: 'https://openms.top' }

  /** 保持旧连接，模拟其他站点页阻塞数据库升级；读取请求会排在升级请求后。 */
  async function blockUpgrade(): Promise<() => Promise<void>> {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = factory.open('saolei-cache')
      opening.onsuccess = () => resolve(opening.result)
      opening.onerror = () => reject(opening.error)
    })
    const upgrading = factory.open('saolei-cache', 3)
    const completed = new Promise<void>((resolve, reject) => {
      upgrading.onsuccess = () => { upgrading.result.close(); resolve() }
      upgrading.onerror = () => reject(upgrading.error)
    })
    await new Promise<void>((resolve) => { upgrading.onblocked = () => resolve() })
    return async () => { db.close(); await completed }
  }

  it('数据库升级受阻时只等一批超时，立即联网补齐全部缺失 ID', async () => {
    await seed([])
    const release = await blockUpgrade()
    try {
      const { sendMessage } = bridge()
      const ids = Array.from({ length: 401 }, (_, index) => index + 1)
      const calls = network([], ids.map((id) => detail(id)))
      const result = await fetchVideoDetails(ids, options)
      expect(sendMessage).toHaveBeenCalledTimes(1)
      expect(result.details).toHaveLength(401)
      expect(result.missing).toEqual([])
      expect(calls).toHaveLength(5)
      expect(calls.flatMap((url) => url.searchParams.get('ids')?.split(',').map(Number) ?? [])).toEqual(ids)
    } finally { await release() }
  })

  it('后续批次超时保留先前命中，正常空批次仍继续读取', async () => {
    await seed([{ scope: 'public', id: 201, data: detail(201) }])
    let release: (() => Promise<void>) | undefined
    const { sendMessage } = bridge({ beforeRead: async (batch) => {
      if (batch === 3) release = await blockUpgrade()
    } })
    try {
      const result = await readAvailableSiteVideoCache(Array.from({ length: 601 }, (_, index) => index + 1))
      expect(sendMessage).toHaveBeenCalledTimes(3)
      expect(result).toEqual([detail(201)])
    } finally { await release?.() }
  })

  it('先刷新列表，缓存命中直接持久化，只联网补缺失和不完整字段', async () => {
    await seed([1, 2, 4, 5, 6].map((id) => ({ scope: 'public', id, data: detail(id, id === 2 ? { op: null } : {}) })))
    const { query } = bridge()
    const calls = network([meta(1), meta(2), meta(3), meta(4, { state: 'd' }), meta(5, { ongoing_tournament: true })], [detail(2), detail(3)])
    const loaded = await loadPlayer(801, options)
    expect(calls[0]?.pathname).toContain('videolist')
    expect(calls.filter((url) => url.pathname.endsWith('staticdetailbatch')).map((url) => url.searchParams.get('ids'))).toEqual(['2,3'])
    expect(loaded.rows.map((row) => row.detail?.id ?? null)).toEqual([1, 2, 3, null, null])
    expect(loaded.missing).toEqual([])
    expect(query).toHaveBeenCalledTimes(1)
    expect((await readUserRows(801))[0]?.detail).toEqual(detail(1))
    const refreshed = await loadPlayer(801, { ...options, force: true })
    expect(refreshed.rows[3]?.state).toBe('d')
    expect(query).toHaveBeenCalledTimes(1)
    expect(calls).toHaveLength(3)
    expect((await loadPlayer(801, options)).fromCache).toBe(true)
    expect(calls).toHaveLength(3)
  })

  it('含未过审补抓也复用公开缓存', async () => {
    await seed([{ scope: 'public', id: 11, data: detail(11) }])
    bridge()
    const calls = network([meta(11, { state: 'd' })], [])
    const loaded = await loadPlayer(802, options)
    const result = await ensureDetails(802, loaded.rows, [11], options)
    expect(result.rows[0]?.detail).toEqual(detail(11))
    expect(result.missing).toEqual([])
    expect(calls).toHaveLength(1)
  })

  it('自定义 API 不读取官方站点缓存', async () => {
    const { query } = bridge()
    const calls = network([meta(21)], [detail(21)])
    expect((await loadPlayer(803, { baseUrl: 'https://api.test' })).rows[0]?.detail?.id).toBe(21)
    expect(query).not.toHaveBeenCalled()
    expect(calls).toHaveLength(2)
  })

  it('没有站点页或消息失败仍正常联网', async () => {
    const { query } = bridge()
    query.mockResolvedValue([])
    const calls = network([meta(31)], [detail(31)])
    expect((await loadPlayer(804, options)).missing).toEqual([])
    expect(calls).toHaveLength(2)
    bridge({ sendMessage: async () => { throw new Error('没有接收端') } })
    expect((await loadPlayer(805, options)).rows[0]?.detail?.id).toBe(31)
    expect(calls).toHaveLength(4)
  })

  it('只接受本批请求的合法字段并按 200 分批，只查一次标签页', async () => {
    const { query, sendMessage } = bridge({ sendMessage: async (_tab, message) => ({ ok: true,
      details: message.ids.map((id) => detail(id, id === 2 ? { path: null } : {})) }) })
    const ids = Array.from({ length: 201 }, (_, index) => index + 1)
    const result = await readAvailableSiteVideoCache(ids)
    expect(query).toHaveBeenCalledTimes(1)
    expect(sendMessage).toHaveBeenCalledTimes(2)
    expect(result).toHaveLength(200)
    sendMessage.mockResolvedValue({ ok: true, details: [detail(999)] })
    expect(await readAvailableSiteVideoCache([1])).toEqual([])
  })

  it('可选读取超时及时回退，取消不接纳晚到的响应', async () => {
    vi.useFakeTimers()
    let reply: ((response: { ok: boolean; details: VideoDetail[] }) => void) | undefined
    bridge({ sendMessage: () => new Promise((resolve) => { reply = resolve }) })
    const timedOut = readAvailableSiteVideoCache([1])
    await vi.advanceTimersByTimeAsync(2001)
    expect(await timedOut).toEqual([])
    const controller = new AbortController()
    const cancelled = readAvailableSiteVideoCache([1], controller.signal)
    const rejection = expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })
    await vi.advanceTimersByTimeAsync(0)
    controller.abort()
    await rejection
    reply?.({ ok: true, details: [detail(1)] })
    expect(vi.getTimerCount()).toBe(0)
  })
})
