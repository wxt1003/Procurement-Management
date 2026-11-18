<script setup lang="ts">
/**
 * 出库单 / 退货单上的「相关单据 N 张」：查询本系统和老系统，默认按当前地址、全部日期。
 * 点一下打开对照浮窗。单据上的客户、电话、地址、明细变了，
 * 张数跟着重算，开着的浮窗也收到新条件（浮窗关了「跟随」就不换）。
 * 没有历史库也可查询本系统；available 只控制明细行上的「老价」。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { listRelatedBills } from '../../services/relatedBillsService'
import { openLegacyWindow, pushLegacyContext, type LegacyWindowContext } from '../../services/legacyWindow'
import { useAppToast } from '../../composables/useAppToast'

const props = defineProps<{
  phone?: string
  addr?: string
  cust?: string
  /** 浮窗和小条上的称呼：收货人，没有就客户名 */
  label?: string
  goodsIds?: number[]
  customerId?: number
  ledgerId?: number
  warehouseId?: number
  excludeOrderId?: number
  isWalkIn?: boolean
}>()

const appToast = useAppToast()
const count = ref<number | null>(null)
const counts = ref({ current: 0, legacy: 0 })
const legacyAvailable = ref(false)

const context = computed<LegacyWindowContext>(() => ({
  customerId: props.customerId, ledgerId: props.ledgerId, warehouseId: props.warehouseId,
  excludeOrderId: props.excludeOrderId, isWalkIn: props.isWalkIn,
  phone: props.phone?.trim() ?? '',
  addr: props.addr?.trim() ?? '',
  cust: props.cust?.trim() ?? '',
  label: props.label?.trim() ?? '',
  goodsIds: [...new Set(props.goodsIds ?? [])],
}))
const matchKey = computed(() => JSON.stringify({ ...context.value, goodsIds: undefined, label: undefined }))

let timer: ReturnType<typeof setTimeout> | null = null
let seq = 0
watch(matchKey, () => {
  if (timer) clearTimeout(timer)
  const current = ++seq
  count.value = null
  // 边打电话边算会连发请求，停一下再数
  timer = setTimeout(async () => {
    try {
      const value = await listRelatedBills({ ...context.value, source: 'all', scope: 'address', page: 1, pageSize: 1 })
      if (current === seq) {
        count.value = value.total
        counts.value = value.sourceCounts
        legacyAvailable.value = value.legacyAvailable
      }
    } catch {
      if (current === seq) count.value = null
    }
  }, 400)
}, { immediate: true })

// 客户、明细变了：推给开着的浮窗
watch(() => JSON.stringify(context.value), () => {
  pushLegacyContext(context.value)
})
onBeforeUnmount(() => { if (timer) clearTimeout(timer); ++seq })

async function open(tab: 'bills' | 'goods' = 'bills', goodsId?: number) {
  try {
    await openLegacyWindow({ ...context.value, tab, goodsId })
  } catch (error) {
    appToast.error('打不开相关单据', error)
  }
}

defineExpose({ open, available: computed(() => legacyAvailable.value) })
</script>

<template>
  <span class="lmb-entry">
  <button
    type="button" class="lmb" :class="{ 'is-none': count === 0 }"
    title="查看当前地址相关的本系统和老系统单据，默认查询全部日期"
    @click="open()"
  >
    <FluentIcon name="history" :size="12" />
    <span>相关单据<template v-if="count !== null"> <b>{{ count }}</b> 张</template></span>
    <FluentIcon name="arrow-up-right" :size="12" />
  </button>
  <span v-if="count !== null" class="lmb-counts">本系统 {{ counts.current }} · 老系统 {{ counts.legacy }}</span>
  </span>
</template>

<style scoped>
.lmb-entry { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.lmb-counts { font-size: var(--fui-fs-xs); color: var(--fui-text-3); white-space: nowrap; }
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
