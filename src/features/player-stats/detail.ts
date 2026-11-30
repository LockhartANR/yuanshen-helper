import type { VideoDetail } from './model'

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** 接口和站点缓存只保留统计实际使用的字段。 */
export function parseVideoDetail(value: unknown): VideoDetail | null {
  if (!isObject(value) || typeof value.id !== 'number' || !Number.isSafeInteger(value.id) || value.id <= 0 ||
    typeof value.timems !== 'number' || !Number.isFinite(value.timems)) return null
  const nullableNumber = (input: unknown): number | null =>
    typeof input === 'number' && Number.isFinite(input) ? input : null
  return {
    id: value.id,
    software: typeof value.software === 'string' ? value.software : '',
    level: typeof value.level === 'string' ? value.level : '',
    mode: typeof value.mode === 'string' ? value.mode : '',
    end_time: typeof value.end_time === 'string' ? value.end_time : null,
    timems: value.timems,
    bv: nullableNumber(value.bv),
    left: nullableNumber(value.left),
    right: nullableNumber(value.right),
    double: nullableNumber(value.double),
    left_ce: nullableNumber(value.left_ce),
    right_ce: nullableNumber(value.right_ce),
    double_ce: nullableNumber(value.double_ce),
    path: nullableNumber(value.path),
    op: nullableNumber(value.op),
    isl: nullableNumber(value.isl),
  }
}

export function hasCoreFields(detail: VideoDetail | null): detail is VideoDetail {
  return detail !== null && Number.isFinite(detail.timems) && detail.timems > 0 &&
    detail.bv !== null && Number.isFinite(detail.bv) && detail.bv > 0
}

export function isCompleteDetail(detail: VideoDetail | null): boolean {
  return hasCoreFields(detail) &&
    detail.path !== null && Number.isFinite(detail.path) &&
    detail.op !== null && Number.isFinite(detail.op) &&
    detail.isl !== null && Number.isFinite(detail.isl)
}

/** 缓存比接口更保守：缺字段或格式变化时交回接口补齐。 */
export function parseCachedVideoDetail(value: unknown): VideoDetail | null {
  if (!isObject(value) || !['software', 'level', 'mode'].every((key) => typeof value[key] === 'string') ||
    !(value.end_time === null || typeof value.end_time === 'string')) return null
  for (const key of ['bv', 'left', 'right', 'double', 'left_ce', 'right_ce', 'double_ce', 'path', 'op', 'isl']) {
    const field = value[key]
    if (field !== null && !(typeof field === 'number' && Number.isFinite(field))) return null
  }
  const detail = parseVideoDetail(value)
  return isCompleteDetail(detail) ? detail : null
}
