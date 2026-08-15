<script setup lang="ts">
import { computed, reactive, watch, ref } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import AutoComplete from 'primevue/autocomplete'
import Select from 'primevue/select'
import Tag from 'primevue/tag'
import Button from 'primevue/button'
import { addGoodsUnit, deleteGoodsUnit, addGoodsSpec, deleteGoodsSpec } from '../../services/goodsService'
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

// ── Supplier autocomplete ────────────────────────────────────────────────
const selectedSupplier = ref<Supplier | null>(null)
const supplierSuggestions = ref<Supplier[]>([])

const supplierBrandOptions = computed(() => {
  const supplier = props.suppliers.find(item => item.id === form.supplierId)
    ?? selectedSupplier.value
  return Array.from(new Set(
    (supplier?.brands ?? []).map(brand => brand.trim()).filter(Boolean),
  ))
})

const brandPlaceholder = computed(() => {
  if (!form.supplierId) return '请先选择供应商'
  if (!supplierBrandOptions.value.length) return '该供应商暂未维护品牌'
  return '请选择品牌'
})

function searchSuppliers(event: { query: string }) {
  const q = event.query.trim().toLowerCase()
  if (!q) {
    // Empty query → show top 50 to avoid huge list
    supplierSuggestions.value = props.suppliers.slice(0, 50)
    return
  }
  // Match name / address / phone (multi-field search)
  supplierSuggestions.value = props.suppliers.filter(s =>
    s.name.toLowerCase().includes(q) ||
    (s.address || '').toLowerCase().includes(q) ||
    (s.phone || '').includes(q)
  ).slice(0, 50)
}

function onSupplierSelect(event: { value: Supplier }) {
  form.supplierId = event.value.id
  selectedSupplier.value = event.value
  const brands = Array.from(new Set(
    (event.value.brands ?? []).map(brand => brand.trim()).filter(Boolean),
  ))
  if (!brands.includes(form.brand)) {
    form.brand = brands.length === 1 ? brands[0] : ''
  }
  supplierErr.value = false
}

function onSupplierClear() {
  form.supplierId = null
  form.brand = ''
  selectedSupplier.value = null
}

// ── Units ─────────────────────────────────────────────────────────────────
const localUnits = ref<string[]>([])
const addingUnit = ref(false)
const newUnit = ref('')
const unitErr = ref('')

// ── Specs (autocomplete dropdown) ─────────────────────────────────────────
const localSpecs = ref<string[]>([])
const specSuggestions = ref<string[]>([])
const specErr = ref('')

function searchSpecs(event: { query: string }) {
  const q = event.query.trim().toLowerCase()
  if (!q) {
    specSuggestions.value = [...localSpecs.value]
    return
  }
  specSuggestions.value = localSpecs.value.filter(s => s.toLowerCase().includes(q))
}

async function addSpecFromInput() {
  const clean = form.spec.trim()
  if (!clean) return
  if (localSpecs.value.includes(clean)) {
    specErr.value = ''
    return
  }
  try {
    const saved = await addGoodsSpec(clean)
    localSpecs.value.push(saved)
    specSuggestions.value = [...localSpecs.value]
    form.spec = saved
    specErr.value = ''
    emit('specAdded', saved)
  } catch (error) {
    specErr.value = errMsg(error, '新增规格失败')
  }
}

function syncUnits() {
  const units = new Set(props.goodsUnits.map(unit => unit.trim()).filter(Boolean))
  const editingUnit = props.editing?.unit?.trim()
  if (editingUnit) units.add(editingUnit)
  localUnits.value = Array.from(units)
}

function syncSpecs() {
  // No defaults for specs — the list is purely user-defined.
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
    selectedSupplier.value = props.suppliers.find(s => s.id === form.supplierId) ?? null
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
    selectedSupplier.value = null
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

function doSave() {
  if (!form.code.trim()) { codeErr.value = true; return }
  if (!form.spec.trim()) { specErr.value = '请选择或新增规格'; return }
  if (!form.unit.trim()) { unitErr.value = '请选择或新增单位'; return }
  if (!form.supplierId) { supplierErr.value = true; return }
  if (form.price == null || form.price <= 0) { priceErr.value = true; return }
  const supplierId = form.supplierId
  const supplierName = props.suppliers.find(s => s.id === supplierId)?.name ?? ''
  emit('save', {
    code: form.code.trim(),
    brand: form.brand.trim(),
    spec: form.spec.trim(),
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

// ── Spec handlers ────────────────────────────────────────────────────────
async function removeSpec(spec: string) {
  try {
    await deleteGoodsSpec(spec)
    localSpecs.value = localSpecs.value.filter(item => item !== spec)
    specSuggestions.value = specSuggestions.value.filter(item => item !== spec)
    if (form.spec === spec) form.spec = ''
    emit('specAdded', spec)
  } catch (error) {
    specErr.value = errMsg(error, '删除规格失败')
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
    :style="{ width: '580px' }"
    :draggable="false"
    :dismissable-mask="true"
    :pt="{
      root: { class: 'entity-dialog' },
      header: { style: 'padding: 16px 20px; border-bottom: 1px solid #e5e7eb;' },
      content: { style: 'padding: 0; background: #f8fafc;' },
      footer: { style: 'padding: 12px 20px; border-top: 1px solid #e5e7eb; background: #fff;' },
    }"
  >
    <template #header>
      <div class="entity-dialog-hd">
        <span class="entity-dialog-hd-icon">
          <i class="ti ti-package"></i>
        </span>
        <div class="entity-dialog-hd-text">
          <span class="entity-dialog-hd-title">{{ editing ? '编辑商品' : '添加商品' }}</span>
          <span class="entity-dialog-hd-sub">维护商品编号、规格、单位和默认供应商价格</span>
        </div>
      </div>
    </template>

    <div class="entity-body">
      <section class="entity-section">
        <header class="entity-section-hd">
          <span class="entity-section-title">商品信息</span>
          <span class="entity-section-aside"><span class="sf-req">*</span> 为必填项</span>
        </header>
        <div class="sf-grid">
          <label class="sf-label">编号 <span class="sf-req">*</span></label>
          <div>
            <InputText
              class="sf-full"
              :class="{ 'p-invalid': codeErr }"
              v-model="form.code"
              placeholder="请输入商品编号"
              @input="codeErr = false"
              autofocus
            />
            <small v-if="codeErr" class="sf-err-msg">编号不能为空</small>
          </div>

          <label class="sf-label">规格<span class="sf-req">*</span></label>
          <div>
            <div class="spec-unit-row">
              <AutoComplete
                v-model="form.spec"
                :class="['sf-full spec-input', { 'p-invalid': !!specErr }]"
                :suggestions="specSuggestions"
                placeholder="输入规格搜索，或下拉选择"
                dropdown
                complete-on-focus
                :input-style="{ width: '100%' }"
                @complete="searchSpecs"
                @item-select="specErr = ''"
                @input="specErr = ''"
              >
                <template #option="{ option }">
                  <div class="spec-option">
                    <i class="ti ti-tag spec-option-icon"></i>
                    <span class="spec-option-name">{{ option }}</span>
                    <button
                      type="button"
                      class="spec-option-remove"
                      title="删除此规格"
                      @click.stop="removeSpec(option)"
                    >
                      <i class="ti ti-x"></i>
                    </button>
                  </div>
                </template>
                <template #empty>
                  <div class="spec-empty">
                    <span>未找到匹配的规格</span>
                    <Button
                      v-if="form.spec.trim()"
                      :label="`新增 “${form.spec.trim()}”`"
                      icon="ti ti-plus"
                      size="small"
                      @click="addSpecFromInput"
                    />
                  </div>
                </template>
              </AutoComplete>
              <div class="spec-unit-segment" role="radiogroup" aria-label="规格单位">
                <button
                  v-for="option in SPEC_DIMENSION_UNITS"
                  :key="option.label"
                  type="button"
                  role="radio"
                  :aria-checked="specDimensionUnit === option.value"
                  :class="{ active: specDimensionUnit === option.value }"
                  @click="specDimensionUnit = option.value"
                >{{ option.label }}</button>
              </div>
            </div>
            <small v-if="specErr" class="sf-err-msg">{{ specErr }}</small>
          </div>

          <label class="sf-label">备注</label>
          <InputText class="sf-full" v-model="form.remark" placeholder="备注信息" />
        </div>
      </section>

      <section class="entity-section">
        <header class="entity-section-hd">
          <span class="entity-section-title">单位与价格</span>
          <span v-if="form.unit" class="entity-section-aside entity-section-aside-active">
            <i class="ti ti-check"></i>已选择 {{ form.unit }}
          </span>
        </header>
        <div class="sf-grid">
          <label class="sf-label">单位<span class="sf-req">*</span></label>
          <div>
            <InputText class="sf-full entity-readonly" v-model="form.unit" readonly placeholder="请选择商品单位" />
            <div class="unit-tags" role="radiogroup" aria-label="商品单位">
              <button
                v-for="unit in localUnits"
                :key="unit"
                type="button"
                role="radio"
                :aria-checked="form.unit === unit"
                :class="['unit-tag', { active: form.unit === unit }]"
                @click="selectUnit(unit)"
              >
                <i class="ti ti-check unit-check" aria-hidden="true"></i>
                <span>{{ unit }}</span>
                <span class="unit-remove" title="删除" @click.stop="removeUnit(unit)">
                  <i class="ti ti-x"></i>
                </span>
              </button>
              <button v-if="!addingUnit" type="button" class="unit-tag unit-add" @click="addingUnit = true">
                <i class="ti ti-plus"></i>
                新增单位
              </button>
            </div>
            <div v-if="addingUnit" class="unit-add-row">
              <InputText v-model="newUnit" placeholder="输入新单位" size="small" class="unit-add-input" @keyup.enter="confirmAddUnit" />
              <Button label="添加" size="small" @click="confirmAddUnit" />
              <Button icon="ti ti-x" text rounded size="small" severity="secondary" @click="addingUnit = false; newUnit = ''; unitErr = ''" />
            </div>
            <small v-if="unitErr" class="sf-err-msg">{{ unitErr }}</small>
          </div>

          <label class="sf-label">供应商<span class="sf-req">*</span></label>
          <div>
            <AutoComplete
              v-model="selectedSupplier"
              :class="['sf-full', { 'p-invalid': supplierErr }]"
              :suggestions="supplierSuggestions"
              option-label="name"
              placeholder="输入名称/地址/电话搜索…"
              force-selection
              dropdown
              empty-search-message="未找到匹配的供应商"
              :input-style="{ width: '100%' }"
              @complete="searchSuppliers"
              @item-select="onSupplierSelect"
              @clear="onSupplierClear"
            >
              <template #option="{ option }">
                <div class="supplier-option">
                  <div class="supplier-option-main">
                    <span class="supplier-option-name">{{ option.name }}</span>
                    <Tag
                      v-if="option.type"
                      :value="supplierTypeLabel(option.type)"
                      severity="secondary"
                      class="supplier-option-tag"
                    />
                  </div>
                  <div v-if="option.address || option.phone" class="supplier-option-meta">
                    <span v-if="option.address"><i class="ti ti-map-pin"></i>{{ option.address }}</span>
                    <span v-if="option.phone"><i class="ti ti-phone"></i>{{ option.phone }}</span>
                  </div>
                </div>
              </template>
              <template #empty>
                <div class="supplier-empty">
                  <i class="ti ti-search-off"></i>
                  <span>未找到匹配的供应商</span>
                  <small>请先到「供货商管理」添加</small>
                </div>
              </template>
            </AutoComplete>
            <small v-if="supplierErr" class="sf-err-msg">请选择供应商</small>
          </div>

          <label class="sf-label">品牌</label>
          <div>
            <Select
              v-model="form.brand"
              :options="supplierBrandOptions"
              :placeholder="brandPlaceholder"
              :disabled="!form.supplierId || supplierBrandOptions.length === 0"
              show-clear
              class="sf-full"
            />
            <small
              v-if="form.supplierId && supplierBrandOptions.length === 0"
              class="brand-empty-hint"
            >
              该供应商尚未维护品牌，请先到「供应商管理」添加
            </small>
          </div>

          <label class="sf-label">单价<span class="sf-req">*</span></label>
          <div>
            <InputNumber
              class="sf-full"
              :class="{ 'p-invalid': priceErr }"
              v-model="form.price"
              mode="currency" currency="CNY" locale="zh-CN"
              :min="0" :max-fraction-digits="2"
              placeholder="0.00"
              @input="priceErr = false"
            />
            <small v-if="priceErr" class="sf-err-msg">请输入有效单价</small>
          </div>
        </div>
      </section>
    </div>

    <template #footer>
      <div class="entity-footer">
        <Button label="取消" severity="secondary" outlined @click="emit('close')" />
        <Button label="保存商品" icon="ti ti-device-floppy" @click="doSave" />
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.entity-dialog-hd { display: flex; align-items: center; gap: 12px; }
.entity-dialog-hd-icon {
  display: inline-flex; align-items: center; justify-content: center;
  width: 36px; height: 36px;
  border-radius: 10px;
  background: linear-gradient(135deg, #3b5998 0%, #2b5797 100%);
  color: #fff; font-size: 20px;
  flex-shrink: 0;
}
.entity-dialog-hd-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.entity-dialog-hd-title { font-size: 15px; font-weight: 750; color: var(--color-ink, #201515); line-height: 1.2; }
.entity-dialog-hd-sub { font-size: 12px; color: var(--color-body-mid, #939084); line-height: 1.2; }
.entity-body { display: flex; flex-direction: column; padding: 16px 20px; gap: 14px; }
.entity-section {
  background: #fff;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 8px);
  padding: 12px 14px;
  display: flex; flex-direction: column; gap: 10px;
}
.entity-section-hd {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  font-size: 12px;
}
.entity-section-title { font-weight: 700; color: var(--color-ink, #201515); letter-spacing: .04em; }
.entity-section-aside { font-size: 12px; color: var(--color-body-mid, #939084); }
.entity-section-aside-active {
  display: inline-flex; align-items: center; gap: 4px;
  color: var(--color-primary, #ff4f00); font-weight: 650;
}
.entity-section-aside-active i { font-size: 14px; }
.sf-grid    { display: grid; grid-template-columns: 80px 1fr; gap: 12px 10px; align-items: start; }
.sf-label   { font-size: 13px; color: var(--color-body, #605d52); text-align: right; white-space: nowrap; padding-top: 10px; }
.sf-req     { color: var(--status-danger-solid, #dc2626); }
.sf-full    { width: 100%; }
.sf-err-msg { display: block; margin-top: 2px; color: var(--status-danger-solid, #dc2626); font-size: 11px; }
.brand-empty-hint { display: block; margin-top: 4px; color: var(--color-body-mid, #939084); font-size: 11px; }
.entity-readonly { background: var(--color-canvas-soft, #f4efe9); }
.unit-tags  { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.unit-tag   {
  min-height: 30px; padding: 0 6px 0 10px;
  border: 1px solid var(--color-mute, #d8d3c5); border-radius: var(--radius-md, 6px);
  background: #fff; color: var(--color-body, #605d52);
  font-size: 12px; font-family: inherit; cursor: pointer;
  display: inline-flex; align-items: center; gap: 6px;
  transition: border-color .12s, background-color .12s, color .12s, box-shadow .12s;
}
.unit-tag:hover  { background: var(--color-canvas-soft, #f4efe9); border-color: var(--color-primary, #ff4f00); }
.unit-tag.active {
  background: var(--color-primary-soft, #fff3ec);
  border-color: var(--color-primary, #ff4f00);
  color: var(--color-primary, #ff4f00);
  font-weight: 700;
  box-shadow: 0 0 0 2px rgba(255, 79, 0, .14);
}
.unit-check { display: none; font-size: 14px; }
.unit-tag.active .unit-check { display: inline-block; }
.unit-add        { border-style: dashed; color: var(--color-primary, #ff4f00); }
.unit-remove     { width: 16px; height: 16px; border-radius: 3px; display: inline-flex; align-items: center; justify-content: center; color: var(--color-body-mid, #939084); }
.unit-remove:hover { background: var(--status-danger-bg); color: var(--status-danger-text); }
.unit-remove i   { font-size: 12px; }
.unit-add-row    { display: flex; align-items: center; gap: 6px; margin-top: 8px; }
.unit-add-input  { flex: 1; min-width: 0; }

/* ── Supplier autocomplete option ─────────────────────────── */
.supplier-option       { display: flex; flex-direction: column; gap: 3px; padding: 2px 0; min-width: 0; }
.supplier-option-main  { display: flex; align-items: center; gap: 8px; min-width: 0; }
.supplier-option-name  { font-size: 13px; font-weight: 600; color: var(--color-ink, #201515); flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
:deep(.supplier-option-tag) { font-size: 10px; padding: 1px 6px; }
.supplier-option-meta  { display: flex; gap: 12px; font-size: 11px; color: var(--color-body-mid, #939084); }
.supplier-option-meta span { display: inline-flex; align-items: center; gap: 3px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.supplier-option-meta i { font-size: 12px; opacity: .7; }
.supplier-empty        { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 20px; color: var(--color-body-mid, #939084); }
.supplier-empty i      { font-size: 24px; color: var(--color-mute, #d8d3c5); }
.supplier-empty span   { font-size: 12px; }
.supplier-empty small  { font-size: 11px; color: var(--color-ink-faint, #b8b4a8); }

/* AutoComplete inner input width forwarding */
:deep(.sf-full.p-autocomplete) { width: 100%; display: flex; }
:deep(.sf-full.p-autocomplete input) { width: 100%; }

.spec-unit-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
}
.spec-input {
  flex: 1;
  min-width: 0;
}
.spec-unit-segment {
  display: inline-flex;
  flex-shrink: 0;
  padding: 3px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 6px);
  background: #fff;
}
.spec-unit-segment button {
  min-width: 42px;
  height: 28px;
  padding: 0 10px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--color-body-mid, #939084);
  font-family: inherit;
  font-size: 12px;
  font-weight: 650;
  cursor: pointer;
}
.spec-unit-segment button:hover {
  background: var(--color-canvas-soft, #f4efe9);
  color: var(--color-ink, #201515);
}
.spec-unit-segment button.active {
  background: var(--color-primary, #ff4f00);
  color: #fff;
}

/* ── Spec autocomplete option ─────────────────────────────── */
.spec-option {
  display: flex; align-items: center; gap: 8px;
  width: 100%; min-width: 0;
}
.spec-option-icon { font-size: 14px; color: var(--color-primary, #ff4f00); flex-shrink: 0; }
.spec-option-name {
  flex: 1; min-width: 0;
  font-size: 13px; color: var(--color-ink, #201515);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.spec-option-remove {
  width: 22px; height: 22px;
  border: none; border-radius: 4px;
  background: transparent; color: var(--color-body-mid, #939084);
  display: flex; align-items: center; justify-content: center;
  cursor: pointer; opacity: 0;
  transition: all .12s;
  flex-shrink: 0;
}
.spec-option:hover .spec-option-remove { opacity: 1; }
.spec-option-remove:hover { background: var(--status-danger-bg); color: var(--status-danger-text); }
.spec-option-remove i { font-size: 12px; }

.spec-empty {
  display: flex; flex-direction: column; align-items: center; gap: 8px;
  padding: 16px 12px; color: var(--color-body-mid, #939084);
}
.spec-empty span { font-size: 12px; }
.entity-footer { display: flex; justify-content: flex-end; gap: 8px; width: 100%; }
</style>
