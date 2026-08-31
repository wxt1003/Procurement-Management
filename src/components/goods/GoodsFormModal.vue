<script setup lang="ts">
import { computed, reactive, watch, ref } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import FbSearchSelect from '../frappe/FbSearchSelect.vue'
import FbComboboxInput from '../frappe/FbComboboxInput.vue'
import { addGoodsUnit, deleteGoodsUnit, addGoodsSpec } from '../../services/goodsService'
import { errMsg } from '../../utils/errors'
import type { Goods, Supplier } from '../../types'

// Translate legacy English supplier type values to Chinese labels
const SUPPLIER_TYPE_LABEL: Record<string, string> = {
  manufacturer: '生产厂家',
  agent: '代理商',
  distributor: '经销商',
}
function supplierTypeLabel(type: string) {
  return SUPPLIER_TYPE_LABEL[type] ?? type
}

type GoodsFormData = {
  code: string
  brand: string
  spec: string
  specUnit: string
  unit: string
  supplierId: number | null
  price: number | null
  remark: string
}

const props = defineProps<{
  visible: boolean
  editing: Goods | null
  suppliers: Supplier[]
  goodsUnits: string[]
  goodsSpecs: string[]
  initialCode?: string
}>()

const emit = defineEmits<{
  save: [data: { code: string; brand: string; spec: string; specUnit: string; unit: string; supplierId: number; supplierName: string; price: number; remark: string }]
  close: []
  unitAdded: [name: string]
  specAdded: [name: string]
}>()

const form = reactive<GoodsFormData>({
  code: '',
  brand: '',
  spec: '',
  specUnit: '',
  unit: '',
  supplierId: null,
  price: null,
  remark: '',
})

type SpecDimensionUnit = 'mm' | 'cm' | 'm' | ''
const SPEC_DIMENSION_UNITS = [
  { label: 'mm', value: 'mm' as const },
  { label: 'cm', value: 'cm' as const },
  { label: 'm', value: 'm' as const },
  { label: '无', value: '' as const },
]
const specDimensionUnit = ref<SpecDimensionUnit>('mm')

const codeErr = ref(false)
const supplierErr = ref(false)
const priceErr = ref(false)
const specErr = ref('')

// ── Supplier options ─────────────────────────────────────────────────────
const supplierSelectOptions = computed(() => {
  return props.suppliers.map(s => {
    const subParts = [supplierTypeLabel(s.type), s.address].filter(Boolean)
    return {
      label: s.name,
      value: s.id,
      subtext: subParts.join(' · '),
    }
  })
})

const supplierBrandOptions = computed(() => {
  const supplier = props.suppliers.find(item => item.id === form.supplierId)
  return Array.from(new Set(
    (supplier?.brands ?? []).map(brand => brand.trim()).filter(Boolean),
  ))
})

function onSupplierChange(val: any) {
  form.supplierId = val ? Number(val) : null
  supplierErr.value = false
  const brands = supplierBrandOptions.value
  if (!brands.includes(form.brand)) {
    form.brand = brands.length === 1 ? brands[0] : ''
  }
}

// ── Units ─────────────────────────────────────────────────────────────────
const localUnits = ref<string[]>([])
const addingUnit = ref(false)
const newUnit = ref('')
const unitErr = ref('')

// ── Specs ─────────────────────────────────────────────────────────────────
const localSpecs = ref<string[]>([])

function syncUnits() {
  const units = new Set(props.goodsUnits.map(unit => unit.trim()).filter(Boolean))
  const editingUnit = props.editing?.unit?.trim()
  if (editingUnit) units.add(editingUnit)
  localUnits.value = Array.from(units)
}

function syncSpecs() {
  localSpecs.value = [...props.goodsSpecs.filter(Boolean)]
}

function inferSpecDimensionUnit(spec: string): SpecDimensionUnit {
  const matches = spec.match(/(?:^|[*xX×\s])\d+(?:\.\d+)?\s*(mm|cm|m)(?=$|[*xX×\s])/gi)
  if (!matches?.length) return 'mm'
  const units = matches.map(item => (item.match(/(mm|cm|m)/i)?.[1] ?? '').toLowerCase())
  if (units.length > 0 && units.every(unit => unit === units[0])) return units[0] as SpecDimensionUnit
  return 'mm'
}

watch(() => props.visible, (v) => {
  if (!v) return
  syncUnits()
  syncSpecs()
  if (props.editing) {
    form.code       = props.editing.code
    form.brand      = props.editing.brand || ''
    form.spec       = props.editing.spec
    form.specUnit   = props.editing.specUnit || ''
    specDimensionUnit.value = (props.editing.specUnit || inferSpecDimensionUnit(props.editing.spec)) as SpecDimensionUnit
    form.unit       = props.editing.unit
    form.supplierId = props.editing.supplierId || null
    form.price      = props.editing.id === 0 && props.editing.price <= 0 ? null : props.editing.price
    form.remark     = props.editing.remark
    const configuredBrands = supplierBrandOptions.value
    if (!configuredBrands.includes(form.brand)) {
      form.brand = configuredBrands.length === 1 ? configuredBrands[0] : ''
    }
  } else {
    form.code       = props.initialCode?.trim() || ''
    form.brand      = ''
    form.spec       = ''
    form.specUnit   = ''
    specDimensionUnit.value = 'mm'
    form.unit       = localUnits.value[0] ?? '个'
    form.supplierId = null
    form.price      = null
    form.remark     = ''
  }
  codeErr.value = false
  supplierErr.value = false
  priceErr.value = false
  unitErr.value = ''
  specErr.value = ''
  addingUnit.value = false
  newUnit.value = ''
})

watch(() => props.goodsUnits, syncUnits, { deep: true, immediate: true })
watch(() => props.goodsSpecs, syncSpecs, { deep: true, immediate: true })

async function doSave() {
  if (!form.code.trim()) { codeErr.value = true; return }
  if (!form.spec.trim()) { specErr.value = '请选择或输入规格'; return }
  if (!form.unit.trim()) { unitErr.value = '请选择或新增单位'; return }
  if (!form.supplierId) { supplierErr.value = true; return }
  if (form.price == null || form.price <= 0) { priceErr.value = true; return }

  const cleanSpec = form.spec.trim()
  if (cleanSpec && !localSpecs.value.includes(cleanSpec)) {
    try {
      const saved = await addGoodsSpec(cleanSpec)
      localSpecs.value.push(saved)
      emit('specAdded', saved)
    } catch {
      // ignore
    }
  }

  const supplierId = form.supplierId
  const supplierName = props.suppliers.find(s => s.id === supplierId)?.name ?? ''
  emit('save', {
    code: form.code.trim(),
    brand: form.brand.trim(),
    spec: cleanSpec,
    specUnit: specDimensionUnit.value,
    unit: form.unit.trim(),
    supplierId,
    supplierName,
    price: form.price,
    remark: form.remark,
  })
}

// ── Unit handlers ────────────────────────────────────────────────────────
function selectUnit(unit: string) {
  form.unit = unit
  unitErr.value = ''
}

async function confirmAddUnit() {
  const clean = newUnit.value.trim()
  if (!clean) { unitErr.value = '单位不能为空'; return }
  if (localUnits.value.includes(clean)) {
    selectUnit(clean)
    addingUnit.value = false
    newUnit.value = ''
    return
  }
  try {
    const saved = await addGoodsUnit(clean)
    localUnits.value.push(saved)
    selectUnit(saved)
    emit('unitAdded', saved)
    addingUnit.value = false
    newUnit.value = ''
  } catch (error) {
    unitErr.value = errMsg(error, '新增单位失败')
  }
}

async function removeUnit(unit: string) {
  try {
    await deleteGoodsUnit(unit)
    localUnits.value = localUnits.value.filter(item => item !== unit)
    if (form.unit === unit) form.unit = localUnits.value[0] ?? ''
    emit('unitAdded', unit)
  } catch (error) {
    unitErr.value = errMsg(error, '删除单位失败')
  }
}

function onUpdateVisible(v: boolean) {
  if (!v) emit('close')
}
</script>

<template>
  <Dialog
    :visible="visible"
    @update:visible="onUpdateVisible"
    modal
    :style="{ width: '440px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="true"
    class="fui-goods-dialog"
  >
    <!-- ── Header ── -->
    <template #header>
      <div class="g-header">
        <div class="g-header-badge" :class="{ 'is-edit': !!editing }">
          <FluentIcon :name="editing ? 'edit' : 'add-circle'" :size="18" />
        </div>
        <div class="g-header-text">
          <div class="g-title">{{ editing ? '编辑商品档案' : '新增商品档案' }}</div>
          <p class="g-desc">维护物料编号、规格、单位及默认供应商参考价</p>
        </div>
      </div>
    </template>

    <div class="g-body">
      <!-- 分割线: 标题与编号之间 -->
      <div class="g-divider" role="separator"></div>

      <!-- ── Section 1: 编号、单价、规格 ── -->
      <div class="g-section">
        <div class="g-row-2col">
          <div class="g-field">
            <label class="g-label">编号 <span class="g-req">*</span></label>
            <InputText
              v-model="form.code"
              class="g-input"
              :class="{ 'p-invalid': codeErr }"
              @input="codeErr = false"
              autofocus
            />
            <small v-if="codeErr" class="g-err">编号不能为空</small>
          </div>

          <div class="g-field">
            <label class="g-label">参考单价 <span class="g-req">*</span></label>
            <InputNumber
              v-model="form.price"
              class="g-input"
              :class="{ 'p-invalid': priceErr }"
              mode="currency"
              currency="CNY"
              locale="zh-CN"
              :min="0"
              :max-fraction-digits="2"
              @input="priceErr = false"
            />
            <small v-if="priceErr" class="g-err">请输入有效单价</small>
          </div>
        </div>

        <div class="g-row-2col">
          <div class="g-field">
            <label class="g-label">规格 <span class="g-req">*</span></label>
            <FbComboboxInput
              v-model="form.spec"
              :options="localSpecs"
              placeholder="输入或选择规格..."
              :class="{ 'p-invalid': !!specErr }"
              @change="specErr = ''"
            />
            <small v-if="specErr" class="g-err">{{ specErr }}</small>
          </div>

          <div class="g-field">
            <label class="g-label">规格单位</label>
            <div class="g-dim-seg" role="radiogroup" aria-label="规格单位">
              <button
                v-for="opt in SPEC_DIMENSION_UNITS"
                :key="opt.label"
                type="button"
                role="radio"
                :aria-checked="specDimensionUnit === opt.value"
                :class="{ active: specDimensionUnit === opt.value }"
                @click="specDimensionUnit = opt.value"
              >{{ opt.label }}</button>
            </div>
          </div>
        </div>
      </div>

      <!-- 分割线 1 -->
      <div class="g-divider" role="separator"></div>

      <!-- ── Section 2: 供货与计量 ── -->
      <div class="g-section">
        <!-- 计量单位 (Tags) -->
        <div class="g-field">
          <label class="g-label">计量单位 <span class="g-req">*</span></label>
          <div class="g-unit-tags" role="radiogroup" aria-label="商品单位">
            <button
              v-for="unit in localUnits"
              :key="unit"
              type="button"
              role="radio"
              :aria-checked="form.unit === unit"
              :class="['g-unit-chip', { active: form.unit === unit }]"
              @click="selectUnit(unit)"
            >
              <FluentIcon name="checkmark" :size="11" class="g-chip-check" />
              <span>{{ unit }}</span>
              <span class="g-chip-del" title="删除" @click.stop="removeUnit(unit)">
                <FluentIcon name="dismiss" :size="9" />
              </span>
            </button>
            <button v-if="!addingUnit" type="button" class="g-unit-chip g-unit-add" @click="addingUnit = true">
              <FluentIcon name="add" :size="11" />
              <span>新增</span>
            </button>
          </div>
          <div v-if="addingUnit" class="g-unit-add-row">
            <input v-model="newUnit" class="g-inline-input" @keyup.enter="confirmAddUnit" />
            <button type="button" class="g-pill-action g-pill-primary" @click="confirmAddUnit">添加</button>
            <button type="button" class="g-pill-action" @click="addingUnit = false; newUnit = ''; unitErr = ''">取消</button>
          </div>
          <small v-if="unitErr" class="g-err">{{ unitErr }}</small>
        </div>

        <!-- 供货商 & 品牌 -->
        <div class="g-row-2col">
          <div class="g-field">
            <label class="g-label">供货商 <span class="g-req">*</span></label>
            <FbSearchSelect
              :model-value="form.supplierId"
              :options="supplierSelectOptions"
              placeholder="请选择供货商..."
              search-placeholder="输入供货商名称/地址过滤..."
              :allow-custom="false"
              :clearable="true"
              :class="{ 'p-invalid': supplierErr }"
              @update:model-value="onSupplierChange"
            />
            <small v-if="supplierErr" class="g-err">请选择供货商</small>
          </div>

          <div class="g-field">
            <label class="g-label">品牌</label>
            <FbSearchSelect
              v-model="form.brand"
              :options="supplierBrandOptions"
              placeholder="请选择或输入品牌..."
              search-placeholder="搜索或输入品牌..."
              :disabled="!form.supplierId"
              :allow-custom="true"
              :clearable="true"
            />
            <small v-if="form.supplierId && supplierBrandOptions.length === 0" class="g-hint">该供货商未维护品牌，可直接输入</small>
          </div>
        </div>
      </div>

      <!-- 分割线 2 -->
      <div class="g-divider" role="separator"></div>

      <!-- ── Section 3: 备注说明 ── -->
      <div class="g-section">
        <div class="g-field g-remark-field">
          <label class="g-label">备注说明</label>
          <InputText v-model="form.remark" class="g-input" placeholder="可填写商品特别说明、替代规格等..." />
        </div>
      </div>
    </div>

    <!-- ── Footer ── -->
    <template #footer>
      <div class="g-footer">
        <button type="button" class="g-btn g-btn-sec" @click="emit('close')">取消</button>
        <button type="button" class="g-btn g-btn-pri" @click="doSave">
          <FluentIcon :name="editing ? 'checkmark-circle' : 'save'" :size="14" />
          <span>{{ editing ? '保存修改' : '创建商品' }}</span>
        </button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════════════════
   Fluent 2 — Goods Form Dialog (Divider + Filled Subtle Input Style)
   ═══════════════════════════════════════════════════════════════════════════ */

/* ── Header ── */
.g-header {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.g-header-badge {
  width: 36px; height: 36px;
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand, #0F6CBD);
  display: flex; align-items: center; justify-content: center;
  flex-shrink: 0;
}
.g-header-badge.is-edit {
  background: var(--fui-status-warning-bg, #FFF6EE);
  color: var(--fui-status-warning-fg, #835B00);
}

.g-header-text { flex: 1; min-width: 0; }

.g-title {
  font-size: 15px;
  font-weight: 650;
  line-height: 22px;
  color: var(--fui-text-1, #242424);
}

.g-desc {
  margin: 2px 0 0;
  font-size: 12px;
  line-height: 17px;
  color: var(--fui-text-3, #616161);
}

/* ── Body ── */
.g-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 0;
}

/* ── Section & Divider (Edge-to-Edge) ── */
.g-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.g-divider {
  height: 1px;
  background-color: var(--fui-stroke-2, #E0E0E0);
  margin: 2px -20px;
  width: calc(100% + 40px);
  border: none;
  flex-shrink: 0;
}

/* ── Field ── */
.g-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.g-label {
  font-size: 12px;
  font-weight: 550;
  color: var(--fui-text-2, #424242);
  line-height: 1;
}

.g-req {
  color: var(--fui-status-danger-fg, #BC1010);
  font-weight: 700;
}

.g-err {
  font-size: 11px;
  color: var(--fui-status-danger-fg, #BC1010);
  margin-top: 1px;
}

.g-hint {
  font-size: 11px;
  color: var(--fui-text-3, #616161);
  margin-top: 1px;
}

.g-input { width: 100%; }

.g-remark-field {
  padding: 0;
}

/* ── 2-Column Row ── */
.g-row-2col {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  align-items: start;
}

/* ── Spec Autocomplete & Dimension Segment ── */
.g-spec-ac {
  width: 100%;
}

/* Dimension Segment (mm / cm / m / 无) */
.g-dim-seg {
  display: flex;
  align-items: center;
  width: 100%;
  padding: 2px;
  gap: 2px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-2, #FAFAFA);
  height: 32px;
  box-sizing: border-box;
}

.g-dim-seg button {
  flex: 1;
  min-width: 0;
  height: 26px;
  padding: 0 4px;
  border: 0;
  border-radius: var(--fui-radius-sm, 2px);
  background: transparent;
  color: var(--fui-text-2, #424242);
  font: inherit;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: all 80ms ease;
}
.g-dim-seg button:hover {
  color: var(--fui-text-1, #242424);
  background: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
}
.g-dim-seg button.active {
  background: var(--fui-neutral-bg-1, #FFFFFF);
  color: var(--fui-brand, #0F6CBD);
  font-weight: 650;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}

/* Spec Autocomplete options */
.g-spec-opt {
  display: flex; align-items: center; gap: 7px;
  width: 100%; min-width: 0;
}
.g-spec-opt-ico { color: var(--fui-text-3); flex-shrink: 0; }
.g-spec-opt-name {
  flex: 1; min-width: 0;
  font-size: 13px; color: var(--fui-text-1, #242424);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.g-spec-opt-del {
  width: 18px; height: 18px;
  border: none; border-radius: 3px;
  background: transparent; color: var(--fui-text-3);
  display: inline-flex; align-items: center; justify-content: center;
  cursor: pointer; opacity: 0;
  transition: opacity 80ms, background 80ms;
  flex-shrink: 0;
}
.g-spec-opt:hover .g-spec-opt-del { opacity: 1; }
.g-spec-opt-del:hover { background: var(--fui-status-danger-bg); color: var(--fui-status-danger-fg); }

.g-spec-empty {
  display: flex; flex-direction: column; align-items: center;
  gap: 6px; padding: 10px;
  color: var(--fui-text-3);
  font-size: 12px;
}

/* ── Unit Chips ── */
.g-unit-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.g-unit-chip {
  height: 28px;
  padding: 0 6px 0 9px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-2, #FAFAFA);
  color: var(--fui-text-2, #424242);
  font: inherit; font-size: 12px;
  cursor: pointer;
  display: inline-flex; align-items: center; gap: 4px;
  transition: all 80ms ease;
}
.g-unit-chip:hover {
  background: var(--fui-neutral-bg-3, #F5F5F5);
  border-color: var(--fui-stroke-1, #D1D1D1);
  color: var(--fui-text-1, #242424);
}
.g-unit-chip.active {
  background: var(--fui-brand-subtle, #EBF3FC);
  border-color: var(--fui-brand, #0F6CBD);
  color: var(--fui-brand, #0F6CBD);
  font-weight: 600;
}

.g-chip-check { display: none; font-size: 11px; }
.g-unit-chip.active .g-chip-check {
  display: inline-block; color: var(--fui-brand, #0F6CBD);
}

.g-unit-add {
  border-style: dashed;
  color: var(--fui-text-3, #616161);
  padding: 0 9px;
}
.g-unit-add:hover {
  color: var(--fui-brand, #0F6CBD);
  border-color: var(--fui-brand, #0F6CBD);
}

.g-chip-del {
  width: 14px; height: 14px;
  border-radius: 2px;
  display: inline-flex; align-items: center; justify-content: center;
  color: var(--fui-text-3);
}
.g-unit-chip.active .g-chip-del { color: var(--fui-brand); }
.g-chip-del:hover { background: rgba(0,0,0,.08); }

.g-unit-add-row {
  display: flex; align-items: center; gap: 6px;
  margin-top: 5px;
}

.g-inline-input {
  height: 28px;
  padding: 0 8px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-2, #FAFAFA);
  color: var(--fui-text-1, #242424);
  font: inherit; font-size: 12px;
  flex: 1; min-width: 0;
  outline: none;
  transition: all 80ms ease;
}
.g-inline-input:focus {
  border-color: var(--fui-brand, #0F6CBD);
  background: var(--fui-neutral-bg-1, #FFFFFF);
}

/* ── Pill Action Buttons ── */
.g-pill-action {
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-2, #FAFAFA);
  color: var(--fui-text-2, #424242);
  font: inherit; font-size: 12px; font-weight: 500;
  display: inline-flex; align-items: center; gap: 4px;
  cursor: pointer;
  transition: all 80ms ease;
}
.g-pill-action:hover {
  background: var(--fui-neutral-bg-3, #F5F5F5);
  border-color: var(--fui-stroke-1, #D1D1D1);
}
.g-pill-primary {
  background: var(--fui-brand, #0F6CBD);
  border-color: var(--fui-brand, #0F6CBD);
  color: #fff;
}
.g-pill-primary:hover {
  background: var(--fui-brand-hover, #115EA3);
  border-color: var(--fui-brand-hover, #115EA3);
}

/* ── Supplier Dropdown Options ── */
.g-supplier-opt {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  min-width: 0;
  padding: 2px 0;
}
.g-supplier-opt-name {
  font-size: 13px;
  font-weight: 400;
  color: var(--fui-text-1, #242424);
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.g-supplier-opt-tag {
  font-size: 10.5px;
  padding: 0 6px;
  height: 18px;
  border-radius: var(--fui-radius-sm, 2px);
  background: var(--fui-neutral-bg-4, #F0F0F0);
  color: var(--fui-text-2, #424242);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  margin-left: auto;
}

.g-supplier-empty {
  display: flex; flex-direction: column; align-items: center;
  gap: 4px; padding: 16px;
  color: var(--fui-text-3);
}
.g-supplier-empty i { color: var(--fui-stroke-1); }
.g-supplier-empty span { font-size: 12px; }
.g-supplier-empty small { font-size: 11px; color: var(--fui-text-disabled, #A6A6A6); }

/* ── Footer ── */
.g-footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  width: 100%;
}

.g-btn {
  height: 32px;
  padding: 0 16px;
  border-radius: var(--fui-radius-md, 4px);
  font: inherit; font-size: 13px; font-weight: 600;
  display: inline-flex; align-items: center; gap: 6px;
  cursor: pointer;
  transition: all 80ms ease;
  border: 1px solid transparent;
}

.g-btn-sec {
  background: var(--fui-neutral-bg-1, #fff);
  border-color: var(--fui-stroke-1, #D1D1D1);
  color: var(--fui-text-2, #424242);
}
.g-btn-sec:hover {
  background: var(--fui-neutral-hover);
  border-color: var(--fui-text-3, #616161);
}

.g-btn-pri {
  background: var(--fui-brand, #0F6CBD);
  color: var(--fui-brand-text, #fff);
}
.g-btn-pri:hover {
  background: var(--fui-brand-hover, #115EA3);
}

/* ═══════════════════════════════════════════════════════════════════════════
   PrimeVue Component Overrides (Fluent 2 Filled Subtle Input Style)
   ═══════════════════════════════════════════════════════════════════════════ */

/* ── Dialog Shell Overrides ── */
:deep(.p-dialog-header) {
  padding: 14px 20px 12px !important;
  border-bottom: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
}

:deep(.p-dialog-content) {
  padding: 14px 20px !important;
  overflow-x: hidden !important;
}

:deep(.p-dialog-footer) {
  padding: 12px 20px !important;
  border-top: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
}

/* ── InputText / InputNumber (Light Gray Subtle Background) ── */
:deep(.p-inputtext),
:deep(.p-inputnumber-input) {
  height: 32px !important;
  border: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
  border-radius: var(--fui-radius-md, 4px) !important;
  background: var(--fui-neutral-bg-2, #FAFAFA) !important;
  color: var(--fui-text-1, #242424) !important;
  font-family: var(--fui-font-base, "PingFang SC", "Microsoft YaHei UI", sans-serif) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
  box-shadow: none !important;
  transition: all 80ms ease !important;
}

:deep(.p-inputtext:hover),
:deep(.p-inputnumber-input:hover) {
  border-color: var(--fui-stroke-1, #D1D1D1) !important;
  background: var(--fui-neutral-bg-3, #F5F5F5) !important;
}

:deep(.p-inputtext:focus),
:deep(.p-inputnumber-input:focus) {
  border-color: var(--fui-brand, #0F6CBD) !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  box-shadow: none !important;
  outline: none !important;
}

:deep(.p-invalid.p-inputtext),
:deep(.p-invalid .p-inputnumber-input),
:deep(.p-invalid.fb-combobox-wrap .p-inputtext),
:deep(.fb-search-select.p-invalid .fb-search-select-trigger) {
  border-color: var(--fui-status-danger-fg, #BC1010) !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
}
</style>
