<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { useToast } from 'primevue/usetoast'
import { useConfirm } from 'primevue/useconfirm'
import DataTable, { type DataTableRowClickEvent } from 'primevue/datatable'
import Column from 'primevue/column'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import Menu from 'primevue/menu'
import { getGoods, getGoodsPaged, getGoodsStats, getGoodsUnits, getGoodsSpecs, createGoods, updateGoods, deleteGoods } from '../services/goodsService'
import { getSuppliers } from '../services/supplierService'
import GoodsFormModal from '../components/goods/GoodsFormModal.vue'
import Pagination from '../components/layout/Pagination.vue'
import type { Goods, Supplier, GoodsFilters, GoodsStats, CreateGoodsDto } from '../types'

const goods = ref<Goods[]>([])
const goodsStats = ref<GoodsStats>({ totalGoods: 0, totalCatalogValue: 0, linkedSupplierCount: 0 })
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
const actionMenu = ref()
const actionGoods = ref<Goods | null>(null)

const configuredAttributeCount = computed(() => goodsUnits.value.length + goodsSpecs.value.length)
const resultFrom = computed(() => total.value === 0 ? 0 : (page.value - 1) * pageSize.value + 1)
const resultTo = computed(() => Math.min(page.value * pageSize.value, total.value))
const hasFilters = computed(() => Boolean(filters.value.supplierId || filters.value.code || filters.value.spec))
const specOptions = computed(() => [
  { label: '全部规格', value: '' },
  ...Array.from(new Set(goodsSpecs.value.filter(Boolean))).map(spec => ({ label: spec, value: spec })),
])

const actionItems = computed(() => [
  {
    label: '编辑商品',
    icon: 'ti ti-pencil',
    command: () => {
      if (actionGoods.value) openEdit(actionGoods.value)
    },
  },
  {
    label: '导出该商品',
    icon: 'ti ti-file-export',
    command: () => {
      if (!actionGoods.value) return
      downloadExcel([actionGoods.value])
      toast.add({ severity: 'success', summary: '导出成功', detail: actionGoods.value.code, life: 2000 })
    },
  },
  { separator: true },
  {
    label: '删除商品',
    icon: 'ti ti-trash',
    command: () => {
      if (actionGoods.value) remove(actionGoods.value)
    },
  },
])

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

async function refreshStats() {
  goodsStats.value = await getGoodsStats()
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
    await refreshStats()
    await loadSpecs()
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
      await refreshStats()
      await loadSpecs()
    },
  })
}

function onRowDoubleClick(e: DataTableRowClickEvent) {
  openEdit(e.data as Goods)
}

function openActionMenu(event: MouseEvent, item: Goods) {
  actionGoods.value = item
  actionMenu.value?.toggle(event)
}

function rowClass(item: Goods) {
  return {
    'row-missing-supplier': !item.supplierId,
    'row-missing-price': Number(item.price) <= 0,
  }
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
      await refreshStats()
      await loadSpecs()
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
    const [pagedResult, s, units, specs, stats] = await Promise.all([
      getGoodsPaged({ ...filters.value, page: page.value, pageSize: pageSize.value }),
      getSuppliers(),
      getGoodsUnits(),
      getGoodsSpecs(),
      getGoodsStats(),
    ])
    goods.value = pagedResult.rows
    total.value = pagedResult.total
    suppliers.value = s
    goodsUnits.value = units
    goodsSpecs.value = specs
    goodsStats.value = stats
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
  <div class="goods-workspace">
    <section class="goods-overview">
      <div class="overview-grid">
        <article class="overview-card primary-card">
          <div class="overview-head"><span>商品总数<small>(Total Goods)</small></span><i class="ti ti-package"></i></div>
          <strong>{{ goodsStats.totalGoods.toLocaleString() }}</strong>
          <p>当前商品档案总量</p>
        </article>
        <article class="overview-card value-card">
          <div class="overview-head"><span>目录总价值<small>(Catalog Value)</small></span><i class="ti ti-currency-yen"></i></div>
          <strong>¥{{ goodsStats.totalCatalogValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }}</strong>
          <p>按商品当前单价汇总</p>
        </article>
        <article class="overview-card supplier-card">
          <div class="overview-head"><span>关联供应商<small>(Suppliers)</small></span><i class="ti ti-building-store"></i></div>
          <strong>{{ goodsStats.linkedSupplierCount }}</strong>
          <p>已有商品关联的供应商</p>
        </article>
        <article class="overview-card config-card">
          <div class="overview-head"><span>规格与单位<small>(Attributes)</small></span><i class="ti ti-ruler-measure"></i></div>
          <strong>{{ configuredAttributeCount }}</strong>
          <p>{{ goodsSpecs.length }} 个规格，{{ goodsUnits.length }} 个单位</p>
        </article>
      </div>

      <aside class="quick-card">
        <div>
          <h2>商品档案管理</h2>
          <p>新增商品档案，或批量导入与导出当前商品数据。</p>
        </div>
        <div class="quick-actions">
          <Button icon="ti ti-package-import" label="添加新商品" class="quick-primary" @click="openAdd" />
          <div>
            <Button :icon="importing ? 'pi pi-spinner pi-spin' : 'ti ti-file-import'" label="导入 CSV"
                    severity="secondary" outlined :disabled="importing" @click="importFile" />
            <Button :icon="exporting ? 'pi pi-spinner pi-spin' : 'ti ti-file-export'"
                    :label="selected.length ? `导出已选 (${selected.length})` : '导出 Excel'"
                    severity="secondary" outlined :disabled="exporting || total === 0" @click="exportExcel" />
          </div>
        </div>
      </aside>
    </section>

    <section class="goods-filter-card">
      
      <div class="filter-fields">
        <Select v-model="filters.supplierId" :options="supplierOptions" option-label="label" option-value="value"
                :filter="suppliers.length > 8" placeholder="全部供应商" filter-placeholder="搜索供应商"
                class="supplier-filter" @change="applyFilters" />
        <Select v-model="filters.spec" :options="specOptions" option-label="label" option-value="value"
                :filter="specOptions.length > 8" placeholder="全部规格" filter-placeholder="搜索规格"
                class="spec-filter" @change="applyFilters" />
        <span class="filter-input">
          <i class="ti ti-barcode"></i>
          <InputText v-model="filters.code" placeholder="按商品编号搜索" @keyup.enter="applyFilters" />
        </span>
      </div>
      <div class="filter-actions">
        <Button icon="ti ti-refresh" label="重置" severity="secondary" outlined :disabled="!hasFilters" @click="resetFilters" />
        <Button icon="ti ti-search" label="应用筛选" @click="applyFilters" />
      </div>
    </section>

    <section class="goods-table-card">
      <header class="table-card-header">
        <div>
          <h3>商品档案</h3>
          <p>双击商品行可快速编辑商品信息</p>
        </div>
        <span>显示 {{ resultFrom }} - {{ resultTo }} / {{ total }} 条</span>
      </header>

      <div class="goods-table-wrap">
        <DataTable
          v-model:selection="selected"
          :value="goods"
          :loading="loading"
          data-key="id"
          scrollable
          scroll-height="flex"
          :row-hover="true"
          :row-class="rowClass"
          class="goods-table"
          @row-dblclick="onRowDoubleClick"
        >
          <template #empty>
            <div class="goods-empty">
              <i class="ti ti-package-off"></i>
              <strong>暂无匹配商品</strong>
              <span>{{ hasFilters ? '请调整筛选条件后重试' : '添加商品后可在这里统一管理' }}</span>
              <Button v-if="!hasFilters" icon="ti ti-plus" label="添加商品" size="small" @click="openAdd" />
            </div>
          </template>
          <template #loading><div class="goods-empty">正在加载商品...</div></template>

          <Column selection-mode="multiple" header-style="width:42px" body-style="width:42px" />
          <Column field="code" header="商品编号 / 规格" style="min-width:270px">
            <template #body="{ data }">
              <div class="goods-identity">
                <span class="goods-icon"><i class="ti ti-package"></i></span>
                <div>
                  <strong>{{ data.code }}</strong>
                  <span :class="{ muted: !data.spec }">{{ data.spec || '未填写规格' }}</span>
                </div>
              </div>
            </template>
          </Column>
          <Column field="unit" header="单位" style="width:100px">
            <template #body="{ data }"><span class="unit-pill">{{ data.unit || '未配置' }}</span></template>
          </Column>
          <Column field="supplierName" header="供应商" style="min-width:210px">
            <template #body="{ data }">
              <div class="supplier-cell" :class="{ muted: !data.supplierName }">
                <i class="ti ti-building-store"></i>
                <span>{{ data.supplierName || '未关联供应商' }}</span>
              </div>
            </template>
          </Column>
          <Column field="price" header="商品单价" style="width:160px" header-class="price-column" body-class="price-column">
            <template #body="{ data }">
              <div class="price-cell">
                <strong>¥{{ Number(data.price).toFixed(2) }}</strong>
                <span>/ {{ data.unit || '单位' }}</span>
              </div>
            </template>
          </Column>
          <Column field="remark" header="备注" style="min-width:220px">
            <template #body="{ data }">
              <span class="remark-cell" :class="{ muted: !data.remark }" :title="data.remark">{{ data.remark || '暂无备注' }}</span>
            </template>
          </Column>
          <Column header="操作" header-style="width:76px;text-align:center" body-style="width:76px;text-align:center">
            <template #body="{ data }">
              <Button icon="ti ti-dots-vertical" severity="secondary" text rounded class="row-menu-btn"
                      v-tooltip.top="'操作'" @click.stop="openActionMenu($event, data)" />
            </template>
          </Column>
        </DataTable>
      </div>

      <Pagination :total="total" :page="page" :pageSize="pageSize"
                  @change="onPageChange" @update:pageSize="onPageSizeChange" />
    </section>
  </div>

  <Menu ref="actionMenu" :model="actionItems" popup class="goods-action-menu" />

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
.goods-workspace {
  --goods-primary: #00236f;
  --goods-heading: #0f172a;
  --goods-body: #334155;
  --goods-secondary: #505f76;
  --goods-border: #e2e8f0;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  overflow: hidden;
  background: #f8fafc;
  color: var(--goods-body);
}

.goods-overview { display: grid; grid-template-columns: minmax(0, 2fr) minmax(300px, .8fr); gap: 14px; flex-shrink: 0; }
.overview-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.overview-card {
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas:
    "label icon"
    "value icon"
    "sub icon";
  gap: 2px 12px;
  padding: 14px 16px;
  border: 1px solid var(--goods-border);
  border-left: 4px solid #64748b;
  border-radius: 10px;
  background: #fff;
  box-shadow: 0 1px 3px rgba(15, 23, 42, .06);
  transition: box-shadow .18s ease, transform .18s ease;
}
.overview-card:hover { transform: translateY(-1px); box-shadow: 0 8px 18px rgba(15, 23, 42, .1); }
.overview-head { display: contents; }
.overview-head span { grid-area: label; min-width: 0; color: #64748b; font-size: 10.5px; font-weight: 700; letter-spacing: .04em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.overview-head small { margin-left: 5px; color: #94a3b8; font-size: 10.5px; font-weight: 500; }
.overview-head i { grid-area: icon; align-self: start; color: #64748b; font-size: 25px; opacity: .55; }
.overview-card strong { grid-area: value; min-width: 0; overflow: hidden; color: var(--goods-heading); font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 20px; font-weight: 900; line-height: 1.2; text-overflow: ellipsis; white-space: nowrap; font-variant-numeric: tabular-nums; -webkit-text-stroke: .35px currentColor; }
.overview-card p { grid-area: sub; margin: 0; color: #94a3b8; font-size: 10.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.overview-card.primary-card { border-left-color: var(--goods-primary); }
.overview-card.primary-card i, .overview-card.primary-card strong { color: var(--goods-primary); }
.overview-card.value-card { border-left-color: #047857; }
.overview-card.value-card i, .overview-card.value-card strong { color: #047857; }
.overview-card.supplier-card { border-left-color: #0369a1; }
.overview-card.supplier-card i { color: #0369a1; }
.overview-card.config-card { border-left-color: #b45309; }
.overview-card.config-card i { color: #b45309; }

.quick-card {
  position: relative;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 15px;
  border-radius: 11px;
  background: linear-gradient(135deg, #00236f 0%, #1e3a8a 100%);
  color: #fff;
  box-shadow: 0 8px 20px rgba(0, 35, 111, .2);
}
.quick-card::after { content: ''; position: absolute; width: 150px; height: 150px; right: -60px; top: -70px; border-radius: 50%; background: rgba(255,255,255,.07); }
.quick-card > * { position: relative; z-index: 1; }
.quick-kicker { color: rgba(255,255,255,.62); font-size: 9px; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; }
.quick-card h2 { margin: 1px 0 0; font-size: 15px; font-weight: 750; }
.quick-card p { margin: 3px 0 0; color: rgba(255,255,255,.7); font-size: 11px; line-height: 1.35; }
.quick-actions { display: flex; flex-direction: column; gap: 6px; }
.quick-actions > div { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.quick-actions :deep(.p-button) { min-height: 29px; justify-content: center; padding: 0 9px; border-radius: 7px; font-size: 12px; font-weight: 700; }
.quick-actions :deep(.quick-primary.p-button) { border-color: #fff; background: #fff; color: var(--goods-primary); }
.quick-actions :deep(.p-button.p-button-secondary) { border-color: rgba(255,255,255,.24); background: rgba(255,255,255,.08); color: #fff; }

.goods-filter-card {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0 10px;
  padding: 10px 12px;
  border: 1px solid var(--goods-border);
  border-radius: 10px;
  background: #fff;
  box-shadow: 0 1px 3px rgba(15, 23, 42, .04);
  flex-shrink: 0;
}
.filter-title { display: inline-flex; align-items: center; gap: 6px; padding: 0 4px; color: var(--goods-secondary); font-size: 11px; font-weight: 700; white-space: nowrap; }
.filter-title i { color: var(--goods-primary); font-size: 15px; }
.filter-fields { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; }
.supplier-filter { width: 210px; flex-shrink: 0; }
.spec-filter { width: 190px; flex-shrink: 0; }
.filter-input { position: relative; display: inline-flex; align-items: center; flex: 1; min-width: 150px; max-width: 360px; }
.filter-input > i { position: absolute; z-index: 1; left: 10px; color: #94a3b8; font-size: 14px; pointer-events: none; }
.filter-input :deep(.p-inputtext) { width: 100%; padding-left: 31px; }
.goods-filter-card :deep(.p-inputtext), .goods-filter-card :deep(.p-select) { height: 34px; border-color: var(--goods-border); border-radius: 7px; font-size: 11px; }
.filter-actions { display: flex; align-items: center; gap: 7px; }
.filter-actions :deep(.p-button) { height: 34px; padding: 0 12px; border-radius: 7px; font-size: 11px; font-weight: 700; }

.goods-table-card {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--goods-border);
  border-radius: 11px;
  background: #fff;
  box-shadow: 0 2px 7px rgba(15, 23, 42, .06);
}
.table-card-header { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 11px 16px; border-bottom: 1px solid var(--goods-border); }
.table-card-header h3 { margin: 0; color: var(--goods-heading); font-size: 14px; font-weight: 750; }
.table-card-header p { margin: 2px 0 0; color: #94a3b8; font-size: 12px; }
.table-card-header > span { color: var(--goods-secondary); font-size: 10.5px; font-weight: 600; white-space: nowrap; }
.goods-table-wrap { flex: 1; min-height: 0; display: flex; overflow: hidden; }
.goods-table { flex: 1; min-height: 0; }
.goods-table :deep(.p-datatable-table-container) { border-radius: 0; }
.goods-table :deep(.p-datatable-thead > tr > th) { padding: 10px 14px; border-width: 0 0 1px; border-color: var(--goods-border); background: #f8fafc; color: var(--goods-secondary); font-size: 10px; font-weight: 750; letter-spacing: .05em; }
.goods-table :deep(.p-datatable-tbody > tr) { cursor: pointer; transition: background-color .15s ease; }
.goods-table :deep(.p-datatable-tbody > tr > td) { padding: 9px 14px; border-width: 0 0 1px; border-color: var(--goods-border); color: var(--goods-body); font-size: 12.5px; }
.goods-table :deep(.p-datatable-tbody > tr:hover > td) { background: #f1f5f9; }
.goods-table :deep(.p-datatable-tbody > tr > td:first-child) { box-shadow: inset 3px 0 0 #cbd5e1; }
.goods-table :deep(.p-datatable-tbody > tr.row-missing-supplier > td:first-child) { box-shadow: inset 3px 0 0 #b45309; }
.goods-table :deep(.p-datatable-tbody > tr.row-missing-price > td:first-child) { box-shadow: inset 3px 0 0 #be123c; }
.goods-table :deep(.price-column), .goods-table :deep(.price-column .p-datatable-column-header-content) { justify-content: flex-end; text-align: right; }

.goods-identity { display: flex; align-items: center; gap: 10px; min-width: 0; }
.goods-icon { width: 34px; height: 34px; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; border: 1px solid #cbd8fa; border-radius: 8px; background: #f0f4ff; color: var(--goods-primary); }
.goods-icon i { font-size: 17px; }
.goods-identity > div { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.goods-identity strong { overflow: hidden; color: var(--goods-heading); font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; -webkit-text-stroke: .2px currentColor; }
.goods-identity span:not(.goods-icon) { overflow: hidden; color: #526177; font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 11px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.muted { color: #94a3b8 !important; }
.unit-pill { display: inline-flex; align-items: center; justify-content: center; min-width: 38px; padding: 2px 7px; border: 1px solid #dbe3ee; border-radius: 5px; background: #f8fafc; color: #526177; font-size: 11px; font-weight: 650; }
.supplier-cell { min-width: 0; display: flex; align-items: center; gap: 6px; color: #526177; font-size: 12px; font-weight: 600; }
.supplier-cell i { flex-shrink: 0; color: #7c8ca3; font-size: 15px; }
.supplier-cell span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.price-cell { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; }
.price-cell strong { color: var(--goods-primary); font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; -webkit-text-stroke: .15px currentColor; }
.price-cell span { color: #94a3b8; font-size: 10.5px; }
.remark-cell { display: block; max-width: 100%; overflow: hidden; color: #64748b; font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.row-menu-btn { width: 29px; height: 29px; }
.goods-empty { min-height: 220px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 7px; color: #94a3b8; font-size: 11px; }
.goods-empty > i { color: #cbd5e1; font-size: 32px; }
.goods-empty strong { color: var(--goods-body); font-size: 12px; }
.goods-table-card :deep(.pg-bar) { justify-content: flex-end; min-height: 38px; padding: 6px 12px; border-top-color: var(--goods-border); background: #f8fafc; }
:deep(.goods-action-menu) { min-width: 145px; }

@media (max-width: 1280px) {
  .goods-overview { grid-template-columns: 1fr; }
  .overview-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .quick-card { flex-direction: row; align-items: center; }
  .quick-actions { min-width: 360px; }
}
@media (max-width: 980px) {
  .goods-workspace { overflow-y: auto; }
  .overview-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .goods-filter-card, .filter-fields { flex-wrap: wrap; }
  .filter-actions { margin-left: auto; }
  .goods-table-card { min-height: 520px; }
}
@media (max-width: 700px) {
  .goods-workspace { padding: 10px; }
  .overview-grid { grid-template-columns: 1fr; }
  .quick-card { align-items: stretch; flex-direction: column; }
  .quick-actions { min-width: 0; }
  .goods-filter-card { margin: 0; }
  .filter-fields { width: 100%; }
  .supplier-filter, .spec-filter, .filter-input { width: 100%; max-width: none; flex-basis: 100%; }
  .filter-actions { width: 100%; justify-content: flex-end; }
}
</style>
