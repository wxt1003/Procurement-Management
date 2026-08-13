<script setup lang="ts">
import { nextTick, ref } from 'vue'
import AutoComplete from 'primevue/autocomplete'
import DatePicker from 'primevue/datepicker'
import InputNumber from 'primevue/inputnumber'
import InputText from 'primevue/inputtext'
import type { PurchaseRecord } from '../../types'
import type { PurchaseEntryForm } from '../../domain/purchasePresentation'

export type PurchaseEntryPanelExpose = {
  focusCodeInput: () => void
  focusNextEntryInput: (current: 'code' | 'qty' | 'price' | 'address' | 'remark') => void
}

defineProps<{
  form: PurchaseEntryForm
  editingRecord: PurchaseRecord | null
  codeError: boolean
  supplierError: boolean
  specError: boolean
  unitError: boolean
  priceError: boolean
  hasAutofill: boolean
  goodsLookupMiss: boolean
  addressSuggestions: string[]
  subtotal: number | null
  formatSpec: (spec: string, specUnit?: string | null) => string
}>()

const emit = defineEmits<{
  codeEnter: []
  lookupCode: []
  quickAddGoods: []
  searchAddresses: [event: { query: string }]
  save: []
  reset: []
}>()

const codeInput = ref<any>(null)
const qtyInput = ref<any>(null)
const priceInput = ref<any>(null)
const addressInput = ref<any>(null)
const remarkInput = ref<any>(null)

function focusInput(inputRef: any) {
  const target = inputRef?.value
  const input = target?.$el?.querySelector?.('input') ?? target?.input ?? target?.$el ?? target
  input?.focus?.()
  input?.select?.()
}

function focusCodeInput() {
  nextTick(() => focusInput(codeInput))
}

function focusNextEntryInput(current: 'code' | 'qty' | 'price' | 'address' | 'remark') {
  if (current === 'code') focusInput(qtyInput)
  else if (current === 'qty') focusInput(priceInput)
  else if (current === 'price') focusInput(addressInput)
  else if (current === 'address') focusInput(remarkInput)
  else focusInput(codeInput)
}

defineExpose<PurchaseEntryPanelExpose>({ focusCodeInput, focusNextEntryInput })
</script>

<template>
  <section class="form-panel">
    <header class="form-panel-hd">
      <div class="panel-title-wrap">
        <i class="ti ti-plus"></i>
        <span class="form-panel-title">{{ editingRecord ? '编辑进货记录' : '新增进货记录' }}</span>
      </div>
      <span v-if="editingRecord" class="entry-edit-pill" role="status" aria-live="polite">
        <i class="ti ti-pencil"></i>
        <span>正在编辑</span>
        <span class="entry-edit-pill-meta">{{ editingRecord.date }} · {{ editingRecord.code }}</span>
      </span>
      <span class="form-panel-hint"><span><kbd>F1</kbd> 保存</span><span><kbd>F2</kbd> 清空</span></span>
    </header>

    <div class="entry-form">
      <div class="entry-main">
        <div class="entry-row">
          <div class="entry-field f-date">
            <label class="entry-label">进货时间</label>
            <DatePicker v-model="form.date" date-format="yy/mm/dd" show-icon icon-display="input" class="entry-input" />
          </div>
          <div class="entry-field f-code">
            <label class="entry-label is-req">商品编号</label>
            <div class="entry-code-wrap" :class="{ 'is-invalid': codeError }">
              <InputText ref="codeInput" v-model="form.code" placeholder="输入商品编号 回车查询..." class="entry-code-input" @keydown.enter.prevent="emit('codeEnter')" />
              <button type="button" class="entry-code-btn" v-tooltip.top="'回车或点击自动查询'" @click="emit('lookupCode')"><i class="ti ti-bolt"></i><span>查询</span></button>
              <button type="button" class="entry-code-btn entry-code-add-btn" v-tooltip.top="'快速新增商品'" @click="emit('quickAddGoods')"><i class="ti ti-plus"></i><span>新增</span></button>
            </div>
          </div>
          <div class="entry-field f-qty">
            <label class="entry-label is-req">数量</label>
            <InputNumber ref="qtyInput" v-model="form.qty" :allow-empty="true" :min-fraction-digits="0" :max-fraction-digits="2" placeholder="0" class="entry-input" @keydown.enter.prevent="focusNextEntryInput('qty')" />
          </div>
          <div class="entry-field f-price">
            <label class="entry-label is-req">单价</label>
            <InputNumber ref="priceInput" v-model="form.price" :min="0" :allow-empty="true" :max-fraction-digits="2" mode="currency" currency="CNY" locale="zh-CN" placeholder="¥0.00" :class="['entry-input', { 'p-invalid': priceError }]" @keydown.enter.prevent="focusNextEntryInput('price')" />
          </div>
        </div>

        <div class="entry-autofill" :class="{ 'is-empty': !hasAutofill && !goodsLookupMiss, 'is-miss': goodsLookupMiss, 'is-invalid': supplierError || specError || unitError }">
          <template v-if="hasAutofill">
            <span class="entry-autofill-label"><i class="ti ti-sparkles"></i>识别信息</span>
            <span v-if="form.supplierName" class="entry-chip is-supplier" :class="{ 'is-invalid': supplierError }" v-tooltip.top="form.supplierName" :aria-label="`供货商：${form.supplierName}`"><i class="ti ti-building-store"></i>{{ form.supplierName }}</span>
            <span v-if="form.supplierName && (form.spec || form.unit)" class="entry-autofill-divider" aria-hidden="true"></span>
            <span v-if="form.spec" class="entry-chip" :class="{ 'is-invalid': specError }"><i class="ti ti-ruler-measure"></i>{{ formatSpec(form.spec, form.specUnit) }}</span>
            <span v-if="form.spec && form.unit" class="entry-autofill-divider" aria-hidden="true"></span>
            <span v-if="form.unit" class="entry-chip is-unit" :class="{ 'is-invalid': unitError }"><i class="ti ti-package"></i>{{ form.unit }}</span>
            <button type="button" class="entry-autofill-add-link" @click="emit('quickAddGoods')">信息不正确？点击新增</button>
          </template>
          <span v-else-if="goodsLookupMiss" class="entry-autofill-miss"><i class="ti ti-alert-triangle"></i>未匹配到商品编号「{{ form.code.trim() }}」，请检查编号或点击“新增”创建商品档案</span>
          <span v-else class="entry-autofill-hint"><i class="ti ti-info-circle"></i>输入编号回车后将在此显示商品信息（供货商、规格、单位）</span>
        </div>

        <div class="entry-row entry-row-secondary">
          <div class="entry-field f-address">
            <label class="entry-label">收货地址</label>
            <AutoComplete ref="addressInput" v-model="form.address" :suggestions="addressSuggestions" placeholder="收货地址（可选）" class="entry-input entry-address" dropdown :input-style="{ width: '100%' }" empty-search-message="无匹配地址" @complete="emit('searchAddresses', $event)" @keydown.enter.prevent="focusNextEntryInput('address')" />
          </div>
          <div class="entry-field f-remark">
            <label class="entry-label">备注</label>
            <InputText ref="remarkInput" v-model="form.remark" placeholder="添加备注信息（可选）" class="entry-input" @keydown.enter.prevent="focusNextEntryInput('remark')" />
          </div>
        </div>
      </div>

      <aside class="entry-aside">
        <div class="entry-field entry-subtotal"><div class="entry-subtotal-box"><span class="entry-subtotal-label">小计金额</span><span class="entry-subtotal-value">{{ subtotal != null ? `¥${subtotal.toFixed(2)}` : '¥0.00' }}</span></div></div>
        <button type="button" class="entry-action-btn entry-commit-btn" @click="emit('save')"><i class="ti ti-device-floppy"></i><span>{{ editingRecord ? '更新记录' : '保存记录' }}</span><kbd class="entry-action-kbd">F1</kbd></button>
        <button type="button" class="entry-action-btn entry-reset-btn" v-tooltip.bottom="editingRecord ? '取消编辑 (F2)' : '重置表单 (F2)'" @click="emit('reset')"><i class="ti ti-refresh"></i><span>{{ editingRecord ? '取消编辑' : '重置表单' }}</span><kbd class="entry-action-kbd">F2</kbd></button>
      </aside>
    </div>
  </section>
</template>
