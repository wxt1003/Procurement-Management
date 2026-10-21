<script setup lang="ts">
import { reactive, watch, ref } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import { addSupplierType, deleteSupplierType, updateSupplierType, getSuppliers } from '../../services/supplierService'
import { getGoods } from '../../services/goodsService'
import { errMsg } from '../../utils/errors'
import type { Supplier, CreateSupplierDto, Goods } from '../../types'

const props = withDefaults(
  defineProps<{
    visible: boolean
    editing: Supplier | null
    supplierTypes: string[]
    existingSuppliers?: Supplier[]
  }>(),
  {
    existingSuppliers: () => [],
  },
)

const emit = defineEmits<{
  save: [data: CreateSupplierDto]
  close: []
  typeAdded: [name: string]
}>()

const LEGACY_TYPE_LABEL: Record<string, string> = {
  manufacturer: '生产厂家',
  agent: '代理商',
  distributor: '经销商',
}

const form = reactive<CreateSupplierDto>({
  name: '',
  type: '生产厂家',
  contact: '',
  address: '',
  phone: '',
  brands: [],
  remark: '',
})

const nameErr = ref('')
const fallbackSuppliers = ref<Supplier[]>([])
const supplierGoods = ref<Goods[]>([])

const localTypes = ref<string[]>([])
const managingTypes = ref(false)
const pendingDeleteType = ref('')
const addingType = ref(false)
const newType = ref('')
const editingType = ref('')
const editingTypeName = ref('')
const typeErr = ref('')

const managingBrands = ref(false)
const pendingDeleteBrand = ref('')
const addingBrand = ref(false)
const newBrand = ref('')
const editingBrandIndex = ref<number | null>(null)
const editingBrandName = ref('')
const brandErr = ref('')

async function loadSupplierGoods() {
  if (props.editing && props.editing.id) {
    try {
      supplierGoods.value = await getGoods({ supplierId: props.editing.id })
    } catch {
      supplierGoods.value = []
    }
  } else {
    supplierGoods.value = []
  }
}

function brandUsage(brand: string): string {
  const clean = brand.trim().toLowerCase()
  if (!clean) return ''
  const match = supplierGoods.value.find(g => g.brand?.trim().toLowerCase() === clean)
  if (match) {
    return `已有商品编号「${match.code}」正在使用该品牌`
  }
  return ''
}

function typeUsage(type: string): string {
  const clean = type.trim().toLowerCase()
  if (!clean) return ''
  if (form.type.trim().toLowerCase() === clean) {
    return '当前供应商正在使用该分类'
  }
  const list = (props.existingSuppliers && props.existingSuppliers.length > 0)
    ? props.existingSuppliers
    : fallbackSuppliers.value
  const match = list.find(s => s.type?.trim().toLowerCase() === clean)
  if (match) {
    return `该分类已关联供货商`
  }
  return ''
}

function syncTypes() {
  const incoming = props.supplierTypes.map(normalizeType)
  localTypes.value = [...incoming.filter(Boolean)]
}

function normalizeType(type: string) {
  return LEGACY_TYPE_LABEL[type] ?? type
}

function isDuplicateSupplierName(name: string): boolean {
  const clean = name.trim().toLowerCase()
  if (!clean) return false
  const list = (props.existingSuppliers && props.existingSuppliers.length > 0)
    ? props.existingSuppliers
    : fallbackSuppliers.value
  return list.some(s => {
    if (props.editing && s.id === props.editing.id) return false
    return s.name.trim().toLowerCase() === clean
  })
}

function validateName(): boolean {
  const clean = form.name.trim()
  if (!clean) {
    nameErr.value = '供应商名称不能为空'
    return false
  }
  if (isDuplicateSupplierName(clean)) {
    nameErr.value = '供应商名称已存在，不允许重复添加'
    return false
  }
  nameErr.value = ''
  return true
}

watch(() => props.visible, async (v) => {
  if (!v) return
  syncTypes()
  managingBrands.value = false
  pendingDeleteBrand.value = ''
  editingBrandIndex.value = null
  editingBrandName.value = ''
  addingBrand.value = false
  newBrand.value = ''
  brandErr.value = ''

  managingTypes.value = false
  pendingDeleteType.value = ''
  editingType.value = ''
  editingTypeName.value = ''
  addingType.value = false
  newType.value = ''
  typeErr.value = ''

  void loadSupplierGoods()

  if (!props.existingSuppliers || props.existingSuppliers.length === 0) {
    try {
      fallbackSuppliers.value = await getSuppliers()
    } catch {
      fallbackSuppliers.value = []
    }
  }
  if (props.editing) {
    form.name    = props.editing.name
    form.type    = normalizeType(props.editing.type)
    form.contact = props.editing.contact || ''
    form.address = props.editing.address
    form.phone   = props.editing.phone
    form.brands  = [...(props.editing.brands || [])]
    form.remark  = props.editing.remark
  } else {
    form.name    = ''
    form.type    = localTypes.value[0] ?? '生产厂家'
    form.contact = ''
    form.address = ''
    form.phone   = ''
    form.brands  = []
    form.remark  = ''
  }
  nameErr.value = ''
})

watch(() => props.supplierTypes, syncTypes, { deep: true, immediate: true })

function doSave() {
  if (!validateName()) return
  if (!form.type.trim()) { typeErr.value = '请选择或新增分类'; return }
  emit('save', {
    ...form,
    name: form.name.trim(),
    contact: form.contact.trim(),
    address: form.address.trim(),
    phone: form.phone.trim(),
    remark: form.remark.trim(),
    brands: [...form.brands],
  })
}

function toggleManageBrands() {
  managingBrands.value = !managingBrands.value
  pendingDeleteBrand.value = ''
  editingBrandIndex.value = null
  brandErr.value = ''
}

function requestRemoveBrand(brand: string) {
  const usage = brandUsage(brand)
  if (usage) {
    brandErr.value = usage + '，不能删除'
    return
  }
  brandErr.value = ''
  pendingDeleteBrand.value = brand
}

function confirmDeleteBrand(index: number) {
  form.brands.splice(index, 1)
  pendingDeleteBrand.value = ''
  brandErr.value = ''
}

function beginEditBrand(index: number) {
  editingBrandIndex.value = index
  editingBrandName.value = form.brands[index]
  pendingDeleteBrand.value = ''
  brandErr.value = ''
}

function confirmEditBrand(index: number) {
  const clean = editingBrandName.value.trim()
  if (!clean) { brandErr.value = '品牌名称不能为空'; return }
  if (form.brands.some((brand, brandIndex) => brandIndex !== index && brand.toLowerCase() === clean.toLowerCase())) {
    brandErr.value = '该品牌已存在'
    return
  }
  form.brands[index] = clean
  editingBrandIndex.value = null
  editingBrandName.value = ''
  brandErr.value = ''
}

function cancelEditBrand() {
  editingBrandIndex.value = null
  editingBrandName.value = ''
  brandErr.value = ''
}

function confirmAddBrand() {
  const clean = newBrand.value.trim()
  if (!clean) { brandErr.value = '品牌名称不能为空'; return }
  if (form.brands.some(brand => brand.toLowerCase() === clean.toLowerCase())) { brandErr.value = '该品牌已存在'; return }
  form.brands.push(clean)
  newBrand.value = ''
  addingBrand.value = false
  brandErr.value = ''
}

function toggleManageTypes() {
  managingTypes.value = !managingTypes.value
  pendingDeleteType.value = ''
  editingType.value = ''
  typeErr.value = ''
}

function requestRemoveType(type: string) {
  const usage = typeUsage(type)
  if (usage) {
    typeErr.value = usage + '，不能删除'
    return
  }
  typeErr.value = ''
  pendingDeleteType.value = type
}

async function confirmDeleteType(type: string) {
  try {
    await deleteSupplierType(type)
    localTypes.value = localTypes.value.filter(item => item !== type)
    if (form.type === type) form.type = localTypes.value[0] ?? ''
    emit('typeAdded', type)
  } catch (error) {
    typeErr.value = errMsg(error, '删除分类失败')
  } finally {
    pendingDeleteType.value = ''
  }
}

function beginEditType(type: string) {
  editingType.value = type
  editingTypeName.value = type
  pendingDeleteType.value = ''
  typeErr.value = ''
}

async function confirmEditType(oldType: string) {
  const clean = editingTypeName.value.trim()
  if (!clean) { typeErr.value = '分类名称不能为空'; return }
  if (clean === oldType) {
    editingType.value = ''
    return
  }
  if (localTypes.value.some(t => t !== oldType && t.toLowerCase() === clean.toLowerCase())) {
    typeErr.value = '该分类已存在'
    return
  }
  try {
    const saved = await updateSupplierType(oldType, clean)
    const idx = localTypes.value.indexOf(oldType)
    if (idx >= 0) localTypes.value[idx] = saved
    if (form.type === oldType) form.type = saved
    emit('typeAdded', saved)
    editingType.value = ''
    typeErr.value = ''
  } catch (error) {
    typeErr.value = errMsg(error, '修改分类失败')
  }
}

function cancelEditType() {
  editingType.value = ''
  editingTypeName.value = ''
  typeErr.value = ''
}

function selectType(type: string) {
  if (managingTypes.value) return
  form.type = type
  typeErr.value = ''
}

async function confirmAddType() {
  const clean = newType.value.trim()
  if (!clean) { typeErr.value = '类型不能为空'; return }
  if (localTypes.value.includes(clean)) {
    selectType(clean)
    addingType.value = false
    newType.value = ''
    return
  }
  try {
    const saved = await addSupplierType(clean)
    localTypes.value.push(saved)
    selectType(saved)
    emit('typeAdded', saved)
    addingType.value = false
    newType.value = ''
  } catch (error) {
    typeErr.value = errMsg(error, '新增类型失败')
  }
}

function onUpdateVisible(v: boolean) {
  if (!v) emit('close')
}
</script>

<template>
  <!-- ── Fluent 2 Supplier Form Modal (480px Standard Cardless Flat Layout) ── -->
  <Dialog
    :visible="visible"
    modal
    class="fui-supplier-dialog"
    :style="{ width: '480px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="true"
    @update:visible="onUpdateVisible"
  >
    <!-- ── Header ── -->
    <template #header>
      <div class="f-header">
        <div class="f-header-text">
          <div class="f-title">{{ editing ? '编辑供应商' : '添加供应商' }}</div>
          <p class="f-desc">维护供应商基础信息、经营品牌与分类标签</p>
        </div>
      </div>
    </template>

    <!-- ── Body ── -->
    <div class="f-body">
      <!-- 贯穿分割线 1: 标题与基础信息之间 -->
      <div class="f-divider" role="separator"></div>

      <!-- ── Section 1: 基础信息 ── -->
      <div class="f-section">
        <!-- 供应商名称 (整行) -->
        <div class="f-field">
          <label class="f-label" for="sf-name">
            <span>供应商名称 <span class="f-req">*</span></span>
          </label>
          <InputText
            id="sf-name"
            v-model="form.name"
            class="f-input"
            :class="{ 'is-invalid': !!nameErr }"
            autofocus
            @input="nameErr = ''"
            @blur="form.name.trim() && validateName()"
            @keyup.enter="doSave"
          />
          <small v-if="nameErr" class="f-err-text">{{ nameErr }}</small>
        </div>

        <!-- 联系人 & 联系电话 (双列严格 1fr 1fr 栅格) -->
        <div class="f-row-2col">
          <div class="f-field">
            <label class="f-label" for="sf-contact">联系人</label>
            <InputText
              id="sf-contact"
              v-model="form.contact"
              class="f-input"
            />
          </div>

          <div class="f-field">
            <label class="f-label" for="sf-phone">联系电话</label>
            <InputText
              id="sf-phone"
              v-model="form.phone"
              class="f-input tnum"
            />
          </div>
        </div>

        <!-- 发货/经营地址 -->
        <div class="f-field">
          <label class="f-label" for="sf-address">发货 / 经营地址</label>
          <InputText
            id="sf-address"
            v-model="form.address"
            class="f-input"
          />
        </div>

        <!-- 备注说明 -->
        <div class="f-field">
          <label class="f-label" for="sf-remark">备注说明</label>
          <InputText
            id="sf-remark"
            v-model="form.remark"
            class="f-input"
          />
        </div>
      </div>

      <!-- 贯穿分割线 2: 基础信息与经营品牌之间 -->
      <div class="f-divider" role="separator"></div>

      <!-- ── Section 2: 经营 / 代理品牌 ── -->
      <div class="f-section">
        <div class="f-field">
          <div class="f-field-header">
            <div class="f-label-with-count">
              <label class="f-label">品牌</label>
              <span class="f-count-badge tnum">{{ form.brands.length }} 个</span>
            </div>
            <div class="f-header-actions">
              <button
                v-if="form.brands.length > 0"
                type="button"
                class="f-action-manage"
                :class="{ active: managingBrands }"
                @click="toggleManageBrands"
              >
                <FluentIcon :name="managingBrands ? 'checkmark' : 'settings'" :size="10" />
                <span>{{ managingBrands ? '完成' : '管理品牌' }}</span>
              </button>
              <button
                v-if="!addingBrand"
                type="button"
                class="f-action-link"
                @click="addingBrand = true; managingBrands = false"
              >
                <FluentIcon name="add" :size="12" />
                <span>添加品牌</span>
              </button>
            </div>
          </div>

          <!-- 新增品牌输入条 -->
          <div v-if="addingBrand" class="f-inline-input-bar">
            <InputText
              v-model="newBrand"
              class="f-input f-input-inline"
              autofocus
              @keyup.enter="confirmAddBrand"
              @keyup.esc="addingBrand = false; newBrand = ''"
            />
            <button type="button" class="f-btn-mini f-btn-pri" @click="confirmAddBrand">添加</button>
            <button type="button" class="f-btn-mini f-btn-sec" @click="addingBrand = false; newBrand = ''; brandErr = ''">取消</button>
          </div>
          <small v-if="brandErr" class="f-err-text">{{ brandErr }}</small>

          <!-- 品牌胶囊流 -->
          <div
            v-if="form.brands.length"
            class="f-brand-chips"
            :class="{ 'is-managing': managingBrands }"
          >
            <template v-for="(brand, index) in form.brands" :key="brand">
              <!-- 就地删除二次确认 -->
              <span v-if="pendingDeleteBrand === brand" class="f-brand-chip f-chip-confirm">
                <span class="f-confirm-text">删除「{{ brand }}」</span>
                <button type="button" class="f-confirm-yes" @click="confirmDeleteBrand(index)">删除</button>
                <button type="button" class="f-confirm-no" @click="pendingDeleteBrand = ''">取消</button>
              </span>

              <!-- 就地编辑输入框 -->
              <div v-else-if="editingBrandIndex === index" class="f-brand-chip is-editing">
                <InputText
                  v-model="editingBrandName"
                  class="f-input-chip-edit"
                  autofocus
                  @keyup.enter="confirmEditBrand(index)"
                  @keyup.esc="cancelEditBrand"
                />
                <button type="button" class="f-chip-btn check" title="保存" @click="confirmEditBrand(index)">
                  <FluentIcon name="checkmark" :size="12" />
                </button>
                <button type="button" class="f-chip-btn cancel" title="取消" @click="cancelEditBrand">
                  <FluentIcon name="dismiss" :size="12" />
                </button>
              </div>

              <!-- 正常模式 / 管理模式 Chip -->
              <div
                v-else
                class="f-brand-chip"
                :class="{
                  'is-locked': managingBrands && !!brandUsage(brand),
                }"
              >
                <FluentIcon name="tag" :size="12" class="f-brand-icon" />
                <span class="f-brand-name" :title="brand">{{ brand }}</span>

                <!-- 管理模式专属操作 -->
                <template v-if="managingBrands">
                  <!-- 编辑按钮：无论是否被关联均允许编辑 -->
                  <button
                    type="button"
                    class="f-chip-btn"
                    title="编辑品牌名称"
                    @click="beginEditBrand(index)"
                  >
                    <FluentIcon name="edit" :size="11" />
                  </button>
                  <!-- 锁定图标：被关联则只允许编辑，不允许删除 -->
                  <span
                    v-if="brandUsage(brand)"
                    class="f-chip-btn locked"
                    :title="brandUsage(brand) + '，不能删除'"
                    @click="requestRemoveBrand(brand)"
                  >
                    <FluentIcon name="lock" :size="11" />
                  </span>
                  <!-- 删除按钮：未被关联则允许删除 -->
                  <button
                    v-else
                    type="button"
                    class="f-chip-btn remove"
                    title="删除品牌"
                    @click="requestRemoveBrand(brand)"
                  >
                    <FluentIcon name="dismiss" :size="11" />
                  </button>
                </template>
              </div>
            </template>
          </div>
          <p v-else-if="!addingBrand" class="f-empty-hint">暂未添加经营品牌（选填）</p>
        </div>
      </div>

      <!-- 贯穿分割线 3: 经营品牌与分类之间 -->
      <div class="f-divider" role="separator"></div>

      <!-- ── Section 3: 供应商分类 (移至底部) ── -->
      <div class="f-section">
        <div class="f-field">
          <div class="f-field-header">
            <label class="f-label">供应商分类 <span class="f-req">*</span></label>
            <div class="f-header-actions">
              <button
                v-if="localTypes.length > 0"
                type="button"
                class="f-action-manage"
                :class="{ active: managingTypes }"
                @click="toggleManageTypes"
              >
                <FluentIcon :name="managingTypes ? 'checkmark' : 'settings'" :size="10" />
                <span>{{ managingTypes ? '完成' : '管理分类' }}</span>
              </button>
              <button
                v-if="!addingType"
                type="button"
                class="f-action-link"
                @click="addingType = true; managingTypes = false"
              >
                <FluentIcon name="add" :size="12" />
                <span>新增分类</span>
              </button>
            </div>
          </div>

          <!-- 新增分类输入条 -->
          <div v-if="addingType" class="f-inline-input-bar">
            <InputText
              v-model="newType"
              class="f-input f-input-inline"
              autofocus
              @keyup.enter="confirmAddType"
              @keyup.esc="addingType = false; newType = ''; typeErr = ''"
            />
            <button type="button" class="f-btn-mini f-btn-pri" @click="confirmAddType">确定</button>
            <button type="button" class="f-btn-mini f-btn-sec" @click="addingType = false; newType = ''; typeErr = ''">取消</button>
          </div>
          <small v-if="typeErr" class="f-err-text">{{ typeErr }}</small>

          <!-- 分类胶囊药丸流 -->
          <div
            class="f-type-pills"
            :class="{ 'is-managing': managingTypes }"
          >
            <template v-for="t in localTypes" :key="t">
              <!-- 就地删除二次确认 -->
              <span v-if="pendingDeleteType === t" class="f-type-pill f-chip-confirm">
                <span class="f-confirm-text">删除「{{ t }}」</span>
                <button type="button" class="f-confirm-yes" @click="confirmDeleteType(t)">删除</button>
                <button type="button" class="f-confirm-no" @click="pendingDeleteType = ''">取消</button>
              </span>

              <!-- 就地编辑输入框 -->
              <div v-else-if="editingType === t" class="f-type-pill is-editing">
                <InputText
                  v-model="editingTypeName"
                  class="f-input-pill-edit"
                  autofocus
                  @keyup.enter="confirmEditType(t)"
                  @keyup.esc="cancelEditType"
                />
                <button type="button" class="f-chip-btn check" title="保存" @click="confirmEditType(t)">
                  <FluentIcon name="checkmark" :size="12" />
                </button>
                <button type="button" class="f-chip-btn cancel" title="取消" @click="cancelEditType">
                  <FluentIcon name="dismiss" :size="12" />
                </button>
              </div>

              <!-- 正常模式 / 管理模式 Pill -->
              <button
                v-else
                type="button"
                class="f-type-pill"
                :class="{
                  active: !managingTypes && form.type === t,
                  'is-locked': managingTypes && !!typeUsage(t),
                }"
                @click="managingTypes ? (typeUsage(t) ? requestRemoveType(t) : undefined) : selectType(t)"
              >
                <FluentIcon v-if="!managingTypes && form.type === t" name="checkmark" :size="12" class="f-type-check" />
                <span>{{ t }}</span>

                <!-- 管理模式专属操作 -->
                <template v-if="managingTypes">
                  <!-- 编辑按钮：无论是否被关联均允许编辑 -->
                  <span
                    class="f-chip-btn"
                    title="编辑分类名称"
                    @click.stop="beginEditType(t)"
                  >
                    <FluentIcon name="edit" :size="11" />
                  </span>
                  <!-- 锁定图标：被关联则只允许编辑，不允许删除 -->
                  <span
                    v-if="typeUsage(t)"
                    class="f-chip-btn locked"
                    :title="typeUsage(t) + '，不能删除'"
                    @click.stop="requestRemoveType(t)"
                  >
                    <FluentIcon name="lock" :size="11" />
                  </span>
                  <!-- 删除按钮：未被关联则允许删除 -->
                  <span
                    v-else
                    class="f-chip-btn remove"
                    title="删除分类"
                    @click.stop="requestRemoveType(t)"
                  >
                    <FluentIcon name="dismiss" :size="11" />
                  </span>
                </template>
              </button>
            </template>
          </div>
        </div>
      </div>
    </div>

    <!-- ── Footer ── -->
    <template #footer>
      <div class="f-footer-layout">
        <div class="f-footer-hint">
          <FluentIcon name="info" :size="13" />
          <span>带 <span class="f-req">*</span> 为必填项</span>
        </div>

        <div class="f-footer-actions">
          <button
            type="button"
            class="f-btn f-btn-sec"
            @click="emit('close')"
          >
            取消
          </button>
          <button
            type="button"
            class="f-btn f-btn-pri"
            @click="doSave"
          >
            <FluentIcon name="checkmark-circle" :size="14" />
            <span>{{ editing ? '保存修改' : '确认添加' }}</span>
          </button>
        </div>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════════════════
   Fluent 2 — Supplier Form Modal (Cardless Flat + Edge-to-Edge Dividers)
   ═══════════════════════════════════════════════════════════════════════════ */

/* ── Dialog Shell Overrides ── */
/* ── 1. Header ── */
.f-header {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  width: 100%;
}

.f-header-text {
  flex: 1;
  min-width: 0;
}

.f-title {
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1, #242424);
  line-height: 22px;
}

.f-desc {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3, #616161);
  margin: 2px 0 0;
  line-height: 17px;
}

/* ── 2. Body & Sections ── */
.f-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 0;
}

/* ── 贯穿分割线 (Edge-to-Edge) ── */
.f-divider {
  height: 1px;
  background-color: var(--fui-stroke-2, #E0E0E0);
  margin: 2px -16px;
  width: calc(100% + 32px);
  border: none;
  flex-shrink: 0;
}

.f-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.f-row-2col {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  align-items: start;
}

.f-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.f-field-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.f-header-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.f-action-manage {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--fui-text-3, #616161);
  font: inherit;
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  transition: color 80ms ease;
}
.f-action-manage:hover,
.f-action-manage.active {
  color: var(--fui-brand, #0F6CBD);
}

.f-label-with-count {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.f-count-badge {
  font-size: var(--fui-fs-xs);
  padding: 2px 6px;
  border-radius: 9999px;
  background: var(--fui-neutral-bg-4, #F0F0F0);
  color: var(--fui-text-3, #616161);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
}

.f-action-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  background: transparent;
  border: none;
  color: var(--fui-brand, #0F6CBD);
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  cursor: pointer;
  padding: 0;
  transition: opacity 80ms ease;
}
.f-action-link:hover {
  opacity: 0.8;
  text-decoration: underline;
}

.f-label {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--fui-text-2, #424242);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  line-height: 16px;
}

.f-req {
  color: var(--fui-danger-fg, #BC1010);
  font-weight: 600;
  margin-left: 2px;
}

/* ── 3. Input Controls：外观交给 Aura 全局 token，仅保留布局宽度与校验反馈 ── */
.f-input {
  width: 100%;
}

:deep(.fui-supplier-dialog .f-input.p-inputtext.is-invalid),
:global(.fui-supplier-dialog .f-input.p-inputtext.is-invalid) {
  border-color: var(--fui-danger-fg, #BC1010) !important;
}
.f-err-text {
  display: block;
  color: var(--fui-danger-fg, #BC1010);
  font-size: var(--fui-fs-sm);
}

/* ── 4. Supplier Type Pills ── */
.f-type-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 2px;
}

.f-type-pill {
  min-height: 28px;
  padding: 0 8px 0 10px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-full, 9999px);
  background: var(--fui-neutral-bg-2, #FAFAFA);
  color: var(--fui-text-1, #242424);
  font-size: var(--fui-fs-sm);
  font-weight: 400;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: all 80ms ease;
  user-select: none;
}

.f-type-pill:hover {
  background: var(--fui-neutral-bg-3, #F5F5F5);
  border-color: var(--fui-stroke-1, #D1D1D1);
}

.f-type-pill.active {
  background: var(--fui-brand-subtle, #EBF3FC);
  border-color: var(--fui-brand, #0F6CBD);
  color: var(--fui-brand, #0F6CBD);
  font-weight: 600;
}

.f-type-check {
  color: var(--fui-brand, #0F6CBD);
}

.f-type-remove {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-xs);
  margin-left: 2px;
}

.f-type-remove:hover {
  background-color: var(--fui-danger-bg, #FDF3F4);
  color: var(--fui-danger-fg, #BC1010);
}

/* 管理态样式与二次确认 */
.f-brand-chips.is-managing .f-brand-chip,
.f-type-pills.is-managing .f-type-pill {
  border-style: dashed;
}

.f-brand-chip.is-locked,
.f-type-pill.is-locked {
  border-color: var(--fui-stroke-2, #E0E0E0);
  background: var(--fui-neutral-bg-3, #F5F5F5);
}

.f-chip-confirm {
  gap: 6px;
  cursor: default;
  padding: 0 6px 0 10px;
  border-color: var(--fui-danger-fg, #BC1010) !important;
  background: var(--fui-danger-bg, #FDF3F4) !important;
  color: var(--fui-danger-fg, #BC1010) !important;
}

.f-confirm-text {
  font-weight: 600;
  font-size: var(--fui-fs-xs);
}

.f-confirm-yes,
.f-confirm-no {
  height: 20px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-sm);
  font: inherit;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  cursor: pointer;
  line-height: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.f-confirm-yes {
  background: var(--fui-danger-fg, #BC1010);
  color: var(--fui-on-brand);
}
.f-confirm-yes:hover {
  background: color-mix(in srgb, var(--fui-danger-fg) 86%, var(--fui-text-1));
}

.f-confirm-no {
  background: transparent;
  border-color: var(--fui-stroke-2, #E0E0E0);
  color: var(--fui-text-2, #424242);
  font-weight: 500;
}
.f-confirm-no:hover {
  background: var(--fui-neutral-hover);
}

.f-chip-btn.locked {
  color: var(--fui-text-3, #616161);
  cursor: not-allowed;
  opacity: 0.7;
}

.f-input-pill-edit {
  height: 22px !important;
  padding: 0 6px !important;
  font-size: var(--fui-fs-sm) !important;
  font-weight: 400 !important;
  width: 80px !important;
  border: 1px solid var(--fui-brand, #0F6CBD) !important;
  border-radius: 2px !important;
  background: var(--fui-neutral-bg-1) !important;
}

/* ── 5. Inline Input Bar (Adding Type / Brand) ── */
.f-inline-input-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  animation: fadeIn 0.12s ease;
}

.f-input-inline {
  flex: 1;
  min-width: 0;
  height: 30px;
}

.f-btn-mini {
  height: 30px;
  padding: 0 10px;
  border-radius: var(--fui-radius-md, 4px);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid transparent;
  transition: all 80ms ease;
  flex-shrink: 0;
}

/* ── 6. Brands Chips ── */
.f-brand-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 2px;
}

.f-brand-chip {
  min-height: 28px;
  padding: 0 6px 0 8px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-2, #FAFAFA);
  color: var(--fui-text-1, #242424);
  font-size: var(--fui-fs-sm);
  font-weight: 400;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: all 80ms ease;
}

.f-brand-icon {
  color: var(--fui-brand, #0F6CBD);
}

.f-brand-name {
  max-width: 140px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.f-chip-btn {
  width: 18px;
  height: 18px;
  border-radius: var(--fui-radius-sm);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: none;
  color: var(--fui-text-3, #616161);
  cursor: pointer;
  padding: 0;
  transition: all 80ms ease;
}

.f-chip-btn:hover {
  background: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
  color: var(--fui-text-1, #242424);
}

.f-chip-btn.remove:hover {
  background-color: var(--fui-danger-bg, #FDF3F4);
  color: var(--fui-danger-fg, #BC1010);
}

.f-chip-btn.check {
  color: var(--fui-success-fg, #0E700E);
}

.f-input-chip-edit {
  height: 22px !important;
  padding: 0 6px !important;
  font-size: var(--fui-fs-sm) !important;
  font-weight: 400 !important;
  width: 90px !important;
  border: 1px solid var(--fui-brand, #0F6CBD) !important;
  border-radius: 2px !important;
  background: var(--fui-neutral-bg-1) !important;
}

.f-empty-hint {
  margin: 0;
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-sm);
}

/* ── 7. Footer 布局 ── */
.f-footer-layout {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
}

.f-footer-hint {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-sm);
  font-weight: 500;
}

.f-footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* ── 8. Buttons ── */
.f-btn {
  height: 32px;
  padding: 0 16px;
  border-radius: var(--fui-radius-md, 4px);
  font: inherit;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: all 80ms ease;
  user-select: none;
  box-sizing: border-box;
}

.f-btn-sec {
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  color: var(--fui-text-2, #424242);
}
.f-btn-sec:hover:not(:disabled) {
  background: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
  border-color: var(--fui-text-3, #616161);
}

.f-btn-pri {
  border: 1px solid transparent;
  background: var(--fui-brand, #0F6CBD);
  color: var(--fui-on-brand, #FFFFFF);
}
.f-btn-pri:hover:not(:disabled) {
  background: var(--fui-brand-hover, #115EA3);
}

.f-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.tnum {
  font-variant-numeric: tabular-nums;
}

@keyframes fadeIn {
  from { opacity: 0; transform: translateY(-2px); }
  to { opacity: 1; transform: translateY(0); }
}
</style>
