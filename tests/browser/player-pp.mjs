import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { expect } from 'playwright/test'

const output = resolve('.tmp/checks', `player-pp-${Date.now()}`)
await mkdir(output, { recursive: true })
const context = await chromium.launchPersistentContext(join(output, 'profile'), {
  headless: true, channel: 'chromium', ignoreDefaultArgs: ['--disable-extensions'],
  executablePath: process.env.YUANSHEN_CHROMIUM || undefined,
  args: [`--disable-extensions-except=${resolve('dist')}`, `--load-extension=${resolve('dist')}`],
  viewport: { width: 1280, height: 1000 }, timezoneId: 'Asia/Shanghai',
})
const now = new Date()
const rows = ['b', 'i', 'e'].flatMap((level, difficulty) =>
  Array.from({ length: 12 }, (_, index) => ({
    id: difficulty * 12 + index + 1, upload_time: now.toISOString(), state: 'c', ongoing_tournament: false,
    software: index % 6 === 5 ? 'm' : 'e', level, mode: '00', end_time: now.toISOString(),
    timems: Math.round([1600, 10000, 42000][difficulty] * (1 + (index % 6) * 0.08) * (index >= 6 ? 1.08 : 1)),
    bv: [15, 55, 150][difficulty] + (index % 6) * 6,
    left: 50, right: index >= 6 ? 0 : 2, double: 0, left_ce: 50, right_ce: index >= 6 ? 0 : 2,
    double_ce: 0, path: 800, op: 3, isl: 4,
  })),
)
rows.push({ ...rows[0], id: 37, bv: 1, timems: 1 })
rows.push({ ...rows[0], id: 38, bv: 18, timems: 900, end_time: new Date(now.getTime() - 60 * 86400000).toISOString() })
const constants = { b: 69.69099147046637, i: 5.783604002526971, e: 1 }
const ppReferences = [
  [230 * 9.245 / 1.355 / constants.b, 193.5 * 7.486 / 1.463 / constants.b],
  [177.9 * 6.128 / 8.371 / constants.i, 147.3 * 5.222 / 9.331 / constants.i],
  [157.9 * 4.86 / 34.08, 125.7 * 4.201 / 38.64],
]
const floors = { b: 10, i: 30, e: 100 }
const coefficient = { b: 36, i: 162, e: 435 }
function expected(input, c = constants) {
  const result = []
  const avg = (values, isTime = false) => {
    const sorted = [...values].sort((a, b) => isTime ? a - b : b - a).slice(0, 5)
    return (sorted.reduce((sum, value) => sum + value, 0) + (5 - sorted.length) * (isTime ? 999.999 : 0)) / 5
  }
  for (const level of ['b', 'i', 'e']) {
    const eligible = input.filter((row) => row.level === level && row.bv >= floors[level])
    const score = (sample) => avg(sample.map((row) => coefficient[level] * row.bv / (row.timems / 1000) ** 1.7)) *
      avg(sample.map((row) => row.bv / (row.timems / 1000))) / avg(sample.map((row) => row.timems / 1000), true) / c[level]
    result.push([`${level.toUpperCase()}PP`, score(eligible), score(eligible.filter((row) => row.right === 0))])
  }
  result.push(['PPP', Math.cbrt(result.reduce((p, row) => p * row[1], 1)), Math.cbrt(result.reduce((p, row) => p * row[2], 1))])
  return result.map(([label, all, nf]) => [label, all.toFixed(3), nf.toFixed(3)])
}
const errors = []
const successes = []
const pass = (label) => { successes.push(label); console.log(`PASS ${label}`) }
// 用渲染后的文字包围盒检查碰撞，避免只校验固定坐标却遗漏字体和数值长度。
function labelLayoutIssues(svg) {
  const issues = []
  const inverse = svg.getScreenCTM().inverse()
  const matrix = (node) => inverse.multiply(node.getScreenCTM())
  const rect = (node, padding = 0) => {
    const box = node.getBBox()
    const transform = matrix(node)
    const corners = [[box.x, box.y], [box.x + box.width, box.y + box.height]]
      .map(([x, y]) => new DOMPoint(x, y).matrixTransform(transform))
    return { left: corners[0].x - padding, right: corners[1].x + padding,
      top: corners[0].y - padding, bottom: corners[1].y + padding }
  }
  const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
  const contains = (box, point) => point.x >= box.left && point.x <= box.right && point.y >= box.top && point.y <= box.bottom
  const labels = [...svg.querySelectorAll('text:not(.pp-chart-empty)')]
  for (const [index, label] of labels.entries()) {
    const box = rect(label, 2)
    if (box.left < 0 || box.right > svg.viewBox.baseVal.width || box.top < 0 || box.bottom > svg.viewBox.baseVal.height) {
      issues.push(`${label.textContent}: 超出画布`)
    }
    for (const other of labels.slice(index + 1)) {
      if (overlaps(box, rect(other, 2))) issues.push(`${label.textContent}: 与 ${other.textContent} 重叠`)
    }
    for (const marker of svg.querySelectorAll('.pp-axis-anchor')) {
      if (overlaps(box, rect(marker, 1))) issues.push(`${label.textContent}: 与锚点重叠`)
    }
    for (const geometry of svg.querySelectorAll('path, polygon')) {
      const transform = matrix(geometry)
      const length = geometry.getTotalLength()
      // 外扩后的标签与每 SVG 单位采样的线段间仍保留间隙。
      for (let distance = 0; distance <= Math.ceil(length); distance++) {
        if (contains(box, geometry.getPointAtLength(distance).matrixTransform(transform))) {
          issues.push(`${label.textContent}: 与图形边线重叠`)
          break
        }
      }
      if (geometry.localName === 'polygon') {
        const toLocal = transform.inverse()
        for (const [x, y] of [[box.left, box.top], [box.left, box.bottom], [box.right, box.top], [box.right, box.bottom]]) {
          if (geometry.isPointInFill(new DOMPoint(x, y).matrixTransform(toLocal))) {
            issues.push(`${label.textContent}: 与图形面重叠`)
            break
          }
        }
      }
    }
  }
  return issues
}
const assertLabelLayout = async (root, selector = 'svg.pp-cube') => {
  await expect.poll(() => root.locator(selector).evaluate(labelLayoutIssues)).toEqual([])
}
context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)))
try {
  await context.route('https://**/*', async (route) => {
    const url = new URL(route.request().url())
    assert.equal(url.origin, 'https://openms.top')
    if (!url.pathname.startsWith('/api/')) {
      await route.fulfill({ contentType: 'text/html;charset=utf-8', body: '<!doctype html><meta charset="UTF-8"><div class="player-info">模拟玩家页</div>' })
      return
    }
    let body = []
    if (url.pathname.endsWith('/videolist')) body = rows
    else if (url.pathname.endsWith('/staticdetailbatch')) body = url.searchParams.get('ids').split(',').map((id) => rows.find((row) => row.id === Number(id)))
    else if (/\/userprofile\/info\//.test(url.pathname)) body = { id: 919, username: 'PP 卡片测试', realname: '' }
    else if (url.pathname.endsWith('/loginauto')) body = { user: null }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) })
  })
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
  const extensionId = new URL(worker.url()).hostname
  const app = await context.newPage()
  await app.goto(`chrome-extension://${extensionId}/player.html?id=919&view=analysis`)
  await app.locator('.player-meta').filter({ hasText: '更新于' }).waitFor()
  const read = (root) => root.locator('.pp-table tbody tr').evaluateAll((tr) => tr.map((row) => [...row.cells].map((cell) => cell.textContent)))
  assert.deepEqual(await read(app), expected(rows))
  const headings = await app.locator('.card-title').allTextContents()
  assert.equal(headings[headings.indexOf('三难度摘要') + 1], 'PP')
  assert.equal(headings[headings.indexOf('PP') + 1], 'GC 指标')
  assert.deepEqual(await app.locator('.pp-table thead th').allTextContents(), ['指标', '全部', 'NF'])
  pass('实际构建的扩展显示四行两列 PP，位置及计算正确')

  const chart = app.locator('.pp-chart')
  const readAxes = (root) => root.locator('.pp-axis-label').evaluateAll((labels) => labels.map((label) =>
    [label.textContent, label.nextElementSibling.textContent]))
  const assertAxes = async (root, input, column, referenceFactors = [1, 1, 1]) => {
    const result = expected(input)
    const display = (index) => `${result[index][column]} (${(Number(result[index][column]) /
      (ppReferences[index][column - 1] * referenceFactors[index])).toFixed(2)}×)`
    assert.deepEqual(await readAxes(root), [
      ['IPP', display(1)], ['BPP', display(0)], ['EPP', display(2)],
    ])
    await expect(root.locator('.pp-chart figcaption')).toHaveCount(0)
    await expect(root.locator('.pp-axis-anchor')).toHaveCount(3)
    await assertLabelLayout(root)
  }
  await assertAxes(app, rows, 1)
  const points = (root) => root.locator('.pp-cube-face').evaluateAll((faces) => faces.map((face) => face.getAttribute('points')))
  const toggle = app.locator('input[data-pp-nf]')
  await expect(chart).toHaveAttribute('data-pp-mode', 'all')
  await expect(chart.locator('polygon')).toHaveCount(3)
  const tableBox = await app.locator('.pp-table').boundingBox()
  const chartBox = await chart.boundingBox()
  assert.ok(tableBox && chartBox && tableBox.x + tableBox.width <= chartBox.x)
  const allPoints = await points(app)
  const anchorPositions = (root) => root.locator('.pp-axis-anchor').evaluateAll((markers) => markers.map((marker) =>
    [Number(marker.getAttribute('cx')), Number(marker.getAttribute('cy'))]))
  const allAnchors = await anchorPositions(app)
  assert.ok(allAnchors[0][0] < 180 && allAnchors[0][1] > 128)
  assert.ok(allAnchors[1][0] > 180 && allAnchors[1][1] > 128)
  assert.ok(allAnchors[2][0] === 180 && allAnchors[2][1] < 128)
  await toggle.check()
  await expect(chart).toHaveAttribute('data-pp-mode', 'nf')
  const nfPoints = await points(app)
  await assertAxes(app, rows, 2)
  assert.deepEqual(await anchorPositions(app), allAnchors)
  assert.notDeepEqual(nfPoints, allPoints)
  assert.deepEqual(await read(app), expected(rows))
  assert.equal(await app.locator('#analysis-nf-global').isChecked(), false)
  assert.equal(await toggle.evaluate((el) => el === document.activeElement), true)
  const xLength = (face) => { const p = face.split(' ').map((p) => p.split(',').map(Number)); return p[1][0] - p[0][0] }
  const [stdIppReference, nfIppReference] = ppReferences[1]
  assert.ok(Math.abs(xLength(nfPoints[0]) / xLength(allPoints[0]) -
    (Number(expected(rows)[1][2]) / nfIppReference) / (Number(expected(rows)[1][1]) / stdIppReference)) < 0.003)
  await app.locator('[data-nav="trend"]').click()
  await app.locator('[data-nav="overview"]').click()
  await expect(toggle).toBeChecked()
  pass('仅显示一个长方体，NF 独立切换且保持比例尺、表格、焦点和跨页选择')

  await app.locator('#analysis-nf-global').check()
  assert.deepEqual(await read(app), expected(rows))
  await app.locator('select[data-range-select="global"]').selectOption('today')
  const today = rows.filter((row) => new Date(row.end_time).toDateString() === now.toDateString())
  assert.deepEqual(await read(app), expected(today))
  await app.locator('.analysis-pane .player-filters label.filter select').selectOption('e')
  const filteredRows = today.filter((row) => row.software === 'e')
  assert.deepEqual(await read(app), expected(filteredRows))
  pass('软件、时段与下限生效，公共 NF 开关不合并两列')

  await app.emulateMedia({ colorScheme: 'dark' })
  await app.setViewportSize({ width: 430, height: 920 })
  const card = app.locator('.pp-table').locator('..')
  await card.scrollIntoViewIfNeeded()
  const bounds = await card.boundingBox()
  assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 430, JSON.stringify(bounds))
  assert.equal(await card.evaluate((el) => el.scrollWidth <= el.clientWidth), true)
  const narrowTable = await app.locator('.pp-table').boundingBox()
  const narrowChart = await chart.boundingBox()
  assert.ok(narrowTable && narrowChart && narrowTable.y + narrowTable.height <= narrowChart.y)
  await toggle.uncheck()
  await expect(chart).toHaveAttribute('data-pp-mode', 'all')
  await card.screenshot({ path: join(output, 'pp-narrow-dark.png') })
  pass('430px 窄屏与深色主题下卡片无裁切')

  const site = await context.newPage()
  await site.goto('https://openms.top/#/player/919')
  await site.getByRole('button', { name: '展开玩家 919 的赛博大表' }).click()
  const frame = site.frameLocator('iframe.ysh-frame')
  await frame.locator('.player-meta').filter({ hasText: '更新于' }).waitFor()
  assert.deepEqual(await read(frame), expected(rows))
  await frame.locator('input[data-pp-nf]').check()
  await expect(frame.locator('.pp-chart')).toHaveAttribute('data-pp-mode', 'nf')
  await expect(frame.locator('.pp-chart polygon')).toHaveCount(3)
  pass('站内注入的实际扩展 iframe 正常显示与交互')

  const copyImage = async (root, name, input, column, c = constants) => {
    await root.locator('.pp-chart').evaluate(() => {
      if (window.ppCopyProbe) return
      const serialize = XMLSerializer.prototype.serializeToString
      XMLSerializer.prototype.serializeToString = function (node) {
        const xml = serialize.call(this, node)
        window.ppCopySvg = xml
        return xml
      }
      const nativeWrite = navigator.clipboard.write.bind(navigator.clipboard)
      window.ppCopyProbe = { last: null }
      navigator.clipboard.write = (items) => {
        const record = { svg: window.ppCopySvg, data: null, written: false, error: null }
        window.ppCopyProbe.last = record
        const result = nativeWrite(items)
        result.then(() => { record.written = true }, (error) => { record.error = String(error) })
        void items[0].getType('image/png').then((blob) => new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(reader.result)
          reader.onerror = reject
          reader.readAsDataURL(blob)
        })).then((data) => { record.data = data }, (error) => { record.error = String(error) })
        return result
      }
    })
    const button = root.locator('button[data-copy-pp]')
    await button.click()
    try {
      await expect(button).toHaveText('已复制')
    } catch (error) {
      console.log(await root.locator('.pp-chart').evaluate(() => ({
        focused: document.hasFocus(), active: navigator.userActivation.isActive,
        dataReady: Boolean(window.ppCopyProbe.last?.data),
        written: window.ppCopyProbe.last?.written, error: window.ppCopyProbe.last?.error,
      })))
      throw error
    }
    await expect(button).toBeEnabled()
    await expect.poll(() => root.locator('.pp-chart').evaluate(() => Boolean(window.ppCopyProbe.last?.data))).toBe(true)
    const result = await root.locator('.pp-chart').evaluate(() => {
      const record = window.ppCopyProbe.last
      const svg = new DOMParser().parseFromString(record.svg, 'image/svg+xml').documentElement
      svg.dataset.ppExportProbe = ''
      svg.style.cssText = 'position:fixed;left:0;top:0;width:360px;height:320px;visibility:hidden;pointer-events:none'
      document.body.append(svg)
      return {
        written: record.written, data: record.data,
        text: [...svg.children].filter((node) => node.localName === 'text').map((node) => node.textContent),
        controls: svg.querySelectorAll('button, input').length,
        markers: svg.querySelectorAll('.pp-axis-anchor').length,
      }
    })
    await assertLabelLayout(root, 'svg[data-pp-export-probe]')
    await root.locator('svg[data-pp-export-probe]').evaluate((svg) => svg.remove())
    assert.equal(result.written, true)
    assert.deepEqual(result.text, [column === 2 ? 'PPP（NF）' : 'PPP', `PPP ${expected(input, c)[3][column]}`])
    assert.equal(result.controls, 0)
    assert.equal(result.markers, 3)
    const png = Buffer.from(result.data.split(',')[1], 'base64')
    assert.equal(png.readUInt32BE(16), 720)
    assert.equal(png.readUInt32BE(20), 640)
    await writeFile(join(output, name), png)
  }
  await app.emulateMedia({ colorScheme: 'light' })
  await app.setViewportSize({ width: 1280, height: 1000 })
  await app.bringToFront()
  await copyImage(app, 'pp-copy.png', filteredRows, 1)
  await toggle.check()
  await app.emulateMedia({ colorScheme: 'dark' })
  await copyImage(app, 'pp-nf-copy.png', filteredRows, 2)
  await toggle.uncheck()
  await site.bringToFront()
  await copyImage(frame, 'pp-embedded-copy.png', rows, 2)
  pass('独立页与嵌入页点击按钮实际写入 PNG，普通 / NF 标题、PPP、锚点和尺寸正确')
  await app.bringToFront()
  await app.locator('.pp-chart').evaluate(() => {
    // 第一份 PNG 故意保持未完成，以此证明失败反馈不依赖生成速度。
    const probe = { pending: true, url: null, revoked: false, fail: null }
    window.ppCopyFailure = probe
    const createUrl = URL.createObjectURL.bind(URL)
    URL.createObjectURL = (blob) => {
      URL.createObjectURL = createUrl
      probe.url = createUrl(blob)
      return probe.url
    }
    const revokeUrl = URL.revokeObjectURL.bind(URL)
    URL.revokeObjectURL = (url) => {
      if (url === probe.url) {
        probe.revoked = true
        URL.revokeObjectURL = revokeUrl
      }
      revokeUrl(url)
    }
    const decode = HTMLImageElement.prototype.decode
    HTMLImageElement.prototype.decode = function () {
      HTMLImageElement.prototype.decode = decode
      return new Promise((_, reject) => {
        probe.fail = () => {
          probe.pending = false
          reject(new DOMException('Test late PNG failure', 'EncodingError'))
        }
      })
    }
    const write = navigator.clipboard.write
    navigator.clipboard.write = () => {
      navigator.clipboard.write = write
      return Promise.reject(new DOMException('Test rejection', 'NotAllowedError'))
    }
  })
  await app.locator('button[data-copy-pp]').click()
  await expect(app.locator('button[data-copy-pp]')).toHaveText('复制失败')
  await expect(app.locator('button[data-copy-pp]')).toBeEnabled()
  assert.deepEqual(await app.evaluate(() => [window.ppCopyFailure.pending, window.ppCopyFailure.revoked]), [true, false])
  await copyImage(app, 'pp-copy-retry.png', filteredRows, 1)
  await app.evaluate(() => window.ppCopyFailure.fail())
  await expect.poll(() => app.evaluate(() => window.ppCopyFailure.revoked)).toBe(true)
  await expect(app.locator('button[data-copy-pp]')).toBeEnabled()
  await expect(app.locator('button[data-copy-pp]')).toHaveText('已复制')
  pass('PNG 未完成时剪贴板拒绝立即恢复重试，旧任务晚到失败仍清理 URL 且不覆盖新反馈')

  await app.getByRole('button', { name: '参数', exact: true }).click()
  await app.locator('.analysis-settings summary').filter({ hasText: /^锚点$/ }).click()
  const beforeAnchorTable = await read(app)
  const stdPoints = await points(app)
  await toggle.check()
  const beforeNfAnchorPoints = await points(app)
  const nfAnchorInput = app.locator('.analysis-settings tr').filter({ hasText: '初级 · 3BVS' }).locator('input').nth(1)
  await nfAnchorInput.fill('14.972')
  await nfAnchorInput.blur()
  const afterNfAnchorPoints = await points(app)
  const yLength = (face) => { const p = face.split(' ').map((p) => p.split(',').map(Number)); return p[0][0] - p[3][0] }
  assert.ok(Math.abs(yLength(afterNfAnchorPoints[0]) / yLength(beforeNfAnchorPoints[0]) - 0.5) < 0.003)
  assert.deepEqual(await read(app), beforeAnchorTable)
  await assertAxes(app, filteredRows, 2, [2, 1, 1])
  await toggle.uncheck()
  assert.deepEqual(await points(app), stdPoints)
  await app.getByRole('button', { name: '使用大表锚点', exact: true }).click()
  pass('普通 / NF 图形使用各自锚点，修改 NF 锚点按比例更新且实际 PP 不变')
  await app.locator('.analysis-settings summary').filter({ hasText: '权重 / T37 / 3BV' }).click()
  const settingsTable = app.locator('.analysis-settings .settings-table').filter({ hasText: 'PPP 常数' })
  for (let index = 0; index < 3; index++) {
    const inputs = settingsTable.locator('tr').nth(index + 1).locator('input')
    for (const [field, value] of [[1, '1'], [2, '1'], [4, String(2 ** (index + 1))]]) {
      await inputs.nth(field).fill(value)
      await inputs.nth(field).blur()
    }
  }
  assert.deepEqual(await read(app), expected(filteredRows, { b: 2, i: 4, e: 8 }))
  pass('PPP 常数参数生效，周槽位与补位设置不改变概览 Top5')

  await app.evaluate((c) => {
    const settings = JSON.parse(localStorage.getItem('analysisSettings'))
    settings.bvFloors = { b: 10, i: 30, e: 100 }
    settings.pppConsts = c
    for (const mode of ['std', 'nf']) {
      for (const level of ['b', 'i', 'e']) settings.anchors[`${mode}:${level}b`] *= 10
    }
    localStorage.setItem('analysisSettings', JSON.stringify(settings))
  }, constants)
  await app.reload()
  await app.locator('.player-meta').filter({ hasText: '更新于' }).waitFor()
  await app.emulateMedia({ colorScheme: 'light' })
  await assertAxes(app, rows, 1, [10, 10, 10])
  assert.deepEqual((await anchorPositions(app))[2], [180, 28])
  assert.equal(await app.locator('.pp-axis-value[textLength]').count(), 0)
  await copyImage(app, 'pp-unit-scale-copy.png', rows, 1)
  pass('非空图形不足一倍时 EPP 锚点位于轴顶，页面与导出标签均不遮挡')

  const longConstants = { b: 0.000001, i: 0.000001, e: 0.000001 }
  await app.evaluate(({ scores, constants }) => {
    const settings = JSON.parse(localStorage.getItem('analysisSettings'))
    settings.pppConsts = constants
    for (const [index, level] of ['b', 'i', 'e'].entries()) {
      for (const [column, mode] of [[1, 'std'], [2, 'nf']]) {
        settings.anchors[`${mode}:${level}t`] = 1
        settings.anchors[`${mode}:${level}s`] = 1
        settings.anchors[`${mode}:${level}b`] = (Number(scores[index][column]) + 0.001) * constants[level]
      }
    }
    localStorage.setItem('analysisSettings', JSON.stringify(settings))
  }, { scores: expected(rows, longConstants), constants: longConstants })
  await app.reload()
  await app.locator('.player-meta').filter({ hasText: '更新于' }).waitFor()
  await app.emulateMedia({ colorScheme: 'dark' })
  await app.setViewportSize({ width: 430, height: 920 })
  await app.locator('[data-nav="trend"]').click()
  await app.locator('[data-nav="overview"]').click()
  await assertLabelLayout(app)
  const fullPoints = (await points(app))[0].split(' ').map((point) => point.split(',').map(Number))
  assert.ok(Math.abs(fullPoints[1][0] - fullPoints[0][0] - 50 * Math.sqrt(3)) < 0.02)
  assert.ok(Math.abs(fullPoints[0][1] - 28) < 0.02)
  await toggle.check()
  await assertLabelLayout(app)
  await expect.poll(() => app.locator('.pp-axis-value[textLength]').count()).toBeGreaterThanOrEqual(2)
  await app.locator('.pp-layout').screenshot({ path: join(output, 'pp-long-narrow-dark.png') })
  await copyImage(app, 'pp-full-nf-copy.png', rows, 2, longConstants)
  pass('窄屏深色主题下，接近完整立方体的长数值避开图形，NF 图片保留排版')

  await app.evaluate(() => {
    const settings = JSON.parse(localStorage.getItem('analysisSettings'))
    settings.bvFloors = { b: 300, i: 300, e: 300 }
    localStorage.setItem('analysisSettings', JSON.stringify(settings))
  })
  await app.reload()
  await app.locator('.player-meta').filter({ hasText: '更新于' }).waitFor()
  assert.deepEqual(await read(app), ['BPP', 'IPP', 'EPP', 'PPP'].map((label) => [label, '0.000', '0.000']))
  await expect(app.locator('.pp-chart polygon')).toHaveCount(0)
  await expect(app.locator('.pp-chart-empty')).toHaveText('暂无成绩')
  pass('样本为空时各级和综合 PP 显示零')
  assert.deepEqual(errors, [])
  await writeFile(join(output, 'results.json'), JSON.stringify({ successes, errors }, null, 2))
  console.log(`Browser checks: ${successes.length}; artifacts: ${output}`)
} finally {
  await context.close()
}
