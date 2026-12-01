import { describe, expect, it } from 'vitest'
import { analyzeGames } from '../src/features/player-stats/analysis'
import type { Video } from '../src/features/player-stats/model'
import { STNB_COEFFICIENT } from '../src/features/player-stats/model'
import {
  WORKBOOK_ANCHORS,
  WORKBOOK_LEVEL_WEIGHTS,
  WORKBOOK_SOFT_WEIGHTS,
  anchorKey,
  ppChartData,
  ppSnapshot,
  ratingSnapshot,
  titleFor,
  top5Average,
} from '../src/features/player-stats/ratings'
import type { LsfAnchors, PpSnapshot } from '../src/features/player-stats/ratings'
import { DEFAULT_ANALYSIS_SETTINGS } from '../src/features/player-stats/analysis-settings'

let nextId = 1

function video(overrides: Partial<Video> = {}): Video {
  const id = overrides.id ?? nextId++
  return {
    id,
    upload_time: '2025-01-01T00:00:00.000Z',
    state: 'c',
    ongoing_tournament: false,
    software: 'e',
    level: 'b',
    mode: '00',
    end_time: '2025-01-01T00:00:00.000Z',
    timems: 1000,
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

describe('top5Average', () => {
  it('时间不足补 999.999 秒，其余补 0', () => {
    expect(top5Average([1, 2], 't')).toBeCloseTo((1 + 2 + 3 * 999.999) / 5)
    expect(top5Average([1, 2], 'b')).toBeCloseTo(0.6)
  })
})

describe('ppSnapshot', () => {
  it('三项独立取 Top5，按平均用时计算 PP', () => {
    const base = analyzeGames([video({ level: 'e', bv: 150 })])[0]!
    const games = [6, 1, 2, 3, 4, 5].map((stnb, index) => ({
      ...base, time: index + 1, bvs: index + 1, stnb, nf: false,
    }))
    const result = ppSnapshot(games, DEFAULT_ANALYSIS_SETTINGS.pppConsts)
    expect(result.levels[2]?.all).toBeCloseTo(4 * 4 / 3)
    expect(result.levels[2]?.nf).toBe(0)
    // 纯函数不排序或改写输入。
    expect(games.map((game) => game.time)).toEqual([1, 2, 3, 4, 5, 6])
  })

  it('全部包含 NF，NF 独立取样，不足五局补位，缺级时 PPP 为零', () => {
    const base = analyzeGames([video({ level: 'e', bv: 150 })])[0]!
    const games = [false, true, false, true, false].map((nf) => ({
      ...base, time: 2, bvs: 10, stnb: 100, nf,
    }))
    const result = ppSnapshot(games, DEFAULT_ANALYSIS_SETTINGS.pppConsts)
    expect(result.levels[2]?.all).toBeCloseTo(500)
    expect(result.levels[2]?.nf).toBeCloseTo((200 / 5) * (20 / 5) / ((4 + 3 * 999.999) / 5))
    expect(result.total).toEqual({ all: 0, nf: 0 })
  })

  it('各级常数与下限生效，几何平均使用未舍入的各级 PP', () => {
    const base = analyzeGames([video()])[0]!
    const games = (['b', 'i', 'e'] as const).flatMap((level) =>
      Array.from({ length: 5 }, () => ({
        ...base, level, bv: 100, time: 2, bvs: 10, stnb: 100, nf: true,
      })),
    )
    const result = ppSnapshot(games, DEFAULT_ANALYSIS_SETTINGS.pppConsts)
    expect(result.levels[0]?.all).toBeCloseTo(500 / 69.690991, 5)
    expect(result.levels[1]?.all).toBeCloseTo(500 / 5.783604, 5)
    expect(result.levels[2]?.all).toBe(500)
    expect(result.total.all).toBeCloseTo(Math.cbrt(
      (500 / DEFAULT_ANALYSIS_SETTINGS.pppConsts.b) * (500 / DEFAULT_ANALYSIS_SETTINGS.pppConsts.i) * 500,
    ), 12)
    const custom = ppSnapshot(games, { b: 2, i: 4, e: 8 })
    expect(custom.levels.map((row) => row.all)).toEqual([250, 125, 62.5])
    expect(custom.total).toEqual({ all: 125, nf: 125 })
    const filtered = ppSnapshot(games, { b: 2, i: 4, e: 8 }, { b: 100, i: 101, e: 100 })
    expect(filtered.levels.map((row) => row.all)).toEqual([250, 0, 62.5])
    expect(filtered.total).toEqual({ all: 0, nf: 0 })
  })
})

describe('PP 立体图归一化', () => {
  it('全部与 NF 分别使用对应锚点，并按两种模式的最大比例共用三轴尺度', () => {
    const anchors: LsfAnchors = {}
    for (const level of ['b', 'i', 'e'] as const) {
      for (const mode of ['std', 'nf'] as const) {
        anchors[anchorKey(mode, level, 't')] = mode === 'nf' ? 4 : 1
        anchors[anchorKey(mode, level, 'b')] = 1
        anchors[anchorKey(mode, level, 's')] = 1
      }
    }
    const constants = { b: 1, i: 1, e: 1 }
    const pp: PpSnapshot = {
      levels: (['b', 'i', 'e'] as const).map((level, index) => ({
        level, all: index + 1, nf: (index + 1) / 2,
      })),
      total: { all: 0, nf: 0 },
    }
    const chart = ppChartData(pp, anchors, constants, false)
    const nf = ppChartData(pp, anchors, constants, true)
    for (const [index, level] of (['b', 'i', 'e'] as const).entries()) {
      expect(chart.ratios[level]).toBe(index + 1)
      expect(nf.ratios[level]).toBe((index + 1) * 2)
      expect(chart.values[level]).toBe(pp.levels[index]!.all)
      expect(nf.values[level]).toBe(pp.levels[index]!.nf)
    }
    expect(chart.scale).toBe(6)
    expect(nf.scale).toBe(chart.scale)
    const changedStd = { ...anchors, 'std:bb': 2 }
    expect(ppChartData(pp, changedStd, constants, false).ratios.b).toBe(0.5)
    expect(ppChartData(pp, changedStd, constants, true)).toEqual(nf)
    const changedNf = { ...anchors, 'nf:bb': 2 }
    expect(ppChartData(pp, changedNf, constants, true).ratios).toEqual({ b: 1, i: 4, e: 6 })
    expect(ppChartData(pp, changedNf, constants, false)).toEqual(chart)
  })

  it('空数据为零长度，缺失、非正或无穷的锚点不生成绘图数值', () => {
    const pp = ppSnapshot([], DEFAULT_ANALYSIS_SETTINGS.pppConsts)
    expect(ppChartData(pp, WORKBOOK_ANCHORS, DEFAULT_ANALYSIS_SETTINGS.pppConsts, false))
      .toEqual({ nf: false, values: { b: 0, i: 0, e: 0 }, ratios: { b: 0, i: 0, e: 0 }, scale: 1 })
    const invalid = ppChartData(pp, {
      'std:bt': 0, 'std:bb': 1, 'std:bs': 1,
      'std:it': 1, 'std:ib': Infinity, 'std:is': 1,
    }, DEFAULT_ANALYSIS_SETTINGS.pppConsts, false)
    expect(invalid.ratios).toEqual({ b: null, i: null, e: null })
    expect(invalid.scale).toBe(1)
    const invalidNf = { ...WORKBOOK_ANCHORS, 'nf:bt': 0, 'nf:ib': Infinity, 'nf:es': -1 }
    expect(ppChartData(pp, invalidNf, DEFAULT_ANALYSIS_SETTINGS.pppConsts, true).ratios)
      .toEqual({ b: null, i: null, e: null })
    expect(ppChartData(pp, invalidNf, DEFAULT_ANALYSIS_SETTINGS.pppConsts, false).ratios)
      .toEqual({ b: 0, i: 0, e: 0 })
  })
})

describe('titleFor', () => {
  it('按等价 et 的区间和软实力插值', () => {
    expect(titleFor(4000, 30).title).toBe('外星人')
    expect(titleFor(3000, 30).title).toBe('小雷帝')
    expect(titleFor(0, 30).title).toBe('新手')
  })
})

describe('ratingSnapshot', () => {
  it('完全没有录像时三级软实力为 0', () => {
    const snapshot = ratingSnapshot([], {})
    expect(snapshot.soft).toBe(0)
    expect(snapshot.nfSoft).toBe(0)
    expect(snapshot.levels.every((level) => level.soft === 0 && level.nfSoft === 0)).toBe(true)
  })

  it('三项都达到锚点时级别软实力为 100，综合为 4000', () => {
    const videos: Video[] = []
    const anchors: LsfAnchors = {}
    for (const level of ['b', 'i', 'e'] as const) {
      const bv = level === 'b' ? 20 : level === 'i' ? 50 : 150
      const bvs = bv / 2
      const stnb = (STNB_COEFFICIENT[level] * bv) / 2 ** 1.7
      anchors[anchorKey('std', level, 't')] = 2
      anchors[anchorKey('std', level, 'b')] = bvs
      anchors[anchorKey('std', level, 's')] = stnb
      for (let index = 0; index < 5; index += 1) {
        videos.push(video({ level, bv, timems: 2000 }))
      }
    }
    const snapshot = ratingSnapshot(analyzeGames(videos), anchors)
    expect(snapshot.soft).toBeCloseTo(4000)
    expect(snapshot.levels.every((level) => Math.abs(level.soft - 100) < 1e-9)).toBe(true)
    expect(snapshot.nfSoft).toBeCloseTo(0)
    expect(snapshot.nfTitle).toBe('新手')
    expect(snapshot.nfProgress).toBe(0)
    expect(snapshot.lsf).toBeCloseTo(4000 * 0.97)
  })

  it('每级 LSF 贡献相加等于综合 LSF，且不随级别权重改变口径', () => {
    const videos: Video[] = []
    const times: Record<'b' | 'i' | 'e', number[]> = {
      b: [9, 11, 13, 15, 17, 19],
      i: [30, 34, 38, 42, 46, 50],
      e: [120, 140, 160, 180, 200, 220],
    }
    for (const level of ['b', 'i', 'e'] as const) {
      const bv = level === 'b' ? 20 : level === 'i' ? 60 : 150
      for (const [index, time] of times[level].entries()) {
        videos.push(
          video({
            level,
            bv,
            timems: time * 1000,
            right: index === 0 ? 0 : 2,
            right_ce: index === 0 ? 0 : 2,
          }),
        )
      }
    }
    const games = analyzeGames(videos)
    const snapshot = ratingSnapshot(games, WORKBOOK_ANCHORS)
    const sum = snapshot.levels.reduce((total, level) => total + level.lsf, 0)
    expect(sum).toBeCloseTo(snapshot.lsf, 9)
    for (const item of snapshot.levels) {
      expect(item.lsf).toBeCloseTo(
        WORKBOOK_LEVEL_WEIGHTS[item.level] * (item.soft * 0.97 + item.nfSoft * 0.03),
        9,
      )
    }
  })

  it('单级定阶按固定 100 尺度换算，改级别权重不影响称号', () => {
    const videos: Video[] = []
    for (const level of ['b', 'i', 'e'] as const) {
      const bv = level === 'b' ? 20 : level === 'i' ? 60 : 150
      for (let index = 0; index < 5; index += 1) {
        videos.push(video({ level, bv, timems: (level === 'e' ? 40 : 10) * 1000 }))
      }
    }
    const games = analyzeGames(videos)
    const base = ratingSnapshot(games, WORKBOOK_ANCHORS)
    const doubled = ratingSnapshot(games, WORKBOOK_ANCHORS, WORKBOOK_SOFT_WEIGHTS, {
      b: 12,
      i: 28,
      e: 40,
    })
    const etAnchor = WORKBOOK_ANCHORS[anchorKey('std', 'e', 't')]
    const nfEtAnchor = WORKBOOK_ANCHORS[anchorKey('nf', 'e', 't')]
    for (let index = 0; index < 3; index += 1) {
      const level = base.levels[index]!
      expect(doubled.levels[index]?.title).toBe(level.title)
      expect(doubled.levels[index]?.lsf).toBeCloseTo(level.lsf * 2, 9)
      expect(level.title).toBe(titleFor(level.soft * 40, etAnchor).title)
      expect(level.progress).toBeCloseTo(titleFor(level.soft * 40, etAnchor).progress, 12)
      expect(level.nfTitle).toBe(titleFor(level.nfSoft * 40, nfEtAnchor).title)
    }
  })
})
