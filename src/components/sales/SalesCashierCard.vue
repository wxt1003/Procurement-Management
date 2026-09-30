<script setup lang="ts">
/**
 * 销售单据侧栏的「收银台」：出库单记客户当场付没付、用什么付；退货单记当场退没退款、用什么退。
 *
 * 付款方式取系统设置里的「付款方式」，顺序也跟那里一致。选了某个方式 = 已结清（整单），
 * 过账后不再问要不要记 / 冲减欠款；「未付款 / 未退款」= 走欠款，过账后照常问。
 * 只是随单记一笔，不写每日流水。再点一次已选中的方式也会回到未付 / 未退。
 */
import { computed } from 'vue'
import { paymentMethodIcon } from '../../domain/accountPresentation'
import { formatMoney } from '../../utils/money'

const props = withDefaults(defineProps<{
  methods: string[]
  /** 本单金额合计（分）；退货单传退款合计，显示时不带负号 */
  totalCents: number
  docType?: 'OUT' | 'RETURN'
}>(), { docType: 'OUT' })
const model = defineModel<string>({ required: true })

/** 出库和退货只差在说法上：收 ↔ 退，记欠款 ↔ 冲减欠款 */
const text = computed(() => props.docType === 'RETURN'
  ? {
      due: '应退', paid: '已退款', unpaid: '未退款',
      pickTitle: (m: string) => `已用${m}退给客户`,
      paidHint: (m: string) => `已用${m}退款，过账后不再询问冲减欠款。`,
      unpaidHint: '没有当场退钱：过账后会询问是否冲减这个地址的欠款。',
    }
  : {
      due: '应收', paid: '已付款', unpaid: '未付款',
      pickTitle: (m: string) => `客户已用${m}付清`,
      paidHint: (m: string) => `已用${m}付清，过账后不再询问记欠款。`,
      unpaidHint: '赊销：过账后会询问是否记入这个地址的欠款。',
    })

function pick(method: string) {
  model.value = model.value === method ? '' : method
}

function yuan(cents: number) {
  return `${cents < 0 ? '−' : ''}¥${formatMoney(Math.abs(cents) / 100)}`
}
</script>

<template>
  <div class="sd-side-card sc-card">
    <div class="sc-head">
      <span class="sd-lbl">收银台</span>
      <span class="sc-state" :class="model ? 'is-paid' : 'is-unpaid'">{{ model ? text.paid : text.unpaid }}</span>
    </div>

    <div class="sc-due">
      <span class="muted">{{ text.due }}</span>
      <span class="sc-amount tnum">{{ yuan(props.totalCents) }}</span>
    </div>

    <div class="sc-methods" role="radiogroup" aria-label="付款方式">
      <button
        type="button" role="radio" class="sc-method" :class="{ 'is-on': !model }" :aria-checked="!model"
        @click="model = ''"
      >
        <FluentIcon name="clock" :size="14" />
        <span>{{ text.unpaid }}</span>
      </button>
      <button
        v-for="method in props.methods" :key="method"
        type="button" role="radio" class="sc-method" :class="{ 'is-on': model === method }" :aria-checked="model === method"
        :title="model === method ? `再点一次取消，改回${text.unpaid}` : text.pickTitle(method)"
        @click="pick(method)"
      >
        <FluentIcon :name="paymentMethodIcon(method)" :size="14" />
        <span>{{ method }}</span>
      </button>
    </div>
    <span v-if="!props.methods.length" class="sd-desc">还没有配置付款方式，请到「系统设置 › 系统字段管理」添加。</span>

    <span class="sd-desc">{{ model ? text.paidHint(model) : text.unpaidHint }}</span>
  </div>
</template>

<style scoped src="./sales-doc.css"></style>
<style scoped>
.sc-card { gap: 10px; }
.sc-head { display: flex; align-items: center; justify-content: space-between; }
.sc-state {
  padding: 1px 8px;
  border-radius: var(--fui-radius-full);
  font-size: 11px;
  font-weight: 600;
}
.sc-state.is-paid { background: var(--fui-success-bg); color: var(--fui-success-fg); }
.sc-state.is-unpaid { background: var(--fui-neutral-bg-3); color: var(--fui-text-3); }

.sc-due { display: flex; align-items: baseline; justify-content: space-between; font-size: 12px; }
.sc-amount { font-size: 18px; font-weight: 600; color: var(--fui-text-1); }

.sc-methods { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.sc-method {
  min-width: 0;
  height: 32px;
  padding: 0 8px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
  transition: background-color 0.12s, border-color 0.12s;
}
.sc-method span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sc-method:hover { background: var(--fui-neutral-hover); }
.sc-method:focus-visible { outline: 2px solid var(--fui-stroke-focus-1); outline-offset: 1px; }
.sc-method.is-on {
  border-color: var(--fui-brand);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-weight: 600;
}
</style>
