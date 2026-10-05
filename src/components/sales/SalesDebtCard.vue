<script setup lang="ts">
/**
 * 「地址账本欠款」折叠卡片：关联流水合计 + 这个地址当前的欠款余额 + 未记账时的记账入口。
 * 出库单、退货单都放在左侧栏（单据履历上面）。
 *
 * 收银台选「未付款」的单过账后**不会自动记账**，要用户到这里自己记，所以未记账时默认展开、
 * 按钮是主按钮并带金额；已付款的单不涉及欠款（实收少于应收的差额按优惠 / 抹零处理）。
 * 客户开单时没付钱、晚点才付的，不必到地址账本记一笔欠款：点「已付款（已退款）」补登收款，
 * 走和收银台同一个登记浮层（SalesPayPopover），只改这张单的收款登记。
 *
 * 记账按钮只发 act 事件：出库问「记欠款」（正数）、退货问「冲减欠款」（负数），
 * 两个方向相反的弹窗在页面里，这里不区分。
 */
import { ref } from 'vue'
import Button from 'primevue/button'
import SalesDebtBadge from './SalesDebtBadge.vue'
import SalesPayPopover from './SalesPayPopover.vue'
import { formatMoney } from '../../utils/money'
import type { SalesOrder } from '../../types'

/**
 * ledgerBalance：地址当前欠款余额（元），null = 没取到，不显示
 * canPay：能否补登收款 / 退款。出库单要「开销售出库单」、退货单要「审核采购入库」权限（后端同样拦截）
 */
withDefaults(
  defineProps<{ order: SalesOrder; ledgerBalance?: number | null; methods?: string[]; canPay?: boolean }>(),
  { ledgerBalance: null, methods: () => [], canPay: true },
)
const emit = defineEmits<{ act: []; paid: [payload: { method: string; paidCents: number; paidDate?: string }] }>()

const payPopover = ref<InstanceType<typeof SalesPayPopover> | null>(null)

/** 金额（分）→「¥1,234.00」/「−¥80.00」：负号放在 ¥ 前面，冲减欠款是负数 */
function yuan(cents: number) {
  return `${cents < 0 ? '−' : ''}¥${formatMoney(Math.abs(cents) / 100)}`
}
</script>

<template>
  <details class="sd-conn-card" :open="order.debtState === 'none'">
    <summary>
      <h4><span>收银台</span><SalesDebtBadge :order="order" /></h4>
    </summary>
    <div v-if="order.debtState === 'done' || order.debtState === 'hanging' || order.debtState === 'wrong'" class="sd-conn-row">
      <span class="muted">关联流水合计</span>
      <span class="tnum strong" :class="{ 'is-err-text': order.debtState !== 'done' }">{{ yuan(order.debtCents) }}</span>
    </div>
    <div v-if="ledgerBalance != null" class="sd-conn-row">
      <span class="muted">当前地址欠款</span>
      <span class="tnum strong">{{ yuan(Math.round(ledgerBalance * 100)) }}</span>
    </div>
    <!-- 收银台选了「已付款」= 开单时已收了款，不涉及欠款，不给记账入口；差额按优惠 / 抹零处理 -->
    <div v-if="order.debtState === 'paid'" class="sd-conn-empty">
      <span>
        {{ order.docType === 'RETURN'
          ? `已用${order.paymentMethod}退款 ${yuan(order.paidCents)}。`
          : `已用${order.paymentMethod}收款 ${yuan(order.paidCents)}。` }}
        <template v-if="order.paidCents < order.totalCents">差额 {{ yuan(order.totalCents - order.paidCents) }} 按优惠 / 抹零处理。</template>
      </span>
      <span v-if="order.paidDate" class="sd-conn-sub tnum">
        付款日期 {{ order.paidDate }}<template v-if="order.paidAt"> · {{ order.paidAt.slice(0, 16) }} 由 {{ order.paidByName || '—' }} 登记</template>
      </span>
    </div>
    <div v-else-if="order.debtState === 'none'" class="sd-conn-empty">
      <span>
        {{ order.docType === 'RETURN'
          ? '这张单是「未退款」，还没有冲减这个地址的欠款。可以使用「已退款」修改付款状态，将不会记入地址欠款账本。'
          : '这张单是「未付款」，还没有记入这个地址的欠款。可以使用「已付款」修改付款状态，将不会记入地址欠款账本。' }}
      </span>
      <div class="sd-conn-actions">
        <Button size="small" class="fui-btn-primary" :disabled="order.totalCents <= 0" @click="emit('act')">
          {{ order.docType === 'RETURN' ? `冲减欠款 −${yuan(order.totalCents)}` : `记入欠款账本 +${yuan(order.totalCents)}` }}
        </Button>
        <!-- 客户晚点才付款、不用记欠款：补登收款，不写地址账本 -->
        <Button
          v-if="methods?.length" size="small" severity="secondary" outlined :disabled="order.totalCents <= 0 || !canPay"
          :title="!canPay
            ? (order.docType === 'RETURN' ? '需要「审核采购入库」权限才能登记退款' : '需要「开销售出库单」权限才能登记收款')
            : order.docType === 'RETURN' ? '已经把钱退给客户了，不用冲减欠款' : '客户已经付了钱，不用记欠款'"
          aria-haspopup="dialog"
          @click="payPopover?.show($event, $event.currentTarget as HTMLElement)"
        >
          {{ order.docType === 'RETURN' ? '已退款' : '已付款' }}
        </Button>
      </div>
      <SalesPayPopover
        ref="payPopover" :methods="methods ?? []" :total-cents="order.totalCents" :doc-type="order.docType === 'RETURN' ? 'RETURN' : 'OUT'"
        with-date :title="order.orderNo" :party="[order.customerName, order.address].filter(Boolean).join(' · ')"
        @confirm="emit('paid', $event)"
      />
    </div>
    <div v-else-if="order.debtState === 'hanging'" class="sd-conn-empty is-wrong">原单已红冲，这些流水要到地址账本手工处理</div>
    <div v-else-if="order.debtState === 'wrong'" class="sd-conn-empty is-wrong">退货应记负数，这里记成了正数</div>
    <div v-else-if="order.debtState === 'na'" class="sd-conn-empty">不涉及欠款</div>
  </details>
</template>

<style scoped src="./sales-doc.css"></style>
