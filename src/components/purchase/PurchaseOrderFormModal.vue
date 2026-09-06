<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import { useToast } from 'primevue/usetoast'
import FbSearchSelect from '../frappe/FbSearchSelect.vue'
import GoodsPickerModal from './GoodsPickerModal.vue'
import GoodsFormModal from '../goods/GoodsFormModal.vue'
import { createGoods, searchByCode } from '../../services/goodsService'
import { errMsg } from '../../utils/errors'
import { getNextPurchaseOrderNo } from '../../services/purchaseOrderService'
import type {
  Goods,
  PurchaseOrderDetail,
  PurchaseOrderDraft,
  PurchaseOrderItemDraft,
  Supplier,
} from '../../types'

const props = defineProps<{
  visible: boolean
  editing: PurchaseOrderDetail | null
  suppliers: Supplier[]
  goodsUnits: string[]
  goodsSpecs: string[]
  saving: boolean
}>()

const emit = defineEmits<{
  close: []
  save: [draft: PurchaseOrderDraft]
  goodsMetaChanged: []
}>()

const toast = useToast()

type ItemRow = PurchaseOrderItemDraft & { key: number }

let rowKeySeed = 0

function todayIso() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

// ─── 单头 ────────────────────────────────────────────────────────────────
const orderNo = ref('')
const date = ref(todayIso())
const supplierName = ref('')
const supplierId = ref(0)
const remark = ref('')
const rows = ref<ItemRow[]>([])
const error = ref('')

const isEdit = computed(() => Boolean(props.editing))

// ─── 录入行：编号回车识别，与直发进货同一套交互 ──────────────────────────
const draft = ref({ goodsId: 0, code: '', spec: '', specUnit: '', unit: '', qty: null as number | null, price: null as number | null, remark: '' })
const matched = ref(false)
const lookupMiss = ref(false)
const matchedSupplier = ref('')
/** 上一次执行识别的编号，用来判断录入行的自动填充是否已经过期 */
const lastLookupCode = ref('')
const codeInputRef = ref<HTMLInputElement | null>(null)
const qtyInputRef = ref<HTMLInputElement | null>(null)
const pickerVisible = ref(false)
const pickerGoods = ref<Goods[]>([])

// Esc 只在没东西可丢时才关弹窗：商品选择器开着时 Esc 该只关选择器，
// 已经录进明细的编号也不能被一次误触清空。
const canEscapeClose = computed(() =>
  !pickerVisible.value && !quickAddVisible.value && rows.value.length === 0)

// 一张采购单只对一家供货商，编号必须在这家名下查。没定供货商就没有查找范围。
const hasSupplier = computed(() => supplierId.value > 0)
// 明细一旦录进去就锁住供货商，否则会把 A 家的编号存成 B 家的单
const supplierLocked = computed(() => rows.value.length > 0)

const draftSubtotal = computed(() => (Number(draft.value.qty) || 0) * (Number(draft.value.price) || 0))
const totalQty = computed(() => rows.value.reduce((sum, row) => sum + (Number(row.qty) || 0), 0))
const totalAmount = computed(() =>
  rows.value.reduce((sum, row) => sum + (Number(row.qty) || 0) * (Number(row.price) || 0), 0))

function resetDraft() {
  draft.value = { goodsId: 0, code: '', spec: '', specUnit: '', unit: '', qty: null, price: null, remark: '' }
  matched.value = false
  lookupMiss.value = false
  matchedSupplier.value = ''
  lastLookupCode.value = ''
}

function focusCode() {
  nextTick(() => codeInputRef.value?.focus())
}

function applyGoods(goods: Goods) {
  draft.value.goodsId = goods.id
  draft.value.code = goods.code
  draft.value.spec = goods.spec
  draft.value.specUnit = goods.specUnit
  draft.value.unit = goods.unit
  if (!draft.value.price) draft.value.price = goods.price
  matched.value = true
  lookupMiss.value = false
  matchedSupplier.value = goods.supplierName || supplierName.value
  nextTick(() => qtyInputRef.value?.focus())
}

/**
 * 回车识别：只在当前供货商的商品里查。
 * 唯一命中直接填充，多个候选开选择器；这家名下没有就提示可新增商品。
 */
async function lookupCode() {
  const code = draft.value.code.trim()
  if (!hasSupplier.value) {
    error.value = '请先指定供货商，编号需要在该供货商的商品里查找'
    return
  }
  // 换了编号就把上一个编号带出来的规格/单位/单价清掉，否则识别失败时
  // 会把前一个商品的规格和价格留在行里，错开成这个编号的单。
  // 同一个编号重复回车不清，避免抹掉未匹配时手填的内容。
  if (code !== lastLookupCode.value) {
    draft.value.goodsId = 0
    draft.value.spec = ''
    draft.value.specUnit = ''
    draft.value.unit = ''
    draft.value.price = null
  }
  lastLookupCode.value = code
  matched.value = false
  lookupMiss.value = false
  matchedSupplier.value = ''
  if (!code) return
  const all = await searchByCode(code)
  const mine = all.filter(item => item.supplierId === supplierId.value)
  if (mine.length === 1) {
    applyGoods(mine[0])
    return
  }
  if (mine.length > 1) {
    const exact = mine.filter(item => item.code.toLowerCase() === code.toLowerCase())
    if (exact.length === 1) {
      applyGoods(exact[0])
      return
    }
    pickerGoods.value = mine
    pickerVisible.value = true
    return
  }
  lookupMiss.value = true
  nextTick(() => qtyInputRef.value?.focus())
}

function onPickerSelect(goods: Goods) {
  pickerVisible.value = false
  applyGoods(goods)
}

// ─── 建档：当前供货商名下没有这个编号时，就地补一条商品资料 ──────────────
const quickAddVisible = ref(false)
const quickAddPrefill = ref<Goods | null>(null)

function openQuickAddGoods() {
  if (!hasSupplier.value) return
  // 用 id:0 的哨兵对象把编号和当前供货商带进新增表单
  quickAddPrefill.value = {
    id: 0,
    code: draft.value.code.trim(),
    brand: '',
    spec: draft.value.spec,
    specUnit: draft.value.specUnit,
    unit: draft.value.unit,
    supplierId: supplierId.value,
    supplierName: supplierName.value,
    price: Number(draft.value.price) || 0,
    remark: '',
  }
  quickAddVisible.value = true
}

async function onQuickAddSave(data: {
  code: string; brand: string; spec: string; specUnit: string; unit: string
  supplierId: number; supplierName: string; price: number; remark: string
}) {
  try {
    const created = await createGoods(data)
    quickAddVisible.value = false
    quickAddPrefill.value = null
    // 建完直接当成识别命中，接着填数量就行
    lastLookupCode.value = created.code
    applyGoods(created)
  } catch (err) {
    error.value = `创建商品失败：${errMsg(err)}`
  }
}

/** 把录入行加进明细列表。同一个编号重复录入时合并数量，避免开出两行同码。 */
function addDraftRow() {
  if (!hasSupplier.value) {
    error.value = '请先指定供货商'
    return
  }
  const code = draft.value.code.trim()
  if (!code) {
    error.value = '请先输入商品编号'
    focusCode()
    return
  }
  const qty = Number(draft.value.qty) || 0
  if (!(qty > 0)) {
    error.value = `编号 ${code} 的开单数量必须大于 0`
    nextTick(() => qtyInputRef.value?.focus())
    return
  }
  error.value = ''
  const price = Number(draft.value.price) || 0
  const existing = rows.value.find(row => row.code.toLowerCase() === code.toLowerCase() && row.price === price)
  if (existing) {
    existing.qty = (Number(existing.qty) || 0) + qty
  } else {
    rowKeySeed += 1
    rows.value.push({
      key: rowKeySeed,
      goodsId: draft.value.goodsId || undefined,
      code,
      spec: draft.value.spec,
      specUnit: draft.value.specUnit,
      unit: draft.value.unit,
      qty,
      price,
      remark: draft.value.remark.trim(),
    })
  }
  toast.add({
    severity: 'success',
    summary: '已添加编号',
    detail: `${code} · ${qty}${draft.value.unit || ''}`,
    life: 2000,
  })
  resetDraft()
  focusCode()
}

// ─── 打开时初始化 ────────────────────────────────────────────────────────
watch(() => props.visible, async visible => {
  if (!visible) return
  error.value = ''
  resetDraft()
  const editing = props.editing
  if (editing) {
    orderNo.value = editing.orderNo
    date.value = editing.date
    supplierName.value = editing.supplierName
    supplierId.value = editing.supplierId
    remark.value = editing.remark
    rows.value = editing.items.map(item => {
      rowKeySeed += 1
      return {
        key: rowKeySeed,
        id: item.id,
        goodsId: item.goodsId,
        code: item.code,
        spec: item.spec,
        specUnit: item.specUnit,
        unit: item.unit,
        qty: item.qty,
        price: item.price,
        remark: item.remark,
      }
    })
    focusCode()
    return
  }
  orderNo.value = ''
  date.value = todayIso()
  supplierName.value = ''
  supplierId.value = 0
  remark.value = ''
  rows.value = []
  orderNo.value = await getNextPurchaseOrderNo()
  focusCode()
})

const supplierOptions = computed(() => props.suppliers.map(supplier => ({
  label: supplier.name,
  value: supplier.id,
  subtext: supplier.address || '',
})))

function selectSupplier(value: number | string | null) {
  const supplier = props.suppliers.find(item => item.id === Number(value)) ?? null
  const nextId = supplier?.id ?? 0
  if (nextId === supplierId.value) return
  supplierId.value = nextId
  // 没建档的供货商只留名字、不绑 id —— 这时查不了编号，只能手填规格单价
  supplierName.value = supplier?.name ?? String(value ?? '').trim()
  // 换了供货商，录入行里上一家带出来的规格/单价就作废了
  resetDraft()
  error.value = ''
  if (nextId) focusCode()
}

/** 改单时已提过货的行：数量只能往上调，不能删。 */
function pickedQtyOf(row: ItemRow) {
  if (!row.id || !props.editing) return 0
  return props.editing.items.find(item => item.id === row.id)?.pickedQty ?? 0
}

function removeRow(row: ItemRow) {
  const picked = pickedQtyOf(row)
  if (picked > 0) {
    error.value = `编号 ${row.code} 已提货 ${picked}，不能移除`
    return
  }
  rows.value = rows.value.filter(item => item.key !== row.key)
  error.value = ''
}

function submit() {
  if (!date.value) { error.value = '开单日期不能为空'; return }
  if (!supplierName.value.trim()) { error.value = '请选择供货商'; return }
  if (rows.value.length === 0) {
    error.value = draft.value.code.trim()
      ? '录入行还没加入明细，请先点「添加」'
      : '至少录入一个编号'
    return
  }
  for (const row of rows.value) {
    if (!(Number(row.qty) > 0)) { error.value = `编号 ${row.code} 的开单数量必须大于 0`; return }
    const picked = pickedQtyOf(row)
    if (Number(row.qty) < picked) {
      error.value = `编号 ${row.code} 已提货 ${picked}，开单量不能小于已提量`
      return
    }
  }
  error.value = ''
  emit('save', {
    orderNo: orderNo.value.trim() || undefined,
    date: date.value,
    supplierId: supplierId.value,
    supplierName: supplierName.value.trim(),
    remark: remark.value.trim(),
    items: rows.value.map(row => ({
      id: row.id,
      goodsId: row.goodsId,
      code: row.code,
      spec: row.spec,
      unit: row.unit,
      qty: Number(row.qty),
      price: Number(row.price),
      remark: row.remark,
    })),
  })
}

function formatCurrency(value: number) {
  return Number(value ?? 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function formatSpec(spec: string, specUnit?: string) {
  if (!spec) return ''
  return specUnit ? `${spec}${specUnit}` : spec
}
</script>

<template>
  <Dialog
    :visible="props.visible"
    modal
    :style="{ width: '1120px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="false"
    :closable="!props.saving"
    :close-on-escape="canEscapeClose"
    class="fui-payment-dialog po-form-dialog"
    @update:visible="(value: boolean) => { if (!value) emit('close') }"
  >
    <template #header>
      <div class="fui-dialog-header">
        <div class="fui-header-badge">
          <FluentIcon name="receipt" :size="18" />
        </div>
        <div class="fui-header-text">
          <div class="fui-title">{{ isEdit ? '编辑采购单' : '新建采购单' }}</div>
          <p class="fui-desc">一次向供货商开单多个编号，货存供货商处、按需分批提取</p>
        </div>
      </div>
    </template>

    <div class="fui-dialog-body po-form-body">
      <!-- ── 1. 单头 ── -->
      <section class="po-form-section">
        <div class="po-section-hd">
          <FluentIcon name="info" :size="14" />
          <span>单据信息</span>
        </div>
        <div class="po-form-head">
          <label class="po-field" for="po-order-no">
            <span class="po-field-label">单据号</span>
            <input id="po-order-no" v-model="orderNo" type="text" class="fb-input tnum" :disabled="props.saving || isEdit" />
          </label>
          <label class="po-field" for="po-date">
            <span class="po-field-label">开单日期</span>
            <input id="po-date" v-model="date" type="date" class="fb-input" :disabled="props.saving" />
          </label>
          <div
            class="po-field is-grow"
            :title="supplierLocked ? '已添加编号，如需换供货商请先清空明细' : ''"
          >
            <span class="po-field-label required">供货商</span>
            <FbSearchSelect
              :model-value="supplierId || supplierName"
              :options="supplierOptions"
              placeholder="先选供货商，再录编号"
              aria-label="供货商"
              :disabled="props.saving || supplierLocked"
              @update:model-value="selectSupplier"
            />
          </div>
          <label class="po-field is-grow" for="po-remark">
            <span class="po-field-label">备注</span>
            <input id="po-remark" v-model="remark" type="text" class="fb-input" placeholder="" :disabled="props.saving" />
          </label>
        </div>
      </section>

      <!-- ── 2. 编号录入行（回车识别，与直发进货一致） ── -->
      <section class="po-form-section is-entry">
        <div class="po-section-hd">
          <FluentIcon name="add" :size="14" />
          <span>添加编号</span>
          <span class="po-section-hint">
            {{ hasSupplier
              ? `将在「${supplierName}」的商品里获取商品信息，自动填充规格、单位与参考单价`
              : '请先在上方指定供货商' }}
          </span>
        </div>

        <div class="po-entry-grid">
          <div class="po-field po-entry-code">
            <span class="po-field-label required">商品编号 (回车识别)</span>
            <div class="fb-code-input-box" :class="{ 'is-matched': matched, 'is-miss': lookupMiss }">
              <input
                ref="codeInputRef"
                v-model="draft.code"
                type="text"
                class="tnum"
                :placeholder="hasSupplier ? '输入编号 回车识别...' : '请先指定供货商'"
                :disabled="props.saving || !hasSupplier"
                @keydown.enter.prevent="lookupCode"
              />
              <button
                type="button"
                class="fb-code-btn"
                :title="hasSupplier ? `在「${supplierName}」的商品里查找` : '请先指定供货商'"
                :disabled="props.saving || !hasSupplier"
                @click="lookupCode"
              >
                <FluentIcon name="search" :size="14" />
                <span>查找</span>
              </button>
            </div>
          </div>

          <label class="po-field po-entry-qty">
            <span class="po-field-label required">开单数量{{ draft.unit ? `（${draft.unit}）` : '' }}</span>
            <input
              ref="qtyInputRef"
              v-model.number="draft.qty"
              type="number"
              min="0"
              step="any"
              class="fb-input tnum po-input-right"
              placeholder="0"
              :disabled="props.saving || !hasSupplier"
              @keydown.enter.prevent="addDraftRow"
            />
          </label>

          <label class="po-field po-entry-price">
            <span class="po-field-label required">单价 (¥)</span>
            <input
              v-model.number="draft.price"
              type="number"
              min="0"
              step="0.01"
              class="fb-input tnum po-input-right"
              placeholder="0.00"
              :disabled="props.saving || !hasSupplier"
              @keydown.enter.prevent="addDraftRow"
            />
          </label>

          <div class="po-field po-entry-sub">
            <span class="po-field-label">小计</span>
            <div class="po-entry-subtotal tnum">¥{{ formatCurrency(draftSubtotal) }}</div>
          </div>

          <label class="po-field po-entry-remark">
            <span class="po-field-label">备注</span>
            <input
              v-model="draft.remark"
              type="text"
              class="fb-input"
              placeholder="选填"
              :disabled="props.saving || !hasSupplier"
              @keydown.enter.prevent="addDraftRow"
            />
          </label>

          <div class="po-field po-entry-action">
            <span class="po-field-label">&nbsp;</span>
            <button type="button" class="fb-btn primary po-add-btn" :disabled="props.saving || !hasSupplier" @click="addDraftRow">
              <FluentIcon name="add" :size="14" /> 添加
            </button>
          </div>
        </div>

        <!-- 匹配信息反馈条 -->
        <div class="fb-recognition-bar po-recognition" role="status" aria-live="polite">
          <div class="fb-recognition-tag">
            <FluentIcon name="sparkles" :size="14" />
            <span>匹配信息</span>
          </div>
          <template v-if="matched">
            <div class="fb-recognition-chips">
              <span v-if="matchedSupplier" class="fb-chip supplier" title="识别供货商">
                <FluentIcon name="building-store" :size="14" />
                <span class="chip-label">供货商:</span>
                <strong>{{ matchedSupplier }}</strong>
              </span>
              <span v-if="draft.spec" class="fb-chip spec" title="识别规格型号">
                <FluentIcon name="ruler" :size="14" />
                <span class="chip-label">规格:</span>
                <strong>{{ formatSpec(draft.spec, draft.specUnit) }}</strong>
              </span>
              <span v-if="draft.unit" class="fb-chip unit" title="识别单位">
                <FluentIcon name="box" :size="14" />
                <span class="chip-label">单位:</span>
                <strong>{{ draft.unit }}</strong>
              </span>
            </div>
          </template>
          <template v-else-if="lookupMiss">
            <div class="fb-recognition-miss">
              <FluentIcon name="warning" :size="14" />
              <span>当前供货商没有编号 <strong class="tnum">{{ draft.code.trim() }}</strong></span>
              <button type="button" class="po-inline-link" @click="openQuickAddGoods">新增商品</button>
            </div>
          </template>
          <template v-else-if="!hasSupplier">
            <div class="fb-recognition-miss">
              <FluentIcon name="warning" :size="14" />
              <span>请先选取供货商 —— 编号只在该供货商的商品档案里查找</span>
            </div>
          </template>
          <template v-else>
            <div class="fb-recognition-idle">
              <FluentIcon name="info" :size="14" />
              <span>输入商品编号后回车（Enter）在「{{ supplierName }}」的商品里识别，再填数量回车即可加入下方明细</span>
            </div>
          </template>
        </div>
      </section>

      <!-- ── 3. 已添加明细 ── -->
      <section class="po-form-section">
        <div class="po-section-hd">
          <FluentIcon name="list" :size="14" />
          <span>开单明细</span>
          <span class="po-section-count">{{ rows.length }} 个编号</span>
        </div>

        <div v-if="rows.length === 0" class="po-items-empty">
          <FluentIcon name="box" :size="24" style="opacity: 0.5" />
          <span>还没有添加编号</span>
          <span class="po-items-empty-hint">在上方录入行输入编号 → 回车识别 → 填数量 → 回车加入</span>
        </div>

        <div v-else class="fb-table-wrap po-form-table-wrap">
          <table class="fb-table po-form-table" aria-label="采购单开单明细">
            <thead>
              <tr>
                <th scope="col" style="width: 140px">商品编号</th>
                <th scope="col" style="min-width: 130px">规格</th>
                <th scope="col" style="width: 64px; text-align: center">单位</th>
                <th scope="col" style="width: 108px; text-align: right">开单数量</th>
                <th scope="col" style="width: 108px; text-align: right">单价</th>
                <th scope="col" style="width: 118px; text-align: right">小计</th>
                <th scope="col" style="min-width: 130px">备注</th>
                <th scope="col" style="width: 48px; text-align: center">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="row.key">
                <td class="tnum" style="font-weight: 600; color: var(--fui-text-1)">
                  {{ row.code }}
                  <span v-if="pickedQtyOf(row) > 0" class="po-locked-tag" :title="`已提货 ${pickedQtyOf(row)}`">
                    已提 {{ pickedQtyOf(row) }}
                  </span>
                </td>
                <td :title="row.spec">{{ formatSpec(row.spec, row.specUnit) || '—' }}</td>
                <td style="text-align: center">{{ row.unit || '—' }}</td>
                <td>
                  <input
                    v-model.number="row.qty"
                    type="number"
                    min="0"
                    step="any"
                    class="fb-input tnum po-input-right"
                    :disabled="props.saving"
                  />
                </td>
                <td>
                  <input
                    v-model.number="row.price"
                    type="number"
                    min="0"
                    step="0.01"
                    class="fb-input tnum po-input-right"
                    :disabled="props.saving"
                  />
                </td>
                <td class="tnum po-cell-right">
                  ¥{{ formatCurrency((Number(row.qty) || 0) * (Number(row.price) || 0)) }}
                </td>
                <td><input v-model="row.remark" type="text" class="fb-input" :disabled="props.saving" /></td>
                <td style="text-align: center">
                  <button
                    type="button"
                    class="cell-copy-btn"
                    :title="pickedQtyOf(row) > 0 ? `已提货 ${pickedQtyOf(row)}，不可移除` : '移除该行'"
                    :disabled="props.saving || pickedQtyOf(row) > 0"
                    @click="removeRow(row)"
                  >
                    <FluentIcon name="delete" :size="12" />
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <p v-if="error" class="po-field-error" role="alert">{{ error }}</p>
    </div>

    <template #footer>
      <div class="po-form-footer">
        <div class="po-form-totals">
          <span>合计 <strong class="tnum">{{ totalQty }}</strong></span>
          <span class="po-form-total-amount">¥{{ formatCurrency(totalAmount) }}</span>
        </div>
        <div class="po-form-footer-actions">
          <button type="button" class="fb-btn" :disabled="props.saving" @click="emit('close')">取消</button>
          <button type="button" class="fb-btn primary" :disabled="props.saving" @click="submit">
            <FluentIcon v-if="props.saving" name="sync" :size="14" class="spin" />
            {{ isEdit ? '保存修改' : '创建采购单' }}
          </button>
        </div>
      </div>
    </template>
  </Dialog>

  <GoodsPickerModal
    :visible="pickerVisible"
    :code="draft.code"
    :goods="pickerGoods"
    @select="onPickerSelect"
    @close="() => { pickerVisible = false; focusCode() }"
  />

  <GoodsFormModal
    :visible="quickAddVisible"
    :editing="quickAddPrefill"
    :suppliers="props.suppliers"
    :goods-units="props.goodsUnits"
    :goods-specs="props.goodsSpecs"
    :initial-code="draft.code"
    @save="onQuickAddSave"
    @close="() => { quickAddVisible = false; quickAddPrefill = null; focusCode() }"
    @unit-added="emit('goodsMetaChanged')"
    @spec-added="emit('goodsMetaChanged')"
  />
</template>
