<script setup lang="ts">
import { reactive, watch, ref } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import { addSupplierType, deleteSupplierType } from '../../services/supplierService'
import { errMsg } from '../../utils/errors'
import type { Supplier, CreateSupplierDto } from '../../types'

const props = defineProps<{
  visible: boolean
  editing: Supplier | null
  supplierTypes: string[]
}>()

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
  address: '',
  phone: '',
  brands: [],
  remark: '',
})

const nameErr = ref(false)
const localTypes = ref<string[]>([])
const addingType = ref(false)
const newType = ref('')
const typeErr = ref('')
const addingBrand = ref(false)
const newBrand = ref('')
const editingBrandIndex = ref<number | null>(null)
const editingBrandName = ref('')
const brandErr = ref('')

function normalizeType(type: string) {
  return LEGACY_TYPE_LABEL[type] ?? type
}

function syncTypes() {
  const incoming = props.supplierTypes.map(normalizeType)
  localTypes.value = [...incoming.filter(Boolean)]
}

watch(() => props.visible, (v) => {
  if (!v) return
  syncTypes()
  if (props.editing) {
    form.name    = props.editing.name
    form.type    = normalizeType(props.editing.type)
    form.address = props.editing.address
    form.phone   = props.editing.phone
    form.brands  = [...(props.editing.brands || [])]
    form.remark  = props.editing.remark
  } else {
    form.name    = ''
    form.type    = localTypes.value[0] ?? '生产厂家'
    form.address = ''
    form.phone   = ''
    form.brands  = []
    form.remark  = ''
  }
  nameErr.value = false
  typeErr.value = ''
  addingType.value = false
  newType.value = ''
  addingBrand.value = false
  newBrand.value = ''
  editingBrandIndex.value = null
  editingBrandName.value = ''
  brandErr.value = ''
})

watch(() => props.supplierTypes, syncTypes, { deep: true, immediate: true })

function doSave() {
  if (!form.name.trim()) { nameErr.value = true; return }
  if (!form.type.trim()) { typeErr.value = '请选择或新增分类'; return }
  emit('save', { ...form, name: form.name.trim(), brands: [...form.brands] })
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

function beginEditBrand(index: number) {
  editingBrandIndex.value = index
  editingBrandName.value = form.brands[index]
  brandErr.value = ''
}

function confirmEditBrand(index: number) {
  const clean = editingBrandName.value.trim()
  if (!clean) { brandErr.value = '品牌名称不能为空'; return }
  if (form.brands.some((brand, brandIndex) => brandIndex !== index && brand.toLowerCase() === clean.toLowerCase())) { brandErr.value = '该品牌已存在'; return }
  form.brands[index] = clean
  editingBrandIndex.value = null
  editingBrandName.value = ''
  brandErr.value = ''
}

function removeBrand(index: number) {
  form.brands.splice(index, 1)
  if (editingBrandIndex.value === index) editingBrandIndex.value = null
  brandErr.value = ''
}

function selectType(type: string) {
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

async function removeType(type: string) {
  try {
    await deleteSupplierType(type)
    localTypes.value = localTypes.value.filter(item => item !== type)
    if (form.type === type) form.type = localTypes.value[0] ?? ''
    emit('typeAdded', type)
  } catch (error) {
    typeErr.value = errMsg(error, '删除类型失败')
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
        <div class="f-header-badge" :class="{ 'is-edit': editing }">
          <FluentIcon :name="editing ? 'edit' : 'building-store'" :size="18" />
        </div>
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
        <!-- 供应商名称 & 联系电话 (双列严格 1fr 1fr 栅格) -->
        <div class="f-row-2col">
          <div class="f-field">
            <label class="f-label" for="sf-name">
              <span>供应商名称 <span class="f-req">*</span></span>
            </label>
            <InputText
              id="sf-name"
              v-model="form.name"
              class="f-input"
              :class="{ 'is-invalid': nameErr }"
              autofocus
              @input="nameErr = false"
            />
            <small v-if="nameErr" class="f-err-text">供应商名称不能为空</small>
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
              <label class="f-label">经营 / 代理品牌</label>
              <span class="f-count-badge tnum">{{ form.brands.length }} 个</span>
            </div>
            <button
              v-if="!addingBrand"
              type="button"
              class="f-action-link"
              @click="addingBrand = true"
            >
              <FluentIcon name="add" :size="12" />
              <span>添加品牌</span>
            </button>
          </div>

          <!-- 新增品牌输入条 -->
          <div v-if="addingBrand" class="f-inline-input-bar">
            <InputText
              v-model="newBrand"
              placeholder="品牌名称"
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
          <div v-if="form.brands.length" class="f-brand-chips">
            <div
              v-for="(brand, index) in form.brands"
              :key="index"
              class="f-brand-chip"
            >
              <template v-if="editingBrandIndex === index">
                <InputText
                  v-model="editingBrandName"
                  class="f-input-chip-edit"
                  autofocus
                  @keyup.enter="confirmEditBrand(index)"
                  @keyup.esc="editingBrandIndex = null"
                />
                <button type="button" class="f-chip-btn check" title="保存" @click="confirmEditBrand(index)">
                  <FluentIcon name="checkmark" :size="12" />
                </button>
                <button type="button" class="f-chip-btn cancel" title="取消" @click="editingBrandIndex = null">
                  <FluentIcon name="dismiss" :size="12" />
                </button>
              </template>
              <template v-else>
                <FluentIcon name="tag" :size="12" class="f-brand-icon" />
                <span class="f-brand-name">{{ brand }}</span>
                <button type="button" class="f-chip-btn" title="编辑" @click="beginEditBrand(index)">
                  <FluentIcon name="edit" :size="11" />
                </button>
                <button type="button" class="f-chip-btn remove" title="删除" @click="removeBrand(index)">
                  <FluentIcon name="dismiss" :size="11" />
                </button>
              </template>
            </div>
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
            <button
              v-if="!addingType"
              type="button"
              class="f-action-link"
              @click="addingType = true"
            >
              <FluentIcon name="add" :size="12" />
              <span>新增分类</span>
            </button>
          </div>

          <!-- 新增分类输入条 -->
          <div v-if="addingType" class="f-inline-input-bar">
            <InputText
              v-model="newType"
              placeholder="分类名称"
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
          <div class="f-type-pills">
            <button
              v-for="t in localTypes"
              :key="t"
              type="button"
              class="f-type-pill"
              :class="{ active: form.type === t }"
              @click="selectType(t)"
            >
              <FluentIcon v-if="form.type === t" name="checkmark" :size="12" class="f-type-check" />
              <span>{{ t }}</span>
              <span
                class="f-type-remove"
                title="删除此分类"
                @click.stop="removeType(t)"
              >
                <FluentIcon name="dismiss" :size="10" />
              </span>
            </button>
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
:deep(.p-dialog.fui-supplier-dialog),
:global(.fui-supplier-dialog.p-dialog) {
  border-radius: var(--fui-radius-lg, 8px) !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  box-shadow: var(--fui-shadow-dialog, 0 8px 32px rgba(0, 0, 0, 0.16)) !important;
  border: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
  overflow: hidden !important;
}

:deep(.fui-supplier-dialog .p-dialog-header),
:global(.fui-supplier-dialog .p-dialog-header) {
  padding: 14px 20px 12px 20px !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  border-bottom: none !important;
}

:deep(.fui-supplier-dialog .p-dialog-content),
:global(.fui-supplier-dialog .p-dialog-content) {
  padding: 0 20px 14px 20px !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  overflow-x: hidden !important;
}

:deep(.fui-supplier-dialog .p-dialog-footer),
:global(.fui-supplier-dialog .p-dialog-footer) {
  padding: 12px 20px !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  border-top: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
}

/* ── 1. Header ── */
.f-header {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  width: 100%;
}

.f-header-badge {
  width: 36px;
  height: 36px;
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand, #0F6CBD);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.f-header-badge.is-edit {
  background: #F0F4F8;
  color: #2B579A;
}

.f-header-text {
  flex: 1;
  min-width: 0;
}

.f-title {
  font-size: 15px;
  font-weight: 650;
  color: var(--fui-text-1, #242424);
  line-height: 22px;
}

.f-desc {
  font-size: 12px;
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
  margin: 2px -20px;
  width: calc(100% + 40px);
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

.f-label-with-count {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.f-count-badge {
  font-size: 11px;
  padding: 1px 6px;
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
  font-size: 12px;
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
  gap: 3px;
  color: var(--fui-text-2, #424242);
  font-size: 12px;
  font-weight: 600;
  line-height: 16px;
}

.f-req {
  color: var(--fui-status-danger-fg, #BC1010);
  font-weight: 700;
  margin-left: 1px;
}

/* ── 3. Filled Subtle Input Controls ── */
:deep(.fui-supplier-dialog .f-input.p-inputtext),
:global(.fui-supplier-dialog .f-input.p-inputtext) {
  height: 32px !important;
  background: var(--fui-neutral-bg-2, #FAFAFA) !important;
  border: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
  border-radius: var(--fui-radius-md, 4px) !important;
  color: var(--fui-text-1, #242424) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
  padding: 0 10px !important;
  transition: all 80ms ease !important;
  box-shadow: none !important;
  outline: none !important;
  width: 100% !important;
}

:deep(.fui-supplier-dialog .f-input.p-inputtext::placeholder),
:global(.fui-supplier-dialog .f-input.p-inputtext::placeholder) {
  font-weight: 400 !important;
  color: var(--fui-text-3, #616161) !important;
}

:deep(.fui-supplier-dialog .f-input.p-inputtext.is-invalid),
:global(.fui-supplier-dialog .f-input.p-inputtext.is-invalid) {
  border-color: var(--fui-status-danger-fg, #BC1010) !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
}

/* Hover States */
:deep(.fui-supplier-dialog .f-input.p-inputtext:hover),
:global(.fui-supplier-dialog .f-input.p-inputtext:hover) {
  background: var(--fui-neutral-bg-3, #F5F5F5) !important;
  border-color: var(--fui-stroke-1, #D1D1D1) !important;
}

/* Focus States */
:deep(.fui-supplier-dialog .f-input.p-inputtext:focus),
:global(.fui-supplier-dialog .f-input.p-inputtext:focus) {
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  border-color: var(--fui-brand, #0F6CBD) !important;
  outline: none !important;
  box-shadow: none !important;
}

.f-err-text {
  display: block;
  color: var(--fui-status-danger-fg, #BC1010);
  font-size: 11.5px;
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
  font-size: 12px;
  font-weight: 400;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 5px;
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
  font-size: 10px;
  margin-left: 2px;
}

.f-type-remove:hover {
  background-color: var(--fui-status-danger-bg, #FDF3F4);
  color: var(--fui-status-danger-fg, #BC1010);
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
  height: 30px !important;
}

.f-btn-mini {
  height: 30px;
  padding: 0 10px;
  border-radius: var(--fui-radius-md, 4px);
  font-size: 12px;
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
  font-size: 12px;
  font-weight: 400;
  display: inline-flex;
  align-items: center;
  gap: 5px;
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
  border-radius: 3px;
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
  background-color: var(--fui-status-danger-bg, #FDF3F4);
  color: var(--fui-status-danger-fg, #BC1010);
}

.f-chip-btn.check {
  color: var(--fui-status-success-fg, #0E700E);
}

.f-input-chip-edit {
  height: 22px !important;
  padding: 0 6px !important;
  font-size: 12px !important;
  font-weight: 400 !important;
  width: 90px !important;
  border: 1px solid var(--fui-brand, #0F6CBD) !important;
  border-radius: 2px !important;
  background: #FFFFFF !important;
}

.f-empty-hint {
  margin: 0;
  color: var(--fui-text-3, #616161);
  font-size: 12px;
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
  gap: 5px;
  color: var(--fui-text-3, #616161);
  font-size: 12px;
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
  font-size: 13px;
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
