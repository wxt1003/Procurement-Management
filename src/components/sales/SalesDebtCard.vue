<script setup lang="ts">
/**
 * 「地址账本欠款」折叠卡片：关联流水合计 + 这个地址当前的欠款余额 + 未记账时的补记入口。
 * 出库单、退货单都放在左侧栏（单据履历上面）。
 *
 * 补记按钮只发 act 事件：出库问「记欠款」（正数）、退货问「冲减欠款」（负数），
 * 两个方向相反的弹窗在页面里，这里不区分。
 */
import Button from 'primevue/button'
import SalesDebtBadge from './SalesDebtBadge.vue'
import { formatMoney } from '../../utils/money'
import type { SalesOrder } from '../../types'

/** ledgerBalance：地址当前欠款余额（元），null = 没取到，不显示 */
defineProps<{ order: SalesOrder; ledgerBalance?: number | null }>()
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
    <div v-if="ledgerBalance != null" class="sd-conn-row">
      <span class="muted">当前地址欠款</span>
      <span class="tnum strong">{{ yuan(Math.round(ledgerBalance * 100)) }}</span>
    </div>
    <!-- 收银台选了付款方式 = 开单时已整单结清，没有欠款可记，不给补记入口 -->
    <div v-if="order.debtState === 'paid'" class="sd-conn-empty">
      {{ order.docType === 'RETURN'
        ? `开单时已用${order.paymentMethod}退款，不用冲减欠款。`
        : `开单时已用${order.paymentMethod}付清，不用记欠款。` }}
    </div>
    <div v-else-if="order.debtState === 'none'" class="sd-conn-empty">
      <span>
        {{ order.docType === 'RETURN'
          ? '该单据还没有记入欠款账本，如果已退款则不用记。'
          : '该单据还没有记入欠款账本，如果已付清则不用记。' }}
      </span>
      <Button size="small" severity="secondary" outlined @click="emit('act')">记入欠款账本</Button>
    </div>
    <div v-else-if="order.debtState === 'hanging'" class="sd-conn-empty is-wrong">原单已红冲，这些流水要到地址账本手工处理</div>
    <div v-else-if="order.debtState === 'wrong'" class="sd-conn-empty is-wrong">退货应记负数，这里记成了正数</div>
    <div v-else-if="order.debtState === 'na'" class="sd-conn-empty">不涉及欠款</div>
  </details>
</template>

<style scoped src="./sales-doc.css"></style>
