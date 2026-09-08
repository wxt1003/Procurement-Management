<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import FbComboboxInput from '../frappe/FbComboboxInput.vue'
import type { PurchaseRecord } from '../../types'
import type { PurchaseEntryForm } from '../../domain/purchasePresentation'
import type { ConversionDisplay, ConvertibleRow } from '../../domain/specConversion'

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
  /** 阶段 4a：只读换算展示。返回 null 表示这一行算不出来，直接不显示 */
  describeConversion: (row: ConvertibleRow) => ConversionDisplay | null
}>()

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
  <section
    class="fb-entry-panel"
    :class="{ 'is-editing': !!editingRecord }"
    role="region"
    aria-label="进货快速录入面板"
  >
    <!-- Header -->
    <div class="fb-panel-hd">
      <div class="fb-panel-title">
        <FluentIcon
          :name="editingRecord ? 'edit' : 'add'"
          :size="16"
          class="fb-panel-icon"
        />
        <template v-if="editingRecord">
          <span class="edit-title-text">正在编辑记录 <strong class="edit-record-id">#{{ editingRecord.id }}</strong></span>
          <span class="edit-mode-badge">
            <FluentIcon name="edit" :size="11" /> 编辑模式
          </span>
        </template>
        <span v-else>新增进货记录</span>
      </div>
      <div class="fb-panel-shortcuts">
        <span><span class="fb-kbd">F1</span> {{ editingRecord ? '更新保存' : '保存提交' }}</span>
        <span><span class="fb-kbd">F2</span> {{ editingRecord ? '取消编辑' : '清空重置' }}</span>
        <span><span class="fb-kbd">Enter</span> 字段流转</span>
      </div>
    </div>

    <!-- Editing Status Banner -->
    <div v-if="editingRecord" class="fb-editing-banner" role="status" aria-live="polite">
      <div class="fb-editing-banner-left">
        <FluentIcon name="info" :size="14" class="editing-banner-icon" />
        <span>
          当前正在修改单号为 <strong class="tnum">#{{ editingRecord.id }}</strong> 的进货记录（原记录：{{ editingRecord.date }} · {{ editingRecord.supplierName || '未知供货商' }} · {{ editingRecord.code }}）
        </span>
      </div>
      <div class="fb-editing-banner-right">
        <button
          type="button"
          class="fb-editing-banner-cancel"
          title="放弃本次修改并返回新增录入"
          @click="emit('reset')"
        >
          放弃修改 (Esc)
        </button>
      </div>
    </div>

    <!-- Body -->
    <div class="fb-entry-body">
      <!-- 8-Column Input Grid -->
      <div class="fb-entry-grid">
        <!-- 1. 进货时间 -->
        <div class="fb-form-field">
          <label class="fb-form-label" for="purchase-entry-date">进货时间</label>
          <input
            v-model="dateString"
            id="purchase-entry-date"
            type="date"
            class="fb-input"
          />
        </div>

        <!-- 2. 商品编号 (回车识别) -->
        <div class="fb-form-field">
          <label class="fb-form-label required" for="purchase-entry-code">商品编号 (回车识别)</label>
          <div class="fb-code-input-box" :class="{ 'is-invalid': codeError }">
            <input
              ref="codeInputRef"
              id="purchase-entry-code"
              v-model="form.code"
              type="text"
              class="tnum"
              :aria-invalid="codeError"
              placeholder="输入编号 回车识别..."
              @keydown.enter.prevent="emit('codeEnter')"
            />
            <button
              type="button"
              class="fb-code-btn"
              title="查找已有商品档案"
              aria-label="查找已有商品档案"
              @click="emit('lookupCode')"
            >
              <FluentIcon name="search" :size="14" />
              <span>查找</span>
            </button>
            <button
              type="button"
              class="fb-code-btn add-btn"
              title="快速新增商品档案"
              aria-label="快速新增商品档案"
              @click="emit('quickAddGoods')"
            >
              <FluentIcon name="add" :size="14" />
              <span>新增</span>
            </button>
          </div>
        </div>

        <!-- 3. 色号（批次号，选填）
             放在编号后面：色号是限定某个编号的批次，两者一起看才有意义。
             **不进 Enter 跳转链**（code → 数量 → 单价 → 地址 → 备注）——
             它是选填的，把高频录入流程多卡一次 Enter 不划算；Tab 可以到达。 -->
        <div class="fb-form-field">
          <label class="fb-form-label" for="purchase-entry-color">色号 (批次)</label>
          <input
            id="purchase-entry-color"
            v-model="form.colorCode"
            type="text"
            class="fb-input"
            placeholder="选填，如 A2"
            title="同一编号色号不同会有色差，用来分辨批次"
          />
        </div>

        <!-- 4. 数量 (负数退货) -->
        <div class="fb-form-field">
          <label class="fb-form-label required" for="purchase-entry-qty">数量 </label>
          <input
            ref="qtyInputRef"
            id="purchase-entry-qty"
            v-model.number="form.qty"
            type="number"
            step="1"
            class="fb-input tnum"
            placeholder="0"
            @keydown.enter.prevent="focusNextEntryInput('qty')"
          />
        </div>

        <!-- 5. 单价 (¥) -->
        <div class="fb-form-field">
          <label class="fb-form-label required" for="purchase-entry-price">单价 (¥)</label>
          <input
            ref="priceInputRef"
            id="purchase-entry-price"
            v-model.number="form.price"
            type="number"
            step="0.01"
            class="fb-input tnum"
            placeholder="0.00"
            :class="{ 'is-invalid': priceError }"
            :aria-invalid="priceError"
            @keydown.enter.prevent="focusNextEntryInput('price')"
          />
        </div>

        <!-- 6. 小计金额 -->
        <div class="fb-form-field">
          <span class="fb-form-label">小计金额</span>
          <div class="fb-subtotal-val" :style="{ color: isReturn ? 'var(--fui-status-danger-fg)' : 'var(--fui-text-1)' }">
            {{ displaySubtotal }}
          </div>
        </div>

        <!-- 7. 收货仓位 / 地址 (可直接输入，也可下拉选择历史地址) -->
        <div class="fb-form-field">
          <label class="fb-form-label" for="purchase-entry-address">收货地址</label>
          <FbComboboxInput
            ref="addressInputRef"
            id="purchase-entry-address"
            aria-label="收货地址"
            v-model="form.address"
            :options="addressSuggestions"
            placeholder="输入或下拉选择地址..."
            @enter="focusNextEntryInput('address')"
          />
        </div>

        <!-- 8. 备注说明 -->
        <div class="fb-form-field">
          <label class="fb-form-label" for="purchase-entry-remark">备注说明</label>
          <input
            ref="remarkInputRef"
            id="purchase-entry-remark"
            v-model="form.remark"
            type="text"
            class="fb-input"
            placeholder="加急、特殊要求等..."
            @keydown.enter.prevent="focusNextEntryInput('remark')"
          />
        </div>
      </div>

      <!-- Footer Row: Recognition Chips + Action Buttons -->
      <div class="fb-entry-footer-row">
        <!-- Material Recognition Feedback Bar -->
        <div class="fb-recognition-bar" role="status" aria-live="polite">
          <div class="fb-recognition-tag">
            <FluentIcon name="sparkles" :size="14" />
            <span>匹配信息</span>
          </div>

          <!-- Matched State -->
          <template v-if="hasAutofill && form.supplierName">
            <div class="fb-recognition-chips">
              <span class="fb-chip supplier" :class="{ 'is-invalid': supplierError }" title="识别供货商">
                <FluentIcon name="building-store" :size="14" />
                <span class="chip-label">供货商:</span>
                <strong>{{ form.supplierName }}</strong>
              </span>
              <span v-if="form.spec" class="fb-chip spec" :class="{ 'is-invalid': specError }" title="识别规格型号">
                <FluentIcon name="ruler" :size="14" />
                <span class="chip-label">规格:</span>
                <strong>{{ formatSpec(form.spec, form.specUnit) }}</strong>
              </span>
              <span v-if="form.unit" class="fb-chip unit" :class="{ 'is-invalid': unitError }" title="识别单位">
                <FluentIcon name="box" :size="14" />
                <span class="chip-label">单位:</span>
                <strong>{{ form.unit }}</strong>
              </span>
              <span
                v-if="conversion"
                class="fb-chip conversion"
                :class="{ 'is-inexact': !conversion.exact }"
                :title="conversion.exact
                  ? '按规格换算，仅供核对，不参与金额计算'
                  : `除不尽：可能是换算录错了，也可能是厂家允许不足一整${conversion.baseUnit}`"
              >
                <FluentIcon name="ruler" :size="14" />
                <span class="chip-label">换算:</span>
                <strong>{{ conversion.boxText }}</strong>
                <span v-if="conversion.weightText" class="chip-weight">{{ conversion.weightText }}</span>
              </span>
            </div>
          </template>

          <!-- Miss State -->
          <template v-else-if="goodsLookupMiss">
            <div class="fb-recognition-miss">
              <FluentIcon name="warning" :size="14" />
              <span>未匹配到商品编号「<strong class="tnum">{{ form.code.trim() }}</strong>」，可点击“新增”录入档案</span>
            </div>
          </template>

          <!-- Idle State -->
          <template v-else>
            <div class="fb-recognition-idle">
              <FluentIcon name="info" :size="14" />
              <span>输入商品编号后回车（Enter），系统将即时核验商品档案并自动带出供货商与参考单价</span>
            </div>
          </template>
        </div>

        <!-- Action Buttons -->
        <div class="fb-entry-actions">
          <button
            type="button"
            class="fb-btn"
            :class="{ 'edit-cancel-btn': !!editingRecord }"
            :title="editingRecord ? '取消编辑并恢复新增 (快捷键 F2 或 Esc)' : '清空录入表单 (快捷键 F2)'"
            @click="emit('reset')"
          >
            <FluentIcon :name="editingRecord ? 'dismiss' : 'refresh'" :size="14" />
            {{ editingRecord ? '取消编辑 (F2)' : '清空 (F2)' }}
          </button>
          <button
            type="button"
            class="fb-btn primary"
            :class="{ 'edit-save-btn': !!editingRecord }"
            :title="editingRecord ? '更新进货记录 (快捷键 F1)' : '保存进货记录 (快捷键 F1)'"
            @click="emit('save')"
          >
            <FluentIcon :name="editingRecord ? 'checkmark-circle' : 'save'" :size="14" />
            {{ editingRecord ? '更新进货记录 (F1)' : '保存进货记录 (F1)' }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>
