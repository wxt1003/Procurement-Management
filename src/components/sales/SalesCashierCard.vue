<script setup lang="ts">
/**
 * 销售单据侧栏的「收银台」：出库单记客户当场付没付、怎么付的；退货单记当场退没退、怎么退的。
 *
 * 只有两种状态：未付款（退货 = 未退款）/ 已付款（已退款）。点「已付款」弹出收款面板（SalesPayPopover）：
 * 可以多种方式组合，没收齐的差额只能显式记成抹零，必须正好收齐（2026-10-07 用户定）。
 * 卡片上逐笔列出收了什么、抹了多少。
 *
 * 过账后**不再询问、也不自动记 / 冲欠款**：未付款的单到查看页的收银台卡片里再记，
 * 或者晚点收到钱时在那里点「已付款」补登。只是随单记录，不写每日流水。
 */
import { computed, ref, watch } from 'vue'
import SalesPayPopover from './SalesPayPopover.vue'
import { cashierAfterTotalChange, paidSum } from '../../domain/salesPresentation'
import { formatMoney } from '../../utils/money'
import { launchFireworks } from '../../utils/fireworks'
import type { SalesCashierValue } from '../../types'

const props = withDefaults(defineProps<{
  methods: string[]
  /** 本单金额合计（分）；退货单传退款合计，显示时不带负号 */
  totalCents: number
  docType?: 'OUT' | 'RETURN'
  /** 面板摘要里的单据名，如「新建销售出库单」 */
  title?: string
  /** 面板摘要里的客户 · 地址 */
  party?: string
  /** 散客：必须当场收款（不建档就记不了欠款）。仍可停在「未付款」，但会有提示，保存 / 过账会被拦 */
  mustPay?: boolean
}>(), { docType: 'OUT', title: '', party: '', mustPay: false })

/** 收款登记：payments 为空 = 未付款（退货 = 未退款） */
const cashier = defineModel<SalesCashierValue>({ required: true })

const isReturn = computed(() => props.docType === 'RETURN')
const text = computed(() => isReturn.value
  ? { due: '应退', paid: '已退款', unpaid: '未退款', pay: '退款', got: '已退', noAuto: '不会自动冲减欠款' }
  : { due: '应收', paid: '已付款', unpaid: '未付款', pay: '收款', got: '已收', noAuto: '不会自动记账' })

/** 没有明细（合计 0）时先别选：没有金额可收 */
const idle = computed(() => props.totalCents <= 0)
const state = computed(() => idle.value ? 'idle' : cashier.value.payments.length ? 'paid' : 'unpaid')
const noMethods = computed(() => !props.methods.length)

function yuan(cents: number) {
  return `¥${formatMoney(Math.abs(cents) / 100)}`
}

/* ── 合计变了：一笔的跟着合计走，多笔的退回未付款（规则见 cashierAfterTotalChange） ──
 * 合计从 0 起（载入草稿、清空明细）不算「改明细」，别动已存的登记。 */
const resetHint = ref(false)
watch(() => props.totalCents, (next, prev) => {
  if (!(prev > 0) || !(next > 0) || !cashier.value.payments.length) return
  const after = cashierAfterTotalChange(cashier.value, next)
  if (after === cashier.value) return
  resetHint.value = !after.payments.length
  cashier.value = after
})

/* ── 收款面板 ── */
const payPopover = ref<InstanceType<typeof SalesPayPopover> | null>(null)

function openPopover(event: Event) {
  if (idle.value || noMethods.value) return
  payPopover.value?.show(event, event.currentTarget as HTMLElement, cashier.value)
}

const cardRef = ref<HTMLElement | null>(null)

function onPay(payload: SalesCashierValue) {
  const firstTime = !cashier.value.payments.length
  cashier.value = { payments: payload.payments, roundOffCents: payload.roundOffCents }
  resetHint.value = false
  // 从「未付款」确认成「已付款」才庆祝一下（改登记不放），烟花从「已付款」按钮那里升起
  if (firstTime) {
    const rect = cardRef.value?.querySelector('.k-paid')?.getBoundingClientRect()
    launchFireworks(rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : undefined)
  }
}

function markUnpaid() {
  cashier.value = { payments: [], roundOffCents: 0 }
  resetHint.value = false
}
</script>

<template>
  <div ref="cardRef" class="sd-side-card sc-card" :class="`is-${state}`">
    <div class="sc-head"><span class="sd-lbl">收银台</span></div>

    <div class="sc-due">
      <span class="sc-due-lbl">{{ text.due }}</span>
      <span class="sc-amount tnum">{{ idle ? '—' : yuan(props.totalCents) }}</span>
    </div>

    <div class="sc-seg" role="radiogroup" aria-label="收款状态">
      <button
        type="button" role="radio" class="k-unpaid" :class="{ on: state === 'unpaid' }"
        :aria-checked="state === 'unpaid'" :disabled="idle" @click="markUnpaid"
      >
        <FluentIcon name="clock" :size="14" />
        <span>{{ text.unpaid }}</span>
      </button>
      <button
        type="button" role="radio" class="k-paid" :class="{ on: state === 'paid' }"
        :aria-checked="state === 'paid'" aria-haspopup="dialog" :disabled="idle || noMethods"
        @click="openPopover"
      >
        <FluentIcon name="checkmark" :size="14" />
        <span>{{ text.paid }}</span>
      </button>
    </div>

    <div v-if="mustPay && !idle && state === 'unpaid' && !noMethods" class="sc-note is-warn">
      散客单无法记录欠款：请点「{{ text.paid }}」登记{{ text.pay }}。客户要赊账的话，请切到「客户开单」选客户。
    </div>
    <div v-else-if="noMethods && !idle" class="sc-note is-warn">
      还没有配置付款方式，请到「系统设置 › 系统字段管理」添加后再选「{{ text.paid }}」。
    </div>
    <div v-else-if="idle" class="sc-note">录入明细后再选择{{ text.pay }}方式。</div>
    <div v-else-if="state === 'paid'" class="sc-note sc-paid">
      <div v-for="payment in cashier.payments" :key="payment.method" class="sc-line">
        <span class="sc-method">{{ payment.method }}</span>
        <span class="tnum">{{ yuan(payment.amountCents) }}</span>
      </div>
      <div v-if="cashier.roundOffCents > 0" class="sc-line is-round-off">
        <span>抹零</span>
        <span class="tnum">{{ yuan(cashier.roundOffCents) }}</span>
      </div>
      <div class="sc-line is-sum">
        <span>{{ text.got }}</span>
        <span class="tnum">{{ yuan(paidSum(cashier.payments)) }}</span>
      </div>
      <div class="sc-foot">
        <span>{{ cashier.payments.length > 1 ? `组合${text.pay}` : `单一方式` }}{{ cashier.roundOffCents ? ' · 含抹零' : '' }}</span>
        <button type="button" class="sc-link" @click="openPopover">修改</button>
      </div>
    </div>
    <div v-else class="sc-note">
      <template v-if="resetHint">合计变了，原来的组合{{ text.pay }}已作废，请重新登记。<br></template>
      过账后<b>{{ text.noAuto }}</b>。这张单将保持「{{ text.unpaid }}」状态，之后可以到单据页<b>收银台</b>进行管理。
    </div>

    <SalesPayPopover
      ref="payPopover" :methods="props.methods" :total-cents="props.totalCents" :doc-type="props.docType"
      :title="props.title || (isReturn ? '销售退货单' : '销售出库单')" :party="props.party"
      @confirm="onPay"
    />
  </div>
</template>

<style scoped src="./sales-doc.css"></style>
<style scoped>
.sc-card { position: relative; gap: 12px; padding: 12px; border-left-width: 4px; transition: border-color 0.15s; }
.sc-card.is-unpaid { border-left-color: var(--fui-warning-fg); }
.sc-card.is-paid { border-left-color: var(--fui-success-fg); }
.sc-card.is-idle { border-left-color: var(--fui-stroke-2); }

.sc-head { display: flex; align-items: baseline; justify-content: space-between; }
.sc-due { display: flex; align-items: baseline; justify-content: space-between; }
.sc-due-lbl { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.sc-amount {
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-display);
  font-weight: 600;
  color: var(--fui-text-1);
}
.is-idle .sc-amount { color: var(--fui-text-disabled); }

.sc-seg {
  display: grid;
  grid-template-columns: 1fr 1fr;
  overflow: hidden;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
}
.sc-seg button {
  height: 40px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: none;
  background: transparent;
  color: var(--fui-text-2);
  font: inherit;
  font-size: var(--fui-fs-base);
  cursor: pointer;
  transition: background-color 0.12s, color 0.12s;
}
.sc-seg button + button { border-left: 1px solid var(--fui-stroke-1); }
.sc-seg button:hover:not(.on):not(:disabled) { background: var(--fui-neutral-hover); }
.sc-seg button:focus-visible { outline: 2px solid var(--fui-stroke-focus-1); outline-offset: -2px; }
.sc-seg button.on { font-weight: 600; }
.sc-seg button.on.k-unpaid { background: var(--fui-warning-bg); color: var(--fui-warning-fg); }
.sc-seg button.on.k-paid { background: var(--fui-success-bg); color: var(--fui-success-fg); }
.sc-seg button:disabled { color: var(--fui-text-disabled); cursor: not-allowed; }

.sc-note {
  padding: 10px;
  border-radius: var(--fui-radius-md);
  font-size: var(--fui-fs-sm);
  line-height: 1.6;
  color: var(--fui-text-1);
}
.is-unpaid .sc-note { background: var(--fui-warning-bg); border: 1px solid var(--fui-warning-stroke); }
.is-paid .sc-note { background: var(--fui-success-bg); border: 1px solid var(--fui-success-stroke); }
.is-idle .sc-note { background: var(--fui-neutral-bg-2); border: 1px dashed var(--fui-stroke-2); color: var(--fui-text-3); }
.sc-note.is-warn { background: var(--fui-warning-bg); border: 1px solid var(--fui-warning-stroke); }
.sc-note :deep(b) { font-weight: 600; }

/* 已付款：逐笔小票 */
.sc-paid { display: flex; flex-direction: column; gap: 4px; }
.sc-line { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; color: var(--fui-text-2); }
.sc-line .tnum { font-family: var(--fui-font-number); color: var(--fui-text-1); white-space: nowrap; }
.sc-method { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sc-line.is-round-off .tnum { color: var(--fui-warning-fg); }
.sc-line.is-sum {
  margin-top: 4px;
  padding-top: 6px;
  border-top: 1px dashed var(--fui-success-stroke);
  color: var(--fui-text-1);
  font-weight: 600;
}
.sc-line.is-sum .tnum { font-size: var(--fui-fs-lg); font-weight: 600; color: var(--fui-success-fg); }
.sc-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 4px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
}

.sc-link {
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--fui-brand);
  font: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  cursor: pointer;
}
.sc-link:hover { text-decoration: underline; }
</style>
