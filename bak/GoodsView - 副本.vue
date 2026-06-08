<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useToast } from 'primevue/usetoast'
import { useConfirm } from 'primevue/useconfirm'
import DataTable, { type DataTableRowClickEvent } from 'primevue/datatable'
import Column from 'primevue/column'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import { getGoods, getGoodsPaged, getGoodsUnits, getGoodsSpecs, createGoods, updateGoods, deleteGoods } from '../services/goodsService'
import { getSuppliers } from '../services/supplierService'
import GoodsFormModal from '../components/goods/GoodsFormModal.vue'
import Pagination from '../components/layout/Pagination.vue'
import type { Goods, Supplier, GoodsFilters, CreateGoodsDto } from '../types'

const goods = ref<Goods[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(50)
const suppliers = ref<Supplier[]>([])
const goodsUnits = ref<string[]>([])
const goodsSpecs = ref<string[]>([])
const loading = ref(false)
const exporting = ref(false)
const importing = ref(false)
const filters = ref<GoodsFilters>({ supplierId: '', code: '', spec: '' })
const selected = ref<Goods[]>([])

const toast = useToast()
const confirm = useConfirm()

const modalVisible = ref(false)
const editingGoods = ref<Goods | null>(null)

async function load() {
  loading.value = true
  try {
    const result = await getGoodsPaged({ ...filters.value, page: page.value, pageSize: pageSize.value })
    goods.value = result.rows
    total.value = result.total
  } finally {
    loading.value = false
  }
}

function applyFilters() {
  page.value = 1
  load()
}

function resetFilters() {
  filters.value = { supplierId: '', code: '', spec: '' }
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

function openAdd() {
  editingGoods.value = null
  modalVisible.value = true
}

function openEdit(g: Goods) {
  editingGoods.value = g
  modalVisible.value = true
}

async function handleSave(data: CreateGoodsDto) {
  try {
    if (editingGoods.value) {
      await updateGoods(editingGoods.value.id, data)
      toast.add({ severity: 'success', summary: '已更新', detail: data.code, life: 2000 })
    } else {
      await createGoods(data)
      toast.add({ severity: 'success', summary: '已新增', detail: data.code, life: 2000 })
    }
    modalVisible.value = false
  } catch (e: any) {
    toast.add({ severity: 'error', summary: '保存失败', detail: e?.message || String(e), life: 4000 })
  } finally {
    await load()
  }
}

function remove(g: Goods) {
  confirm.require({
    message: `确认删除商品「${g.code} ${g.spec}」？`,
    header: '删除确认',
    icon: 'pi pi-exclamation-triangle',
    rejectLabel: '取消',
    acceptLabel: '删除',
    acceptClass: 'p-button-danger',
    accept: async () => {
      await deleteGoods(g.id)
      toast.add({ severity: 'info', summary: '已删除', detail: g.code, life: 2000 })
      await load()
    },
  })
}

function onRowDoubleClick(e: DataTableRowClickEvent) {
  openEdit(e.data as Goods)
}

const supplierOptions = ref<{ label: string; value: number | '' }[]>([])

async function loadUnits() {
  goodsUnits.value = await getGoodsUnits()
}

async function loadSpecs() {
  goodsSpecs.value = await getGoodsSpecs()
}

// ─── Excel Export ──────────────────────────────────────────────────────────
function escapeExcel(value: unknown) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function downloadExcel(rows: Goods[]) {
  const headers = ['编号', '规格', '单位', '供应商', '单价', '备注']
  const body = rows.map(r => [
    r.code, r.spec, r.unit, r.supplierName,
    r.price.toFixed(2), r.remark,
  ])
  const html = `<!doctype html>
<html><head><meta charset="utf-8">
<style>table{border-collapse:collapse}th,td{border:1px solid #999;padding:4px 8px;white-space:nowrap}.num{mso-number-format:"0.00"}.text{mso-number-format:"\\@"}</style>
</head><body><table>
<thead><tr>${headers.map(h => `<th>${escapeExcel(h)}</th>`).join('')}</tr></thead>
<tbody>${body.map(row => `<tr>${row.map((cell, i) => `<td class="${i === 4 ? 'num' : 'text'}">${escapeExcel(cell)}</td>`).join('')}</tr>`).join('')}</tbody>
</table></body></html>`
  const blob = new Blob(['\ufeff' + html], { type: 'application/vnd.ms-excel;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `goods-${new Date().toISOString().slice(0, 10)}.xls`
  document.body.appendChild(a); a.click(); document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

async function exportExcel() {
  if (exporting.value) return
  exporting.value = true
  try {
    let rows: Goods[]
    if (selected.value.length > 0) {
      rows = selected.value
    } else {
      rows = await getGoods({ ...filters.value })
    }
    if (rows.length === 0) {
      toast.add({ severity: 'warn', summary: '没有可导出的商品数据', life: 2000 })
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
      // Parse header to detect column mapping
      const header = parseCsvLine(lines[0]).map(h => h.replace(/^["']|["']$/g, '').trim())
      const colMap = {
        code: header.findIndex(h => /编号|code/i.test(h)),
        spec: header.findIndex(h => /规格|spec/i.test(h)),
        unit: header.findIndex(h => /单位|unit/i.test(h)),
        supplier: header.findIndex(h => /供[应货]商|supplier/i.test(h)),
        price: header.findIndex(h => /单价|price/i.test(h)),
        remark: header.findIndex(h => /备注|remark/i.test(h)),
      }
      if (colMap.code < 0) {
        toast.add({ severity: 'error', summary: '导入失败', detail: '未找到"编号"列，请确认表头包含：编号、规格、单位、供应商、单价', life: 4000 })
        return
      }

      let success = 0; let failed = 0
      for (let i = 1; i < lines.length; i++) {
        const cols = parseCsvLine(lines[i])
        const code = cols[colMap.code] || ''
        if (!code) { failed++; continue }
        const supplierName = colMap.supplier >= 0 ? (cols[colMap.supplier] || '') : ''
        const matched = suppliers.value.find(s => s.name === supplierName)
        const dto: CreateGoodsDto = {
          code,
          spec: colMap.spec >= 0 ? (cols[colMap.spec] || '') : '',
          unit: colMap.unit >= 0 ? (cols[colMap.unit] || '个') : '个',
          supplierId: matched?.id ?? 0,
          supplierName: matched?.name ?? supplierName,
          price: colMap.price >= 0 ? (parseFloat(cols[colMap.price]) || 0) : 0,
          remark: colMap.remark >= 0 ? (cols[colMap.remark] || '') : '',
        }
        try {
          await createGoods(dto)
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
  loading.value = true
  try {
    const [pagedResult, s, units, specs] = await Promise.all([
      getGoodsPaged({ ...filters.value, page: page.value, pageSize: pageSize.value }),
      getSuppliers(),
      getGoodsUnits(),
      getGoodsSpecs(),
    ])
    goods.value = pagedResult.rows
    total.value = pagedResult.total
    suppliers.value = s
    goodsUnits.value = units
    goodsSpecs.value = specs
    supplierOptions.value = [
      { label: '全部供应商', value: '' },
      ...s.map(sup => ({ label: sup.name, value: sup.id })),
    ]
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <!-- Toolbar -->
  <div class="pv-toolbar">
    <Button icon="ti ti-plus" label="添加商品" size="small" @click="openAdd" />
    <Button
      :icon="exporting ? 'pi pi-spinner pi-spin' : 'ti ti-file-export'"
      :label="selected.length ? `导出已选(${selected.length})` : '导出 Excel'"
      size="small" severity="secondary" outlined
      :disabled="exporting || total === 0"
      @click="exportExcel"
    />
    <Button
      :icon="importing ? 'pi pi-spinner pi-spin' : 'ti ti-file-import'"
      label="导入 CSV"
      size="small" severity="secondary" outlined
      :disabled="importing"
      @click="importFile"
    />
    <span class="pv-spacer" />
    <span class="pv-count">共 {{ total }} 条</span>
  </div>

  <!-- Filter bar -->
  <div class="pv-filter">
    <span class="pv-label">供应商</span>
    <Select
      v-model="filters.supplierId"
      :options="supplierOptions"
      option-label="label"
      option-value="value"
      :filter="suppliers.length > 8"
      placeholder="全部供应商"
      filter-placeholder="全部供应商"
      size="small"
      style="width:180px"
      @change="applyFilters"
    />
    <span class="pv-label">编号</span>
    <InputText v-model="filters.code" placeholder="编号…" size="small" style="width:150px" @keyup.enter="applyFilters" />
    <span class="pv-label">规格</span>
    <InputText v-model="filters.spec" placeholder="规格…" size="small" style="width:150px" @keyup.enter="applyFilters" />
    <Button icon="ti ti-search" label="搜索" size="small" @click="applyFilters" />
    <Button icon="ti ti-refresh" label="重置" size="small" severity="secondary" outlined @click="resetFilters" />
  </div>

  <!-- DataTable -->
  <div class="pv-table-wrap">
    <DataTable
      v-model:selection="selected"
      :value="goods"
      :loading="loading"
      data-key="id"
      size="small"
      striped-rows
      scrollable
      scroll-height="flex"
      :row-hover="true"
      class="pv-datatable"
      @row-dblclick="onRowDoubleClick"
    >
      <template #empty>
        <div class="pv-empty">暂无数据</div>
      </template>
      <template #loading>
        <div class="pv-empty">加载中…</div>
      </template>

      <Column selection-mode="multiple" header-style="width:34px" body-style="width:34px" />
      <Column field="id" header="ID" style="width:70px">
        <template #body="{ data }">
          <span class="pv-row-id">#{{ data.id }}</span>
        </template>
      </Column>
      <Column field="code" header="编号" style="width:130px">
        <template #body="{ data }">
          <span class="pv-mono">{{ data.code }}</span>
        </template>
      </Column>
      <Column field="spec" header="规格" style="min-width:220px">
        <template #body="{ data }">
          <span class="pv-ellipsis" :title="data.spec">{{ data.spec || '—' }}</span>
        </template>
      </Column>
      <Column field="unit" header="单位" style="width:72px">
        <template #body="{ data }">
          <span class="pv-unit">{{ data.unit || '—' }}</span>
        </template>
      </Column>
      <Column field="supplierName" header="供应商" style="min-width:190px">
        <template #body="{ data }">
          <span class="pv-ellipsis" :class="{ 'pv-muted': !data.supplierName }" :title="data.supplierName">
            {{ data.supplierName || '—' }}
          </span>
        </template>
      </Column>
      <Column field="supplierId" header="供应商ID" style="width:96px">
        <template #body="{ data }">
          <span class="pv-row-id">{{ data.supplierId || '—' }}</span>
        </template>
      </Column>
      <Column field="price" header="单价" style="width:116px">
        <template #body="{ data }">
          <span class="pv-num">¥{{ Number(data.price).toFixed(2) }}</span>
        </template>
      </Column>
      <Column header="计价" style="width:110px">
        <template #body="{ data }">
          <span class="pv-muted">/{{ data.unit || '单位' }}</span>
        </template>
      </Column>
      <Column field="remark" header="备注" style="min-width:220px">
        <template #body="{ data }">
          <span class="pv-ellipsis" :class="{ 'pv-muted': !data.remark }" :title="data.remark">
            {{ data.remark || '—' }}
          </span>
        </template>
      </Column>
      <Column header="操作" header-style="width:82px" body-style="width:82px;text-align:center">
        <template #body="{ data }">
          <Button icon="ti ti-edit" severity="secondary" text size="small" class="pv-row-action"
                  v-tooltip.top="'编辑'" @click="openEdit(data)" />
          <Button icon="ti ti-trash" severity="danger" text size="small" class="pv-row-action"
                  v-tooltip.top="'删除'" @click="remove(data)" />
        </template>
      </Column>
    </DataTable>
  </div>

  <Pagination :total="total" :page="page" :pageSize="pageSize"
              @change="onPageChange" @update:pageSize="onPageSizeChange" />

  <GoodsFormModal
    :visible="modalVisible"
    :editing="editingGoods"
    :suppliers="suppliers"
    :goods-units="goodsUnits"
    :goods-specs="goodsSpecs"
    @save="handleSave"
    @unit-added="loadUnits"
    @spec-added="loadSpecs"
    @close="modalVisible = false"
  />
</template>

<style scoped>
.pv-toolbar    { display: flex; align-items: center; gap: 6px; padding: 6px 10px; background: #f5f7fa; border-bottom: 1px solid #d0d8e4; flex-shrink: 0; }
.pv-filter     { display: flex; align-items: center; gap: 6px; padding: 6px 10px; background: #ebeef2; border-bottom: 1px solid #c0c0c0; flex-shrink: 0; }
.pv-label      { font-size: 12px; color: #555; }
.pv-spacer     { flex: 1; }
.pv-count      { font-size: 12px; color: #666; }
.pv-table-wrap { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 4px 8px 8px; background: #fff; overflow: hidden; }
.pv-datatable  { flex: 1; min-height: 0; border: 1px solid #d6dce5; border-radius: 4px; overflow: hidden; font-size: 12px; }
.pv-empty      { padding: 30px; text-align: center; color: #bbb; font-size: 13px; }
.pv-muted      { color: #bbb; }
.pv-mono       { font-family: inherit; font-size: inherit; }
.pv-num        { font-variant-numeric: tabular-nums; }
.pv-row-id     { color: #7b8794; font-variant-numeric: tabular-nums; }
.pv-unit       { display: inline-flex; align-items: center; justify-content: center; min-width: 34px; padding: 1px 6px; border: 1px solid #d9e0e8; border-radius: 3px; background: #f7f9fb; color: #46515f; line-height: 18px; }
.pv-ellipsis   { display: block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pv-row-action { width: 26px; height: 26px; padding: 0; }

.pv-datatable :deep(.p-datatable-table) {
  table-layout: fixed;
}

.pv-datatable :deep(.p-datatable-thead > tr > th) {
  height: 30px;
  padding: 4px 8px;
  border-color: #d8dee8;
  background: #f3f6f9;
  color: #4a5565;
  font-size: 12px;
  font-weight: 600;
}

.pv-datatable :deep(.p-datatable-tbody > tr > td) {
  height: 32px;
  padding: 3px 8px;
  border-color: #e4e8ef;
  color: #263445;
  vertical-align: middle;
}

.pv-datatable :deep(.p-datatable-tbody > tr:hover > td) {
  background: #eef5ff;
}

.pv-datatable :deep(.p-checkbox-box) {
  width: 15px;
  height: 15px;
}
</style>
