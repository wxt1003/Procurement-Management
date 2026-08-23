<script setup lang="ts">
import { reactive, watch, ref } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Button from 'primevue/button'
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
    form.type    = localTypes.value[0] ?? ''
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
  if (!form.type.trim()) { typeErr.value = '请选择或新增类型'; return }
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
  <Dialog
    :visible="visible"
    @update:visible="onUpdateVisible"
    modal
    :style="{ width: '580px' }"
    :draggable="false"
    :dismissable-mask="true"
    class="fui-supplier-dialog"
  >
    <template #header>
      <div class="fui-dialog-header">
        <div class="fui-dialog-icon">
          <FluentIcon name="building-store" :size="20" />
        </div>
        <div class="fui-dialog-title-group">
          <h3 class="fui-dialog-title">{{ editing ? '编辑供应商' : '添加供应商' }}</h3>
          <p class="fui-dialog-subtitle">维护供应商基础信息、合作品牌与分类标签</p>
        </div>
      </div>
    </template>

    <div class="fui-dialog-body">
      <!-- ── Section 1: 基础信息 ── -->
      <section class="fui-form-section">
        <header class="fui-section-header">
          <span class="fui-section-title">基础信息</span>
          <span class="fui-section-hint"><span class="fui-req">*</span> 为必填项</span>
        </header>
        <div class="fui-form-grid">
          <label class="fui-form-label">供应商名称 <span class="fui-req">*</span></label>
          <div class="fui-form-control">
            <InputText
              class="fui-input-full"
              :class="{ 'p-invalid': nameErr }"
              v-model="form.name"
              placeholder="请输入供应商全称或常用名称"
              @input="nameErr = false"
              autofocus
            />
            <small v-if="nameErr" class="fui-err-text">名称不能为空</small>
          </div>

          <label class="fui-form-label">地址</label>
          <div class="fui-form-control">
            <InputText class="fui-input-full" v-model="form.address" placeholder="详细经营或发货地址" />
          </div>

          <label class="fui-form-label">电话</label>
          <div class="fui-form-control">
            <InputText class="fui-input-full" v-model="form.phone" placeholder="联系电话 / 手机号" />
          </div>

          <label class="fui-form-label">备注</label>
          <div class="fui-form-control">
            <InputText class="fui-input-full" v-model="form.remark" placeholder="备注信息（可选）" />
          </div>
        </div>
      </section>

      <!-- ── Section 2: 品牌管理 ── -->
      <section class="fui-form-section">
        <header class="fui-section-header">
          <span class="fui-section-title">品牌管理</span>
          <span class="fui-section-hint">{{ form.brands.length }} 个品牌</span>
        </header>

        <div v-if="form.brands.length" class="fui-brand-list">
          <div v-for="(brand, index) in form.brands" :key="index" class="fui-brand-item">
            <template v-if="editingBrandIndex === index">
              <InputText
                v-model="editingBrandName"
                size="small"
                class="fui-brand-edit-input"
                autofocus
                @keyup.enter="confirmEditBrand(index)"
                @keyup.esc="editingBrandIndex = null"
              />
              <Button text rounded size="small" aria-label="保存" @click="confirmEditBrand(index)">
                <FluentIcon name="checkmark" :size="14" />
              </Button>
              <Button text rounded size="small" severity="secondary" aria-label="取消" @click="editingBrandIndex = null">
                <FluentIcon name="dismiss" :size="14" />
              </Button>
            </template>
            <template v-else>
              <span class="fui-brand-label">
                <FluentIcon name="tag" :size="14" />
                <span>{{ brand }}</span>
              </span>
              <div class="fui-brand-actions">
                <Button text rounded size="small" aria-label="编辑" @click="beginEditBrand(index)">
                  <FluentIcon name="edit" :size="14" />
                </Button>
                <Button text rounded size="small" severity="danger" aria-label="删除" @click="removeBrand(index)">
                  <FluentIcon name="delete" :size="14" />
                </Button>
              </div>
            </template>
          </div>
        </div>
        <p v-else class="fui-empty-hint">暂未维护品牌，可在此添加该供应商经营、代理的品牌。</p>

        <div v-if="addingBrand" class="fui-brand-add-row">
          <InputText
            v-model="newBrand"
            placeholder="输入品牌名称"
            size="small"
            class="fui-brand-add-input"
            autofocus
            @keyup.enter="confirmAddBrand"
          />
          <Button label="添加" size="small" class="fui-btn-primary" @click="confirmAddBrand" />
          <Button label="取消" size="small" severity="secondary" text @click="addingBrand = false; newBrand = ''" />
        </div>
        <Button
          v-else
          size="small"
          severity="secondary"
          class="fui-brand-add-btn"
          @click="addingBrand = true"
        >
          <FluentIcon name="add" :size="14" />
          <span>新增品牌</span>
        </Button>
        <small v-if="brandErr" class="fui-err-text">{{ brandErr }}</small>
      </section>

      <!-- ── Section 3: 供应商分类 ── -->
      <section class="fui-form-section">
        <header class="fui-section-header">
          <span class="fui-section-title">供应商分类</span>
          <span class="fui-section-hint" :class="{ 'is-selected-hint': Boolean(form.type) }">
            <FluentIcon name="checkmark" :size="12" v-if="form.type" />
            {{ form.type ? `已选：${form.type}` : '点击下方标签快速指定' }}
          </span>
        </header>

        <div class="fui-type-tags">
          <button
            v-for="t in localTypes"
            :key="t"
            type="button"
            class="fui-type-tag"
            :class="{ active: form.type === t }"
            @click="selectType(t)"
          >
            <FluentIcon name="checkmark" :size="12" class="fui-type-check" />
            <span>{{ t }}</span>
            <span
              class="fui-type-remove"
              title="删除此类型"
              @click.stop="removeType(t)"
            ><FluentIcon name="dismiss" :size="10" /></span>
          </button>

          <button
            v-if="!addingType"
            type="button"
            class="fui-type-tag fui-type-add"
            @click="addingType = true"
          >
            <FluentIcon name="add" :size="12" />
            <span>新增分类</span>
          </button>
        </div>

        <div v-if="addingType" class="fui-type-add-row">
          <InputText
            v-model="newType"
            placeholder="输入新分类名称"
            size="small"
            class="fui-type-add-input"
            autofocus
            @keyup.enter="confirmAddType"
          />
          <Button label="确定" size="small" class="fui-btn-primary" @click="confirmAddType" />
          <Button label="取消" size="small" severity="secondary" text @click="addingType = false; newType = ''; typeErr = ''" />
        </div>
        <small v-if="typeErr" class="fui-err-text">{{ typeErr }}</small>
      </section>
    </div>

    <template #footer>
      <div class="fui-dialog-footer">
        <Button label="取消" severity="secondary" text size="small" @click="emit('close')" />
        <Button :label="editing ? '保存修改' : '确认添加'" size="small" class="fui-btn-primary" @click="doSave" />
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════
   Microsoft Fluent 2 — Supplier Form Dialog
   ═══════════════════════════════════════════════════════════════ */

.fui-dialog-header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0;
}

.fui-dialog-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: var(--fui-radius-lg, 8px);
  background-color: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand, #0F6CBD);
  font-size: 18px;
  flex-shrink: 0;
}

.fui-dialog-title-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.fui-dialog-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--fui-text-1, #242424);
  line-height: 20px;
}

.fui-dialog-subtitle {
  margin: 0;
  font-size: 12px;
  color: var(--fui-text-3, #616161);
  line-height: 16px;
}

.fui-dialog-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 0 8px;
}

/* ── Form Section Card ── */
.fui-form-section {
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-lg, 8px);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.fui-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.fui-section-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--fui-text-1, #242424);
}

.fui-section-hint {
  font-size: 12px;
  color: var(--fui-text-3, #616161);
}

.fui-section-hint.is-selected-hint {
  color: var(--fui-brand, #0F6CBD);
  font-weight: 600;
}

/* ── Form Grid ── */
.fui-form-grid {
  display: grid;
  grid-template-columns: 84px 1fr;
  gap: 10px 12px;
  align-items: center;
}

.fui-form-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--fui-text-2, #424242);
  text-align: right;
  white-space: nowrap;
}

.fui-req {
  color: var(--fui-status-danger-fg, #BC1010);
}

.fui-form-control {
  display: flex;
  flex-direction: column;
}

.fui-input-full {
  width: 100%;
}

/* ── PrimeVue InputText Overrides ── */
:deep(.p-inputtext) {
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--fui-stroke-1, #D1D1D1) !important;
  border-radius: var(--fui-radius-md, 4px) !important;
  background-color: var(--fui-neutral-bg-1, #FFFFFF) !important;
  color: var(--fui-text-1, #1F1F1F) !important;
  font-family: var(--fui-font-base, "Segoe UI", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei UI", sans-serif) !important;
  font-size: 13px !important;
  font-weight: 500 !important;
  line-height: 30px;
  box-shadow: none !important;
  outline: none !important;
  transition: border-color 0.12s ease !important;
}

:deep(.p-inputtext:hover) {
  border-color: var(--fui-text-3, #616161) !important;
}

:deep(.p-inputtext:focus),
:deep(.p-inputtext:focus-visible) {
  border-color: var(--fui-brand, #0F6CBD) !important;
  box-shadow: none !important;
  outline: none !important;
}

:deep(.p-inputtext::placeholder) {
  color: var(--fui-text-3, #757575) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
}

:deep(.p-invalid.p-inputtext) {
  border-color: var(--fui-status-danger-fg, #BC1010) !important;
}

.fui-err-text {
  display: block;
  margin-top: 3px;
  color: var(--fui-status-danger-fg, #BC1010);
  font-size: 11px;
}

/* ── Brand Management ── */
.fui-brand-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.fui-brand-item {
  min-height: 32px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 3px 6px 3px 10px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  background-color: var(--fui-neutral-bg-2, #FAFAFA);
}

.fui-brand-label {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  overflow: hidden;
  color: var(--fui-text-1, #242424);
  font-size: 12px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fui-brand-label i {
  color: var(--fui-brand, #0F6CBD);
  font-size: 13px;
}

.fui-brand-actions {
  display: flex;
  align-items: center;
  margin-left: auto;
}

.fui-brand-actions :deep(.p-button) {
  width: 24px;
  height: 24px;
  padding: 0;
}

.fui-brand-edit-input,
.fui-brand-add-input {
  flex: 1;
  min-width: 0;
}

.fui-brand-add-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.fui-brand-add-btn {
  align-self: flex-start;
  height: 28px;
  font-size: 12px;
}

.fui-empty-hint {
  margin: 0;
  color: var(--fui-text-3, #616161);
  font-size: 12px;
  line-height: 1.5;
}

/* ── Category / Type Tags ── */
.fui-type-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
}

.fui-type-tag {
  min-height: 28px;
  padding: 0 6px 0 10px;
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-full, 9999px);
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  color: var(--fui-text-1, #242424);
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: border-color 0.12s ease, background-color 0.12s ease, color 0.12s ease, box-shadow 0.12s ease;
}

.fui-type-tag:hover {
  background-color: var(--fui-neutral-bg-4, #F0F0F0);
  border-color: var(--fui-brand, #0F6CBD);
}

.fui-type-tag.active {
  background-color: var(--fui-brand-subtle, #EBF3FC);
  border-color: var(--fui-brand, #0F6CBD);
  color: var(--fui-brand, #0F6CBD);
  font-weight: 600;
  box-shadow: 0 0 0 1px var(--fui-brand, #0F6CBD);
}

.fui-type-check {
  display: none;
  font-size: 13px;
}

.fui-type-tag.active .fui-type-check {
  display: inline-block;
}

.fui-type-add {
  border-style: dashed;
  color: var(--fui-brand, #0F6CBD);
}

.fui-type-remove {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--fui-text-3, #616161);
  font-size: 11px;
}

.fui-type-remove:hover {
  background-color: var(--fui-status-danger-bg, #FDF3F4);
  color: var(--fui-status-danger-fg, #BC1010);
}

.fui-type-add-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 6px;
}

.fui-type-add-input {
  flex: 1;
  min-width: 0;
}

.fui-btn-primary {
  background-color: var(--fui-brand, #0F6CBD) !important;
  border-color: var(--fui-brand, #0F6CBD) !important;
  color: #FFFFFF !important;
}

.fui-btn-primary:hover {
  background-color: var(--fui-brand-hover, #115EA3) !important;
  border-color: var(--fui-brand-hover, #115EA3) !important;
}

.fui-dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  width: 100%;
}

/* ── Dark Theme Adaptations ── */
:global(.dark) .fui-form-section,
:global([data-theme="dark"]) .fui-form-section {
  background-color: #242424;
  border-color: #383838;
}

:global(.dark) .fui-brand-item,
:global([data-theme="dark"]) .fui-brand-item {
  background-color: #1F1F1F;
  border-color: #383838;
}

:global(.dark) .fui-type-tag,
:global([data-theme="dark"]) .fui-type-tag {
  background-color: #242424;
  border-color: #383838;
  color: #E0E0E0;
}

:global(.dark) .fui-type-tag.active,
:global([data-theme="dark"]) .fui-type-tag.active {
  background-color: #162B44;
  border-color: #2886DE;
  color: #70B8FF;
}

:global(.dark) .fui-dialog-icon,
:global([data-theme="dark"]) .fui-dialog-icon {
  background-color: #162B44;
  color: #70B8FF;
}

:global(.dark) .fui-supplier-dialog :deep(.p-inputtext),
:global([data-theme="dark"]) .fui-supplier-dialog :deep(.p-inputtext) {
  background-color: #242424 !important;
  border-color: #383838 !important;
  color: #FFFFFF !important;
}

:global(.dark) .fui-supplier-dialog :deep(.p-inputtext:hover),
:global([data-theme="dark"]) .fui-supplier-dialog :deep(.p-inputtext:hover) {
  border-color: #525252 !important;
}

:global(.dark) .fui-supplier-dialog :deep(.p-inputtext:focus),
:global([data-theme="dark"]) .fui-supplier-dialog :deep(.p-inputtext:focus) {
  border-color: #2886DE !important;
}

:global(.dark) .fui-supplier-dialog :deep(.p-inputtext::placeholder),
:global([data-theme="dark"]) .fui-supplier-dialog :deep(.p-inputtext::placeholder) {
  color: #8D8D8D !important;
}
</style>

