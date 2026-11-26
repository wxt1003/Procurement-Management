<script setup lang="ts">
/**
 * 采购单「登记提货」弹窗（方案 B，原型 purchase-doc.html v3）：一车拉回来的几个编号一次登记。
 *
 * 勾上一个编号就按未提量全部提完，只有提一部分的才改数量；底部实时显示这一车的数量和重量。
 * 一次提交是一个事务、一个批次（后端 batch_key），提货记录按它分组、可以整批撤销。
 * 只提一个编号用明细行里的「提 N」浮层（PurchasePickupPopover）更快。
 */
import { computed, nextTick, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import DatePicker from 'primevue/datepicker'
import { useSalesConversion } from '../../composables/useSalesConversion'
import { dateToIso, isoToDate } from '../../utils/date'
import { num, type PurchaseDraftItem } from './purchaseDraft'
import type { PurchasePickupBatchDraft } from '../../types'

const props = defineProps<{
  visible: boolean
  orderNo: string
  supplierName: string
  /** 已开单的明细（有 id 的行） */
  items: PurchaseDraftItem[]
  saving: boolean
  defaultDate: string
  defaultRemark: string
}>()

const emit = defineEmits<{
  close: []
  confirm: [payload: PurchasePickupBatchDraft]
}>()

const { totalWeightView } = useSalesConversion()

const remainOf = (item: PurchaseDraftItem) => Math.round((num(item.qty) - item.pickedQty) * 10000) / 10000
const openItems = computed(() => props.items.filter(item => item.id && remainOf(item) > 0))
const doneItems = computed(() => props.items.filter(item => item.id && remainOf(item) <= 0))

/** 勾上的行 → 本次提货量（文本，允许清空重填） */
const selected = ref<Record<number, string>>({})
const date = ref('')
const dateModel = computed<Date | null>({
  get: () => isoToDate(date.value),
  set: (val) => {
    if (val instanceof Date && !Number.isNaN(val.getTime())) date.value = dateToIso(val)
  },
})
const remark = ref('')
const listRef = ref<HTMLElement | null>(null)

watch(() => props.visible, visible => {
  if (!visible) return
  selected.value = {}
  date.value = props.defaultDate
  remark.value = props.defaultRemark
})

const isOn = (item: PurchaseDraftItem) => selected.value[item.key] !== undefined
const allOn = computed(() => openItems.value.length > 0 && openItems.value.every(isOn))

async function toggle(item: PurchaseDraftItem) {
  const next = { ...selected.value }
  if (isOn(item)) delete next[item.key]
  else next[item.key] = String(remainOf(item))
  selected.value = next
  if (!isOn(item)) return
  await nextTick()
  const input = listRef.value?.querySelector<HTMLInputElement>(`[data-key="${item.key}"] input.pd-qty`)
  input?.focus()
  input?.select()
}

function toggleAll(on: boolean) {
  const next: Record<number, string> = {}
  if (on) for (const item of openItems.value) next[item.key] = selected.value[item.key] ?? String(remainOf(item))
  selected.value = next
}

const errorOf = (item: PurchaseDraftItem) => {
  const raw = selected.value[item.key]
  if (raw === undefined || raw.trim() === '') return ''
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0) return '数量无效'
  if (value > remainOf(item)) return `只剩 ${remainOf(item)}`
  return ''
}

const chosen = computed(() => openItems.value
  .filter(item => isOn(item) && Number(selected.value[item.key]) > 0)
  .map(item => ({ item, qty: Number(selected.value[item.key]) })))
const chosenQty = computed(() => Math.round(chosen.value.reduce((sum, line) => sum + line.qty, 0) * 10000) / 10000)
const weight = computed(() => totalWeightView(chosen.value.map(({ item, qty }) => ({
  spec: item.spec, unit: item.unit, qty, specId: item.specId,
}))))
const hasError = computed(() => openItems.value.some(item => errorOf(item)))
const canConfirm = computed(() => !props.saving && chosen.value.length > 0 && !hasError.value && !!date.value)

/** 数量框里回车跳到下一个勾上的数量框，最后一个回车就确认 */
function onQtyEnter(event: KeyboardEvent) {
  const inputs = [...(listRef.value?.querySelectorAll<HTMLInputElement>('input.pd-qty:not(:disabled)') ?? [])]
  const next = inputs[inputs.indexOf(event.target as HTMLInputElement) + 1]
  if (next) {
    next.focus()
    next.select()
  } else {
    confirm()
  }
}

function confirm() {
  if (!canConfirm.value) return
  emit('confirm', {
    date: date.value,
    remark: remark.value.trim(),
    lines: chosen.value.map(({ item, qty }) => ({ recordId: item.id!, qty })),
  })
}
</script>

<template>
  <Dialog
    :visible="visible" modal :draggable="false" :dismissable-mask="!saving" :closable="!saving"
    :style="{ width: '640px', maxWidth: 'calc(100vw - 32px)' }" class="pd-dialog"
    @update:visible="(value: boolean) => { if (!value) emit('close') }"
  >
    <template #header>
      <div class="pd-hd">
        <span class="pd-title">登记提货</span>
        <span class="pd-desc">{{ orderNo }} · {{ supplierName }}　勾上就按未提量全部提完，只提一部分的改数量</span>
      </div>
    </template>

    <div class="pd-tools">
      <label class="pd-check">
        <input type="checkbox" :checked="allOn" :disabled="!openItems.length" @change="toggleAll(($event.target as HTMLInputElement).checked)">
        <span>全选（全部提完）</span>
      </label>
      <span class="pd-hint">{{ openItems.length }} 个编号还有未提</span>
    </div>

    <div ref="listRef" class="pd-list">
      <div
        v-for="item in openItems" :key="item.key" :data-key="item.key"
        class="pd-line" :class="{ on: isOn(item) }" tabindex="0"
        @click="toggle(item)" @keydown.space.self.prevent="toggle(item)"
      >
        <input type="checkbox" :checked="isOn(item)" tabindex="-1" @click.stop="toggle(item)">
        <div class="pd-main">
          <div class="pd-code">
            <span class="strong tnum">{{ item.code }}</span>
            <span class="pd-batch" :class="{ 'is-df': !item.colorCode }">{{ item.colorCode || '默认' }}</span>
          </div>
          <span class="pd-spec">{{ item.spec }}{{ item.specUnit }}</span>
        </div>
        <div class="pd-rem">未提<b class="tnum">{{ remainOf(item) }}</b></div>
        <div class="pd-q" @click.stop>
          <input
            v-model="selected[item.key]" class="pd-qty tnum" :class="{ 'is-err': errorOf(item) }"
            :disabled="!isOn(item)" placeholder="—" inputmode="decimal" :title="errorOf(item) || undefined"
            @keydown.enter.prevent="onQtyEnter"
          >
          <span class="pd-hint">{{ item.unit }}</span>
        </div>
      </div>
      <div v-if="!openItems.length" class="pd-empty">这张单已经全部提完了</div>
      <div v-if="doneItems.length" class="pd-folded">
        已提完 {{ doneItems.length }} 个编号：{{ doneItems.map(item => item.code).join('、') }}
      </div>
    </div>

    <template #footer>
      <div class="pd-foot">
        <div class="pd-fields">
          <div class="pd-field">
            <label for="pd-pickup-date">提货日期 <span class="pd-req">*</span></label>
            <DatePicker
              v-model="dateModel"
              input-id="pd-pickup-date"
              date-format="yy-mm-dd"
              show-icon
              icon-display="input"
              fluid
              class="pd-datepicker"
              aria-label="提货日期"
            />
          </div>
          <label class="pd-field grow">
            <span>车牌 / 司机 / 备注</span>
            <input v-model="remark" class="pd-input" maxlength="100" placeholder="选填，记在这一车的每条提货流水上">
          </label>
        </div>
        <div class="pd-sum">
          <span v-if="chosen.length" class="pd-nums" :title="weight.title || undefined">
            本次 <b>{{ chosen.length }}</b> 个编号 · 共 <b class="tnum">{{ chosenQty }}</b> · 总重量 <b class="tnum">{{ weight.text }}</b>
          </span>
          <span v-else class="pd-nums">还没勾选编号</span>
          <span class="pd-acts">
            <Button size="small" severity="secondary" outlined :disabled="saving" @click="emit('close')">取消</Button>
            <Button size="small" :disabled="!canConfirm" :loading="saving" @click="confirm">确认提货</Button>
          </span>
        </div>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.pd-hd { display: flex; flex-direction: column; gap: 4px; }
.pd-title { font-size: var(--fui-fs-lg); font-weight: 600; color: var(--fui-text-1); }
.pd-desc { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.pd-tools {
  /* 贴满弹窗内容区（PrimeVue 内边距 16px），列表行的底色才能通栏 */
  margin: -16px -16px 0;
  padding: 10px 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-top: 1px solid var(--fui-stroke-2);
  border-bottom: 1px solid var(--fui-stroke-subtle);
  font-size: var(--fui-fs-sm);
}
.pd-check { display: inline-flex; align-items: center; gap: 6px; color: var(--fui-text-2); cursor: pointer; }
.pd-hint { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.pd-list { margin: 0 -16px -16px; max-height: 360px; overflow-y: auto; }
.pd-line {
  padding: 10px 16px;
  display: grid;
  grid-template-columns: 20px minmax(0, 1fr) 80px 132px;
  align-items: center;
  gap: 12px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  cursor: pointer;
  outline: none;
}
.pd-line:hover, .pd-line:focus-visible { background: var(--fui-neutral-hover); }
.pd-line.on { background: var(--fui-brand-subtle); }
.pd-main { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.pd-code { display: flex; align-items: center; gap: 8px; }
.pd-spec { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.pd-batch {
  height: 19px;
  padding: 0 6px;
  display: inline-flex;
  align-items: center;
  border: none;
  border-radius: var(--fui-radius-sm);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
}
.pd-line.on .pd-batch:not(.is-df) { background: var(--fui-brand-subtle-hover); }
.pd-batch.is-df { background: var(--fui-neutral-bg-3); color: var(--fui-text-3); }
.pd-rem { text-align: right; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.pd-rem b { display: block; font-size: var(--fui-fs-base); font-weight: 600; color: var(--fui-text-1); }
.pd-q { display: flex; align-items: center; justify-content: flex-end; gap: 4px; }
.pd-qty {
  width: 84px;
  height: 30px;
  padding: 0 6px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font-size: var(--fui-fs-base);
  text-align: right;
  outline: none;
}
.pd-qty:focus { border-color: var(--fui-stroke-focus-1); }
.pd-qty:disabled { border-color: transparent; background: transparent; }
.pd-qty.is-err { border-color: var(--fui-danger-fg); color: var(--fui-danger-fg); }
.pd-empty, .pd-folded { padding: 10px 16px; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.pd-foot { width: 100%; display: flex; flex-direction: column; gap: 12px; }
.pd-fields { display: grid; grid-template-columns: 150px 1fr; gap: 12px; }
.pd-field { display: flex; flex-direction: column; gap: 4px; font-size: var(--fui-fs-xs); color: var(--fui-text-3); text-align: left; }
.pd-req { color: var(--fui-danger-fg); }
.pd-input {
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font: inherit;
  font-size: var(--fui-fs-base);
  outline: none;
}
.pd-input:focus { border-color: var(--fui-stroke-focus-1); }
.pd-datepicker :deep(.p-inputtext) {
  height: 32px;
  padding-top: 0;
  padding-bottom: 0;
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-base);
}
.pd-sum { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.pd-nums { font-size: var(--fui-fs-sm); color: var(--fui-text-2); }
.pd-nums b { font-size: var(--fui-fs-md); font-weight: 600; color: var(--fui-text-1); }
.pd-acts { display: flex; gap: 8px; }
.strong { font-weight: 600; color: var(--fui-text-1); }
.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.spin { animation: pd-spin 1s linear infinite; }
@keyframes pd-spin { to { transform: rotate(360deg); } }
</style>
