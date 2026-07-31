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
    :style="{ width: '600px' }"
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
          <i class="ti ti-building-store"></i>
        </span>
        <div class="entity-dialog-hd-text">
          <span class="entity-dialog-hd-title">{{ editing ? '编辑供应商' : '添加供应商' }}</span>
          <span class="entity-dialog-hd-sub">维护供应商基础信息与分类，便于商品和进货记录引用</span>
        </div>
      </div>
    </template>

    <div class="entity-body">
      <section class="entity-section">
        <header class="entity-section-hd">
          <span class="entity-section-title">基础信息</span>
          <span class="entity-section-aside"><span class="sf-req">*</span> 为必填项</span>
        </header>
        <div class="sf-grid">
          <label class="sf-label">供应商名称 <span class="sf-req">*</span></label>
          <div>
            <InputText
              class="sf-full"
              :class="{ 'p-invalid': nameErr }"
              v-model="form.name"
              placeholder="请输入供应商名称"
              @input="nameErr = false"
              autofocus
            />
            <small v-if="nameErr" class="sf-err-msg">名称不能为空</small>
          </div>

          <label class="sf-label">地址</label>
          <InputText class="sf-full" v-model="form.address" placeholder="联系地址" />

          <label class="sf-label">电话</label>
          <InputText class="sf-full" v-model="form.phone" placeholder="联系电话" />

          <label class="sf-label">备注</label>
          <InputText class="sf-full" v-model="form.remark" placeholder="备注信息" />
        </div>
      </section>

      <section class="entity-section">
        <header class="entity-section-hd">
          <span class="entity-section-title">品牌管理</span>
          <span class="entity-section-aside">{{ form.brands.length }} 个品牌</span>
        </header>
        <div v-if="form.brands.length" class="brand-list">
          <div v-for="(brand,index) in form.brands" :key="index" class="brand-item">
            <template v-if="editingBrandIndex === index">
              <InputText v-model="editingBrandName" size="small" class="brand-edit-input" autofocus @keyup.enter="confirmEditBrand(index)" @keyup.esc="editingBrandIndex = null" />
              <Button icon="ti ti-check" text rounded size="small" aria-label="保存品牌名称" @click="confirmEditBrand(index)" />
              <Button icon="ti ti-x" text rounded size="small" severity="secondary" aria-label="取消编辑" @click="editingBrandIndex = null" />
            </template>
            <template v-else>
              <span><i class="ti ti-tag"></i>{{ brand }}</span>
              <div class="brand-actions">
                <Button icon="ti ti-pencil" text rounded size="small" aria-label="编辑品牌" @click="beginEditBrand(index)" />
                <Button icon="ti ti-trash" text rounded size="small" severity="danger" aria-label="删除品牌" @click="removeBrand(index)" />
              </div>
            </template>
          </div>
        </div>
        <p v-else class="brand-empty">暂未维护品牌，可在此添加该供应商合作或代理的品牌。</p>
        <div v-if="addingBrand" class="brand-add-row">
          <InputText v-model="newBrand" placeholder="输入品牌名称" size="small" class="brand-add-input" autofocus @keyup.enter="confirmAddBrand" />
          <Button label="添加" size="small" @click="confirmAddBrand" />
          <Button icon="ti ti-x" text rounded size="small" severity="secondary" @click="addingBrand = false; newBrand = ''; brandErr = ''" />
        </div>
        <Button v-else label="新增品牌" icon="ti ti-plus" size="small" outlined class="brand-add-button" @click="addingBrand = true" />
        <small v-if="brandErr" class="sf-err-msg">{{ brandErr }}</small>
      </section>

      <section class="entity-section">
        <header class="entity-section-hd">
          <span class="entity-section-title">供应商类型</span>
          <span v-if="form.type" class="entity-section-aside entity-section-aside-active">
            <i class="ti ti-check"></i>已选择 {{ form.type }}
          </span>
        </header>
        <InputText class="sf-full entity-readonly" v-model="form.type" readonly placeholder="请选择供应商类型" />
        <div class="type-tags" role="radiogroup" aria-label="供应商类型">
          <button
            v-for="type in localTypes"
            :key="type"
            type="button"
            role="radio"
            :aria-checked="form.type === type"
            :class="['type-tag', { active: form.type === type }]"
            @click="selectType(type)"
          >
            <i class="ti ti-check type-check" aria-hidden="true"></i>
            <span>{{ type }}</span>
            <span class="type-remove" title="删除" @click.stop="removeType(type)">
              <i class="ti ti-x"></i>
            </span>
          </button>
          <button v-if="!addingType" type="button" class="type-tag type-add" @click="addingType = true">
            <i class="ti ti-plus"></i>
            新增类型
          </button>
        </div>
        <div v-if="addingType" class="type-add-row">
          <InputText v-model="newType" placeholder="输入新类型" size="small" class="type-add-input" @keyup.enter="confirmAddType" />
          <Button label="添加" size="small" @click="confirmAddType" />
          <Button icon="ti ti-x" text rounded size="small" severity="secondary" @click="addingType = false; newType = ''; typeErr = ''" />
        </div>
        <small v-if="typeErr" class="sf-err-msg">{{ typeErr }}</small>
      </section>
    </div>

    <template #footer>
      <div class="entity-footer">
        <Button label="取消" severity="secondary" outlined @click="emit('close')" />
        <Button label="保存供应商" icon="ti ti-device-floppy" @click="doSave" />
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
.entity-dialog-hd-title { font-size: 15px; font-weight: 700; color: #0f172a; line-height: 1.2; }
.entity-dialog-hd-sub { font-size: 12px; color: #6b7280; line-height: 1.2; }
.entity-body { display: flex; flex-direction: column; padding: 16px 20px; gap: 14px; }
.entity-section {
  background: #fff;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  padding: 12px 14px;
  display: flex; flex-direction: column; gap: 10px;
}
.entity-section-hd {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  font-size: 12px;
}
.entity-section-title { font-weight: 600; color: #334155; letter-spacing: .04em; }
.entity-section-aside { font-size: 12px; color: #64748b; }
.entity-section-aside-active {
  display: inline-flex; align-items: center; gap: 4px;
  color: var(--p-primary-700, #2b5797); font-weight: 600;
}
.entity-section-aside-active i { font-size: 14px; }
.sf-grid {
  display: grid;
  grid-template-columns: 90px 1fr;
  gap: 12px 10px;
  align-items: start;
}
.sf-label  { font-size: 13px; color: #555; text-align: right; white-space: nowrap; padding-top: 10px; }
.sf-req    { color: #d93025; }
.sf-full   { width: 100%; }
.sf-err-msg{ display: block; margin-top: 2px; color: #d93025; font-size: 11px; }
.entity-readonly { background: #f8fafc; }
.type-tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.type-tag  {
  min-height: 30px; padding: 0 6px 0 10px;
  border: 1px solid #cbd5e1; border-radius: 8px;
  background: #fff; color: #334155;
  font-size: 12px; font-family: inherit; cursor: pointer;
  display: inline-flex; align-items: center; gap: 6px;
  transition: border-color .12s, background-color .12s, color .12s, box-shadow .12s;
}
.type-tag:hover { background: #f8fafc; border-color: #94a3b8; }
.type-tag.active {
  background: color-mix(in srgb, var(--p-primary-500, #3b5998) 10%, #fff);
  border-color: var(--p-primary-500, #3b5998);
  color: var(--p-primary-700, #2b5797);
  font-weight: 600;
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--p-primary-500, #3b5998) 12%, transparent);
}
.type-check { display: none; font-size: 14px; }
.type-tag.active .type-check { display: inline-block; }
.type-add { border-style: dashed; color: #0057c2; }
.type-remove { width: 16px; height: 16px; border-radius: 3px; display: inline-flex; align-items: center; justify-content: center; color: #7a8190; }
.type-remove:hover { background: #ffdad6; color: #ba1a1a; }
.type-remove i { font-size: 12px; }
.type-add-row { display: flex; align-items: center; gap: 6px; margin-top: 8px; }
.type-add-input { flex: 1; min-width: 0; }
.brand-list { display: flex; flex-direction: column; gap: 6px; }
.brand-item { min-height: 34px; display: flex; align-items: center; gap: 6px; padding: 3px 5px 3px 10px; border: 1px solid #e2e8f0; border-radius: 8px; background: #f8fafc; }
.brand-item > span { flex: 1; min-width: 0; display: flex; align-items: center; gap: 7px; overflow: hidden; color: #334155; font-size: 12px; font-weight: 650; text-overflow: ellipsis; white-space: nowrap; }
.brand-item > span i { color: #5f7fae; font-size: 13px; }
.brand-actions { display: flex; align-items: center; margin-left: auto; opacity: .7; }
.brand-item:hover .brand-actions { opacity: 1; }
.brand-actions :deep(.p-button),.brand-item > :deep(.p-button) { width: 27px; height: 27px; }
.brand-edit-input,.brand-add-input { flex: 1; min-width: 0; }
.brand-add-row { display: flex; align-items: center; gap: 6px; }
.brand-add-button { align-self: flex-start; height: 30px; font-size: 11px; }
.brand-empty { margin: 0; color: #94a3b8; font-size: 11px; line-height: 1.5; }
.entity-footer { display: flex; justify-content: flex-end; gap: 8px; width: 100%; }
</style>
