import { PP_CHART_WIDTH as WIDTH, fitPpChartLabels } from './pp-chart'

const SVG_NS = 'http://www.w3.org/2000/svg'
const HEIGHT = 320

/** 在第一次异步等待前固定图形、主题、标题和 PPP。 */
async function chartPng(source: SVGSVGElement, ppp: number, nf: boolean): Promise<Blob> {
  fitPpChartLabels(source)
  const svg = source.cloneNode(true)
  if (!(svg instanceof SVGSVGElement)) throw new Error('无法读取 PP 图形')
  const originals = [source, ...source.querySelectorAll<SVGElement>('*')]
  const copies = [svg, ...svg.querySelectorAll<SVGElement>('*')]
  for (const [index, original] of originals.entries()) {
    const copy = copies[index]
    if (!copy) throw new Error('无法读取 PP 图形')
    const style = getComputedStyle(original)
    for (const property of [
      'fill', 'stroke', 'stroke-width', 'fill-opacity', 'stroke-opacity',
      'stroke-dasharray', 'opacity', 'font-family', 'font-size', 'font-weight', 'text-anchor',
    ]) {
      copy.style.setProperty(property, style.getPropertyValue(property))
    }
  }
  const theme = getComputedStyle(source)
  const foreground = theme.getPropertyValue('--fg').trim()
  svg.setAttribute('xmlns', SVG_NS)
  svg.setAttribute('width', String(WIDTH * 2))
  svg.setAttribute('height', String(HEIGHT * 2))
  svg.setAttribute('viewBox', `0 0 ${WIDTH} ${HEIGHT}`)
  const graph = document.createElementNS(SVG_NS, 'g')
  graph.setAttribute('transform', 'translate(0 44)')
  graph.append(...svg.childNodes)
  const background = document.createElementNS(SVG_NS, 'rect')
  background.setAttribute('width', String(WIDTH))
  background.setAttribute('height', String(HEIGHT))
  background.setAttribute('fill', theme.getPropertyValue('--bg').trim())
  const text = (value: string, y: number, size: number): SVGTextElement => {
    const node = document.createElementNS(SVG_NS, 'text')
    node.setAttribute('x', String(WIDTH / 2))
    node.setAttribute('y', String(y))
    node.setAttribute('text-anchor', 'middle')
    node.setAttribute('font-size', String(size))
    node.setAttribute('font-family', theme.fontFamily)
    node.setAttribute('fill', foreground)
    node.textContent = value
    return node
  }
  const title = text(nf ? 'PPP（NF）' : 'PPP', 28, 20)
  title.setAttribute('font-weight', '600')
  svg.append(background, graph, title, text(`PPP ${ppp.toFixed(3)}`, 302, 16))
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }))
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = WIDTH * 2
    canvas.height = HEIGHT * 2
    const context = canvas.getContext('2d')
    if (!context) throw new Error('无法生成 PP 图片')
    context.drawImage(image, 0, 0)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('无法生成 PP 图片')), 'image/png')
    })
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function copyPpChartImage(source: SVGSVGElement, ppp: number, nf: boolean): Promise<void> {
  if (!navigator.clipboard?.write || typeof ClipboardItem !== 'function') {
    throw new Error('当前环境不支持复制图片')
  }
  const png = chartPng(source, ppp, nf)
  try {
    // 将 PNG Promise 直接交给 ClipboardItem，写入在本次点击中立即发起。
    await Promise.all([png, navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])])
  } catch (error) {
    // 剪贴板拒绝后立即恢复重试；生成任务自行清理，并接住其后续错误。
    void png.catch(() => {})
    throw error
  }
}
