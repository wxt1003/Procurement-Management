<script setup lang="ts">
/**
 * 销售单据侧栏的「收银台」：出库单记客户当场付没付、付了多少、用什么付；退货单记当场退没退、退了多少。
 *
 * 只有两种状态：未付款（退货 = 未退款）/ 已付款（已退款）。点「已付款」弹出登记浮层（SalesPayPopover）——
 * 照进货记录的「登记付款」：本次实收金额 + 付款方式 + 确认。
 *
 * **实收少于应收的差额算优惠 / 抹零**，不记欠款；客户真的还欠着，就选「未付款」整单走欠款。
 *
 * 过账后**不再询问、也不自动记 / 冲欠款**：未付款的单到查看页的「地址账本欠款」卡片里再记，
 * 或者晚点收到钱时在那里点「已付款」补登。只是随单记一笔，不写每日流水。
 */
import { computed, ref, watch } from 'vue'
import SalesPayPopover from './SalesPayPopover.vue'
import { payDiff } from '../../domain/salesPresentation'
import { formatMoney } from '../../utils/money'
import { launchFireworks } from '../../utils/fireworks'

const props = withDefaults(defineProps<{
  methods: string[]
  /** 本单金额合计（分）；退货单传退款合计，显示时不带负号 */
  totalCents: number
  docType?: 'OUT' | 'RETURN'
  /** 浮层摘要里的单据名，如「新建销售出库单」 */
  title?: string
  /** 浮层摘要里的客户 · 地址 */
  party?: string
  /** 散客：必须当场收款（不建档就记不了欠款）。仍可停在「未付款」，但会有提示，保存 / 过账会被拦 */
  mustPay?: boolean
}>(), { docType: 'OUT', title: '', party: '', mustPay: false })

/** 付款方式名，空串 = 未付款（退货 = 未退款） */
const method = defineModel<string>('method', { required: true })
/** 实收 / 实退金额（分，正数）。未付款时是 0 */
const paidCents = defineModel<number>('paidCents', { required: true })

const isReturn = computed(() => props.docType === 'RETURN')
const text = computed(() => isReturn.value
  ? {
      due: '应退', paid: '已退款', unpaid: '未退款', pay: '退款', paidWord: '已退', verbDebt: '冲减',
      noAuto: '不会自动冲减欠款', keep: '未退款',
    }
  : {
      due: '应收', paid: '已付款', unpaid: '未付款', pay: '收款', paidWord: '已收', verbDebt: '记入',
      noAuto: '不会自动记账', keep: '未付款',
    })

/** 没有明细（合计 0）时先别选：没有金额可收 */
const idle = computed(() => props.totalCents <= 0)
const state = computed(() => idle.value ? 'idle' : method.value ? 'paid' : 'unpaid')
const noMethods = computed(() => !props.methods.length)

function yuanCents(value: number) {
  return `¥${formatMoney(Math.abs(value) / 100)}`
}

/* ── 合计变了：原来「整单结清」的，实收跟着变 ──
 * 否则录完付款再改明细，会凭空出现一笔「差额」，变成不是用户本意的抹零。
 * 后端改单时同样处理，这里只是让界面立刻显示一致。
 * 合计从 0 起（载入草稿、清空明细）不算「改明细」，别把已存的实收 0（整单抹零）顶成合计。 */
watch(() => props.totalCents, (next, prev) => {
  if (method.value && prev > 0 && next > 0 && paidCents.value === prev) paidCents.value = next
})

/* ── 登记浮层 ── */
const payPopover = ref<InstanceType<typeof SalesPayPopover> | null>(null)

function openPopover(event: Event) {
  if (idle.value || noMethods.value) return
  payPopover.value?.show(event, event.currentTarget as HTMLElement, { method: method.value, paidCents: paidCents.value })
}

const cardRef = ref<HTMLElement | null>(null)

function onPay(payload: { method: string; paidCents: number }) {
  const firstTime = !method.value
  method.value = payload.method
  paidCents.value = payload.paidCents
  // 从「未付款」确认成「已付款」才庆祝一下（改付款方式 / 金额不放），烟花从「已付款」按钮那里升起
  if (firstTime && payload.method) {
    const rect = cardRef.value?.querySelector('.k-paid')?.getBoundingClientRect()
    launchFireworks(rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : undefined)
  }
}

function markUnpaid() {
  method.value = ''
  paidCents.value = 0
}

const paidDiff = computed(() => payDiff(paidCents.value, props.totalCents))
</script>

<template>
  <div ref="cardRef" class="sd-side-card sc-card" :class="`is-${state}`">
    <div class="sc-head"><span class="sd-lbl">收银台</span></div>

    <div class="sc-due">
      <span class="sc-due-lbl">{{ text.due }}</span>
      <span class="sc-amount tnum">{{ idle ? '—' : yuanCents(props.totalCents) }}</span>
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

    <div v-if="mustPay && !idle && !method && !noMethods" class="sc-note is-warn">
      散客单无法记录欠款：请点「{{ text.paid }}」选择付款方式并确认实收金额。客户要赊账的话，请切到「客户开单」选客户。
    </div>
    <div v-else-if="noMethods && !idle" class="sc-note is-warn">
      还没有配置付款方式，请到「系统设置 › 系统字段管理」添加后再选「{{ text.paid }}」。
    </div>
    <div v-else-if="idle" class="sc-note">录入明细后再选择{{ text.pay }}方式。</div>
    <div v-else-if="state === 'paid'" class="sc-note sc-paid">
      <div class="r1">
        <span class="k">{{ text.paidWord }}</span>
        <span class="v tnum">{{ yuanCents(paidCents) }}</span>
      </div>
      <div class="r2">
        <span>{{ method }}</span>
        <button type="button" class="sc-link" @click="openPopover">修改</button>
      </div>
      <div v-if="paidDiff.overCents" class="r3 is-warn">多{{ isReturn ? '退' : '收' }} {{ yuanCents(paidDiff.overCents) }}，按实际金额记录</div>
      <div v-else-if="paidDiff.shortCents" class="r3">
        {{ text.due }} {{ yuanCents(props.totalCents) }}，差额 {{ yuanCents(paidDiff.shortCents) }} 按<b>优惠 / 抹零</b>处理，不涉及欠款
      </div>
      <div v-else class="r3">单据已结清，无需登记欠款</div>
    </div>
    <div v-else class="sc-note">
      过账后<b>{{ text.noAuto }}</b>。这张单将保持「{{ text.keep }}」状态，之后可以到单据页<b>收银台</b>进行管理。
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
.sc-card { position: relative; gap: 12px; padding: 14px; border-left-width: 4px; transition: border-color 0.15s; }
.sc-card.is-unpaid { border-left-color: var(--fui-warning-fg); }
.sc-card.is-paid { border-left-color: var(--fui-success-fg); }
.sc-card.is-idle { border-left-color: var(--fui-stroke-2); }

.sc-head { display: flex; align-items: baseline; justify-content: space-between; }
.sc-due { display: flex; align-items: baseline; justify-content: space-between; }
.sc-due-lbl { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.sc-amount {
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-display);
  font-weight: 700;
  letter-spacing: -0.3px;
  color: var(--fui-text-1);
}
.is-idle .sc-amount { color: var(--fui-text-disabled); }

.sc-seg {
  display: grid;
  grid-template-columns: 1fr 1fr;
  overflow: hidden;
  border: 1px solid var(--fui-stroke-1);
  border-radius: 8px;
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
.sc-seg button.on { font-weight: 700; }
.sc-seg button.on.k-unpaid { background: var(--fui-warning-bg); color: var(--fui-warning-fg); }
.sc-seg button.on.k-paid { background: var(--fui-success-bg); color: var(--fui-success-fg); }
.sc-seg button:disabled { color: var(--fui-text-disabled); cursor: not-allowed; }

.sc-note {
  padding: 9px 10px;
  border-radius: 6px;
  font-size: var(--fui-fs-sm);
  line-height: 1.6;
  color: var(--fui-text-1);
}
.is-unpaid .sc-note { background: var(--fui-warning-bg); border: 1px solid var(--fui-warning-stroke); }
.is-paid .sc-note { background: var(--fui-success-bg); border: 1px solid var(--fui-success-stroke); }
.is-idle .sc-note { background: var(--fui-neutral-bg-2); border: 1px dashed var(--fui-stroke-2); color: var(--fui-text-3); }
.sc-note.is-warn { background: var(--fui-warning-bg); border: 1px solid var(--fui-warning-stroke); }
.sc-note :deep(b) { font-weight: 700; }

.sc-paid .r1 { display: flex; align-items: baseline; justify-content: space-between; }
.sc-paid .r1 .k { font-size: var(--fui-fs-sm); color: var(--fui-text-2); }
.sc-paid .r1 .v {
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-lg);
  font-weight: 700;
  color: var(--fui-success-fg);
}
.sc-paid .r2 { display: flex; align-items: center; justify-content: space-between; margin-top: 2px; color: var(--fui-text-2); }
.sc-paid .r3 {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px dashed var(--fui-success-stroke);
  font-size: var(--fui-fs-sm);
  line-height: 1.6;
}
.sc-paid .r3.is-warn { color: var(--fui-warning-fg); border-top-color: var(--fui-warning-stroke); }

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
