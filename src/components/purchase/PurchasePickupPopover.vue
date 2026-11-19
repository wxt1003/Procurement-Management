<script setup lang="ts">
/**
 * 采购单行内提货（方案 A，原型 purchase-doc.html v3）：明细「提 N」点开，只提这一个编号。
 *
 * 数量默认填满未提量（绝大多数时候是一次提完），回车就确认；日期、车牌司机由父组件记住上一次填的，
 * 连着提几个编号不用重填。一车多个编号走页头「登记提货」弹窗（PurchasePickupDialog）。
 * 和直发进货的付款浮层一样不用模态：编号、未提量在那一行本来就看得见。
 */
import { computed, nextTick, ref } from 'vue'
import Popover from 'primevue/popover'
import Button from 'primevue/button'
import DatePicker from 'primevue/datepicker'
import { useSalesConversion } from '../../composables/useSalesConversion'
import { dateToIso, isoToDate } from '../../utils/date'
import { num, type PurchaseDraftItem } from './purchaseDraft'

const props = defineProps<{
  target: PurchaseDraftItem | null
  saving: boolean
  defaultDate: string
  defaultRemark: string
}>()

const emit = defineEmits<{
  close: []
  confirm: [payload: { qty: number; date: string; remark: string }]
}>()

const { conversionOf } = useSalesConversion()

const popover = ref<InstanceType<typeof Popover> | null>(null)
const qtyRef = ref<HTMLInputElement | null>(null)
const qty = ref('')
const date = ref('')
const dateOpen = ref(false)
const dateModel = computed<Date | null>({
  get: () => isoToDate(date.value),
  set: (val) => {
    if (val instanceof Date && !Number.isNaN(val.getTime())) date.value = dateToIso(val)
  },
})
const remark = ref('')

const remaining = computed(() => props.target ? Math.round((num(props.target.qty) - props.target.pickedQty) * 10000) / 10000 : 0)
const entered = computed(() => Number(qty.value) || 0)
const error = computed(() => {
  if (qty.value.trim() === '') return ''
  if (!(entered.value > 0)) return '提货数量要大于 0'
  if (entered.value > remaining.value) return `只剩 ${remaining.value} 未提`
  return ''
})
const weightText = computed(() => {
  const item = props.target
  if (!item || !(entered.value > 0)) return ''
  return conversionOf({ spec: item.spec, unit: item.unit, qty: entered.value, specId: item.specId })?.weightText ?? ''
})

function show(event: Event, anchor?: HTMLElement | null) {
  qty.value = String(remaining.value)
  date.value = props.defaultDate
  dateOpen.value = false
  remark.value = props.defaultRemark
  popover.value?.show(event, anchor ?? undefined)
}
function hide() {
  popover.value?.hide()
}
function alignOverlay() {
  popover.value?.alignOverlay()
}
defineExpose({ show, hide, alignOverlay })

function onShow() {
  void nextTick(() => {
    qtyRef.value?.focus()
    qtyRef.value?.select()
  })
}

function fillAll() {
  qty.value = String(remaining.value)
  qtyRef.value?.focus()
}

function confirm() {
  if (props.saving || error.value || !(entered.value > 0) || !date.value) return
  emit('confirm', { qty: entered.value, date: date.value, remark: remark.value.trim() })
}
</script>

<template>
  <Popover ref="popover" class="pk-popover" :dismissable="!saving" @show="onShow" @hide="emit('close')">
    <div v-if="target" class="pk-body" @keydown.enter.prevent="!dateOpen && confirm()">
      <div class="pk-hd">
        <strong class="tnum">{{ target.code }}<template v-if="target.colorCode"> · {{ target.colorCode }}</template> 提货</strong>
        <span class="pk-hint">未提 {{ remaining }} {{ target.unit }}</span>
      </div>
      <div class="pk-qty">
        <input ref="qtyRef" v-model="qty" class="pk-input tnum" :class="{ 'is-err': error }" inputmode="decimal" aria-label="本次提货数量">
        <span class="pk-unit">{{ target.unit }}</span>
      </div>
      <div class="pk-quick">
        <button type="button" class="pk-pill" @click="fillAll">全部 {{ remaining }}</button>
        <span v-if="weightText" class="pk-hint">约 {{ weightText }}</span>
      </div>
      <div class="pk-two">
        <div class="pk-field">
          <label for="pk-pickup-date">提货日期</label>
          <DatePicker
            v-model="dateModel"
            input-id="pk-pickup-date"
            date-format="yy-mm-dd"
            show-icon
            icon-display="input"
            fluid
            class="pk-datepicker"
            aria-label="提货日期"
            @show="dateOpen = true"
            @hide="dateOpen = false"
          />
        </div>
        <label class="pk-field">
          <span>车牌 / 司机</span>
          <input v-model="remark" class="pk-input sm" maxlength="100" placeholder="选填">
        </label>
      </div>
      <div class="pk-foot">
        <span class="pk-err">{{ error }}</span>
        <span class="pk-acts">
          <Button size="small" severity="secondary" outlined :disabled="saving" @click="hide">取消</Button>
          <Button size="small" :disabled="saving || !!error || !(entered > 0) || !date" @click="confirm">
            确认 <span class="pk-kbd">Enter</span>
          </Button>
        </span>
      </div>
    </div>
  </Popover>
</template>

<style scoped>
.pk-body { width: 300px; display: flex; flex-direction: column; gap: 10px; font-size: var(--fui-fs-sm); color: var(--fui-text-2); }
.pk-hd { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
.pk-hd strong { font-size: var(--fui-fs-base); font-weight: 600; color: var(--fui-text-1); }
.pk-hint { color: var(--fui-text-3); }
.pk-qty { display: flex; align-items: center; gap: 6px; }
.pk-input {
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
.pk-input:focus { border-color: var(--fui-stroke-focus-1); }
.pk-input.is-err { border-color: var(--fui-danger-fg); }
.pk-qty .pk-input { flex: 1; height: 36px; font-size: var(--fui-fs-lg); font-weight: 600; text-align: right; }
.pk-input.sm { width: 100%; height: 28px; font-size: var(--fui-fs-sm); }
.pk-datepicker :deep(.p-inputtext) {
  height: 28px;
  padding-top: 0;
  padding-bottom: 0;
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-sm);
}
.pk-unit { color: var(--fui-text-3); }
.pk-quick { display: flex; align-items: center; gap: 6px; }
.pk-quick .pk-hint { margin-left: auto; }
.pk-pill {
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-full);
  background: transparent;
  color: var(--fui-text-2);
  font: inherit;
  font-size: var(--fui-fs-xs);
  cursor: pointer;
}
.pk-pill:hover { border-color: var(--fui-brand); color: var(--fui-brand); }
.pk-two { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.pk-field { display: flex; flex-direction: column; gap: 4px; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.pk-foot { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.pk-err { color: var(--fui-danger-fg); }
.pk-acts { display: flex; gap: 8px; }
.pk-kbd {
  margin-left: 4px;
  padding: 0 4px;
  border: 1px solid currentColor;
  border-radius: var(--fui-radius-sm);
  font-size: var(--fui-fs-xs);
}
</style>
