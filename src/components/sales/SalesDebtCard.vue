<script setup lang="ts">
/**
 * 「地址账本欠款」折叠卡片：关联流水合计 + 这个地址当前的欠款余额 + 未记账时的记账入口。
 * 出库单、退货单都放在左侧栏（单据履历上面）。
 *
 * 收银台选「未付款」的单过账后**不会自动记账**，要用户到这里自己记，所以未记账时默认展开、
 * 按钮是主按钮并带金额；已付款的单不涉及欠款，默认展开，逐笔列出当时怎么收的（组合支付、抹零、
 * 付款日期、谁在什么时候登记），方便回查。
 * 客户开单时没付钱、晚点才付的，不必到地址账本记一笔欠款：点「已付款（已退款）」补登收款，
 * 走和收银台同一个收款面板（SalesPayPopover），只改这张单的收款登记。
 *
 * 记账按钮只发 act 事件：出库问「记欠款」（正数）、退货问「冲减欠款」（负数），
 * 两个方向相反的弹窗在页面里，这里不区分。
 */
import { computed, ref } from 'vue'
import Button from 'primevue/button'
import SalesDebtBadge from './SalesDebtBadge.vue'
import SalesPayPopover from './SalesPayPopover.vue'
import { formatMoney } from '../../utils/money'
import type { SalesCashierValue, SalesOrder } from '../../types'

/**
 * ledgerBalance：地址当前欠款余额（元），null = 没取到，不显示
 * canPay：能否补登收款 / 退款。出库单要「开销售出库单」、退货单要「审核采购入库」权限（后端同样拦截）
 */
const props = withDefaults(
  defineProps<{ order: SalesOrder; ledgerBalance?: number | null; methods?: string[]; canPay?: boolean }>(),
  { ledgerBalance: null, methods: () => [], canPay: true },
)
const emit = defineEmits<{ act: []; paid: [payload: SalesCashierValue & { paidDate?: string }] }>()

const payPopover = ref<InstanceType<typeof SalesPayPopover> | null>(null)

const isReturn = computed(() => props.order.docType === 'RETURN')
/** 收款明细；老单据（迁移前就是 0 元实收的）可能没有明细，按单头的方式显示一行 */
const payments = computed(() => props.order.payments?.length
  ? props.order.payments
  : props.order.paymentMethod ? [{ method: props.order.paymentMethod, amountCents: props.order.paidCents }] : [])
/** 过账时就登记了的，登记时间和过账时间是同一刻；晚于过账的是补登 */
const paidLater = computed(() => Boolean(props.order.paidAt && props.order.postedAt && props.order.paidAt !== props.order.postedAt))

/** 金额（分）→「¥1,234.00」/「−¥80.00」：负号放在 ¥ 前面，冲减欠款是负数 */
function yuan(cents: number) {
  return `${cents < 0 ? '−' : ''}¥${formatMoney(Math.abs(cents) / 100)}`
}
</script>

<template>
  <details class="sd-conn-card" :open="order.debtState === 'none' || (order.debtState === 'paid' && payments.length > 0)">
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
    <!-- 已付款（已退款）：应付为 0 且无收款明细时直接说明，避免显示「收款明细 · 0 笔」 -->
    <div v-if="order.debtState === 'paid' && !payments.length && order.totalCents <= 0" class="sd-conn-empty">
      应付金额为 ¥0.00，无需收款，不涉及欠款
    </div>
    <!-- 已付款（已退款）：逐笔列出当时怎么收的，供回查；不涉及欠款，不给记账入口 -->
    <div v-else-if="order.debtState === 'paid'" class="dc-receipt">
      <div class="dc-line">
        <span>单据合计</span>
        <span class="tnum">{{ yuan(order.totalCents) }}</span>
      </div>
      <template v-if="order.roundOffCents !== 0">
        <div class="dc-line is-round-off">
          <span>{{ order.roundOffCents > 0 ? '抹零' : '向上抹零' }}</span>
          <span class="tnum">{{ order.roundOffCents > 0 ? '−' : '+' }}{{ yuan(Math.abs(order.roundOffCents)) }}</span>
        </div>
        <div class="dc-line">
          <span>{{ isReturn ? '应退' : '应收' }}</span>
          <span class="tnum">{{ yuan(order.totalCents - order.roundOffCents) }}</span>
        </div>
      </template>
      <div class="dc-caption">{{ isReturn ? '退款' : '收款' }}明细 · {{ payments.length }} 笔</div>
      <div v-for="payment in payments" :key="payment.method" class="dc-line is-payment">
        <span>{{ payment.method }}</span>
        <span class="tnum">{{ yuan(payment.amountCents) }}</span>
      </div>
      <div class="dc-line is-sum">
        <span>{{ isReturn ? '实退' : '实收' }}</span>
        <span class="tnum">{{ yuan(order.paidCents) }}</span>
      </div>
      <div class="dc-meta tnum">
        <span v-if="order.paidDate">付款日期 {{ order.paidDate }}</span>
        <span v-if="order.paidAt">
          <b>{{ order.paidByName || '—' }}</b> {{ paidLater ? '补登' : '过账时登记' }} · {{ order.paidAt.slice(0, 16) }}
        </span>
        <span>已{{ isReturn ? '退款' : '付款' }}的单不记地址账本，不涉及欠款</span>
      </div>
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
          v-if="methods?.length" size="small" severity="success" outlined class="dc-pay-btn"
          :disabled="order.totalCents <= 0 || !canPay"
          :title="!canPay
            ? (order.docType === 'RETURN' ? '需要「审核采购入库」权限才能登记退款' : '需要「开销售出库单」权限才能登记收款')
            : order.docType === 'RETURN' ? '已经把钱退给客户了，不用冲减欠款' : '客户已经付了钱，不用记欠款'"
          aria-haspopup="dialog"
          @click="payPopover?.show($event, $event.currentTarget as HTMLElement)"
        >
          <FluentIcon name="checkmark" :size="14" />
          <span>{{ order.docType === 'RETURN' ? '登记退款' : '登记付款' }}</span>
        </Button>
      </div>
      <SalesPayPopover
        ref="payPopover" :methods="methods ?? []" :total-cents="order.totalCents" :doc-type="order.docType === 'RETURN' ? 'RETURN' : 'OUT'"
        with-date :title="order.orderNo" :party="[order.customerName, order.address].filter(Boolean).join(' · ')"
        @confirm="emit('paid', $event)"
      />
    </div>
    <div v-else-if="order.debtState === 'hanging'" class="sd-conn-empty is-wrong">原单已红冲，这些流水要到地址账本手工处理</div>
    <div v-else-if="order.debtState === 'wrong'" class="sd-conn-empty is-wrong">
      {{ order.docType === 'RETURN' ? '退货应记负数，这里记成了正数' : '账本欠款金额与销售单金额不一致，请到地址账本核对更正' }}
    </div>
    <div v-else-if="order.debtState === 'na'" class="sd-conn-empty">不涉及欠款</div>
  </details>
</template>

<style scoped src="./sales-doc.css"></style>
<style scoped>
.dc-receipt { display: flex; flex-direction: column; gap: 4px; font-size: var(--fui-fs-sm); }
.dc-line { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; color: var(--fui-text-2); }
.dc-line .tnum { font-family: var(--fui-font-number); color: var(--fui-text-1); white-space: nowrap; }
.dc-line.is-round-off .tnum { color: var(--fui-warning-fg); }
.dc-line.is-payment { padding-left: 8px; }
.dc-line.is-sum {
  margin-top: 4px;
  padding-top: 6px;
  border-top: 1px dashed var(--fui-stroke-2);
  color: var(--fui-text-1);
  font-weight: 600;
}
.dc-line.is-sum .tnum { font-size: var(--fui-fs-md); font-weight: 600; color: var(--fui-success-fg); }
.dc-caption {
  margin-top: 4px;
  padding-top: 6px;
  border-top: 1px dashed var(--fui-stroke-2);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
}
.dc-meta {
  margin-top: 6px;
  padding-top: 8px;
  border-top: 1px solid var(--fui-stroke-subtle);
  display: flex;
  flex-direction: column;
  gap: 2px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  line-height: 1.6;
}
.dc-meta b { color: var(--fui-text-2); font-weight: 500; }

/* 「已付款 / 已退款」补登按钮：用浅绿语义底 + 绿边 + 正绿字和勾选图标，与禁用态和主按钮清晰区分 */
.sd-conn-actions :deep(.p-button.dc-pay-btn) {
  gap: 6px;
  background: var(--fui-success-bg);
  border-color: color-mix(in srgb, var(--fui-success-fg) 30%, var(--fui-success-stroke));
  color: var(--fui-success-fg);
}
.sd-conn-actions :deep(.p-button.dc-pay-btn:not(:disabled):hover) {
  background: color-mix(in srgb, var(--fui-success-fg) 14%, var(--fui-success-bg));
  border-color: var(--fui-success-fg);
  color: var(--fui-success-fg);
}
.sd-conn-actions :deep(.p-button.dc-pay-btn:not(:disabled):active) {
  background: color-mix(in srgb, var(--fui-success-fg) 22%, var(--fui-success-bg));
  border-color: var(--fui-success-fg);
  color: var(--fui-success-fg);
}
.sd-conn-actions :deep(.p-button.dc-pay-btn:focus-visible) {
  outline-color: var(--fui-success-fg);
}
.sd-conn-actions :deep(.p-button.dc-pay-btn:disabled) {
  background: var(--fui-neutral-bg-2);
  border-color: var(--fui-stroke-2);
  color: var(--fui-text-disabled);
  cursor: not-allowed;
}
</style>
