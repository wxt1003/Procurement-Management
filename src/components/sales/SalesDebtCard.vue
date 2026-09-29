<script setup lang="ts">
/**
 * 「地址账本欠款」折叠卡片：关联流水合计 + 未记账时的补记入口。
 * 出库单放在单据正文的关联区，退货单放在左侧栏（单据履历下面），两处共用。
 *
 * 补记按钮只发 act 事件：出库问「记欠款」（正数）、退货问「冲减欠款」（负数），
 * 两个方向相反的弹窗在页面里，这里不区分。
 */
import Button from 'primevue/button'
import SalesDebtBadge from './SalesDebtBadge.vue'
import { formatMoney } from '../../utils/money'
import type { SalesOrder } from '../../types'

defineProps<{ order: SalesOrder }>()
const emit = defineEmits<{ act: [] }>()

/** 金额（分）→「¥1,234.00」/「−¥80.00」：负号放在 ¥ 前面，冲减欠款是负数 */
function yuan(cents: number) {
  return `${cents < 0 ? '−' : ''}¥${formatMoney(Math.abs(cents) / 100)}`
}
</script>

<template>
  <details class="sd-conn-card">
    <summary>
      <h4><span>地址账本欠款</span><SalesDebtBadge :order="order" /></h4>
    </summary>
    <div v-if="order.debtState === 'done' || order.debtState === 'hanging' || order.debtState === 'wrong'" class="sd-conn-row">
      <span class="muted">关联流水合计</span>
      <span class="tnum strong" :class="{ 'is-err-text': order.debtState !== 'done' }">{{ yuan(order.debtCents) }}</span>
    </div>
    <div v-if="order.debtState === 'none'" class="sd-conn-empty">
      <span>{{ order.docType === 'RETURN' ? '没有冲减欠款。当场退了现金的不用冲减。' : '没有记入欠款。现结的单不用记。' }}</span>
      <Button size="small" severity="secondary" outlined @click="emit('act')">
        {{ order.docType === 'RETURN' ? '冲减欠款' : '记入欠款' }}
      </Button>
    </div>
    <div v-else-if="order.debtState === 'hanging'" class="sd-conn-empty is-wrong">原单已红冲，这些流水要到地址账本手工处理</div>
    <div v-else-if="order.debtState === 'wrong'" class="sd-conn-empty is-wrong">退货应记负数，这里记成了正数</div>
    <div v-else-if="order.debtState === 'na'" class="sd-conn-empty">不涉及欠款</div>
  </details>
</template>

<style scoped src="./sales-doc.css"></style>
