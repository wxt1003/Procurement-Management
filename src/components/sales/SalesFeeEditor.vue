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
 *
 * 定金抵扣（2026-10-15，只有销售出库单传 deposit）：名称下拉末尾多一个内置的「定金抵扣」，
 * 选它就弹出定金列表（SalesDepositPicker），挑定一笔后金额 = −定金金额、不能手改，点金额可以换一笔。
 * 没挑就关掉，这一行退回原来的样子。
 */
import { computed, nextTick, onMounted, ref } from 'vue'
import Select from 'primevue/select'
import SalesDepositPicker from './SalesDepositPicker.vue'
import { getSalesFeeNames } from '../../services/settingsService'
import { formatMoney, tryMoneyToCents } from '../../utils/money'
import { SALES_DEPOSIT_FEE_NAME, feeCentsOf, type SalesFeeDraft } from './salesDraft'
import type { DepositRecord } from '../../types'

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
  /** 传了就能选「定金抵扣」（只有销售出库单）：goodsCents 用来算本单最多可抵多少，match 给定金排序 */
  deposit?: { goodsCents: number; match: { address: string; recipient: string; phone: string } }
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
  if (props.deposit && !all.includes(SALES_DEPOSIT_FEE_NAME)) all.push(SALES_DEPOSIT_FEE_NAME)
  return all
})
const isDepositRow = (fee: SalesFeeDraft) => fee.depositId !== undefined
/** 定金抵扣行名称后面的说明：订单号 · 地址 */
const depositLabel = (fee: SalesFeeDraft) => [fee.depositOrderNo, fee.depositAddress].filter(Boolean).join(' · ')

const hint = computed(() => props.hint ?? (props.docType === 'RETURN'
  ? '正数多退给客户，负数从退款里扣（如退货运费 -15）'
  : '正数向客户多收（如运费 50），负数是优惠（如 -20）'))
const noNames = computed(() => loaded.value && !names.value.length && !props.deposit)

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

/** 空的或填错的行一直显示输入框，填好了才收成文字；定金抵扣行的金额跟着定金走，从不显示输入框 */
const showInput = (fee: SalesFeeDraft, index: number) =>
  !isDepositRow(fee) && (editingIndex.value === index || !Number.isFinite(feeCentsOf(fee)))

function amountText(fee: SalesFeeDraft) {
  const cents = feeCentsOf(fee)
  return `${cents > 0 ? '+' : '−'}¥${formatMoney(Math.abs(cents) / 100)}`
}

function removeFee(index: number) {
  editingIndex.value = null
  // 正在给某行挑定金时删行：行号会错位，先把弹窗收掉（不触发退回）
  if (picking.value) {
    picking.value = null
    depositPicker.value?.hide()
  }
  fees.value = fees.value.filter((_, i) => i !== index)
}

function update(index: number, patch: Partial<SalesFeeDraft>) {
  fees.value = fees.value.map((fee, i) => (i === index ? { ...fee, ...patch } : fee))
}

/* ── 定金抵扣 ── */
const depositPicker = ref<InstanceType<typeof SalesDepositPicker> | null>(null)
/** 正在给哪一行挑定金；restore：没挑就关掉时这一行退回成什么 */
const picking = ref<{ index: number; restore: SalesFeeDraft } | null>(null)

/** 本单最多可抵：货款 + 其余费用行（不含正在挑的这一行） */
const depositLimitCents = computed(() => {
  const index = picking.value?.index ?? -1
  return (props.deposit?.goodsCents ?? 0) + fees.value.reduce((sum, fee, i) => {
    const cents = feeCentsOf(fee)
    return i === index || !Number.isFinite(cents) ? sum : sum + cents
  }, 0)
})
const otherDepositIds = computed(() => fees.value
  .filter((fee, i) => i !== picking.value?.index && fee.depositId)
  .map(fee => Number(fee.depositId)))

function changeName(index: number, value: unknown) {
  const name = String(value ?? '')
  const before = fees.value[index]
  if (name === SALES_DEPOSIT_FEE_NAME && props.deposit) {
    if (isDepositRow(before)) return
    update(index, { name, amount: '', depositId: null, depositOrderNo: '', depositAddress: '' })
    // 等下拉面板收起（它在 setTimeout 里收、再把焦点还给下拉框）之后再开弹窗，免得焦点被抢回去
    setTimeout(() => openDepositPicker(index, before), 0)
    return
  }
  // 从定金抵扣换成普通费用：金额要自己重新填
  if (isDepositRow(before)) {
    fees.value = fees.value.map((fee, i) => (i === index ? { name, amount: '' } : fee))
    void editAmount(index)
    return
  }
  update(index, { name })
}

function openDepositPicker(index: number, restore?: SalesFeeDraft) {
  if (!fees.value[index]) return
  picking.value = { index, restore: restore ?? { ...fees.value[index] } }
  depositPicker.value?.show()
}

function onDepositPick(deposit: DepositRecord) {
  const target = picking.value
  picking.value = null
  if (!target) return
  const cents = tryMoneyToCents(deposit.depositAmount) ?? 0
  update(target.index, {
    name: SALES_DEPOSIT_FEE_NAME,
    amount: (-cents / 100).toFixed(2),
    depositId: deposit.id,
    depositOrderNo: deposit.orderNo,
    depositAddress: deposit.address,
  })
}

function onDepositClose() {
  const target = picking.value
  picking.value = null
  // 还没挑过定金的行退回原样（刚添加的空行就是空行）；已经挑过的保持不变
  if (target && fees.value[target.index]?.depositId === null) {
    fees.value = fees.value.map((fee, i) => (i === target.index ? target.restore : fee))
  }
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
          @update:model-value="value => changeName(index, value)"
        />
        <span v-if="fee.depositOrderNo" class="fee-deposit-no" :title="depositLabel(fee)">{{ depositLabel(fee) }}</span>
      </span>
      <button
        v-if="isDepositRow(fee)" type="button" class="fee-amount-text" :class="{ 'is-empty': !fee.depositId }"
        :title="fee.depositId ? '定金整笔抵扣，金额不能改；点击换一笔定金' : '点击选择定金'"
        @click="openDepositPicker(index)"
      >
        {{ fee.depositId ? amountText(fee) : '选择定金' }}
      </button>
      <input
        v-else-if="showInput(fee, index)"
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
    <SalesDepositPicker
      v-if="props.deposit" ref="depositPicker"
      :limit-cents="depositLimitCents" :exclude-ids="otherDepositIds"
      :match="props.deposit.match"
      @pick="onDepositPick" @close="onDepositClose"
    />
  </div>
</template>

<style scoped src="./sales-doc.css"></style>
<style scoped>
/* 行高跟「货款」这些纯文字行一样：控件 26px + 上下 2px ≈ 文字行的 30px */
.fee-row { padding: 2px 0; gap: 12px; }
.fee-left { min-width: 0; display: inline-flex; align-items: center; }
/* 名称不让位：后面的定金「订单号 · 地址」太长时由它省略 */
.fee-name.p-select { flex: none; }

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

/* 金额：文字和输入框同一套尺寸，切换时不跳；负边距抵掉内边距，让数字和「¥208.00」右对齐。
   描边用内阴影画，不占盒宽，负边距才能正好等于内边距 */
.fee-amount,
.fee-amount-text {
  height: 26px;
  margin-right: -6px;
  padding: 0 6px;
  border: none;
  box-shadow: inset 0 0 0 1px transparent;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-1);
  font: inherit;
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-size: var(--fui-fs-base);
  text-align: right;
  outline: none;
  transition: box-shadow 0.12s, background 0.12s;
}
.fee-amount { width: 120px; }
.fee-amount-text { cursor: text; }
.fee-amount:hover,
.fee-amount-text:hover { background: var(--fui-neutral-hover); }
.fee-amount.is-empty { box-shadow: inset 0 0 0 1px var(--fui-stroke-2); background: var(--fui-neutral-bg-1); }
.fee-amount:focus { box-shadow: inset 0 0 0 1px var(--fui-stroke-focus-1); background: var(--fui-neutral-bg-1); }
.fee-amount.is-bad { box-shadow: inset 0 0 0 1px var(--fui-danger-fg); }
.fee-amount-text.is-empty { box-shadow: inset 0 0 0 1px var(--fui-stroke-2); background: var(--fui-neutral-bg-1); color: var(--fui-brand); cursor: pointer; }

/* 定金抵扣行：名称后面标出定金的订单号 */
.fee-deposit-no {
  min-width: 0;
  overflow: hidden;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fee-add-row { padding: 2px 0 4px; }
.fee-add {
  margin-left: -6px;
  padding: 4px 6px;
  display: inline-flex;
  align-items: center;
  gap: 10px;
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
