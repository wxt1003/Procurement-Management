<script setup lang="ts">
/**
 * ECharts 的薄封装：按需引入（只注册看板用到的图表和组件），SVG 渲染。
 * option 由调用方按 chartTheme.ts 拼好传进来（computed），尺寸变化时自动 resize；
 * 切暗色时 chartTheme 的 readChartPalette 会让调用方的 computed 重算，这里跟着 setOption。
 */
import { onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { init, use, type ECharts, type EChartsCoreOption } from 'echarts/core'
import { BarChart, LineChart } from 'echarts/charts'
import { GridComponent, LegendComponent, MarkLineComponent, TooltipComponent } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'

use([BarChart, LineChart, GridComponent, LegendComponent, MarkLineComponent, TooltipComponent, SVGRenderer])

const props = defineProps<{
  option: EChartsCoreOption
  height?: number
  /** 给读屏的说明；图表本身对读屏不可见 */
  label: string
}>()

const el = ref<HTMLElement | null>(null)
const chart = shallowRef<ECharts | null>(null)
let resizeObserver: ResizeObserver | null = null

function render() {
  chart.value?.setOption(props.option, true)
}

onMounted(() => {
  if (!el.value) return
  chart.value = init(el.value, null, { renderer: 'svg' })
  render()
  resizeObserver = new ResizeObserver(() => chart.value?.resize())
  resizeObserver.observe(el.value)
})

watch(() => props.option, render)

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  chart.value?.dispose()
})
</script>

<template>
  <div ref="el" class="echart" role="img" :aria-label="label" :style="{ height: `${height ?? 260}px` }" />
</template>

<style scoped>
.echart { width: 100%; }
</style>
