import type { PpChartData } from '../ratings'

export const PP_CHART_WIDTH = 360

function formatPp(value: number, ratio: number | null): string {
  const pp = Number.isFinite(value) && value >= 0 ? value.toFixed(3) : '—'
  const multiple = ratio !== null && Number.isFinite(ratio) && ratio >= 0 ? `${ratio.toFixed(2)}×` : '—'
  return `${pp} (${multiple})`
}

/** 标签各占一块图形外的区域，仅在实际文字超宽时压缩，复制图片沿用同一排版。 */
export function fitPpChartLabels(root: ParentNode): void {
  for (const label of root.querySelectorAll<SVGTextElement>('text[data-pp-max-width]')) {
    label.removeAttribute('textLength')
    label.removeAttribute('lengthAdjust')
    const maxWidth = Number(label.dataset.ppMaxWidth)
    if (label.getComputedTextLength() > maxWidth) {
      label.setAttribute('textLength', String(maxWidth))
      label.setAttribute('lengthAdjust', 'spacingAndGlyphs')
    }
  }
}

/** 固定等轴投影；三轴共用同一尺度，只绘制当前模式的一个长方体。 */
export function renderPpChart(data: PpChartData): string {
  const { b, i, e } = data.ratios
  const mode = data.nf ? 'NF' : '全部'
  const valid = b !== null && i !== null && e !== null
  const empty = valid && b === 0 && i === 0 && e === 0
  const project = (x: number, y: number, z: number): string =>
    `${(180 + (x - y) * 50 * Math.sqrt(3)).toFixed(2)},${(128 + (x + y) * 50 - z * 100).toFixed(2)}`
  const anchorMarker = (x: number, y: number, z: number): string => {
    const [cx, cy] = project(x, y, z).split(',')
    return `<circle class="pp-axis-anchor" cx="${cx}" cy="${cy}" r="3.5"/>`
  }
  const reference = 1 / data.scale
  const markers =
    (b !== null ? anchorMarker(0, reference, 0) : '') +
    (i !== null ? anchorMarker(reference, 0, 0) : '') +
    (e !== null ? anchorMarker(0, 0, reference) : '')
  let solid = ''
  if (valid && !empty) {
    const x = i / data.scale
    const y = b / data.scale
    const z = e / data.scale
    solid =
      `<path class="pp-cube-hidden" d="M${project(x, 0, 0)}L${project(0, 0, 0)}L${project(0, y, 0)}M${project(0, 0, 0)}L${project(0, 0, z)}"/>` +
      `<polygon class="pp-cube-face pp-cube-top" points="${project(0, 0, z)} ${project(x, 0, z)} ${project(x, y, z)} ${project(0, y, z)}"/>` +
      `<polygon class="pp-cube-face pp-cube-left" points="${project(0, y, 0)} ${project(x, y, 0)} ${project(x, y, z)} ${project(0, y, z)}"/>` +
      `<polygon class="pp-cube-face pp-cube-right" points="${project(x, 0, 0)} ${project(x, y, 0)} ${project(x, y, z)} ${project(x, 0, z)}"/>`
  }
  // 区域按完整单位立方体的投影边界预留，不随当前边长或锚点位置移动。
  const label = (x: number, y: number, align: 'start' | 'end', maxWidth: number, name: string, value: number, ratio: number | null): string =>
    `<text class="pp-axis-label" x="${x}" y="${y}" text-anchor="${align}">${name}</text>` +
    `<text class="pp-axis-value" x="${x}" y="${y + 22}" text-anchor="${align}" data-pp-max-width="${maxWidth}">${formatPp(value, ratio)}</text>`
  const labels =
    label(348, 194, 'end', 112, 'IPP', data.values.i, i) +
    label(12, 194, 'start', 112, 'BPP', data.values.b, b) +
    label(216, 18, 'start', 132, 'EPP', data.values.e, e)
  const hint = !valid ? '锚点无效，无法绘图' : empty ? `暂无${data.nf ? ' NF ' : ''}成绩` : ''
  return (
    `<figure class="pp-chart" data-pp-mode="${data.nf ? 'nf' : 'all'}">` +
    '<div class="pp-chart-controls"><button type="button" class="copy-button" data-copy-pp aria-label="复制 PPP 图片" aria-live="polite">复制图片</button>' +
    '<label class="check" title="只切换右侧图形，不改变表格和公共筛选">' +
    `<input type="checkbox" data-pp-nf aria-label="PP 立体图显示 NF"${data.nf ? ' checked' : ''}> NF</label></div>` +
    `<svg class="pp-cube" viewBox="0 0 ${PP_CHART_WIDTH} 240" role="img" aria-label="${mode} PP 立体图，BPP ${formatPp(data.values.b, b)}，IPP ${formatPp(data.values.i, i)}，EPP ${formatPp(data.values.e, e)}">` +
    '<desc>左下为 BPP，右下为 IPP，上方为 EPP；标注为实际 PP，全部使用普通锚点，NF 使用 NF 锚点计算基准 PP 并归一化。三轴及全部与 NF 共用线性尺度。</desc>' +
    `<path class="pp-cube-axes" d="M${project(1.12, 0, 0)}L${project(0, 0, 0)}L${project(0, 1.12, 0)}M${project(0, 0, 0)}L${project(0, 0, 1.12)}"/>` +
    solid + markers + labels +
    (hint ? `<text class="pp-chart-empty" x="180" y="110" text-anchor="middle">${hint}</text>` : '') +
    '</svg></figure>'
  )
}
