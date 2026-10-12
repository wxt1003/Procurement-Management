/**
 * ECharts 的公共样式，颜色全部从 --fui-* token 现读（fluent-tokens.css 的 --fui-chart-1..8），
 * 切暗色后重新调用即可。规则（dataviz）：
 * · 系列色按固定顺序取，不循环、不按排名变色；
 * · 一个图只用一根数值轴，不做双纵轴（两种量纲就拆成两张图或上下两格）；
 * · 细线 2px、柱子顶端 4px 圆角，网格线走最淡的描边色；
 * · 两个及以上系列一定有图例，系列少时再加直接标注。
 */
import { ref } from 'vue'
import type { EChartsCoreOption } from 'echarts/core'

/*
 * 切暗色时 <html> 的 class 会变：readChartPalette 读一下这个计数，
 * 调用方用 computed 拼 option 时就会跟着重算，图表自动换色。
 */
const themeTick = ref(0)
let observing = false
function observeTheme() {
  if (observing || typeof document === 'undefined') return
  observing = true
  new MutationObserver(() => { themeTick.value += 1 })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
}

export interface ChartPalette {
  series: string[]
  text1: string
  text2: string
  text3: string
  grid: string
  axis: string
  surface: string
  warn: string
  font: string
}

export function readChartPalette(): ChartPalette {
  observeTheme()
  void themeTick.value
  const style = getComputedStyle(document.documentElement)
  const v = (name: string) => style.getPropertyValue(name).trim()
  return {
    series: [1, 2, 3, 4, 5, 6, 7, 8].map(index => v(`--fui-chart-${index}`)),
    text1: v('--fui-text-1'),
    text2: v('--fui-text-2'),
    text3: v('--fui-text-3'),
    grid: v('--fui-stroke-subtle'),
    axis: v('--fui-stroke-2'),
    surface: v('--fui-neutral-bg-1'),
    warn: v('--fui-warning-fg'),
    font: v('--fui-font-number') || 'sans-serif',
  }
}

export function baseOption(p: ChartPalette): EChartsCoreOption & Record<string, any> {
  return {
    animationDuration: 300,
    textStyle: { fontFamily: p.font, color: p.text2, fontSize: 12 },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'line', lineStyle: { color: p.text3, type: 'dashed' } },
      backgroundColor: p.surface,
      borderColor: p.axis,
      borderWidth: 1,
      padding: [8, 12],
      textStyle: { color: p.text1, fontSize: 12 },
      extraCssText: 'box-shadow: var(--fui-shadow-flyout); border-radius: var(--fui-radius-md);',
    },
    grid: { left: 12, right: 16, top: 24, bottom: 8, containLabel: true },
  }
}

export function categoryAxis(p: ChartPalette, data: string[], extra: Record<string, unknown> = {}) {
  return {
    type: 'category',
    data,
    axisLine: { lineStyle: { color: p.axis } },
    axisTick: { show: false },
    axisLabel: { color: p.text3, fontSize: 11 },
    ...extra,
  }
}

export function valueAxis(p: ChartPalette, formatter?: unknown, extra: Record<string, unknown> = {}) {
  return {
    type: 'value',
    splitLine: { lineStyle: { color: p.grid } },
    axisLabel: { color: p.text3, fontSize: 11, formatter },
    ...extra,
  }
}

export function legend(p: ChartPalette) {
  return { top: 0, right: 0, icon: 'roundRect', itemWidth: 10, itemHeight: 4, textStyle: { color: p.text2, fontSize: 11 } }
}

/** tooltip 里的一行：色块 + 名称 + 值。名称来自数据（编号、规格），要转义 */
export function tipRow(color: string, name: string, value: string) {
  return `<div style="display:flex;align-items:center;gap:8px;line-height:20px"><span style="width:8px;height:8px;border-radius:2px;background:${color}"></span><span style="flex:1">${escapeHtml(name)}</span><b style="font-weight:600">${escapeHtml(value)}</b></div>`
}

export function tipTitle(p: ChartPalette, text: string) {
  return `<div style="margin-bottom:4px;color:${p.text3}">${escapeHtml(text)}</div>`
}

function escapeHtml(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
