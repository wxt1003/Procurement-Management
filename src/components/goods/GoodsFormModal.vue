<script setup lang="ts">
import { computed, reactive, watch, ref } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import FbSearchSelect from '../frappe/FbSearchSelect.vue'
import FbComboboxInput from '../frappe/FbComboboxInput.vue'
import Select from 'primevue/select'
import { addGoodsUnit, deleteGoodsUnit, addGoodsSpec, getSpecProfiles } from '../../services/goodsService'
import { formatSpecConversion, profilesOfSize, resolveSpecProfile } from '../../domain/specProfile'
import { errMsg } from '../../utils/errors'
import type { Goods, SpecProfile, Supplier } from '../../types'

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
  /** 绑定的规格实体：0 = 跟随该尺寸的默认规格，> 0 = 这个编号单独指定 */
  specId: number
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
  save: [data: { code: string; brand: string; spec: string; specUnit: string; specId: number; unit: string; supplierId: number; supplierName: string; price: number; remark: string }, options: { closeAfterSave: boolean }]
  close: []
  unitAdded: [name: string]
  specAdded: [name: string]
}>()

/** editing 兼作「带预填的新增」载体（id:0 哨兵），标题与按钮要按 id 判定 */
const isNewGoods = computed(() => !props.editing || props.editing.id === 0)

const form = reactive<GoodsFormData>({
  code: '',
  brand: '',
  spec: '',
  specUnit: '',
  specId: 0,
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

// ── 规格换算 ──────────────────────────────────────────────────────────────
// 这个弹窗有四个入口（商品档案、报价单、采购单、直发录入的「快速新增商品」），
// 所以换算资料在组件内部自取，省得四个父组件各接一遍数据。
const specProfiles = ref<SpecProfile[]>([])

async function loadSpecProfiles() {
  specProfiles.value = await getSpecProfiles()
}

/**
 * 当前尺寸 + 当前录入单位下的全部换算规则。只有 ≥2 条时才需要让用户挑，1 条时跟随默认一定对。
 * 单位必须参与筛选：同一尺寸下按「片」和按「平方」卖的编号不是一回事，
 * 拿片/箱那条去算平方会安静地算出一个错箱数。
 */
const sizeProfiles = computed(() => profilesOfSize(specProfiles.value, form.spec, form.unit))

const resolvedProfile = computed(() =>
  resolveSpecProfile(specProfiles.value, form.spec, form.specId, form.unit))

const specBindOptions = computed(() => {
  const options = sizeProfiles.value.map(profile => ({
    label: formatSpecConversion(profile) || '未填写换算',
    value: profile.id,
  }))
  const fallback = sizeProfiles.value.find(profile => profile.isDefault)
  return [
    { label: fallback ? `跟随默认（${formatSpecConversion(fallback)}）` : '跟随默认', value: 0 },
    ...options,
  ]
})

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
  void loadSpecProfiles()
  if (props.editing) {
    form.code       = props.editing.code
    form.brand      = props.editing.brand || ''
    form.spec       = props.editing.spec
    form.specUnit   = props.editing.specUnit || ''
    form.specId     = props.editing.specId ?? 0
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
    // 新建的编号一律从「跟随默认」开始，显式绑定是个例，由用户自己挑
    form.specId     = 0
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

// 换了尺寸或换了录入单位，原先绑定的那条多半已经管不着这一行了，退回跟随默认，
// 免得安静地用错换算（比如把「片/箱」那条留给了改成按「条」卖的编号）
watch([() => form.spec, () => form.unit], () => {
  if (form.specId > 0 && !sizeProfiles.value.some(profile => profile.id === form.specId)) {
    form.specId = 0
  }
})

watch(() => props.goodsUnits, syncUnits, { deep: true, immediate: true })
watch(() => props.goodsSpecs, syncSpecs, { deep: true, immediate: true })

async function doSave(closeAfterSave = true) {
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
    specId: form.specId,
    unit: form.unit.trim(),
    supplierId,
    supplierName,
    price: form.price,
    remark: form.remark,
  }, { closeAfterSave })
}

/**
 * 「新增并继续」成功后由父组件调用：只清空编号，保留规格/单位/供货商/单价/品牌/备注，
 * 方便连续录入同一批编号。
 */
function resetCodeForContinue() {
  form.code = ''
  codeErr.value = false
}

defineExpose({ resetCodeForContinue })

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
        <div class="g-header-text">
          <div class="g-title">{{ isNewGoods ? '新增商品档案' : '编辑商品档案' }}</div>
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

        <!-- 换算提示：绝大多数编号跟随该尺寸的默认规格，只有个例才单独指定 -->
        <div v-if="form.spec.trim()" class="g-spec-profile">
          <template v-if="resolvedProfile">
            <FluentIcon name="ruler" :size="13" class="g-spec-profile-icon" />
            <span class="g-spec-profile-text">{{ formatSpecConversion(resolvedProfile.profile) || '未填写换算' }}</span>
            <span v-if="resolvedProfile.source === 'default'" class="g-spec-profile-tag">跟随默认</span>
            <Select
              v-if="specBindOptions.length > 2"
              v-model="form.specId"
              :options="specBindOptions"
              option-label="label"
              option-value="value"
              size="small"
              class="g-spec-bind"
            />
          </template>
          <template v-else>
            <FluentIcon name="info-circle" :size="13" class="g-spec-profile-icon" />
            <span class="g-spec-profile-empty">
              该尺寸下按「{{ form.unit || '—' }}」录入的编号还没有换算资料，
              可到「基础档案 → 规格换算」里添加；不填也不影响开单
            </span>
          </template>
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
        <button v-if="isNewGoods" type="button" class="g-btn g-btn-sec" @click="doSave(false)">
          <FluentIcon name="copy" :size="14" />
          <span>新增并继续</span>
        </button>
        <button type="button" class="g-btn g-btn-pri" @click="doSave(true)">
          <FluentIcon :name="isNewGoods ? 'save' : 'checkmark-circle'" :size="14" />
          <span>{{ isNewGoods ? '创建商品' : '保存修改' }}</span>
        </button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.g-spec-profile {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
  padding: 6px 8px;
  border-radius: var(--radius-sm, 6px);
  background: var(--color-surface-subtle, #faf8f4);
  font-size: 11.5px;
  color: var(--color-text-muted, #8a8378);
}
.g-spec-profile-icon { flex-shrink: 0; }
.g-spec-profile-text { color: var(--color-text, #201515); font-weight: 500; }
.g-spec-profile-tag {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--color-mute, #ece7dc);
  font-size: 10.5px;
}
.g-spec-profile-empty { line-height: 1.6; }
.g-spec-bind { margin-left: auto; min-width: 150px; }

/* ═══════════════════════════════════════════════════════════════════════════
   Fluent 2 — Goods Form Dialog (Divider + Filled Subtle Input Style)
   ═══════════════════════════════════════════════════════════════════════════ */

/* ── Header ── */
.g-header {
  display: flex;
  align-items: flex-start;
  gap: 12px;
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
  margin: 2px -16px;
  width: calc(100% + 32px);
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
  color: var(--fui-on-brand, #fff);
}
.g-btn-pri:hover {
  background: var(--fui-brand-hover, #115EA3);
}

/* ═══════════════════════════════════════════════════════════════════════════
   PrimeVue Component Overrides (Fluent 2 Filled Subtle Input Style)
   ═══════════════════════════════════════════════════════════════════════════ */

/* ── Dialog Shell Overrides ── */
/* ── InputText / InputNumber (Light Gray Subtle Background) ── */
</style>
