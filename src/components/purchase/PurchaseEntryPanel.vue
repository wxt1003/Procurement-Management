<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import FbComboboxInput from '../frappe/FbComboboxInput.vue'
import type { PurchaseRecord } from '../../types'
import type { PurchaseEntryForm } from '../../domain/purchasePresentation'

export type PurchaseEntryPanelExpose = {
  focusCodeInput: () => void
  focusNextEntryInput: (current: 'code' | 'qty' | 'price' | 'address' | 'remark') => void
}

const props = defineProps<{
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

const codeInputRef = ref<HTMLInputElement | null>(null)
const qtyInputRef = ref<HTMLInputElement | null>(null)
const priceInputRef = ref<HTMLInputElement | null>(null)
const addressInputRef = ref<InstanceType<typeof FbComboboxInput> | null>(null)
const remarkInputRef = ref<HTMLInputElement | null>(null)

// Date string formatter for input[type="date"]
const dateString = computed({
  get() {
    if (!props.form.date) return ''
    const d = props.form.date instanceof Date ? props.form.date : new Date(props.form.date)
    if (isNaN(d.getTime())) return ''
    const y = d.getFullYear()
    const m = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    return `${y}-${m}-${day}`
  },
  set(val: string) {
    if (!val) return
    const [y, m, d] = val.split('-').map(Number)
    props.form.date = new Date(y, m - 1, d)
  },
})

// Subtotal display string
const displaySubtotal = computed(() => {
  const q = Number(props.form.qty || 0)
  const p = Number(props.form.price || 0)
  const sub = q * p
  if (isNaN(sub) || (!props.form.qty && !props.form.price)) return '¥0.00'
  if (q < 0 || sub < 0) {
    return `(¥${Math.abs(sub).toFixed(2)})`
  }
  return `¥${sub.toFixed(2)}`
})

const isReturn = computed(() => Number(props.form.qty || 0) < 0)

function focusCodeInput() {
  nextTick(() => {
    codeInputRef.value?.focus()
    codeInputRef.value?.select()
  })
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
    focusCodeInput()
  }
}

defineExpose<PurchaseEntryPanelExpose>({ focusCodeInput, focusNextEntryInput })
</script>

<template>
  <section class="fb-entry-panel">
    <!-- Header -->
    <div class="fb-panel-hd">
      <div class="fb-panel-title">
        <i class="ti ti-plus" style="color: var(--primary-bg, #171717)"></i>
        <span>{{ editingRecord ? `正在编辑记录 #${editingRecord.id}` : '新增进货记录' }}</span>
      </div>
      <div class="fb-panel-shortcuts">
        <span><span class="fb-kbd">F1</span> 保存提交</span>
        <span><span class="fb-kbd">F2</span> 清空重置</span>
        <span><span class="fb-kbd">Enter</span> 字段流转</span>
      </div>
    </div>

    <!-- Body -->
    <div class="fb-entry-body">
      <!-- 7-Column Input Grid -->
      <div class="fb-entry-grid">
        <!-- 1. 进货时间 -->
        <div class="fb-form-field">
          <label class="fb-form-label">进货时间</label>
          <input
            v-model="dateString"
            type="date"
            class="fb-input"
          />
        </div>

        <!-- 2. 商品编号 (回车识别) -->
        <div class="fb-form-field">
          <label class="fb-form-label required">商品编号 (回车识别)</label>
          <div class="fb-code-input-box" :class="{ 'is-invalid': codeError }">
            <input
              ref="codeInputRef"
              v-model="form.code"
              type="text"
              class="tnum"
              placeholder="输入编号 回车识别..."
              @keydown.enter.prevent="emit('codeEnter')"
            />
            <button
              type="button"
              class="fb-code-btn"
              title="查找已有商品档案"
              @click="emit('lookupCode')"
            >
              <i class="ti ti-search"></i>
              <span>查找</span>
            </button>
            <button
              type="button"
              class="fb-code-btn add-btn"
              title="快速新增商品档案"
              @click="emit('quickAddGoods')"
            >
              <i class="ti ti-plus"></i>
              <span>新增</span>
            </button>
          </div>
        </div>

        <!-- 3. 数量 (负数退货) -->
        <div class="fb-form-field">
          <label class="fb-form-label required">数量 (负数退货)</label>
          <input
            ref="qtyInputRef"
            v-model.number="form.qty"
            type="number"
            step="1"
            class="fb-input tnum"
            placeholder="0"
            @keydown.enter.prevent="focusNextEntryInput('qty')"
          />
        </div>

        <!-- 4. 单价 (¥) -->
        <div class="fb-form-field">
          <label class="fb-form-label required">单价 (¥)</label>
          <input
            ref="priceInputRef"
            v-model.number="form.price"
            type="number"
            step="0.01"
            class="fb-input tnum"
            placeholder="0.00"
            :class="{ 'is-invalid': priceError }"
            @keydown.enter.prevent="focusNextEntryInput('price')"
          />
        </div>

        <!-- 5. 小计金额 -->
        <div class="fb-form-field">
          <label class="fb-form-label">小计金额</label>
          <div class="fb-subtotal-val" :style="{ color: isReturn ? 'var(--red-600, #C72525)' : 'var(--text, #171717)' }">
            {{ displaySubtotal }}
          </div>
        </div>

        <!-- 6. 收货仓位 / 地址 (可直接输入，也可下拉选择历史地址) -->
        <div class="fb-form-field">
          <label class="fb-form-label">收货地址</label>
          <FbComboboxInput
            ref="addressInputRef"
            v-model="form.address"
            :options="addressSuggestions"
            placeholder="输入或下拉选择地址..."
            @enter="focusNextEntryInput('address')"
          />
        </div>

        <!-- 7. 备注说明 -->
        <div class="fb-form-field">
          <label class="fb-form-label">备注说明</label>
          <input
            ref="remarkInputRef"
            v-model="form.remark"
            type="text"
            class="fb-input"
            placeholder="加急、特殊要求等..."
            @keydown.enter.prevent="focusNextEntryInput('remark')"
          />
        </div>
      </div>

      <!-- Footer Row: Recognition Chips + Buttons -->
      <div class="fb-entry-footer-row">
        <div class="fb-autofill-bar" style="border: 0; padding: 0; background: transparent; flex: 1">
          <span style="font-size: 12px; color: var(--text-faint, #999999); display: flex; align-items: center; gap: 4px">
            <i class="ti ti-sparkles" style="color: var(--blue-600, #1E8AE6)"></i> 物料识别：
          </span>
          <template v-if="hasAutofill && form.supplierName">
            <span class="fb-chip" :class="{ 'is-invalid': supplierError }">
              <i class="ti ti-building-store"></i>{{ form.supplierName }}
            </span>
            <span v-if="form.spec" class="fb-chip" :class="{ 'is-invalid': specError }">
              <i class="ti ti-ruler-measure"></i>{{ formatSpec(form.spec, form.specUnit) }}
            </span>
            <span v-if="form.unit" class="fb-chip" :class="{ 'is-invalid': unitError }">
              <i class="ti ti-package"></i>{{ form.unit }}
            </span>
          </template>
          <template v-else-if="goodsLookupMiss">
            <span style="color: var(--orange-600, #CC5A09); font-size: 12px; font-weight: 400">
              <i class="ti ti-alert-circle"></i> 未匹配到商品编号「{{ form.code.trim() }}」，可点击“新增”录入
            </span>
          </template>
          <template v-else>
            <span style="color: var(--text-faint, #999999); font-size: 12px">
              输入商品编号回车后自动带出档案与参考单价
            </span>
          </template>
        </div>

        <div style="display: flex; gap: 8px; align-items: center; margin-left: auto">
          <button
            type="button"
            class="fb-btn"
            title="清空录入表单 (快捷键 F2)"
            @click="emit('reset')"
          >
            <i class="ti ti-refresh"></i> 清空 (F2)
          </button>
          <button
            type="button"
            class="fb-btn primary"
            :title="editingRecord ? '更新记录 (快捷键 F1)' : '保存提交 (快捷键 F1)'"
            @click="emit('save')"
          >
            <i class="ti ti-device-floppy"></i> {{ editingRecord ? '更新进货记录 (F1)' : '保存进货记录 (F1)' }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

