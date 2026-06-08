<script setup lang="ts">
import { computed, ref, onMounted } from 'vue'
import { useToast } from 'primevue/usetoast'
import { useConfirm } from 'primevue/useconfirm'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import Checkbox from 'primevue/checkbox'
import { getSuppliers, getSuppliersPaged, getSupplierTypes, createSupplier, updateSupplier, deleteSupplier } from '../services/supplierService'
import SupplierFormModal from '../components/supplier/SupplierFormModal.vue'
import Pagination from '../components/layout/Pagination.vue'
import type { Supplier, SupplierFilters, CreateSupplierDto } from '../types'

const suppliers = ref<Supplier[]>([])
const allSuppliers = ref<Supplier[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(50)
const loading = ref(false)
const exporting = ref(false)
const importing = ref(false)
const filters = ref<SupplierFilters>({ type: '', name: '' })
const selected = ref<Supplier[]>([])
const supplierTypes = ref<string[]>([])

const toast = useToast()
const confirm = useConfirm()

const TYPE_LABEL: Record<string, string> = {
  manufacturer: '生产厂家',
  agent: '代理商',
  distributor: '经销商',
}
const typeOptions = computed(() => [
  { label: '全部类型', value: '' },
  ...supplierTypes.value.map(type => ({ label: TYPE_LABEL[type] ?? type, value: type })),
])

const manufacturerCount = computed(() => allSuppliers.value.filter(s => ['manufacturer', '生产厂家'].includes(s.type)).length)
const agentCount = computed(() => allSuppliers.value.filter(s => ['agent', '代理商'].includes(s.type)).length)
const completeProfileCount = computed(() => allSuppliers.value.filter(s => s.phone.trim() && s.address.trim()).length)
const resultFrom = computed(() => total.value === 0 ? 0 : (page.value - 1) * pageSize.value + 1)
const resultTo = computed(() => Math.min(page.value * pageSize.value, total.value))
const hasFilters = computed(() => Boolean(filters.value.type || filters.value.name))

function typeLabel(type: string) {
  return TYPE_LABEL[type] ?? type
}

function typeClass(type: string) {
  if (['manufacturer', '生产厂家'].includes(type)) return 'manufacturer'
  if (['agent', '代理商'].includes(type)) return 'agent'
  if (['distributor', '经销商'].includes(type)) return 'distributor'
  return 'other'
}

// ── Modal state ──
const modalVisible = ref(false)
const editingSupplier = ref<Supplier | null>(null)

function openAdd() {
  editingSupplier.value = null
  modalVisible.value = true
}

function openEdit(s: Supplier) {
  editingSupplier.value = s
  modalVisible.value = true
}

async function onSave(data: CreateSupplierDto) {
  try {
    if (editingSupplier.value) {
      await updateSupplier(editingSupplier.value.id, data)
      toast.add({ severity: 'success', summary: '已更新', detail: data.name, life: 2000 })
    } else {
      await createSupplier(data)
      toast.add({ severity: 'success', summary: '已新增', detail: data.name, life: 2000 })
    }
    modalVisible.value = false
  } catch (e: any) {
    console.error('onSave error:', e)
    toast.add({ severity: 'error', summary: '保存失败', detail: e?.message || String(e), life: 4000 })
  } finally {
    await load()
  }
}

async function load() {
  loading.value = true
  try {
    const [result, catalog] = await Promise.all([
      getSuppliersPaged({ ...filters.value, page: page.value, pageSize: pageSize.value }),
      getSuppliers(),
    ])
    suppliers.value = result.rows
    total.value = result.total
    allSuppliers.value = catalog
  } finally {
    loading.value = false
  }
}

async function loadTypes() {
  supplierTypes.value = await getSupplierTypes()
}

function applyFilters() {
  page.value = 1
  load()
}

function resetFilters() {
  filters.value = { type: '', name: '' }
  page.value = 1
  load()
}

function onPageChange(p: number) {
  page.value = p
  load()
}

function onPageSizeChange(size: number) {
  pageSize.value = size
}

function remove(s: Supplier) {
  const goodsCount = Number(s.goodsCount || 0)
  if (goodsCount > 0) {
    toast.add({
      severity: 'warn',
      summary: '无法删除供应商',
      detail: `该供应商名下还有 ${goodsCount} 个商品，请先处理关联商品`,
      life: 3000,
    })
    return
  }

  confirm.require({
    message: `确认删除供应商「${s.name}」？`,
    header: '删除确认',
    icon: 'pi pi-exclamation-triangle',
    rejectLabel: '取消',
    acceptLabel: '删除',
    acceptClass: 'p-button-danger',
    accept: async () => {
      await deleteSupplier(s.id)
      toast.add({ severity: 'info', summary: '已删除', detail: s.name, life: 2000 })
      await load()
    },
  })
}

// ─── Excel Export ──────────────────────────────────────────────────────────
function escapeExcel(value: unknown) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function downloadExcel(rows: Supplier[]) {
  const headers = ['供应商名称', '类型', '地址', '电话', '备注']
  const body = rows.map(r => [
    r.name, typeLabel(r.type), r.address, r.phone, r.remark,
  ])
  const html = `<!doctype html>
<html><head><meta charset="utf-8">
<style>table{border-collapse:collapse}th,td{border:1px solid #999;padding:4px 8px;white-space:nowrap}.text{mso-number-format:"\\@"}</style>
</head><body><table>
<thead><tr>${headers.map(h => `<th>${escapeExcel(h)}</th>`).join('')}</tr></thead>
<tbody>${body.map(row => `<tr>${row.map(cell => `<td class="text">${escapeExcel(cell)}</td>`).join('')}</tr>`).join('')}</tbody>
</table></body></html>`
  const blob = new Blob(['\ufeff' + html], { type: 'application/vnd.ms-excel;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `suppliers-${new Date().toISOString().slice(0, 10)}.xls`
  document.body.appendChild(a); a.click(); document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

async function exportExcel() {
  if (exporting.value) return
  exporting.value = true
  try {
    let rows: Supplier[]
    if (selected.value.length > 0) {
      rows = selected.value
    } else {
      // Fetch all matching rows (not just current page) for full export
      rows = await getSuppliers({ ...filters.value })
    }
    if (rows.length === 0) {
      toast.add({ severity: 'warn', summary: '没有可导出的供应商数据', life: 2000 })
      return
    }
    downloadExcel(rows)
    toast.add({ severity: 'success', summary: '导出成功', detail: `${rows.length} 条`, life: 2000 })
  } finally {
    exporting.value = false
  }
}

// ─── CSV/Excel Import ──────────────────────────────────────────────────────
function parseCsvLine(line: string): string[] {
  const result: string[] = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') { current += '"'; i++ }
      else { inQuotes = !inQuotes }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim()); current = ''
    } else if (ch === '\t' && !inQuotes) {
      result.push(current.trim()); current = ''
    } else {
      current += ch
    }
  }
  result.push(current.trim())
  return result
}

// Reverse lookup: Chinese label → stored type key
const LABEL_TO_TYPE: Record<string, string> = {
  '生产厂家': '生产厂家',
  '代理商': '代理商',
  '经销商': '经销商',
  manufacturer: '生产厂家',
  agent: '代理商',
  distributor: '经销商',
}

async function importFile() {
  if (importing.value) return
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.csv,.tsv,.txt'
  input.onchange = async () => {
    const file = input.files?.[0]
    if (!file) return
    importing.value = true
    try {
      const text = await file.text()
      const lines = text.split(/\r?\n/).filter(l => l.trim())
      if (lines.length < 2) {
        toast.add({ severity: 'warn', summary: '文件为空或格式不正确', detail: '需要表头行 + 数据行', life: 3000 })
        return
      }
      const header = parseCsvLine(lines[0]).map(h => h.replace(/^["']|["']$/g, '').trim())
      const colMap = {
        name: header.findIndex(h => /名称|供[应货]商|name/i.test(h)),
        type: header.findIndex(h => /类型|type/i.test(h)),
        address: header.findIndex(h => /地址|address/i.test(h)),
        phone: header.findIndex(h => /电话|phone|tel/i.test(h)),
        remark: header.findIndex(h => /备注|remark/i.test(h)),
      }
      if (colMap.name < 0) {
        toast.add({ severity: 'error', summary: '导入失败', detail: '未找到"名称"列，请确认表头包含：名称（或供应商）、类型、地址、电话', life: 4000 })
        return
      }

      let success = 0; let failed = 0
      for (let i = 1; i < lines.length; i++) {
        const cols = parseCsvLine(lines[i])
        const name = cols[colMap.name] || ''
        if (!name) { failed++; continue }
        const rawType = colMap.type >= 0 ? (cols[colMap.type] || '') : ''
        const dto: CreateSupplierDto = {
          name,
          type: LABEL_TO_TYPE[rawType] ?? (rawType || '生产厂家'),
          address: colMap.address >= 0 ? (cols[colMap.address] || '') : '',
          phone: colMap.phone >= 0 ? (cols[colMap.phone] || '') : '',
          remark: colMap.remark >= 0 ? (cols[colMap.remark] || '') : '',
        }
        try {
          await createSupplier(dto)
          success++
        } catch { failed++ }
      }
      toast.add({
        severity: failed > 0 ? 'warn' : 'success',
        summary: '导入完成',
        detail: `成功 ${success} 条${failed > 0 ? `，失败 ${failed} 条` : ''}`,
        life: 3000,
      })
      await load()
    } catch (e: any) {
      toast.add({ severity: 'error', summary: '导入失败', detail: e?.message || String(e), life: 4000 })
    } finally {
      importing.value = false
    }
  }
  input.click()
}

onMounted(async () => {
  await Promise.all([load(), loadTypes()])
})
</script>

<template>
  <div class="supplier-workspace">

    <section class="supplier-kpi-grid">
      <article class="supplier-kpi total">
        <div><span>供应商总数<small>(Total Suppliers)</small></span><i class="ti ti-users-group"></i></div>
        <strong>{{ allSuppliers.length.toLocaleString() }}</strong>
        <p>当前供应商档案总量</p>
      </article>
      <article class="supplier-kpi manufacturer">
        <div><span>生产厂家<small>(Manufacturers)</small></span><i class="ti ti-building-factory-2"></i></div>
        <strong>{{ manufacturerCount }}</strong>
        <p>直接生产供货渠道</p>
      </article>
      <article class="supplier-kpi agent">
        <div><span>代理商<small>(Agents)</small></span><i class="ti ti-user-star"></i></div>
        <strong>{{ agentCount }}</strong>
        <p>代理与渠道合作方</p>
      </article>
      <article class="supplier-kpi complete">
        <div><span>资料完整<small>(Complete Profiles)</small></span><i class="ti ti-circle-check"></i></div>
        <strong>{{ completeProfileCount }}</strong>
        <p>已填写电话与地址</p>
      </article>
    </section>

    <div class="supplier-toolbar-row">
      <section class="supplier-filter-card">
        <span class="supplier-search">
          <i class="ti ti-search"></i>
          <InputText v-model="filters.name" placeholder="按供应商名称搜索..." @keyup.enter="applyFilters" />
        </span>
        <Select v-model="filters.type" :options="typeOptions" option-label="label" option-value="value"
                placeholder="全部类型" class="type-filter" @change="applyFilters" />
        <div class="filter-actions">
          <Button icon="ti ti-refresh" label="重置筛选" severity="secondary" text :disabled="!hasFilters" @click="resetFilters" />
          <Button icon="ti ti-search" label="应用筛选" @click="applyFilters" />
        </div>
      </section>

      <section class="page-actions-card">
        <div class="page-actions">
          <Button icon="ti ti-plus" label="新增供应商" @click="openAdd" />
          <Button :icon="importing ? 'pi pi-spinner pi-spin' : 'ti ti-file-import'" label="导入 CSV"
                  severity="secondary" outlined :disabled="importing" @click="importFile" />
          <Button :icon="exporting ? 'pi pi-spinner pi-spin' : 'ti ti-file-export'"
                  :label="selected.length ? `导出已选 (${selected.length})` : '导出 Excel'"
                  severity="secondary" outlined :disabled="exporting || total === 0" @click="exportExcel" />
        </div>
      </section>
    </div>

    <section class="supplier-list-card">
      <header class="supplier-list-header">
        <div>
          <h2>供应商档案</h2>
          <p>双击卡片可快速编辑供应商信息</p>
        </div>
        <span>显示 {{ resultFrom }} - {{ resultTo }} / {{ total }} 家</span>
      </header>

      <div class="supplier-card-scroll">
        <div v-if="loading" class="supplier-empty">正在加载供应商...</div>
        <div v-else-if="suppliers.length === 0" class="supplier-empty">
          <i class="ti ti-building-store-off"></i>
          <strong>暂无匹配供应商</strong>
          <span>{{ hasFilters ? '请调整筛选条件后重试' : '新增供应商后可在这里统一管理' }}</span>
          <Button v-if="!hasFilters" icon="ti ti-plus" label="新增供应商" size="small" @click="openAdd" />
        </div>
        <div v-else class="supplier-card-grid">
          <article
            v-for="supplier in suppliers"
            :key="supplier.id"
            class="supplier-card"
            :class="`type-${typeClass(supplier.type)}`"
            @dblclick="openEdit(supplier)"
          >
            <div class="supplier-accent"></div>
            <div class="supplier-card-top">
              <div class="supplier-title">
                <div>
                  <h3>{{ supplier.name }}</h3>
                  <span class="supplier-id">#SUP-{{ String(supplier.id).padStart(4, '0') }}</span>
                </div>
                <span class="type-pill" :class="`type-${typeClass(supplier.type)}`">{{ typeLabel(supplier.type) }}</span>
              </div>
              <div class="supplier-actions">
                <Checkbox v-model="selected" :input-id="`supplier-${supplier.id}`" :value="supplier" />
                <Button icon="ti ti-pencil" severity="secondary" text rounded v-tooltip.top="'编辑'" @click="openEdit(supplier)" />
                <Button icon="ti ti-trash" severity="danger" text rounded v-tooltip.top="'删除'" @click="remove(supplier)" />
              </div>
            </div>

            <div class="supplier-details">
              <span :class="{ muted: !supplier.phone }"><i class="ti ti-phone"></i>{{ supplier.phone || '未填写电话' }}</span>
              <span :class="{ muted: !supplier.address }"><i class="ti ti-map-pin"></i>{{ supplier.address || '未填写地址' }}</span>
              <span class="supplier-remark" :class="{ muted: !supplier.remark }"><i class="ti ti-info-circle"></i>{{ supplier.remark || '暂无备注' }}</span>
            </div>
            <div class="supplier-goods-count">
              <strong>{{ supplier.goodsCount || 0 }}</strong>
              <span>个商品</span>
            </div>
          </article>
        </div>
      </div>

      <Pagination :total="total" :page="page" :pageSize="pageSize"
                  @change="onPageChange" @update:pageSize="onPageSizeChange" />
    </section>
  </div>

  <SupplierFormModal
    :visible="modalVisible"
    :editing="editingSupplier"
    :supplier-types="supplierTypes"
    @save="onSave"
    @type-added="loadTypes"
    @close="modalVisible = false"
  />
</template>

<style scoped>
.supplier-workspace {
  --supplier-primary: #00236f;
  --supplier-heading: #0f172a;
  --supplier-body: #334155;
  --supplier-secondary: #505f76;
  --supplier-border: #e2e8f0;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  overflow: hidden;
  background: #f8fafc;
  color: var(--supplier-body);
}
.supplier-toolbar-row { display: flex; align-items: stretch; gap: 12px; padding: 0 10px; flex-shrink: 0; }
.page-actions { display: flex; align-items: center; gap: 7px; }
.page-actions :deep(.p-button) { height: 34px; padding: 0 12px; border-radius: 7px; font-size: 11px; font-weight: 700; }

.supplier-kpi-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; flex-shrink: 0; }
.supplier-kpi { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "label icon" "value icon" "sub icon"; gap: 2px 12px; padding: 14px 16px; border: 1px solid var(--supplier-border); border-left: 4px solid #64748b; border-radius: 10px; background: #fff; box-shadow: 0 1px 3px rgba(15,23,42,.06); transition: box-shadow .18s ease, transform .18s ease; }
.supplier-kpi:hover { transform: translateY(-1px); box-shadow: 0 8px 18px rgba(15,23,42,.1); }
.supplier-kpi > div { display: contents; }
.supplier-kpi > div > span { grid-area: label; min-width: 0; color: #64748b; font-size: 10.5px; font-weight: 700; letter-spacing: .04em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.supplier-kpi small { margin-left: 5px; color: #94a3b8; font-size: 10.5px; font-weight: 500; }
.supplier-kpi i { grid-area: icon; align-self: start; color: #64748b; font-size: 25px; opacity: .55; }
.supplier-kpi strong { grid-area: value; min-width: 0; overflow: hidden; color: var(--supplier-heading); font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 20px; font-weight: 900; line-height: 1.2; text-overflow: ellipsis; white-space: nowrap; font-variant-numeric: tabular-nums; -webkit-text-stroke: .35px currentColor; }
.supplier-kpi p { grid-area: sub; margin: 0; overflow: hidden; color: #94a3b8; font-size: 10.5px; text-overflow: ellipsis; white-space: nowrap; }
.supplier-kpi.total { border-left-color: var(--supplier-primary); }
.supplier-kpi.total i, .supplier-kpi.total strong { color: var(--supplier-primary); }
.supplier-kpi.manufacturer { border-left-color: #0369a1; }
.supplier-kpi.manufacturer i, .supplier-kpi.manufacturer strong { color: #0369a1; }
.supplier-kpi.agent { border-left-color: #b45309; }
.supplier-kpi.agent i, .supplier-kpi.agent strong { color: #b45309; }
.supplier-kpi.complete { border-left-color: #047857; }
.supplier-kpi.complete i, .supplier-kpi.complete strong { color: #047857; }

.supplier-filter-card, .page-actions-card { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border: 1px solid var(--supplier-border); border-radius: 10px; background: #fff; box-shadow: 0 1px 3px rgba(15,23,42,.04); }
.supplier-filter-card { flex: 1; min-width: 0; }
.page-actions-card { flex-shrink: 0; }
.supplier-search { position: relative; display: inline-flex; align-items: center; flex: 1; max-width: 430px; }
.supplier-search i { position: absolute; z-index: 1; left: 10px; color: #94a3b8; font-size: 15px; pointer-events: none; }
.supplier-search :deep(.p-inputtext) { width: 100%; padding-left: 32px; }
.type-filter { width: 180px; }
.supplier-filter-card :deep(.p-inputtext), .supplier-filter-card :deep(.p-select) { height: 34px; border-color: var(--supplier-border); border-radius: 7px; font-size: 11px; }
.filter-actions { margin-left: auto; display: flex; align-items: center; gap: 7px; }
.filter-actions :deep(.p-button) { height: 34px; padding: 0 11px; font-size: 11px; font-weight: 700; }
.filter-actions :deep(.p-button.p-button-secondary:not(:disabled)) { border: 1px solid #cbd5e1; background: #f1f5f9; color: #334155; }
.filter-actions :deep(.p-button.p-button-secondary:not(:disabled):hover) { border-color: #94a3b8; background: #e2e8f0; color: #0f172a; }
.filter-actions :deep(.p-button:disabled) { opacity: .38; color: #94a3b8; border-color: transparent; background: transparent; cursor: not-allowed; }

.supplier-list-card { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--supplier-border); border-radius: 11px; background: #fff; box-shadow: 0 2px 7px rgba(15,23,42,.06); }
.supplier-list-header { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 11px 15px; border-bottom: 1px solid var(--supplier-border); flex-shrink: 0; }
.supplier-list-header h2 { margin: 0; color: var(--supplier-heading); font-size: 13px; font-weight: 750; }
.supplier-list-header p { margin: 2px 0 0; color: #94a3b8; font-size: 12px; }
.supplier-list-header > span { color: var(--supplier-secondary); font-size: 10.5px; font-weight: 600; }
.supplier-card-scroll { flex: 1; min-height: 0; padding: 12px; overflow: auto; }
.supplier-card-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
.supplier-card { position: relative; min-width: 0; padding: 12px 86px 11px 16px; overflow: hidden; border: 1px solid var(--supplier-border); border-radius: 10px; background: #fff; transition: border-color .16s ease, box-shadow .16s ease, transform .16s ease; }
.supplier-card:hover { transform: translateY(-1px); border-color: #cbd5e1; box-shadow: 0 7px 16px rgba(15,23,42,.08); }
.supplier-accent { position: absolute; left: 0; top: 0; bottom: 0; width: 4px; background: #94a3b8; }
.supplier-card.type-manufacturer .supplier-accent { background: #0369a1; }
.supplier-card.type-agent .supplier-accent { background: #b45309; }
.supplier-card.type-distributor .supplier-accent { background: #047857; }
.supplier-card-top { display: flex; align-items: flex-start; gap: 9px; min-width: 0; }
.supplier-title { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 5px; }
.supplier-title > div { flex: 1; min-width: 0; }
.supplier-title h3 { margin: 0; overflow: hidden; color: var(--supplier-heading); font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.supplier-id { display: block; margin-top: 3px; color: #94a3b8; font-size: 9.5px; font-variant-numeric: tabular-nums; }
.type-pill { display: inline-flex; align-items: center; padding: 2px 7px; border-radius: 5px; font-size: 9px; font-weight: 650; white-space: nowrap; }
.type-pill.type-manufacturer { color: #0369a1; background: #e0f2fe; }
.type-pill.type-agent { color: #b45309; background: #fef3c7; }
.type-pill.type-distributor { color: #047857; background: #d1fae5; }
.type-pill.type-other { color: #64748b; background: #e2e8f0; }
.supplier-actions { position: absolute; right: 7px; top: 7px; display: flex; align-items: center; gap: 1px; opacity: 0; pointer-events: none; transform: translateX(10px); transition: opacity .18s ease, transform .2s ease; }
.supplier-card:hover .supplier-actions { opacity: 1; pointer-events: auto; transform: translateX(0); }
.supplier-actions :deep(.p-checkbox) { margin: 0 4px 0 2px; flex-shrink: 0; }
.supplier-actions :deep(.p-button) { width: 28px; height: 28px; }
.supplier-details { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px 10px; margin: 11px 0 0; }
.supplier-details span { min-width: 0; display: flex; align-items: center; gap: 5px; overflow: hidden; color: #526177; font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 11.5px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.supplier-details i { flex-shrink: 0; color: #7c8ca3; font-size: 13px; }
.supplier-details span:first-child { grid-column: 1 / -1; }
.supplier-details .muted { color: #94a3b8; font-weight: 500; }
.supplier-goods-count { position: absolute; right: 13px; bottom: 12px; width: 58px; display: flex; flex-direction: column; align-items: flex-end; gap: 3px; padding-left: 9px; border-left: 1px solid var(--supplier-border); }
.supplier-goods-count strong { color: var(--supplier-primary); font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 22px; font-weight: 600; line-height: 1; font-variant-numeric: tabular-nums; -webkit-text-stroke: .35px currentColor; }
.supplier-goods-count span { color: #64748b; font-size: 10px; font-weight: 700; white-space: nowrap; }
.supplier-empty { min-height: 230px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 7px; color: #94a3b8; font-size: 11px; }
.supplier-empty > i { color: #cbd5e1; font-size: 34px; }
.supplier-empty strong { color: var(--supplier-body); font-size: 12px; }
.supplier-list-card :deep(.pg-bar) { justify-content: flex-end; min-height: 38px; padding: 6px 12px; border-top-color: var(--supplier-border); background: #f8fafc; }

@media (max-width: 1450px) {
  .supplier-card-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 1050px) {
  .supplier-workspace { overflow-y: auto; }
  .supplier-kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .supplier-list-card { min-height: 520px; }
}
@media (max-width: 760px) {
  .supplier-workspace { padding: 10px; }
  .supplier-toolbar-row { flex-direction: column; }
  .page-actions, .supplier-filter-card, .page-actions-card { width: 100%; flex-wrap: wrap; }
  .supplier-search, .type-filter { width: 100%; max-width: none; flex-basis: 100%; }
  .filter-actions { width: 100%; justify-content: flex-end; }
  .supplier-card-grid, .supplier-kpi-grid { grid-template-columns: 1fr; }
}
</style>
