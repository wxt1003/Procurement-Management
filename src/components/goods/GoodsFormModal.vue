<script setup lang="ts">
import { computed, reactive, watch, ref } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import FbSearchSelect from '../frappe/FbSearchSelect.vue'
import FbComboboxInput from '../frappe/FbComboboxInput.vue'
import Select from 'primevue/select'
import { addGoodsUnit, deleteGoodsUnit, addGoodsSpec, getSpecProfiles } from '../../services/goodsService'
import { getGoodsPrices, getPriceTiers } from '../../services/pricingService'
import { compareProfiles, formatSpecConversion, profilesOfSize, resolveSpecProfile } from '../../domain/specProfile'
import { errMsg } from '../../utils/errors'
import type { Goods, PriceTier, SpecProfile, Supplier } from '../../types'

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
  save: [
    data: { code: string; brand: string; spec: string; specUnit: string; specId: number; unit: string; supplierId: number; supplierName: string; price: number; remark: string },
    options: { closeAfterSave: boolean },
    /** 各价位售价。由父组件在拿到 goodsId 之后单独写入——新建时这里还没有 id */
    salePrices: Array<{ tier: string; price: number | string }>,
  ]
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

// ── 各价位售价 ────────────────────────────────────────────────────────────
//
// 与上面那个「参考单价」是两回事：那是**进价**（成本口径，受 view.cost 管控），
// 这里是**售价**，开销售单时按客户指定的价位取。
//
// 档数由 price_tiers 决定，不是写死两个框——加一档只是系统设置里插一行。
// **留空 = 该档未维护**，会存成「没有行」而不是 0：0 是合法售价（赠品、样品），
// 和「没维护」混在一起就再也分不开。
const priceTiers = ref<PriceTier[]>([])
const salePrices = reactive<Record<string, string>>({})
/** 这一区默认折叠：售价不是建档的必填项，每次都摊开只会把弹窗撑高 */
const tiersOpen = ref(false)
/** 折叠时靠这个数字看出里面有没有东西：填 0 也算已维护，只有留空才算没维护 */
const tierFilledCount = computed(() =>
  priceTiers.value.filter(tier => String(salePrices[tier.code] ?? '').trim() !== '').length)

function toSalePricePayload() {
  return priceTiers.value.map(tier => ({
    tier: tier.code,
    price: salePrices[tier.code] ?? '',
  }))
}

/**
 * 载入启用的档位与该商品已维护的价。
 *
 * 新建（无 id 或 id:0 哨兵）时只取档位，价格全空——没有商品就没有价可查。
 */
async function loadSalePrices() {
  for (const key of Object.keys(salePrices)) delete salePrices[key]
  priceTiers.value = await getPriceTiers()

  const goodsId = props.editing?.id ?? 0
  if (goodsId <= 0) return
  for (const row of await getGoodsPrices(goodsId)) {
    salePrices[row.tier] = String(row.price)
  }
}

// ── Supplier options ─────────────────────────────────────────────────────
const supplierSelectOptions = computed(() => {
  return props.suppliers.map(s => {
    return {
      label: s.name,
      value: s.id,
      subtext: supplierTypeLabel(s.type),
    }
  })
})

const supplierBrandOptions = computed(() => {
  const supplier = props.suppliers.find(item => item.id === form.supplierId)
  return Array.from(new Set(
    (supplier?.brands ?? []).map(brand => brand.trim()).filter(Boolean),
  ))
})

const brandPlaceholder = computed(() => {
  if (!form.supplierId) return '请先选择供货商...'
  if (supplierBrandOptions.value.length === 0) return '未维护品牌'
  return '请选择品牌...'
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

/**
 * 单位这一栏压着两件不同的事：
 * - **选一个单位**：每建一个编号都要做一次，是这个弹窗的主路径；
 * - **改单位字典**：几个月才有一次，删掉的是全局字典项，别的商品也在用。
 *
 * 原来把删除叉常驻在 chip 里，等于把破坏性操作摆在每天都要点的目标上，误触只是迟早的事。
 * 所以拆开：默认态没有删除入口，只能选；维护要先进「管理单位」，删之前还要就地再确认一次。
 */
const managingUnits = ref(false)
const pendingDeleteUnit = ref('')

/**
 * 这个单位还有没有人用。用着的一律不给删——字典里删了，
 * 商品和换算规则上的单位文本还在，之后想把同一个单位再选回来都选不出来。
 */
function unitUsage(unit: string) {
  if (form.unit === unit) return '当前商品正在用这个单位'
  if (specProfiles.value.some(item => item.subUnit === unit || item.baseUnit === unit)) {
    return '「规格换算」里的规则用到了这个单位'
  }
  return ''
}

function toggleManageUnits() {
  managingUnits.value = !managingUnits.value
  pendingDeleteUnit.value = ''
  unitErr.value = ''
}

/** 管理态下点 chip = 请求删除（先就地确认）；被占用的直接说明原因，不进确认。 */
function requestRemoveUnit(unit: string) {
  const usage = unitUsage(unit)
  if (usage) {
    unitErr.value = usage + '，不能删除'
    return
  }
  unitErr.value = ''
  pendingDeleteUnit.value = unit
}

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

/**
 * 这个尺寸下的全部规则，**不筛录入单位**。
 * 判断「规格资料配没配过」和带出默认单位都得用它：单位这时候还没定下来，
 * 拿 sizeProfiles（已按 form.unit 筛过）去判会把刚选的规格误判成没配换算。
 */
const sizeProfilesAny = computed(() => profilesOfSize(specProfiles.value, form.spec))

/** 尺寸的代表规则：优先当前解析到的那条，其次默认那条。同尺寸的 mm/cm 本该一致，取谁都行，取默认最稳。 */
const representativeProfile = computed(() => {
  const list = sizeProfilesAny.value
  if (list.length === 0) return null
  const resolvedId = resolvedProfile.value?.profile.id
  return list.find(item => item.id === resolvedId) ?? list.find(item => item.isDefault) ?? list[0]
})

/**
 * 规格单位（mm/cm/m）在「规格换算」页已经跟着尺寸定过一次，这里只做展示：
 * 两处各填一遍迟早会对不上，而对不上时没人知道该信哪个。
 * 只有选到还没配换算的规格，才退回让用户自己指定。
 */
const specUnitLocked = computed(() => representativeProfile.value !== null)

const effectiveSpecUnit = computed<SpecDimensionUnit>(() =>
  specUnitLocked.value
    ? ((representativeProfile.value!.specUnit ?? '') as SpecDimensionUnit)
    : specDimensionUnit.value)

/**
 * 选了规格就把该规格默认规则里的录入单位带出来——单位跟着规格走是常态，
 * 让用户在已经定好的东西上再点一次是白让人点。没配换算的规格不动，由用户自己选。
 *
 * 只在尺寸真的换掉时带一次：否则用户改完单位再回头修一个规格错字，单位又被拨回去。
 */
const autoUnitAppliedFor = ref('')

function applyProfileUnit(spec: string) {
  const size = spec.trim()
  if (!size || size === autoUnitAppliedFor.value) return
  const list = profilesOfSize(specProfiles.value, size)
  if (list.length === 0) return
  const preferred = (list.find(item => item.isDefault) ?? list[0]).subUnit.trim()
  if (!preferred) return
  autoUnitAppliedFor.value = size
  // 换算规则里的单位不一定在单位字典里（字典是另一处维护的），本地补上才选得中
  if (!localUnits.value.includes(preferred)) localUnits.value.push(preferred)
  selectUnit(preferred)
}

function onSpecChange(value: string) {
  specErr.value = ''
  applyProfileUnit(value)
}

const specBindOptions = computed(() => {
  const fallback = sizeProfiles.value.find(profile => profile.isDefault) ?? sizeProfiles.value[0]
  const sorted = [...sizeProfiles.value].sort(compareProfiles)
  return sorted.map(profile => {
    const isDefault = fallback && profile.id === fallback.id
    const baseLabel = formatSpecConversion(profile) || '未填写换算'
    return {
      label: isDefault ? `${baseLabel}（默认）` : baseLabel,
      value: isDefault ? 0 : profile.id,
    }
  })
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
  void loadSalePrices()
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
  autoUnitAppliedFor.value = ''
  managingUnits.value = false
  pendingDeleteUnit.value = ''
  tiersOpen.value = false
})

// 换了尺寸、录入单位或换算规则变动时，校验当前绑定的规格：
// 若绑定的恰好是当前默认规则，或该规则已不在当前尺寸+单位规则列表中，归一化为 0（跟随默认）
watch([() => form.spec, () => form.unit, sizeProfiles], () => {
  if (form.specId > 0) {
    const fallback = sizeProfiles.value.find(profile => profile.isDefault) ?? sizeProfiles.value[0]
    if (fallback && form.specId === fallback.id) {
      form.specId = 0
    } else if (!sizeProfiles.value.some(profile => profile.id === form.specId)) {
      form.specId = 0
    }
  }
}, { immediate: true })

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
    specUnit: effectiveSpecUnit.value,
    specId: form.specId,
    unit: form.unit.trim(),
    supplierId,
    supplierName,
    price: form.price,
    remark: form.remark,
  }, { closeAfterSave }, toSalePricePayload())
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
    emit('unitAdded', unit)
  } catch (error) {
    unitErr.value = errMsg(error, '删除单位失败')
  } finally {
    pendingDeleteUnit.value = ''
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
              @change="onSpecChange"
            />
            <small v-if="specErr" class="g-err">{{ specErr }}</small>
          </div>

          <div class="g-field">
            <label class="g-label g-label-line">
              <span>规格单位</span>
              <span v-if="specUnitLocked" class="g-label-lock">
                <FluentIcon name="lock" :size="10" />
                <span>规格换算</span>
              </span>
            </label>
            <div
              class="g-dim-seg"
              :class="{ 'is-locked': specUnitLocked }"
              role="radiogroup"
              aria-label="规格单位"
              :aria-readonly="specUnitLocked"
              :title="specUnitLocked ? '该规格的单位已在「规格换算」里设定，这里只作展示' : ''"
            >
              <button
                v-for="opt in SPEC_DIMENSION_UNITS"
                :key="opt.label"
                type="button"
                role="radio"
                :aria-checked="effectiveSpecUnit === opt.value"
                :disabled="specUnitLocked"
                :class="{ active: effectiveSpecUnit === opt.value }"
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
            <span v-if="resolvedProfile.source === 'default'" class="g-spec-profile-tag">默认规则</span>
            <Select
              v-if="specBindOptions.length > 1"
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
              「{{ form.unit || '—' }}」还没有换算规则，
              可到「基础档案 → 规格换算」里添加。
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
          <label class="g-label g-label-line">
            <span>计量单位 <span class="g-req">*</span></span>
            <button
              v-if="localUnits.length > 0"
              type="button"
              class="g-label-action"
              :class="{ active: managingUnits }"
              @click="toggleManageUnits"
            >
              <FluentIcon :name="managingUnits ? 'checkmark' : 'settings'" :size="10" />
              <span>{{ managingUnits ? '完成' : '管理单位' }}</span>
            </button>
          </label>
          <div
            class="g-unit-tags"
            :class="{ 'is-managing': managingUnits }"
            :role="managingUnits ? 'group' : 'radiogroup'"
            aria-label="商品单位"
          >
            <template v-for="unit in localUnits" :key="unit">
              <!-- 就地二次确认：删的是全局字典，值得多点一下；占原来那颗 chip 的位置，不顶高弹窗 -->
              <span v-if="pendingDeleteUnit === unit" class="g-unit-chip g-unit-confirm">
                <span class="g-confirm-text">删除「{{ unit }}」</span>
                <button type="button" class="g-confirm-yes" @click="removeUnit(unit)">删除</button>
                <button type="button" class="g-confirm-no" @click="pendingDeleteUnit = ''">取消</button>
              </span>
              <button
                v-else
                type="button"
                :role="managingUnits ? undefined : 'radio'"
                :aria-checked="managingUnits ? undefined : form.unit === unit"
                :title="managingUnits ? (unitUsage(unit) || ('删除单位「' + unit + '」')) : ''"
                :class="['g-unit-chip', {
                  active: !managingUnits && form.unit === unit,
                  'is-locked-unit': managingUnits && !!unitUsage(unit),
                }]"
                @click="managingUnits ? requestRemoveUnit(unit) : selectUnit(unit)"
              >
                <FluentIcon v-if="!managingUnits" name="checkmark" :size="11" class="g-chip-check" />
                <span>{{ unit }}</span>
                <FluentIcon
                  v-if="managingUnits"
                  :name="unitUsage(unit) ? 'lock' : 'dismiss'"
                  :size="11"
                  class="g-chip-del"
                />
              </button>
            </template>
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
              search-placeholder="输入供货商名称/类型过滤..."
              :allow-custom="false"
              :clearable="true"
              :class="{ 'p-invalid': supplierErr }"
              @update:model-value="onSupplierChange"
            />
            <small v-if="supplierErr" class="g-err">请选择供货商</small>
          </div>

          <div class="g-field">
            <label class="g-label g-label-line">
              <span>品牌</span>
              <span
                v-if="form.supplierId && supplierBrandOptions.length === 0"
                class="g-label-lock"
                title="该供货商未维护品牌，请通过供货商管理新增"
              >
                <FluentIcon name="info-circle" :size="10" />
                <span>未维护品牌</span>
              </span>
            </label>
            <FbSearchSelect
              v-model="form.brand"
              :options="supplierBrandOptions"
              :placeholder="brandPlaceholder"
              search-placeholder="搜索品牌..."
              :disabled="!form.supplierId || supplierBrandOptions.length === 0"
              :allow-custom="false"
              :clearable="true"
              :title="form.supplierId && supplierBrandOptions.length === 0 ? '该供货商未维护品牌，请通过供货商管理新增' : ''"
            />
          </div>
        </div>
      </div>

      <!-- 分割线 2 -->
      <div class="g-divider" role="separator"></div>

      <!-- ── Section 3: 各价位售价（默认折叠）──
           与上面的「参考单价」是两回事：那是进价，这是售价。档数跟着 price_tiers 走，不是写死两个框。
           折叠只是收起输入框，已填的价仍会随保存一起提交 -->
      <template v-if="priceTiers.length > 0">
        <div class="g-section">
          <button
            type="button"
            class="g-fold-head"
            :aria-expanded="tiersOpen"
            aria-controls="g-tier-panel"
            @click="tiersOpen = !tiersOpen"
          >
            <FluentIcon :name="tiersOpen ? 'chevron-down' : 'chevron-right'" :size="12" class="g-fold-chevron" />
            <span class="g-fold-title">各价位售价</span>
            <span class="g-label-note">开销售单时按客户指定的价位取</span>
            <span class="g-fold-count tnum" :class="{ 'is-empty': tierFilledCount === 0 }">
              已维护 {{ tierFilledCount }}/{{ priceTiers.length }}
            </span>
          </button>
          <div v-show="tiersOpen" id="g-tier-panel" class="g-field">
            <div class="g-tier-grid">
              <div v-for="tier in priceTiers" :key="tier.code" class="g-tier-item">
                <span class="g-tier-name" :title="`${tier.label}（${tier.code}）`">{{ tier.label }}</span>
                <input
                  v-model="salePrices[tier.code]"
                  class="g-tier-input tnum"
                  inputmode="decimal"
                  placeholder="未维护"
                />
              </div>
            </div>
            <small class="g-tier-hint">
              留空 = 该档未维护，开单时会落回最近成交价；填 0 表示这一档确实是 0 元（赠品、样品）。
            </small>
          </div>
        </div>

        <!-- 分割线 3 -->
        <div class="g-divider" role="separator"></div>
      </template>

      <!-- ── Section 4: 备注说明 ── -->
      <div class="g-section">
        <div class="g-field g-remark-field">
          <label class="g-label">备注说明</label>
          <InputText v-model="form.remark" class="g-input" placeholder="" />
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
/*
 * 换算卡片用 --fui-* 一套 token（弹窗里其余控件都是这套）。
 * 原来用的 --color-surface-subtle / --color-text / --color-mute 全项目都没有定义，
 * 一直吃字面兜底值（暖白底 + 近黑字），暗色下就是一块刷白的卡片。
 * 暗色里 bg-2 和对话框底色几乎同色，靠一圈 stroke-2 把卡片的边界交代清楚。
 */
.g-spec-profile {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
  padding: 6px 8px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-2, #FAFAFA);
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3, #616161);
}
.g-spec-profile-icon { flex-shrink: 0; }
.g-spec-profile-text { color: var(--fui-text-1, #242424); font-weight: 500; }
.g-spec-profile-tag {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--fui-neutral-bg-5, #F0F0F0);
  color: var(--fui-text-2, #424242);
  font-size: var(--fui-fs-xs);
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
  font-size: var(--fui-fs-lg);
  font-weight: 650;
  line-height: 22px;
  color: var(--fui-text-1, #242424);
}

.g-desc {
  margin: 2px 0 0;
  font-size: var(--fui-fs-sm);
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
  font-size: var(--fui-fs-sm);
  font-weight: 550;
  color: var(--fui-text-2, #424242);
  line-height: 1;
}

/*
 * 标签行右侧挂状态标记：写在控件下面会让弹窗随规格有没有换算资料忽高忽低，
 * 标签这一行本来就在，挂在这里高度恒定（图标 10px < 标签 12px 的行高）。
 */
.g-label-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.g-label-action {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--fui-text-3, #616161);
  font: inherit;
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
}
.g-label-action:hover,
.g-label-action.active { color: var(--fui-brand, #0F6CBD); }

.g-label-lock {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  line-height: 1;
}

.g-label-note {
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-xs);
  font-weight: 400;
}

/* 各价位售价折叠头：整行可点，右侧挂已维护档数 */
.g-fold-head {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 0;
  border: 0;
  background: none;
  color: var(--fui-text-2, #424242);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.g-fold-head:hover .g-fold-title,
.g-fold-head:hover .g-fold-chevron { color: var(--fui-brand, #0F6CBD); }
.g-fold-chevron { flex-shrink: 0; color: var(--fui-text-3, #616161); }
.g-fold-title { font-size: var(--fui-fs-sm); font-weight: 550; line-height: 1; }
.g-fold-count {
  margin-left: auto;
  flex-shrink: 0;
  color: var(--fui-text-2, #424242);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
}
.g-fold-count.is-empty { color: var(--fui-text-3, #616161); font-weight: 400; }

/* 各价位售价：按档数自适应铺开，加一档不用改这里 */
.g-tier-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 8px;
}
.g-tier-item {
  display: flex;
  align-items: center;
  height: 32px;
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  overflow: hidden;
  transition: border-color 0.12s ease;
}
.g-tier-item:focus-within { border-color: var(--fui-stroke-focus-1); }
.g-tier-name {
  flex-shrink: 0;
  max-width: 82px;
  padding: 0 8px;
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-sm);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  border-right: 1px solid var(--fui-stroke-2, #E0E0E0);
  line-height: 30px;
}
.g-tier-input {
  flex: 1;
  min-width: 0;
  height: 30px;
  padding: 0 8px;
  border: none;
  background: transparent;
  color: var(--fui-text-1);
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-size: var(--fui-fs-base);
  text-align: right;
  outline: none;
}
.g-tier-hint {
  display: block;
  margin-top: 5px;
  font-size: var(--fui-fs-xs);
  line-height: 1.6;
  color: var(--fui-text-3, #616161);
}

.g-req {
  color: var(--fui-status-danger-fg, #BC1010);
  font-weight: 700;
}

.g-err {
  font-size: var(--fui-fs-xs);
  color: var(--fui-status-danger-fg, #BC1010);
  margin-top: 1px;
}

.g-hint {
  font-size: var(--fui-fs-xs);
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
  font-size: var(--fui-fs-sm);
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

/* 规格已有换算资料时这里只是展示：保留分段控件的样子（值一眼可见），但不接受点击 */
.g-dim-seg.is-locked {
  background: var(--fui-neutral-bg-3, #F5F5F5);
}
.g-dim-seg.is-locked button {
  cursor: default;
  opacity: 0.75;
}
.g-dim-seg.is-locked button:hover {
  color: var(--fui-text-2, #424242);
  background: transparent;
}
.g-dim-seg.is-locked button.active {
  color: var(--fui-brand, #0F6CBD);
  background: var(--fui-neutral-bg-1, #FFFFFF);
}

/* Spec Autocomplete options */
.g-spec-opt {
  display: flex; align-items: center; gap: 7px;
  width: 100%; min-width: 0;
}
.g-spec-opt-ico { color: var(--fui-text-3); flex-shrink: 0; }
.g-spec-opt-name {
  flex: 1; min-width: 0;
  font-size: var(--fui-fs-base); color: var(--fui-text-1, #242424);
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
  font-size: var(--fui-fs-sm);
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
  font: inherit; font-size: var(--fui-fs-sm);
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

.g-chip-check {
  flex-shrink: 0;
  visibility: hidden;
  font-size: var(--fui-fs-xs);
}
.g-unit-chip.active .g-chip-check {
  visibility: visible;
  color: var(--fui-brand, #0F6CBD);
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
  flex-shrink: 0;
  color: var(--fui-text-3);
}

/* 管理态：整颗 chip 就是删除目标，不再有藏在选择目标里的小叉 */
.g-unit-tags.is-managing .g-unit-chip {
  border-style: dashed;
}
.g-unit-tags.is-managing .g-unit-chip:hover {
  border-color: var(--fui-status-danger-fg, #BC1010);
  background: var(--fui-status-danger-bg, #FDF3F4);
  color: var(--fui-status-danger-fg, #BC1010);
}
.g-unit-tags.is-managing .g-unit-chip:hover .g-chip-del {
  color: inherit;
}
.g-unit-chip.is-locked-unit {
  cursor: not-allowed;
  opacity: 0.55;
}
.g-unit-tags.is-managing .g-unit-chip.is-locked-unit:hover {
  border-color: var(--fui-stroke-2, #E0E0E0);
  background: var(--fui-neutral-bg-2, #FAFAFA);
  color: var(--fui-text-2, #424242);
}

.g-unit-confirm {
  gap: 6px;
  cursor: default;
  padding: 0 6px 0 9px;
  border-color: var(--fui-status-danger-fg, #BC1010);
  background: var(--fui-status-danger-bg, #FDF3F4);
  color: var(--fui-status-danger-fg, #BC1010);
}
.g-confirm-text { font-weight: 600; }
.g-confirm-yes,
.g-confirm-no {
  height: 20px;
  padding: 0 7px;
  border: 1px solid transparent;
  border-radius: 3px;
  font: inherit; font-size: var(--fui-fs-xs); font-weight: 600;
  cursor: pointer;
}
.g-confirm-yes {
  background: var(--fui-status-danger-fg, #BC1010);
  color: #fff;
}
.g-confirm-no {
  background: transparent;
  border-color: var(--fui-stroke-2, #E0E0E0);
  color: var(--fui-text-2, #424242);
  font-weight: 500;
}
.g-confirm-no:hover { background: rgba(0, 0, 0, .05); }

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
  font: inherit; font-size: var(--fui-fs-sm);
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
  font: inherit; font-size: var(--fui-fs-sm); font-weight: 500;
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
  font-size: var(--fui-fs-base);
  font-weight: 400;
  color: var(--fui-text-1, #242424);
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.g-supplier-opt-tag {
  font-size: var(--fui-fs-xs);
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
.g-supplier-empty span { font-size: var(--fui-fs-sm); }
.g-supplier-empty small { font-size: var(--fui-fs-xs); color: var(--fui-text-disabled, #A6A6A6); }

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
  font: inherit; font-size: var(--fui-fs-base); font-weight: 600;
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

/*
 * 控件 hover 描边统一。这个弹窗里混了三类控件，各自的 hover 色来自三处：
 *   · PrimeVue InputText/InputNumber/Select → Aura 的 formField.hoverBorderColor
 *     （亮色 surface.400 = slate-400，明显偏蓝）
 *   · FbSearchSelect（供货商/品牌）→ --border-focus（亮色是品牌蓝，暗色是 #C7C7C7）
 *   · FbComboboxInput（规格，底层 .fb-input）→ --fui-text-3（暗色 #ADADAD）
 * 结果就是同一个弹窗里 hover 出蓝边和近白边两种描边。
 * 统一到 --fui-stroke-1：亮暗都只比静止态重一档，焦点态的品牌色仍是唯一的强提示。
 * 校验失败态（.p-invalid）不参与，否则 hover 会把红框抹平。
 */
.g-body :deep(.p-inputtext:enabled:hover:not(.p-invalid)),
.g-body :deep(.p-select:not(.p-disabled):not(.p-invalid):hover),
.g-body :deep(.fb-input:hover:enabled),
.g-body :deep(.fb-search-select:hover:not(.is-disabled) .fb-search-select-trigger) {
  border-color: var(--fui-stroke-1);
}
</style>
