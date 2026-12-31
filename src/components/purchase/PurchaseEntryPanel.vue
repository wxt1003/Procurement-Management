<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import Button from 'primevue/button'
import DatePicker from 'primevue/datepicker'
import FbComboboxInput, { type FbComboboxOptionItem } from '../frappe/FbComboboxInput.vue'
import type { PurchaseRecord } from '../../types'
import {
  isPurchaseRecordEditable,
  purchaseRecordLockReason,
  type PurchaseEntryForm,
} from '../../domain/purchasePresentation'
import type { ConversionDisplay, ConvertibleRow } from '../../domain/specConversion'

export type PurchaseEntryPanelExpose = {
  focusCodeInput: () => void
  focusAddressInput?: () => void
  focusNextEntryInput: (current: 'code' | 'qty' | 'price' | 'address' | 'remark') => void
  expand?: () => void
  isCollapsed?: () => boolean
}

const props = defineProps<{
  form: PurchaseEntryForm
  editingRecord: PurchaseRecord | null
  saving?: boolean
  codeError: boolean
  supplierError: boolean
  specError: boolean
  unitError: boolean
  priceError: boolean
  hasAutofill: boolean
  goodsLookupMiss: boolean
  addressSuggestions: FbComboboxOptionItem[]
  subtotal: number | null
  formatSpec: (spec: string, specUnit?: string | null) => string
  /** 阶段 4a：只读换算展示。返回 null 表示这一行算不出来，直接不显示 */
  describeConversion: (row: ConvertibleRow) => ConversionDisplay | null
}>()

const lockHintId = useId()
const isLimitedEdit = computed(() =>
  props.editingRecord !== null && !isPurchaseRecordEditable(props.editingRecord),
)
const lockReason = computed(() =>
  props.editingRecord ? purchaseRecordLockReason(props.editingRecord) : '',
)

// 默认展开，展开与收起由用户手动点击控制；进入编辑态时自动展开
const expanded = ref(true)

watch(() => props.editingRecord, (next) => {
  if (next) expanded.value = true
})

function toggleExpand() {
  expanded.value = !expanded.value
  if (expanded.value) {
    if (isLimitedEdit.value) focusAddressInput()
    else focusCodeInput()
  }
}

/**
 * 录入中的这一行换算成多少个整包装。**纯展示**，录入口径一点没变：
 * 数量还是按原来的单位（几乎全是「片」）录，这里只是把包装数摆出来让人一眼核对。
 * 包装单位跟着规格走——瓷砖是箱，腰线可能是盒。
 * 除不尽会标出来——它多半意味着换算资料录错了。
 */
const conversion = computed(() => props.describeConversion({
  spec: props.form.spec, unit: props.form.unit, qty: props.form.qty, specId: props.form.specId,
}))

const emit = defineEmits<{
  codeEnter: []
  lookupCode: []
  quickAddGoods: []
  searchAddresses: [event: { query: string }]
  save: []
  reset: []
}>()

const codeInputRef = ref<HTMLInputElement | null>(null)
const qtyInputRef = ref<HTMLInputElement | null>(null)
const priceInputRef = ref<HTMLInputElement | null>(null)
const addressInputRef = ref<InstanceType<typeof FbComboboxInput> | null>(null)
const remarkInputRef = ref<HTMLInputElement | null>(null)

// PrimeVue DatePicker v-model 桥接：清空输入时不把 form.date 置空
const dateModel = computed<Date | null>({
  get() {
    if (!props.form.date) return null
    const d = props.form.date instanceof Date ? props.form.date : new Date(props.form.date)
    return Number.isNaN(d.getTime()) ? null : d
  },
  set(val) {
    if (val instanceof Date && !Number.isNaN(val.getTime())) {
      props.form.date = val
    }
  },
})

const displaySubtotal = computed(() => {
  const q = Number(props.form.qty || 0)
  const p = Number(props.form.price || 0)
  const sub = q * p
  if (Number.isNaN(sub) || (!props.form.qty && !props.form.price)) return '¥0.00'
  const formatted = Math.abs(sub).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  if (q < 0 || sub < 0) return `(¥${formatted})`
  return `¥${formatted}`
})

const isReturn = computed(() => Number(props.form.qty || 0) < 0)

function expand() {
  expanded.value = true
}

function isCollapsed() {
  return !expanded.value
}

function focusCodeInput() {
  nextTick(() => {
    if (!expanded.value) return
    codeInputRef.value?.focus()
    codeInputRef.value?.select()
  })
}

function focusAddressInput() {
  nextTick(() => {
    if (!expanded.value) return
    addressInputRef.value?.focus()
    addressInputRef.value?.select()
  })
}

function onCodeKeydownEnter(event: KeyboardEvent) {
  if (event.isComposing || isLimitedEdit.value) return
  event.preventDefault()
  emit('codeEnter')
}

function onRemarkEnter(event: KeyboardEvent) {
  if (event.isComposing) return
  event.preventDefault()
  focusNextEntryInput('remark')
}

function focusNextEntryInput(current: 'code' | 'qty' | 'price' | 'address' | 'remark') {
  if (current === 'code') {
    qtyInputRef.value?.focus()
    qtyInputRef.value?.select()
  } else if (current === 'qty') {
    priceInputRef.value?.focus()
    priceInputRef.value?.select()
  } else if (current === 'price') {
    addressInputRef.value?.focus()
    addressInputRef.value?.select()
  } else if (current === 'address') {
    remarkInputRef.value?.focus()
    remarkInputRef.value?.select()
  } else if (current === 'remark') {
    if (isLimitedEdit.value) focusAddressInput()
    else focusCodeInput()
  }
}

defineExpose<PurchaseEntryPanelExpose>({
  focusCodeInput,
  focusAddressInput,
  focusNextEntryInput,
  expand,
  isCollapsed,
})
</script>

<template>
  <section
    class="sk-card pe-panel"
    :class="{ 'is-editing': !!editingRecord, 'is-expanded': expanded, 'is-collapsed': !expanded }"
    role="region"
    aria-label="进货快速录入面板"
  >
    <header class="pe-head">
      <div class="pe-head-l">
        <h2 class="pe-title">
          <span v-if="editingRecord" class="pe-title-ico">
            <FluentIcon name="edit" :size="13" />
          </span>
          <span v-if="editingRecord">正在编辑记录 <strong class="pe-record-id">#{{ editingRecord.id }}</strong></span>
          <span v-else>新增进货记录</span>
        </h2>

        <template v-if="editingRecord">
          <span class="pe-edit-ind">{{ isLimitedEdit ? '仅改地址/备注' : '编辑模式' }}</span>
          <span class="pe-edit-origin">{{ editingRecord.date }} · {{ editingRecord.code }}</span>
          <span v-if="isLimitedEdit" :id="lockHintId" class="pe-edit-lock">
            <FluentIcon name="lock" :size="12" aria-hidden="true" />
            <span>{{ lockReason }}，仅可修改收货地址和备注说明</span>
          </span>
          <button
            type="button"
            class="pe-link-btn"
            title="放弃本次修改并返回新增录入"
            @click="emit('reset')"
          >
            放弃修改 (Esc)
          </button>
        </template>
      </div>

      <div class="pe-head-r">
        <span v-if="expanded" class="pe-kbd-hint">
          <template v-if="isLimitedEdit">
            <kbd>Enter</kbd><span>切格</span>
            <kbd>F1</kbd><span>保存</span>
            <kbd>Esc</kbd><span>取消</span>
          </template>
          <template v-else>
            <kbd>Enter</kbd><span>匹配并跳格</span>
            <kbd>F1</kbd><span>保存</span>
            <kbd>F2</kbd><span>清空</span>
          </template>
        </span>
        <button
          type="button"
          class="pe-toggle-btn"
          :aria-expanded="expanded"
          aria-controls="purchase-entry-body"
          @click="toggleExpand"
        >
          <FluentIcon
            name="chevron-up"
            :size="12"
            class="pe-toggle-ico"
            :class="{ 'is-flipped': !expanded }"
          />
          <span>{{ expanded ? '收起' : '展开录入' }}</span>
        </button>
      </div>
    </header>

    <div id="purchase-entry-body" class="pe-collapse" :inert="!expanded">
      <div class="pe-collapse-inner">
        <div class="pe-body">
          <div class="pe-grid">
            <div class="pe-field">
              <label class="pe-label" for="purchase-entry-date">进货时间</label>
              <DatePicker
                v-model="dateModel"
                input-id="purchase-entry-date"
                date-format="yy-mm-dd"
                show-icon
                icon-display="input"
                fluid
                :disabled="isLimitedEdit"
                class="pe-datepicker"
                aria-label="进货时间"
              />
            </div>

        <div class="pe-field">
          <label class="pe-label" for="purchase-entry-code">
            <span>商品编号<span class="pe-req">*</span></span>
          </label>
          <div class="pe-code" :class="{ 'is-invalid': codeError, 'is-locked': isLimitedEdit }">
            <input
              id="purchase-entry-code"
              ref="codeInputRef"
              v-model="form.code"
              type="text"
              class="tnum"
              :disabled="isLimitedEdit"
              :aria-invalid="codeError"
              autocomplete="off"
              placeholder="输入商品编号后按 Enter"
              @keydown.enter="onCodeKeydownEnter"
            />
            <button
              type="button"
              class="pe-code-btn"
              :disabled="isLimitedEdit"
              title="从商品资料库查找匹配"
              aria-label="查找已有商品档案"
              @click="emit('lookupCode')"
            >
              <FluentIcon name="search" :size="14" />
            </button>
            <button
              type="button"
              class="pe-code-btn is-add"
              :disabled="isLimitedEdit"
              title="快速新增商品资料"
              aria-label="快速新增商品档案"
              @click="emit('quickAddGoods')"
            >
              <FluentIcon name="add" :size="14" />
            </button>
          </div>
        </div>

        <!-- 色号（批次号，选填）
             不进 Enter 跳转链（code → 数量 → 单价 → 地址 → 备注），Tab 可达。 -->
        <div class="pe-field">
          <label class="pe-label" for="purchase-entry-color">色号</label>
          <input
            id="purchase-entry-color"
            v-model="form.colorCode"
            type="text"
            class="pe-ctl"
            :disabled="isLimitedEdit"
            title="同一编号色号不同会有色差，用来分辨批次"
            placeholder="默认dft"
            autocomplete="off"
          />
        </div>

        <div class="pe-field">
          <label class="pe-label" for="purchase-entry-qty">
            <span>数量<span class="pe-req">*</span></span>
            <span class="pe-hint-tag">负=退货</span>
          </label>
          <input
            id="purchase-entry-qty"
            ref="qtyInputRef"
            v-model.number="form.qty"
            type="number"
            step="1"
            placeholder="0"
            :disabled="isLimitedEdit"
            class="pe-ctl is-num tnum"
            @keydown.enter.prevent="focusNextEntryInput('qty')"
          />
        </div>

        <div class="pe-field">
          <label class="pe-label" for="purchase-entry-price">
            <span>单价 (¥)<span class="pe-req">*</span></span>
          </label>
          <input
            id="purchase-entry-price"
            ref="priceInputRef"
            v-model.number="form.price"
            type="number"
            step="0.01"
            placeholder="0.00"
            :disabled="isLimitedEdit"
            class="pe-ctl is-num tnum"
            :class="{ 'is-invalid': priceError }"
            :aria-invalid="priceError"
            @keydown.enter.prevent="focusNextEntryInput('price')"
          />
        </div>

        <div class="pe-field">
          <span class="pe-label">小计金额</span>
          <div class="pe-subtotal tnum" :class="{ 'is-return': isReturn }">{{ displaySubtotal }}</div>
        </div>

        <div class="pe-field">
          <label class="pe-label" for="purchase-entry-address">收货地址</label>
          <FbComboboxInput
            id="purchase-entry-address"
            ref="addressInputRef"
            v-model="form.address"
            class="pe-address"
            aria-label="收货地址"
            :aria-describedby="isLimitedEdit ? lockHintId : undefined"
            :options="addressSuggestions"
            placeholder="输入或选择收货地址"
            @change="emit('searchAddresses', { query: $event })"
            @enter="focusNextEntryInput('address')"
          />
        </div>

        <div class="pe-field">
          <label class="pe-label" for="purchase-entry-remark">备注说明</label>
          <input
            id="purchase-entry-remark"
            ref="remarkInputRef"
            v-model="form.remark"
            type="text"
            class="pe-ctl"
            :aria-describedby="isLimitedEdit ? lockHintId : undefined"
            placeholder="选填"
            autocomplete="off"
            @keydown.enter="onRemarkEnter"
          />
        </div>
      </div>

      <!-- 底部：匹配信息芯片 + 清空 / 保存 -->
      <div class="pe-foot">
        <div class="pe-meta" role="status" aria-live="polite">
          <template v-if="hasAutofill && form.supplierName">
            <span class="pe-meta-chip" :class="{ 'is-invalid': supplierError }" title="识别供货商">
              <span>供货商</span>
              <strong>{{ form.supplierName }}</strong>
            </span>
            <span v-if="form.spec" class="pe-meta-chip" :class="{ 'is-invalid': specError }" title="识别规格型号">
              <span>规格</span>
              <strong>{{ formatSpec(form.spec, form.specUnit) }}</strong>
            </span>
            <span v-if="form.unit" class="pe-meta-chip" :class="{ 'is-invalid': unitError }" title="识别单位">
              <span>单位</span>
              <strong>{{ form.unit }}</strong>
            </span>
            <span
              v-if="conversion"
              class="pe-meta-chip is-conv"
              :class="{ 'is-inexact': !conversion.exact }"
              :title="conversion.exact
                ? '按规格换算，仅供核对，不参与金额计算'
                : `除不尽：可能是换算录错了，也可能是厂家允许不足一整${conversion.baseUnit}`"
            >
              <span>换算</span>
              <strong class="tnum">{{ conversion.boxText }}<template v-if="conversion.weightText"> · {{ conversion.weightText }}</template></strong>
            </span>
          </template>

          <span v-else-if="goodsLookupMiss" class="pe-meta-miss">
            <FluentIcon name="warning" :size="13" />
            <span>未在商品资料库找到「<strong class="tnum">{{ form.code.trim() }}</strong>」，可点「查找」选择或点「新增」建档</span>
          </span>

          <span v-else class="pe-meta-chip pe-meta-hint">
            输入商品编号后按 Enter，自动带出供货商、规格型号、单位与上次录入单价
          </span>
        </div>

        <div class="pe-actions">
          <Button
            size="small"
            severity="secondary"
            outlined
            :disabled="saving"
            :title="editingRecord ? '取消编辑并恢复新增 (快捷键 F2 或 Esc)' : '清空录入表单 (快捷键 F2)'"
            @click="emit('reset')"
          >
            <span>{{ editingRecord ? '取消编辑 (F2)' : '清空 (F2)' }}</span>
          </Button>
          <Button
            size="small"
            :loading="saving"
            :disabled="saving"
            :title="editingRecord ? (isLimitedEdit ? '保存收货地址和备注修改 (快捷键 F1)' : '保存修改 (快捷键 F1)') : '保存进货记录 (快捷键 F1)'"
            @click="emit('save')"
          >
            <FluentIcon name="checkmark" :size="14" />
            <span>{{ editingRecord ? (isLimitedEdit ? '保存地址/备注 (F1)' : '保存修改 (F1)') : '保存进货记录 (F1)' }}</span>
          </Button>
        </div>
      </div>
      </div>
      </div>
    </div>
  </section>
</template>

<style scoped src="../stock/stock-page.css"></style>
<style scoped>
.sk-card.pe-panel {
  flex: none;
  overflow: visible;
  box-shadow: var(--fui-shadow-subtle);
  transition: border-color 140ms ease, box-shadow 140ms ease;
}

.sk-card.pe-panel.is-editing {
  border-color: var(--fui-brand-border);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--fui-brand) 10%, transparent);
}

.pe-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg) var(--fui-radius-lg) 0 0;
  background-color: var(--fui-neutral-bg-1);
  transition: border-color 140ms ease, background-color 140ms ease;
}

.sk-card.pe-panel.is-editing .pe-head {
  background-color: var(--fui-brand-subtle);
  border-bottom-color: var(--fui-brand-border);
}

.sk-card.pe-panel.is-collapsed .pe-head {
  border-bottom-color: transparent;
  border-radius: var(--fui-radius-lg);
}

.pe-head-l {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex-wrap: wrap;
}

.pe-title {
  margin: 0;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1);
}

.pe-title-ico {
  width: 22px;
  height: 22px;
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.sk-card.pe-panel.is-editing .pe-title {
  color: var(--fui-brand);
}

.sk-card.pe-panel.is-editing .pe-title-ico {
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-brand);
}

.pe-record-id {
  font-family: var(--fui-font-number);
  font-weight: 600;
}

.pe-edit-ind {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 8px;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-brand);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  line-height: 1;
}

.pe-edit-ind::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background-color: currentColor;
}

.pe-edit-origin {
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
}

.pe-edit-lock {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 8px;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  line-height: 1;
}

.pe-link-btn {
  height: 24px;
  padding: 0 6px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-brand);
  font: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  cursor: pointer;
}

.pe-link-btn:hover {
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-danger-fg);
}

.pe-head-r {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
}

.pe-kbd-hint {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.pe-kbd-hint kbd {
  padding: 0 4px;
  height: 18px;
  line-height: 16px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-2);
  font-family: inherit;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-2);
}

.pe-kbd-hint kbd + span {
  margin-right: 6px;
}

.pe-toggle-btn {
  height: 28px;
  padding: 0 8px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-2);
  font: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

.pe-toggle-btn:hover {
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-1);
}

.pe-toggle-ico {
  transition: transform 160ms ease;
}

.pe-toggle-ico.is-flipped {
  transform: rotate(180deg);
}

.pe-collapse {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
    grid-template-rows 160ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 120ms ease-out;
}

.sk-card.pe-panel.is-expanded .pe-collapse {
  grid-template-rows: 1fr;
  opacity: 1;
}

.pe-collapse-inner {
  min-height: 0;
  overflow: hidden;
}

.pe-body {
  padding: 12px 16px;
  transform: translateY(-4px);
  transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1);
}

.sk-card.pe-panel.is-expanded .pe-body {
  transform: translateY(0);
}

.pe-grid {
  display: grid;
  gap: 12px 10px;
  align-items: end;
  grid-template-columns: 128px minmax(200px, 1.5fr) 92px 84px 96px 112px minmax(150px, 1.25fr) minmax(130px, 1.1fr);
}

.pe-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  position: relative;
}

.pe-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  color: var(--fui-text-3);
  white-space: nowrap;
}

.pe-req {
  color: var(--fui-danger-fg);
  margin-left: 2px;
}

.pe-hint-tag {
  font-size: var(--fui-fs-xs);
  font-weight: 400;
  color: var(--fui-text-disabled);
}

/* 白底带边框录入控件，聚焦蓝色主题描边 */
.pe-ctl {
  width: 100%;
  height: 32px;
  padding: 0 10px;
  box-sizing: border-box;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font-family: inherit;
  font-size: var(--fui-fs-base);
  outline: none;
  transition: border-color 120ms ease, box-shadow 120ms ease;
}

.pe-ctl:hover {
  border-color: var(--fui-text-3);
}

.pe-ctl:focus {
  background-color: var(--fui-neutral-bg-1);
  border-color: var(--fui-stroke-focus-1);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--fui-brand) 16%, transparent);
}

.pe-ctl:disabled {
  background-color: var(--fui-neutral-bg-2);
  border-color: var(--fui-stroke-2);
  color: var(--fui-text-3);
  cursor: not-allowed;
}

.pe-ctl:disabled:hover {
  border-color: var(--fui-stroke-2);
}

.pe-ctl.is-num {
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.pe-ctl.is-invalid,
.pe-code.is-invalid {
  background-color: var(--fui-danger-bg);
  border-color: var(--fui-danger-fg);
}

.pe-ctl::placeholder {
  color: var(--fui-text-3);
}

.pe-datepicker :deep(.p-inputtext) {
  height: 32px;
  padding-top: 0;
  padding-bottom: 0;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-1);
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-base);
  box-shadow: none;
}

.pe-datepicker :deep(.p-inputtext:hover) {
  background-color: var(--fui-neutral-bg-1);
  border-color: var(--fui-text-3);
}

.pe-datepicker :deep(.p-inputtext:focus) {
  background-color: var(--fui-neutral-bg-1);
  border-color: var(--fui-stroke-focus-1);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--fui-brand) 16%, transparent);
}

.pe-address :deep(.fb-combobox-input) {
  height: 32px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-1);
  font-size: var(--fui-fs-base);
  box-shadow: none;
}

.pe-address :deep(.fb-combobox-input:hover) {
  background-color: var(--fui-neutral-bg-1);
  border-color: var(--fui-text-3);
}

.pe-address :deep(.fb-combobox-input:focus) {
  background-color: var(--fui-neutral-bg-1);
  border-color: var(--fui-stroke-focus-1);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--fui-brand) 16%, transparent);
}

.pe-code {
  display: flex;
  align-items: stretch;
  height: 32px;
  overflow: hidden;
  box-sizing: border-box;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-1);
  transition: border-color 120ms ease, box-shadow 120ms ease;
}

.pe-code:hover {
  border-color: var(--fui-text-3);
}

.pe-code:focus-within {
  background-color: var(--fui-neutral-bg-1);
  border-color: var(--fui-stroke-focus-1);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--fui-brand) 16%, transparent);
}

.pe-code.is-locked,
.pe-code.is-locked:hover {
  background-color: var(--fui-neutral-bg-2);
  border-color: var(--fui-stroke-2);
}

.pe-code.is-locked input:disabled {
  color: var(--fui-text-3);
  cursor: not-allowed;
}

.pe-code input {
  flex: 1;
  min-width: 0;
  padding: 0 10px;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--fui-text-1);
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-base);
  font-weight: 600;
}

.pe-code input::placeholder {
  color: var(--fui-text-3);
  font-family: var(--fui-font-base);
  font-weight: 400;
}

.pe-code-btn {
  width: 30px;
  padding: 0;
  border: 0;
  border-left: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

.pe-code-btn:hover,
.pe-code-btn:focus-visible {
  background-color: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}

.pe-code-btn.is-add {
  color: var(--fui-brand);
  font-weight: 600;
}

.pe-code-btn.is-add:hover,
.pe-code-btn.is-add:focus-visible {
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand-hover);
}

.pe-code-btn:disabled,
.pe-code-btn:disabled:hover {
  background-color: var(--fui-neutral-bg-2);
  color: var(--fui-text-disabled);
  cursor: not-allowed;
}

.pe-subtotal {
  height: 32px;
  padding: 0 10px;
  border: 1px dashed var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-2);
  color: var(--fui-text-1);
  display: flex;
  align-items: center;
  justify-content: flex-end;
  white-space: nowrap;
  font-size: var(--fui-fs-base);
  font-weight: 600;
}

.pe-subtotal.is-return {
  background-color: var(--fui-danger-bg);
  border-color: var(--fui-danger-stroke);
  color: var(--fui-danger-fg);
}

.pe-foot {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--fui-stroke-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.pe-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.pe-meta-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  padding: 0 8px;
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  white-space: nowrap;
}

.pe-meta-chip strong {
  font-weight: 600;
  color: var(--fui-text-1);
}

.pe-meta-chip.is-conv {
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.pe-meta-chip.is-conv strong {
  color: var(--fui-brand);
}

.pe-meta-chip.is-invalid {
  background-color: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
}

.pe-meta-chip.is-invalid strong {
  color: var(--fui-danger-fg);
}

.pe-meta-chip.is-inexact {
  background-color: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
}

.pe-meta-chip.is-inexact strong {
  color: var(--fui-warning-fg);
}

.pe-meta-miss {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  padding: 0 8px;
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
  font-size: var(--fui-fs-xs);
}

.pe-meta-hint {
  min-height: 24px;
  height: auto;
  padding: 4px 8px;
  line-height: 16px;
  white-space: normal;
}

.pe-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
  flex-shrink: 0;
}

@media (max-width: 1360px) {
  .pe-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

@media (max-width: 1024px) {
  .pe-kbd-hint {
    display: none;
  }
}

@media (max-width: 820px) {
  .pe-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (prefers-reduced-motion: reduce) {
  .sk-card.pe-panel,
  .pe-head,
  .pe-collapse,
  .pe-body,
  .pe-toggle-ico,
  .pe-ctl,
  .pe-code {
    transition: none;
  }
}
</style>
