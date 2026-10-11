<script setup lang="ts">
/**
 * 单据费用录入（出库单 / 退货单草稿）。直接放在合计栏里、「金额合计」上方：
 * 点「添加费用」就地多出一行「× 名称 ……… 金额」，× 和「添加费用」的 + 上下对齐。
 *
 * 填好之后不显示任何边框：名称是一行灰字，金额显示成「+¥50.00」，和「货款」行一模一样；
 * 点金额才换回输入框。悬停时浅底色、刚添加还没填时带边框，提示这里可以改。
 *
 * 费用名称从「设置 → 系统字段管理 → 单据费用名称」选，不能手填——手填的名字五花八门，
 * 回头按费用统计就对不上。金额可正可负，按单据自己的方向计入合计（见 salesFee.ts 的说明）。
 */
import { computed, nextTick, onMounted, ref } from 'vue'
import Select from 'primevue/select'
import { getSalesFeeNames } from '../../services/settingsService'
import { formatMoney } from '../../utils/money'
import { feeCentsOf, type SalesFeeDraft } from './salesDraft'

/*
 * 采购单也用这个组件（2026-10-11）：传 loadNames 换成「采购单费用名称」字典，hint 换成采购的说明。
 * 不传就是销售单的口径。
 */
const props = defineProps<{
  docType: 'OUT' | 'RETURN'
  loadNames?: () => Promise<string[]>
  hint?: string
  /** 字典为空时按钮上的提示：说清楚去哪一组添加 */
  emptyTip?: string
}>()
const fees = defineModel<SalesFeeDraft[]>({ required: true })

const names = ref<string[]>([])
const loaded = ref(false)
const rootRef = ref<HTMLElement | null>(null)
/** 正在改金额的那一行；其余填好的行只显示格式化后的金额 */
const editingIndex = ref<number | null>(null)
/** 草稿里已经挂着、但字典顺序里排不上的名字也要能显示 */
const nameOptions = computed(() => {
  const all = [...names.value]
  for (const fee of fees.value) if (fee.name && !all.includes(fee.name)) all.push(fee.name)
  return all
})

const hint = computed(() => props.hint ?? (props.docType === 'RETURN'
  ? '正数多退给客户，负数从退款里扣（如退货运费 -15）'
  : '正数向客户多收（如运费 50），负数是优惠（如 -20）'))
const noNames = computed(() => loaded.value && !names.value.length)

async function addFee() {
  // 默认选还没用过的第一个名字，一张单上通常一种费用只记一行；光标直接进金额框
  const used = new Set(fees.value.map(fee => fee.name))
  // 行号要在赋值前算好：defineModel 赋值后要等父组件回传才更新，紧接着读到的还是旧数组
  const index = fees.value.length
  fees.value = [...fees.value, { name: names.value.find(name => !used.has(name)) ?? '', amount: '' }]
  await editAmount(index)
}

async function editAmount(index: number) {
  editingIndex.value = index
  await nextTick()
  // 按行号从 DOM 里找：只有一部分行渲染成输入框，模板 ref 数组的下标和行号对不上
  const input = rootRef.value?.querySelectorAll<HTMLElement>('.fee-row')[index]?.querySelector<HTMLInputElement>('.fee-amount')
  input?.focus()
  input?.select()
}

/** 空的或填错的行一直显示输入框，填好了才收成文字 */
const showInput = (fee: SalesFeeDraft, index: number) =>
  editingIndex.value === index || !Number.isFinite(feeCentsOf(fee))

function amountText(fee: SalesFeeDraft) {
  const cents = feeCentsOf(fee)
  return `${cents > 0 ? '+' : '−'}¥${formatMoney(Math.abs(cents) / 100)}`
}

function removeFee(index: number) {
  editingIndex.value = null
  fees.value = fees.value.filter((_, i) => i !== index)
}

function update(index: number, patch: Partial<SalesFeeDraft>) {
  fees.value = fees.value.map((fee, i) => (i === index ? { ...fee, ...patch } : fee))
}

const isBad = (fee: SalesFeeDraft) => fee.amount !== '' && !Number.isFinite(feeCentsOf(fee))

onMounted(async () => {
  names.value = await (props.loadNames ?? getSalesFeeNames)()
  loaded.value = true
})
</script>

<template>
  <div ref="rootRef" class="fee-lines">
    <div v-for="(fee, index) in fees" :key="index" class="sd-t-row fee-row">
      <!-- × 和下面「添加费用」的 + 同一列；名称和「添加费用」四个字同一列 -->
      <span class="fee-left">
        <button type="button" class="fee-remove" title="删除这行费用" @click="removeFee(index)">
          <FluentIcon name="dismiss" :size="12" />
        </button>
        <Select
          :model-value="fee.name || null" :options="nameOptions" placeholder="选择费用"
          class="fee-name" :class="{ 'is-empty': !fee.name }"
          @update:model-value="value => update(index, { name: String(value ?? '') })"
        />
      </span>
      <input
        v-if="showInput(fee, index)"
        :value="fee.amount" class="fee-amount"
        :class="{ 'is-empty': fee.amount === '', 'is-bad': isBad(fee) }"
        placeholder="0.00" inputmode="decimal" :title="hint"
        @input="event => update(index, { amount: (event.target as HTMLInputElement).value.trim() })"
        @focus="editingIndex = index"
        @blur="editingIndex = null"
        @keydown.enter="editingIndex = null"
      >
      <button v-else type="button" class="fee-amount-text" :title="`点击修改 · ${hint}`" @click="editAmount(index)">
        {{ amountText(fee) }}
      </button>
    </div>
    <div class="fee-add-row">
      <button
        type="button" class="fee-add" :disabled="noNames"
        :title="noNames ? (emptyTip ?? '还没有费用名称，请先到「设置 → 系统字段管理」添加') : hint"
        @click="addFee"
      >
        <FluentIcon name="add" :size="12" />
        <span>添加费用</span>
      </button>
    </div>
  </div>
</template>

<style scoped src="./sales-doc.css"></style>
<style scoped>
/* 行高跟「货款」这些纯文字行一样：控件 26px + 上下 2px ≈ 文字行的 30px */
.fee-row { padding: 2px 0; gap: 12px; }
.fee-left { min-width: 0; display: inline-flex; align-items: center; }

/*
 * 左对齐口径（相对合计栏左沿）：
 * · × 按钮 20px 宽、margin-left -4px，图标落在 0~12px，和「添加费用」的 + 同一列；按钮右沿在 16px。
 * · 下拉紧跟其后留 2px（不用负边距——下拉露出边框时会压到 × 上），边框从 18px 起，
 *   加 1px 边框 + 4px 内边距，名称文字从 23px 起。
 * · 「添加费用」：+ 图标 0~12px，间距 11px，文字也从 23px 起。
 */
.fee-remove {
  width: 20px;
  height: 24px;
  margin-left: -4px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-disabled);
  cursor: pointer;
}
.fee-remove:hover { background: var(--fui-neutral-hover); color: var(--fui-danger-fg); }

/* 名称下拉：填好后就是一行灰字 */
.fee-name.p-select {
  min-width: 0;
  height: 26px;
  margin-left: 2px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md);
  background: transparent;
  box-shadow: none;
  transition: border-color 0.12s, background 0.12s;
}
.fee-name :deep(.p-select-label) { padding: 0 4px; font-size: var(--fui-fs-base); line-height: 24px; color: var(--fui-text-3); }
.fee-name :deep(.p-select-dropdown) { width: 22px; color: var(--fui-text-3); opacity: 0; transition: opacity 0.12s; }
.fee-name.p-select:hover { background: var(--fui-neutral-hover); }
.fee-name.p-select:hover :deep(.p-select-dropdown),
.fee-name.p-focus :deep(.p-select-dropdown),
.fee-name.is-empty :deep(.p-select-dropdown) { opacity: 1; }
.fee-name.p-focus,
.fee-name.is-empty { border-color: var(--fui-stroke-2); background: var(--fui-neutral-bg-1); }
.fee-name.p-focus { border-color: var(--fui-stroke-focus-1); }

/* 金额：文字和输入框同一套尺寸，切换时不跳；负边距让数字和「¥208.00」右对齐 */
.fee-amount,
.fee-amount-text {
  height: 26px;
  margin-right: -7px;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-1);
  font: inherit;
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-size: var(--fui-fs-base);
  text-align: right;
  outline: none;
  transition: border-color 0.12s, background 0.12s;
}
.fee-amount { width: 120px; }
.fee-amount-text { cursor: text; }
.fee-amount:hover,
.fee-amount-text:hover { background: var(--fui-neutral-hover); }
.fee-amount.is-empty { border-color: var(--fui-stroke-2); background: var(--fui-neutral-bg-1); }
.fee-amount:focus { border-color: var(--fui-stroke-focus-1); background: var(--fui-neutral-bg-1); }
.fee-amount.is-bad { border-color: var(--fui-danger-fg); }

.fee-add-row { padding: 2px 0 4px; }
.fee-add {
  margin-left: -6px;
  padding: 4px 6px;
  display: inline-flex;
  align-items: center;
  gap: 11px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-brand);
  font: inherit;
  font-size: var(--fui-fs-sm);
  cursor: pointer;
}
.fee-add:hover:not(:disabled) { background: var(--fui-brand-subtle); }
.fee-add:disabled { color: var(--fui-text-disabled); cursor: not-allowed; }
</style>
