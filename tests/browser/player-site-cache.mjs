/** Real dist extension, isolated Chromium profile, mocked site/API only. */
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { chromium } from 'playwright'

const output = resolve('.tmp/checks', `player-cache-${new Date().toISOString().replace(/[:.]/g, '-')}`)
await mkdir(output, { recursive: true })
const context = await chromium.launchPersistentContext(join(output, 'profile'), {
  headless: true, channel: 'chromium', ignoreDefaultArgs: ['--disable-extensions'],
  executablePath: process.env.YUANSHEN_CHROMIUM || undefined,
  args: [`--disable-extensions-except=${resolve('dist')}`, `--load-extension=${resolve('dist')}`],
  viewport: { width: 1280, height: 900 },
})
const details = (id, patch = {}) => ({ id, software: 'a', level: 'b', mode: '00',
  end_time: '2026-11-20T12:00:00Z', timems: 1500, bv: 10,
  left: 10, right: 0, double: 0, left_ce: 10, right_ce: 0, double_ce: 0,
  path: 640, op: 2, isl: 3, ...patch })
const meta = (id, patch = {}) => ({ id, upload_time: '2026-11-21T12:00:00Z', state: 'c', ongoing_tournament: false, ...patch })
const lists = new Map([
  [901, [meta(1), meta(2), meta(3), meta(4, { state: 'd' }), meta(5, { ongoing_tournament: true })]],
  [902, [meta(11)]], [903, [meta(21)]], [904, [meta(31)]], [905, [meta(41)]],
  [906, [meta(51)]], [907, Array.from({ length: 401 }, (_, index) => meta(1001 + index))],
])
const apiRequests = []
const errors = []
const successes = []
const passed = (label) => { successes.push(label); console.log(`PASS ${label}`) }
context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)))
try {
  await context.route('https://**/*', async (route) => {
    const url = new URL(route.request().url())
    assert.equal(url.origin, 'https://openms.top')
    if (url.pathname.startsWith('/api/')) {
      apiRequests.push(url.href)
      let body = []
      if (url.pathname.endsWith('/videolist')) body = lists.get(Number(url.searchParams.get('user_id'))) ?? []
      else if (url.pathname.endsWith('/staticdetailbatch')) body = url.searchParams.get('ids').split(',').map((id) => details(Number(id)))
      else if (/\/userprofile\/info\//.test(url.pathname)) body = { id: Number(url.pathname.split('/').at(-1)), username: '测试玩家', realname: '' }
      else if (url.pathname.endsWith('/loginauto')) body = { user: null }
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) })
    } else await route.fulfill({ contentType: 'text/html;charset=utf-8', body: '<!doctype html><html><head><meta charset="UTF-8"></head><body><div class="player-info">模拟玩家页</div></body></html>' })
  })
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
  const extensionId = new URL(worker.url()).hostname
  const site = await context.newPage()
  await site.goto('https://openms.top/#/player/902')
  async function seed(rows, version = 2) {
    await site.evaluate(async ({ rows, version }) => {
      await new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase('saolei-cache')
        request.onsuccess = resolve
        request.onerror = () => reject(request.error)
      })
      await new Promise((resolve, reject) => {
        const request = indexedDB.open('saolei-cache', version)
        request.onupgradeneeded = () => {
          request.result.createObjectStore('meta')
          request.result.createObjectStore('video-info', { keyPath: ['scope', 'id'] })
        }
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction(['meta', 'video-info'], 'readwrite')
          tx.objectStore('meta').put({ 'video-info': 2 }, 'storeVersions')
          for (const row of rows) tx.objectStore('video-info').put(row)
          tx.oncomplete = () => { db.close(); resolve() }
          tx.onabort = () => { db.close(); reject(tx.error) }
        }
      })
    }, { rows, version })
  }
  const cacheRows = [1, 2, 4, 5, 11, 21].map((id) => ({ id, scope: 'public', data: details(id, id === 2 ? { path: null } : {}) }))
  cacheRows.push({ id: 31, scope: 'user:16', data: details(31) })
  await seed(cacheRows)

  const app = await context.newPage()
  async function load(userId) {
    await app.goto(`chrome-extension://${extensionId}/player.html?id=${userId}&view=analysis`)
    await app.getByRole('button', { name: '刷新', exact: true }).waitFor()
    await app.waitForFunction(() => {
      const button = [...document.querySelectorAll('button')].find((button) => button.textContent === '刷新')
      return button && !button.disabled && document.querySelector('.player-meta')?.textContent.includes('更新于')
    })
  }
  const batches = () => apiRequests.filter((url) => url.includes('/staticdetailbatch')).map((url) => new URL(url).searchParams.get('ids'))
  await load(901)
  assert.deepEqual(batches(), ['2,3'])
  assert.match(await app.locator('.player-meta').innerText(), /录像 5/)
  passed('独立页面复用缓存，未过审与比赛不预抓，仅请求缺失和部分明细')
  await app.reload()
  await app.waitForFunction(() => document.querySelector('.player-meta')?.textContent.includes('（缓存）'))
  assert.deepEqual(batches(), ['2,3'])
  passed('网站缓存结果进入扩展自身缓存')

  await site.getByRole('button', { name: '展开玩家 902 的赛博大表' }).click()
  const frame = site.frameLocator('iframe.ysh-frame')
  await frame.locator('.player-meta').filter({ hasText: '更新于' }).waitFor()
  assert.match(await frame.locator('.player-meta').innerText(), /录像 1/)
  assert.deepEqual(batches(), ['2,3'])
  passed('站内真实注入入口与嵌入页面可直接读取站点缓存')

  // 仅保留当前站点页，关闭后确认不会为读取缓存新开站点标签。
  await site.getByRole('button', { name: '收起', exact: true }).click()
  await load(904)
  assert.deepEqual(batches(), ['2,3', '31'])
  passed('忽略网站私有 scope，使用现有公开接口')
  await seed([{ id: 41, scope: 'public', data: details(41) }], 3)
  await load(905)
  assert.deepEqual(batches(), ['2,3', '31', '41'])
  assert.equal(await site.evaluate(async () => (await indexedDB.databases()).find((db) => db.name === 'saolei-cache').version), 3)
  passed('未知网站数据库版本回退且不修改版本')

  await seed([])
  await site.evaluate(async () => {
    globalThis.cacheTestHeldDb = await new Promise((resolve, reject) => {
      const opening = indexedDB.open('saolei-cache')
      opening.onsuccess = () => resolve(opening.result)
      opening.onerror = () => reject(opening.error)
    })
    const upgrading = indexedDB.open('saolei-cache', 3)
    globalThis.cacheTestUpgradeDone = new Promise((resolve, reject) => {
      upgrading.onsuccess = () => { upgrading.result.close(); resolve() }
      upgrading.onerror = () => reject(upgrading.error)
    })
    await new Promise((resolve) => { upgrading.onblocked = resolve })
  })
  // 只计数真实扩展 API 调用，消息仍交给实际注入的内容脚本处理。
  await app.addInitScript(() => {
    if (!globalThis.chrome?.tabs) return
    const send = chrome.tabs.sendMessage.bind(chrome.tabs)
    globalThis.cacheTestReadBatches = 0
    chrome.tabs.sendMessage = (...args) => {
      if (args[1]?.type === 'YUANSHEN_PUBLIC_VIDEO_CACHE') globalThis.cacheTestReadBatches++
      return send(...args)
    }
  })
  const previousBatchCount = batches().length
  try {
    await load(907)
    assert.equal(await app.evaluate(() => globalThis.cacheTestReadBatches), 1)
    const requested = batches().slice(previousBatchCount).flatMap((batch) => batch.split(',').map(Number))
    assert.deepEqual(requested, lists.get(907).map((row) => row.id))
    assert.match(await app.locator('.player-meta').innerText(), /录像 401/)
  } finally {
    await site.evaluate(async () => {
      globalThis.cacheTestHeldDb.close()
      await globalThis.cacheTestUpgradeDone
    })
  }
  passed('真实 IndexedDB 升级受阻时只等待一批，随后联网补齐全部 401 条')

  await site.close()
  await load(903)
  assert.equal(batches().at(-1), '21')
  assert.equal(context.pages().filter((page) => page.url().startsWith('https://openms.top')).length, 0)
  passed('无站点标签页时自动联网，不额外打开标签页')

  // 新站点没有缓存库，不得留下空库。
  const emptySite = await context.newPage()
  await emptySite.goto('https://openms.top/#/player/906')
  await emptySite.evaluate(async () => {
    await new Promise((resolve) => { indexedDB.deleteDatabase('saolei-cache').onsuccess = resolve })
  })
  await emptySite.getByRole('button', { name: '展开玩家 906 的赛博大表' }).waitFor()
  await load(906)
  assert.equal(batches().at(-1), '51')
  assert.equal(await emptySite.evaluate(async () => (await indexedDB.databases()).some((db) => db.name === 'saolei-cache')), false)
  passed('站点没有数据库时回退且不创建数据库')
  await app.screenshot({ path: join(output, 'standalone.png'), fullPage: true })
  assert.deepEqual(errors, [])
  await writeFile(join(output, 'results.json'), JSON.stringify({ successes, apiRequests, errors }, null, 2))
  console.log(`Browser checks: ${successes.length}; artifacts: ${output}`)
} finally {
  await context.close()
}
