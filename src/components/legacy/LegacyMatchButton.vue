<script setup lang="ts">
/**
 * 出库单 / 退货单上的「老系统 N 张 ↗」：按这张单的收货电话、地址、客户数老系统里的单据，
 * 点一下打开老系统单据浮窗并按这张单匹配好。单据上的客户、电话、地址、明细变了，
 * 张数跟着重算，开着的浮窗也收到新条件（浮窗关了「跟随」就不换）。
 * 本门店没有老系统数据时整个不显示。
 */
import { computed, ref, watch } from 'vue'
import { countLegacyMatches } from '../../services/legacyService'
import { openLegacyWindow, pushLegacyContext, type LegacyWindowContext } from '../../services/legacyWindow'
import { useAppToast } from '../../composables/useAppToast'

const props = defineProps<{
  phone?: string
  addr?: string
  cust?: string
  /** 浮窗和小条上的称呼：收货人，没有就客户名 */
  label?: string
  goodsIds?: number[]
}>()

const appToast = useAppToast()
const count = ref<number | null>(null)

const context = computed<LegacyWindowContext>(() => ({
  phone: props.phone?.trim() ?? '',
  addr: props.addr?.trim() ?? '',
  cust: props.cust?.trim() ?? '',
  label: props.label?.trim() ?? '',
  goodsIds: [...new Set(props.goodsIds ?? [])],
}))
const matchKey = computed(() => [context.value.phone, context.value.addr, context.value.cust].join('|'))

let timer: ReturnType<typeof setTimeout> | null = null
let seq = 0
watch(matchKey, () => {
  if (timer) clearTimeout(timer)
  // 边打电话边算会连发请求，停一下再数
  timer = setTimeout(async () => {
    const current = ++seq
    try {
      const value = await countLegacyMatches(context.value)
      if (current === seq) count.value = value
    } catch {
      if (current === seq) count.value = null
    }
  }, 400)
}, { immediate: true })

// 客户、明细变了：推给开着的浮窗
watch(() => JSON.stringify(context.value), () => {
  if (count.value !== null) pushLegacyContext(context.value)
})

async function open(tab: 'bills' | 'goods' = 'bills', goodsId?: number) {
  try {
    await openLegacyWindow({ ...context.value, tab, goodsId })
  } catch (error) {
    appToast.error('打不开老系统单据', error)
  }
}

defineExpose({ open, available: computed(() => count.value !== null) })
</script>

<template>
  <button
    v-if="count !== null" type="button" class="lmb" :class="{ 'is-none': count === 0 }"
    :title="count ? '打开老系统单据窗口，按这张单的电话 / 地址 / 客户筛好' : '按这张单的电话 / 地址 / 客户，老系统里没有单据；点开可以自己搜'"
    @click="open()"
  >
    <FluentIcon name="history" :size="12" />
    <span v-if="count">老系统 <b>{{ count }}</b> 张</span>
    <span v-else>老系统无记录</span>
    <FluentIcon name="arrow-up-right" :size="12" />
  </button>
</template>

<style scoped>
.lmb {
  display: inline-flex; align-items: center; gap: 4px; height: 22px; padding: 0 8px;
  border: 1px solid var(--fui-brand-border); border-radius: var(--fui-radius-md);
  background: var(--fui-brand-subtle); color: var(--fui-brand);
  font: inherit; font-size: var(--fui-fs-xs); cursor: pointer; white-space: nowrap;
}
.lmb b { font-family: var(--fui-font-number); font-weight: 600; }
.lmb:hover { background: var(--fui-brand-subtle-hover); }
.lmb.is-none { border-color: var(--fui-stroke-2); background: transparent; color: var(--fui-text-3); }
.lmb.is-none:hover { background: var(--fui-neutral-hover); }
</style>
