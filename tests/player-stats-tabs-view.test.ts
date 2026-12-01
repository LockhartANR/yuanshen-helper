import { afterEach, describe, expect, it, vi } from 'vitest'
import { analyzeGames, todayCopyText } from '../src/features/player-stats/analysis'
import { createAnalysisController } from '../src/features/player-stats/analysis-controller'
import { tabDataFor, withTrendCopyFields } from '../src/features/player-stats/analysis-tab-data'
import { DEFAULT_ANALYSIS_SETTINGS } from '../src/features/player-stats/analysis-settings'
import type { AnalysisSettings } from '../src/features/player-stats/analysis-settings'
import type { AnalysisSnapshot } from '../src/features/player-stats/analysis-state'
import type { TrendTabData } from '../src/features/player-stats/analysis-tab-data'
import type { Video } from '../src/features/player-stats/model'
import {
  monthCopyText,
  weekCopyText,
  yearCopyText,
} from '../src/features/player-stats/trend-copy'
import { renderDistTab } from '../src/features/player-stats/ui/tabs/dist'
import { renderEffTab } from '../src/features/player-stats/ui/tabs/eff'
import { renderLsfTab } from '../src/features/player-stats/ui/tabs/lsf'
import { renderMapTab } from '../src/features/player-stats/ui/tabs/map'
import { renderOverviewTab } from '../src/features/player-stats/ui/tabs/overview'
import { renderPeriodTab } from '../src/features/player-stats/ui/tabs/period'
import { renderRankTab } from '../src/features/player-stats/ui/tabs/rank'
import { renderTrendTab } from '../src/features/player-stats/ui/tabs/trend'
import { ppSnapshot } from '../src/features/player-stats/ratings'
import { renderPpChart } from '../src/features/player-stats/ui/pp-chart'

const NOW = new Date(2026, 10, 3, 12).getTime()

function makeSettings(): AnalysisSettings {
  return JSON.parse(JSON.stringify(DEFAULT_ANALYSIS_SETTINGS)) as AnalysisSettings
}

function video(overrides: Partial<Video> = {}): Video {
  return {
    id: 1,
    upload_time: new Date(NOW).toISOString(),
    state: 'c',
    ongoing_tournament: false,
    software: 'e',
    level: 'b',
    mode: '00',
    end_time: new Date(NOW).toISOString(),
    timems: 12_000,
    bv: 20,
    left: 20,
    right: 2,
    double: 0,
    left_ce: 18,
    right_ce: 2,
    double_ce: 0,
    path: 800,
    op: 3,
    isl: 4,
    ...overrides,
  }
}

function sampleVideos(): Video[] {
  const day = (offset: number): string => {
    const date = new Date(2026, 10, 3 + offset, 8)
    return date.toISOString()
  }
  return [
    video({ id: 1, level: 'b', bv: 20, timems: 12_000, end_time: day(0) }),
    video({ id: 2, level: 'b', bv: 24, timems: 14_000, end_time: day(0) }),
    video({ id: 3, level: 'i', bv: 60, timems: 40_000, end_time: day(0) }),
    video({ id: 4, level: 'i', bv: 64, timems: 38_000, end_time: day(-1) }),
    video({ id: 5, level: 'e', bv: 150, timems: 60_000, end_time: day(-1) }),
    video({ id: 6, level: 'e', bv: 160, timems: 55_000, end_time: day(-8) }),
    video({ id: 7, level: 'e', bv: 170, timems: 52_000, end_time: day(-40) }),
  ]
}

function snapshotFor(tab: AnalysisSnapshot['tab']['nav']): AnalysisSnapshot {
  const controller = createAnalysisController({
    autoSiteAnchors: false,
    clock: () => NOW,
    loadSettings: makeSettings,
    saveSettings: () => {},
  })
  controller.setDataset({ source: 'site', identity: 'player-16', contentVersion: 1, videos: sampleVideos() })
  controller.selectTab(tab)
  const snapshot = controller.getSnapshot()
  controller.destroy()
  return snapshot
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('页签展示数据与渲染', () => {
  it('相同三级比例投影为等边立方体，只画一个实体，空样本与无效锚点不画伪数据', () => {
    const values = { b: 12.3456, i: 6.7891, e: 2.3456 }
    const html = renderPpChart({ nf: false, values, ratios: { b: 1, i: 1, e: 1 }, scale: 1 })
    expect(html.match(/<polygon /g)).toHaveLength(3)
    const points = html.match(/pp-cube-left" points="([^"]+)"/)![1]!
      .split(' ').map((point) => point.split(',').map(Number))
    const base = Math.hypot(points[1]![0]! - points[0]![0]!, points[1]![1]! - points[0]![1]!)
    const height = Math.hypot(points[2]![0]! - points[1]![0]!, points[2]![1]! - points[1]![1]!)
    expect(base).toBeCloseTo(height, 2)
    const swapped = renderPpChart({ nf: false, values, ratios: { b: 1, i: 0.5, e: 1 }, scale: 1 })
      .match(/pp-cube-top" points="([^"]+)"/)![1]!.split(' ').map((point) => point.split(',').map(Number))
    expect(Math.hypot(swapped[1]![0]! - swapped[0]![0]!, swapped[1]![1]! - swapped[0]![1]!)).toBeCloseTo(50, 2)
    const invalid = renderPpChart({ nf: false, values, ratios: { b: null, i: 1, e: 1 }, scale: 1 })
    expect(invalid).not.toContain('<polygon')
    expect(invalid.match(/class="pp-axis-anchor"/g)).toHaveLength(2)
    expect(invalid).toContain('锚点无效，无法绘图')
    expect(invalid).toContain('12.346 (—)')
    expect(invalid).not.toMatch(/NaN|Infinity/)
  })

  it('锚点沿各轴随统一尺度缩放，标签仍显示实际倍数', () => {
    const html = renderPpChart({
      nf: true, values: { b: 4, i: 2, e: 3 }, ratios: { b: 2, i: 0.5, e: 0.75 }, scale: 4,
    })
    const offset = 50 * Math.sqrt(3) / 4
    const markers = [...html.matchAll(/class="pp-axis-anchor" cx="([^"]+)" cy="([^"]+)"/g)]
    expect(markers.map((marker) => Number(marker[1]))).toEqual([180 - offset, 180 + offset, 180].map((x) => Number(x.toFixed(2))))
    expect(markers.map((marker) => Number(marker[2]))).toEqual([140.5, 140.5, 103])
    for (const multiple of ['2.00', '0.50', '0.75']) expect(html).toContain(`(${multiple}×)</text>`)
  })

  it.each(['site', 'csv'] as const)('%s 概览 PP 遵循时段、软件和下限，全部 / NF 两列不受公共 NF 开关影响', (source) => {
    const settings = makeSettings()
    const controller = createAnalysisController({
      autoSiteAnchors: false, clock: () => NOW, loadSettings: () => settings, saveSettings: () => {},
    })
    const videos = [
      video({ id: 1, right: 0 }),
      video({ id: 2, timems: 10_000 }),
      video({ id: 3, software: 'm', timems: 5000 }),
      video({ id: 4, bv: 9, timems: 1000 }),
      video({ id: 5, end_time: new Date(NOW - 40 * 86_400_000).toISOString(), timems: 1000 }),
    ]
    controller.setDataset({ source, identity: 'pp-test', contentVersion: 1, videos })
    controller.setFilters({ software: 'e' })
    controller.selectRangeKey('today', 'global')
    const data = tabDataFor(controller.getSnapshot())
    if (data.kind !== 'overview') throw new Error('Expected overview data')
    const expected = analyzeGames(videos.slice(0, source === 'csv' ? 3 : 2), {}, 1)
    expect(data.pp).toEqual(ppSnapshot(expected, settings.pppConsts, settings.bvFloors))
    expect(data.pp.levels[0]!.all).toBeGreaterThan(data.pp.levels[0]!.nf)
    controller.setFilters({ nfOnly: true })
    const nf = tabDataFor(controller.getSnapshot())
    if (nf.kind !== 'overview') throw new Error('Expected overview data')
    expect(nf.pp).toEqual(data.pp)
    expect(nf.summary[0]?.count).toBe(1)
    controller.destroy()
  })

  it('八个页签由快照生成并渲染，不读取存储或发起网络请求', () => {
    const getItem = vi.fn()
    const setItem = vi.fn()
    const fetchSpy = vi.fn()
    vi.stubGlobal('localStorage', { getItem, setItem })
    vi.stubGlobal('fetch', fetchSpy)
    const overview = tabDataFor(snapshotFor('overview'))
    expect(overview.kind).toBe('overview')
    if (overview.kind === 'overview') {
      expect(renderOverviewTab(overview)).toContain('GC 指标')
      expect(renderOverviewTab(overview)).toContain('今日成绩')
    }

    const trend = tabDataFor(snapshotFor('trend'))
    expect(trend.kind).toBe('trend')
    if (trend.kind === 'trend') {
      const html = renderTrendTab(trend)
      expect(html).toContain('周 T37')
      expect(html).toContain('月均明细')
      expect(html).toContain('年汇总')
      expect(html).toContain('data-copy-kind="week"')
    }

    const lsf = tabDataFor(snapshotFor('lsf'))
    expect(lsf.kind).toBe('lsf')
    if (lsf.kind === 'lsf') {
      const html = renderLsfTab(lsf)
      expect(html).toContain('时段统计')
      expect(html).toContain('历史阶梯图')
      expect(html).toContain('变动流水')
    }

    const rank = tabDataFor(snapshotFor('rank'))
    expect(rank.kind).toBe('rank')
    if (rank.kind === 'rank') {
      expect(renderRankTab(rank)).toContain('名次')
    }

    const period = tabDataFor(snapshotFor('period'))
    expect(period.kind).toBe('period')
    if (period.kind === 'period') {
      const html = renderPeriodTab(period)
      expect(html).toContain('月 Top')
      expect(html).toContain('id="period-select"')
    }

    const dist = tabDataFor(snapshotFor('dist'))
    expect(dist.kind).toBe('dist')
    if (dist.kind === 'dist') {
      const html = renderDistTab(dist)
      expect(html).toContain('3BV 分档')
      expect(html).toContain('Sub 率')
      expect(html).toContain('3BV 区间')
    }

    const eff = tabDataFor(snapshotFor('eff'))
    expect(eff.kind).toBe('eff')
    if (eff.kind === 'eff') {
      const html = renderEffTab(eff)
      expect(html).toContain('点击 / 秒')
      expect(html).toContain('杂项 7 项')
    }

    const map = tabDataFor(snapshotFor('map'))
    expect(map.kind).toBe('map')
    if (map.kind === 'map') {
      const html = renderMapTab(map)
      expect(html).toContain('狗图')
      expect(html).toContain('class="map-svg"')
      expect(html).toContain('狗预测')
    }
    expect(getItem).not.toHaveBeenCalled()
    expect(setItem).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('今日与周 / 月 / 年复制文本来自展示快照，与直接格式化结果一致', () => {
    const overview = tabDataFor(snapshotFor('overview'))
    expect(overview.kind).toBe('overview')
    if (overview.kind === 'overview') {
      for (const row of overview.today) {
        expect(overview.todayCopies.get(row.level)).toBe(todayCopyText(row))
      }
    }

    const trendSnapshot = snapshotFor('trend')
    const trend = tabDataFor(trendSnapshot)
    expect(trend.kind).toBe('trend')
    if (trend.kind === 'trend') {
      for (const entry of trend.weeks) {
        expect(trend.weekCopies.get(entry.week.start)).toBe(
          weekCopyText(entry.week, {
            delta: entry.delta,
            software: 'all',
            nfOnly: false,
            range: trendSnapshot.bounds,
          }),
        )
      }
      for (const month of trend.months) {
        if (month.count === 0) continue
        expect(trend.monthCopies.get(month.key)).toBe(
          monthCopyText(month, trend.monthLevel, trend.monthCopyFields),
        )
      }
      for (const level of ['b', 'i', 'e'] as const) {
        for (const year of trend.years[level]) {
          if (year.count === 0) continue
          expect(trend.yearCopies[level].get(String(year.year))).toBe(
            yearCopyText(year, level, trend.yearCopyFields),
          )
        }
      }
    }
  })

  it('修改复制字段只重算复制文本，保留已展示的表格统计', () => {
    const snapshot = snapshotFor('trend')
    const data = tabDataFor(snapshot)
    expect(data.kind).toBe('trend')
    if (data.kind !== 'trend') return

    const settings = makeSettings()
    settings.monthCopyFields = ['medianTime']
    settings.yearCopyFields = ['cls']
    const next = withTrendCopyFields(data, settings)

    // 周、月、年统计对象与周复制文本都来自当前展示，不重新聚合。
    expect(next.months).toBe(data.months)
    expect(next.years).toBe(data.years)
    expect(next.weeks).toBe(data.weeks)
    expect(next.weekCopies).toBe(data.weekCopies)
    expect(next.monthCopyFields).toEqual(['medianTime'])
    expect(next.yearCopyFields).toEqual(['cls'])

    const month = data.months.find((row) => row.count > 0)!
    expect(next.monthCopies.get(month.key)).toBe(
      monthCopyText(month, data.monthLevel, settings.monthCopyFields),
    )
    const year = data.years[data.monthLevel].find((row) => row.count > 0)!
    expect(next.yearCopies[data.monthLevel].get(String(year.year))).toBe(
      yearCopyText(year, data.monthLevel, settings.yearCopyFields),
    )
    expect(next.monthPreview.text).toBe(
      monthCopyText(month, data.monthLevel, settings.monthCopyFields),
    )
  })

  it.each(['site', 'csv'] as const)('%s 趋势五张卡片独立应用下限，局数、均值与复制采用相同样本（含 3BV=1 和临界值）', (source) => {
    const controller = createAnalysisController({
      autoSiteAnchors: false, clock: () => NOW, loadSettings: makeSettings, saveSettings: () => {},
    })
    controller.setDataset({ source, identity: 'card-test', contentVersion: 1, videos: [
      video({ id: 1, bv: 1, timems: 1000 }),
      video({ id: 2, bv: 10, timems: 10_000 }),
      video({ id: 3, level: 'i', bv: 29, timems: 20_000 }),
      video({ id: 4, level: 'i', bv: 30, timems: 30_000 }),
      video({ id: 5, level: 'e', bv: 99, timems: 50_000 }),
      video({ id: 6, level: 'e', bv: 100, timems: 60_000 }),
    ] })
    controller.selectTab('trend')
    const read = (): TrendTabData => {
      const data = tabDataFor(controller.getSnapshot())
      if (data.kind !== 'trend') throw new Error('Expected trend data')
      return data
    }
    const first = read()
    expect(first.weeks[0]?.week.count).toBe(3)
    expect(first.months[0]).toMatchObject({ count: 1, avgTime: 60 })
    expect(renderTrendTab(first).match(/data-bv-floor-card=/g)).toHaveLength(5)

    controller.updateSettings({ cardBvFloors: { week: false } })
    const week = read()
    expect(week.weeks[0]?.week.count).toBe(6)
    expect(week.weekCopies).not.toEqual(first.weekCopies)
    expect(week.months).toEqual(first.months)
    expect(week.years).toEqual(first.years)

    controller.updateSettings({ cardBvFloors: { month: false } })
    const month = read()
    expect(month.months[0]).toMatchObject({ count: 2, avgTime: 55 })
    expect(month.monthCopies.get('2026-11')).toBe(monthCopyText(month.months[0]!, 'e', []))
    expect(month.monthPreview.text).toBe(month.monthCopies.get('2026-11'))
    expect(month.years).toEqual(first.years)
    expect(month.weeks).toEqual(week.weeks)

    for (const level of ['b', 'i', 'e'] as const) {
      const before = read()
      controller.updateSettings({ cardBvFloors: { [`year-${level}`]: false } })
      const next = read()
      expect(next.years[level][0]?.count).toBe(2)
      expect(next.yearCopies[level].get('2026')).toBe(yearCopyText(next.years[level][0]!, level, []))
      for (const other of ['b', 'i', 'e'] as const) {
        if (other !== level) expect(next.years[other]).toEqual(before.years[other])
      }
    }
    // 开关关闭后仍遵守公共筛选，今日的独立样本与概览 T37 不受趋势开关影响。
    controller.setFilters({ nfOnly: true })
    expect(read().weeks).toEqual([])
    expect(read().months).toEqual([])
    controller.selectTab('overview')
    const overview = tabDataFor(controller.getSnapshot())
    if (overview.kind !== 'overview') throw new Error('Expected overview data')
    expect(overview.today.find((row) => row.level === 'b')?.count).toBe(2)
    expect(overview.lastWeek?.count).toBe(0)
    controller.destroy()
  })

  it('过滤后没有成绩时，今日和趋势卡片仍可取消下限', () => {
    const settings = makeSettings()
    settings.bvFloors = { b: 300, i: 300, e: 300 }
    settings.cardBvFloors.today = true
    const controller = createAnalysisController({
      autoSiteAnchors: false, clock: () => NOW, loadSettings: () => settings, saveSettings: () => {},
    })
    controller.setDataset({ source: 'site', identity: 'empty-card', contentVersion: 1, videos: sampleVideos() })
    const overview = tabDataFor(controller.getSnapshot())
    if (overview.kind !== 'overview') throw new Error('Expected overview data')
    const html = renderOverviewTab(overview)
    expect(html).toContain('今日暂无成绩')
    expect(html).toContain('data-bv-floor-card="today" checked')
    controller.selectTab('trend')
    const trend = tabDataFor(controller.getSnapshot())
    if (trend.kind !== 'trend') throw new Error('Expected trend data')
    expect(trend.months).toEqual([])
    expect(renderTrendTab(trend).match(/data-bv-floor-card="[^"]+" checked/g)).toHaveLength(5)
    controller.destroy()
  })
})
