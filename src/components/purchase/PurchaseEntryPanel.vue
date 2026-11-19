<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import Button from 'primevue/button'
import DatePicker from 'primevue/datepicker'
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
  saving?: boolean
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
    class="sk-card pe-panel"
    :class="{ 'is-editing': !!editingRecord }"
    role="region"
    aria-label="进货快速录入面板"
  >
    <header class="sk-card-head pe-head">
      <div class="pe-title">
        <FluentIcon :name="editingRecord ? 'edit' : 'add'" :size="16" class="pe-title-icon" />
        <template v-if="editingRecord">
          <span>正在编辑记录 <strong class="pe-record-id">#{{ editingRecord.id }}</strong></span>
          <span class="pe-badge">编辑模式</span>
        </template>
        <span v-else>新增进货记录</span>
      </div>
      <div class="pe-shortcuts">
        <span><kbd class="fb-kbd">F1</kbd> {{ editingRecord ? '更新保存' : '保存提交' }}</span>
        <span><kbd class="fb-kbd">F2</kbd> {{ editingRecord ? '取消编辑' : '清空重置' }}</span>
        <span><kbd class="fb-kbd">Enter</kbd> 字段流转</span>
      </div>
    </header>

    <div v-if="editingRecord" class="pe-banner" role="status" aria-live="polite">
      <FluentIcon name="info" :size="14" class="pe-banner-icon" />
      <span class="pe-banner-text">
        当前正在修改单号为 <strong class="tnum">#{{ editingRecord.id }}</strong> 的进货记录（原记录：{{ editingRecord.date }} · {{ editingRecord.supplierName || '未知供货商' }} · {{ editingRecord.code }}）
      </span>
      <button type="button" class="pe-banner-cancel" title="放弃本次修改并返回新增录入" @click="emit('reset')">
        放弃修改 (Esc)
      </button>
    </div>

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
            class="pe-datepicker"
            aria-label="进货时间"
          />
        </div>

        <div class="pe-field">
          <label class="pe-label is-required" for="purchase-entry-code">商品编号 (回车识别)</label>
          <div class="pe-code" :class="{ 'is-invalid': codeError }">
            <input
              id="purchase-entry-code"
              ref="codeInputRef"
              v-model="form.code"
              type="text"
              class="tnum"
              :aria-invalid="codeError"
              placeholder="输入编号 回车识别..."
              @keydown.enter.prevent="emit('codeEnter')"
            />
            <button type="button" class="pe-code-btn" title="查找已有商品档案" aria-label="查找已有商品档案" @click="emit('lookupCode')">
              <FluentIcon name="search" :size="14" />
              <span>查找</span>
            </button>
            <button type="button" class="pe-code-btn is-add" title="快速新增商品档案" aria-label="快速新增商品档案" @click="emit('quickAddGoods')">
              <FluentIcon name="add" :size="14" />
              <span>新增</span>
            </button>
          </div>
        </div>

        <!-- 色号（批次号，选填）
             放在编号后面：色号是限定某个编号的批次，两者一起看才有意义。
             **不进 Enter 跳转链**（code → 数量 → 单价 → 地址 → 备注）——
             它是选填的，把高频录入流程多卡一次 Enter 不划算；Tab 可以到达。 -->
        <div class="pe-field">
          <label class="pe-label" for="purchase-entry-color">色号 (批次)</label>
          <input
            id="purchase-entry-color"
            v-model="form.colorCode"
            type="text"
            class="pe-input"
            placeholder="选填"
            title="同一编号色号不同会有色差，用来分辨批次"
          />
        </div>

        <div class="pe-field">
          <label class="pe-label is-required" for="purchase-entry-qty">数量</label>
          <input
            id="purchase-entry-qty"
            ref="qtyInputRef"
            v-model.number="form.qty"
            type="number"
            step="1"
            class="pe-input tnum"
            placeholder="0"
            @keydown.enter.prevent="focusNextEntryInput('qty')"
          />
        </div>

        <div class="pe-field">
          <label class="pe-label is-required" for="purchase-entry-price">单价 (¥)</label>
          <input
            id="purchase-entry-price"
            ref="priceInputRef"
            v-model.number="form.price"
            type="number"
            step="0.01"
            class="pe-input tnum"
            placeholder="0.00"
            :class="{ 'is-invalid': priceError }"
            :aria-invalid="priceError"
            @keydown.enter.prevent="focusNextEntryInput('price')"
          />
        </div>

        <div class="pe-field">
          <span class="pe-label">小计金额</span>
          <div class="pe-subtotal" :class="{ 'is-return': isReturn }">{{ displaySubtotal }}</div>
        </div>

        <!-- 收货地址：可直接输入，也可下拉选择历史地址 -->
        <div class="pe-field">
          <label class="pe-label" for="purchase-entry-address">收货地址</label>
          <FbComboboxInput
            id="purchase-entry-address"
            ref="addressInputRef"
            v-model="form.address"
            aria-label="收货地址"
            :options="addressSuggestions"
            placeholder="输入或下拉选择地址..."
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
            class="pe-input"
            placeholder="加急、特殊要求等..."
            @keydown.enter.prevent="focusNextEntryInput('remark')"
          />
        </div>
      </div>

      <!-- 底部：识别结果 + 保存 / 清空 -->
      <div class="pe-foot">
        <div class="pe-recognition" role="status" aria-live="polite">
          <span class="pe-recognition-tag">
            <FluentIcon name="sparkle" :size="14" />
            <span>匹配信息</span>
          </span>

          <div v-if="hasAutofill && form.supplierName" class="pe-chips">
            <span class="pe-chip" :class="{ 'is-invalid': supplierError }" title="识别供货商">
              <FluentIcon name="building-shop" :size="14" />
              <span class="pe-chip-label">供货商:</span>
              <strong>{{ form.supplierName }}</strong>
            </span>
            <span v-if="form.spec" class="pe-chip" :class="{ 'is-invalid': specError }" title="识别规格型号">
              <FluentIcon name="ruler" :size="14" />
              <span class="pe-chip-label">规格:</span>
              <strong>{{ formatSpec(form.spec, form.specUnit) }}</strong>
            </span>
            <span v-if="form.unit" class="pe-chip" :class="{ 'is-invalid': unitError }" title="识别单位">
              <FluentIcon name="box" :size="14" />
              <span class="pe-chip-label">单位:</span>
              <strong>{{ form.unit }}</strong>
            </span>
            <span
              v-if="conversion"
              class="pe-chip"
              :class="{ 'is-inexact': !conversion.exact }"
              :title="conversion.exact
                ? '按规格换算，仅供核对，不参与金额计算'
                : `除不尽：可能是换算录错了，也可能是厂家允许不足一整${conversion.baseUnit}`"
            >
              <FluentIcon name="ruler" :size="14" />
              <span class="pe-chip-label">换算:</span>
              <strong>{{ conversion.boxText }}</strong>
              <span v-if="conversion.weightText" class="pe-chip-label">{{ conversion.weightText }}</span>
            </span>
          </div>

          <span v-else-if="goodsLookupMiss" class="pe-miss">
            <FluentIcon name="warning" :size="14" />
            <span>未匹配到商品编号「<strong class="tnum">{{ form.code.trim() }}</strong>」，可点击“新增”录入档案</span>
          </span>

          <span v-else class="pe-idle">
            <FluentIcon name="info" :size="14" />
            <span>输入商品编号后回车（Enter），系统将即时核验商品档案并自动带出供货商与参考单价</span>
          </span>
        </div>

        <div class="pe-actions">
          <Button
            size="small" severity="secondary" outlined
            :disabled="saving"
            :title="editingRecord ? '取消编辑并恢复新增 (快捷键 F2 或 Esc)' : '清空录入表单 (快捷键 F2)'"
            @click="emit('reset')"
          >
            <FluentIcon :name="editingRecord ? 'dismiss' : 'sync'" :size="14" />
            <span>{{ editingRecord ? '取消编辑 (F2)' : '清空 (F2)' }}</span>
          </Button>
          <Button
            size="small"
            :loading="saving"
            :disabled="saving"
            :title="editingRecord ? '更新进货记录 (快捷键 F1)' : '保存进货记录 (快捷键 F1)'"
            @click="emit('save')"
          >
            <FluentIcon :name="editingRecord ? 'checkmark-circle' : 'save'" :size="14" />
            <span>{{ editingRecord ? '更新进货记录 (F1)' : '保存进货记录 (F1)' }}</span>
          </Button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped src="../stock/stock-page.css"></style>
<style scoped>
/* 常驻录入卡：外壳与标题栏复用 stock-page.css 的 .sk-card / .sk-card-head（随 --fui-card-head-bg 走）；
   仅覆写不随列表拉伸、下拉不被 overflow:hidden 裁切及编辑态浅蓝头 */
.sk-card.pe-panel { flex: none; overflow: visible; transition: border-color 150ms ease; }
.sk-card.pe-panel.is-editing { border-color: var(--fui-brand); }

.sk-card-head.pe-head { border-radius: var(--fui-radius-lg) var(--fui-radius-lg) 0 0; }
.sk-card.pe-panel.is-editing .sk-card-head.pe-head {
  background-color: var(--fui-info-bg);
  border-bottom-color: var(--fui-info-stroke);
}
.pe-title { display: flex; align-items: center; gap: 6px; font-size: var(--fui-fs-base); font-weight: 600; color: var(--fui-text-1); }
.pe-title-icon { color: var(--fui-brand); }
.pe-record-id { font-family: var(--fui-font-number); color: var(--fui-brand); }
.pe-badge {
  margin-left: 6px; padding: 0 8px; line-height: 18px;
  border: 1px solid var(--fui-info-stroke); border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-1); color: var(--fui-info-fg);
  font-size: var(--fui-fs-xs); font-weight: 600;
}
.pe-shortcuts { display: flex; align-items: center; gap: 10px; font-size: var(--fui-fs-xs); color: var(--fui-text-3); white-space: nowrap; }

.pe-banner {
  display: flex; align-items: center; gap: 6px;
  padding: 6px 16px;
  border-bottom: 1px solid var(--fui-info-stroke);
  background: var(--fui-info-bg);
  font-size: var(--fui-fs-sm); color: var(--fui-info-fg);
}
.pe-banner-icon { flex-shrink: 0; }
.pe-banner-text { flex: 1; min-width: 0; }
.pe-banner-cancel {
  flex-shrink: 0; padding: 0; border: none; background: transparent;
  color: var(--fui-brand); font: inherit; font-weight: 600; text-decoration: underline; cursor: pointer;
}
.pe-banner-cancel:hover { color: var(--fui-danger-fg); }

.pe-body { display: flex; flex-direction: column; gap: 12px; padding: 12px 16px; }

/* 日期 / 编号 / 色号 / 数量 / 单价 / 小计 / 地址 / 备注 */
.pe-grid {
  display: grid;
  grid-template-columns: 136px minmax(240px, 1.3fr) 96px 88px 88px 100px minmax(170px, 1.2fr) minmax(130px, 1fr);
  gap: 8px;
  align-items: end;
}
.pe-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.pe-label { font-size: var(--fui-fs-sm); font-weight: 500; color: var(--fui-text-2); white-space: nowrap; }
.pe-label.is-required::after { content: ' *'; color: var(--fui-danger-fg); }

.pe-datepicker :deep(.p-inputtext) {
  height: 32px;
  padding-top: 0;
  padding-bottom: 0;
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-base);
}

.pe-input {
  width: 100%; height: 32px; padding: 0 8px; box-sizing: border-box;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1);
  font-family: inherit; font-size: var(--fui-fs-base); outline: none;
}
.pe-input.tnum { font-family: var(--fui-font-number); }
.pe-input:hover { border-color: var(--fui-text-3); }
.pe-input:focus { border-color: var(--fui-stroke-focus-1); }
.pe-input.is-invalid { border-color: var(--fui-danger-fg); }
.pe-input::placeholder { color: var(--fui-text-3); }

/* 编号框：输入 + 「查找」「新增」两个嵌在框里的按钮 */
.pe-code {
  display: flex; height: 32px; overflow: hidden; box-sizing: border-box;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-1);
}
.pe-code:hover { border-color: var(--fui-text-3); }
.pe-code:focus-within { border-color: var(--fui-stroke-focus-1); }
.pe-code.is-invalid { border-color: var(--fui-danger-fg); }
.pe-code input {
  flex: 1; min-width: 0; padding: 0 8px;
  border: 0; outline: 0; background: transparent; color: var(--fui-text-1);
  font-family: var(--fui-font-number); font-size: var(--fui-fs-base); font-weight: 600;
}
.pe-code input::placeholder { color: var(--fui-text-3); font-family: var(--fui-font-base); font-weight: 400; }
.pe-code-btn {
  display: flex; align-items: center; gap: 2px; padding: 0 8px;
  border: 0; border-left: 1px solid var(--fui-stroke-subtle); outline: 0;
  background: var(--fui-neutral-bg-2); color: var(--fui-text-2);
  font: inherit; font-size: var(--fui-fs-sm); font-weight: 500; white-space: nowrap; cursor: pointer;
}
.pe-code-btn:hover,
.pe-code-btn:focus-visible { background: var(--fui-neutral-hover); color: var(--fui-text-1); }
.pe-code-btn.is-add { color: var(--fui-brand); font-weight: 600; }
.pe-code-btn.is-add:hover,
.pe-code-btn.is-add:focus-visible { background: var(--fui-brand-subtle); color: var(--fui-brand-hover); }

.pe-subtotal {
  height: 32px; line-height: 30px; padding: 0 8px; box-sizing: border-box; text-align: right;
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2); color: var(--fui-text-1);
  font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; font-size: var(--fui-fs-base); font-weight: 600;
}
.pe-subtotal.is-return { color: var(--fui-danger-fg); }

.pe-foot {
  display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  padding-top: 8px; border-top: 1px solid var(--fui-stroke-subtle);
}
.pe-recognition { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.pe-recognition-tag { display: inline-flex; align-items: center; gap: 4px; font-size: var(--fui-fs-sm); font-weight: 600; color: var(--fui-brand); white-space: nowrap; }
.pe-chips { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.pe-chip {
  display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px;
  border: 1px solid var(--fui-brand-border); border-radius: var(--fui-radius-full);
  background-color: var(--fui-brand-subtle); color: var(--fui-brand-foreground);
  font-size: var(--fui-fs-sm); line-height: 18px; font-weight: 500; white-space: nowrap;
}
.pe-chip strong { font-weight: 600; color: var(--fui-text-1); }
.pe-chip-label { font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.pe-chip.is-invalid { border-color: var(--fui-danger-stroke); background-color: var(--fui-danger-bg); color: var(--fui-danger-fg); }
.pe-chip.is-inexact { border-color: var(--fui-warning-stroke); background-color: var(--fui-warning-bg); color: var(--fui-warning-fg); }
.pe-miss {
  display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px;
  border: 1px solid var(--fui-warning-stroke); border-radius: var(--fui-radius-full);
  background-color: var(--fui-warning-bg); color: var(--fui-warning-fg);
  font-size: var(--fui-fs-sm); font-weight: 500;
}
.pe-idle { display: inline-flex; align-items: center; gap: 4px; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.pe-actions { display: flex; align-items: center; gap: 8px; margin-left: auto; flex-shrink: 0; }

@media (max-width: 1280px) {
  .pe-grid { grid-template-columns: 136px 1fr 96px 88px 88px 100px 1fr; }
}
@media (max-width: 1024px) {
  .pe-grid { grid-template-columns: 1fr 1fr; }
  .pe-shortcuts { display: none; }
}
</style>
