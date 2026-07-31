<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import DataTable, { type DataTableRowClickEvent } from 'primevue/datatable'
import Column from 'primevue/column'
import Button from 'primevue/button'
import Select from 'primevue/select'
import Menu from 'primevue/menu'
import { getGoods, getGoodsPaged, getGoodsStats, getGoodsUnits, getGoodsSpecs, createGoods, updateGoods, deleteGoods } from '../services/goodsService'
import { getSuppliers } from '../services/supplierService'
import GoodsFormModal from '../components/goods/GoodsFormModal.vue'
import Pagination from '../components/layout/Pagination.vue'
import KpiCard from '../components/common/KpiCard.vue'
import SearchBox from '../components/common/SearchBox.vue'
import { useAppToast } from '../composables/useAppToast'
import { useConfirmDialog } from '../composables/useConfirmDialog'
import { useCrudModal } from '../composables/useCrudModal'
import { usePagedList } from '../composables/usePagedList'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { downloadExcel as downloadExcelFile, readDelimitedRows } from '../utils/excel'
import { formatMoney } from '../utils/money'
import type { Goods, Supplier, GoodsFilters, GoodsStats, CreateGoodsDto } from '../types'

const goodsStats = ref<GoodsStats>({ totalGoods: 0, totalCatalogValue: 0, linkedSupplierCount: 0 })
const suppliers = ref<Supplier[]>([])
const goodsUnits = ref<string[]>([])
const goodsSpecs = ref<string[]>([])
const exporting = ref(false)
const importing = ref(false)
const selected = ref<Goods[]>([])
const actionMenu = ref()
const actionGoods = ref<Goods | null>(null)

const appToast = useAppToast()
const { confirmDanger } = useConfirmDialog()
const {
  visible: modalVisible,
  editing: editingGoods,
  openAdd,
  openEdit,
  close: closeModal,
} = useCrudModal<Goods>()

const {
  rows: goods,
  total,
  page,
  pageSize,
  loading,
  filters,
  resultFrom,
  resultTo,
  hasFilters,
  reload: reloadGoods,
  applyFilters,
  resetFilters,
  onPageChange,
  onPageSizeChange,
} = usePagedList<Goods, GoodsFilters>({
  defaultFilters: () => ({ supplierId: '', code: '', spec: '' }),
  defaultPageSize: 50,
  load: params => getGoodsPaged(params),
})

const configuredAttributeCount = computed(() => goodsUnits.value.length + goodsSpecs.value.length)
const catalogValueText = computed(() => `¥${formatMoney(goodsStats.value.totalCatalogValue)}`)
const supplierOptions = computed(() => [
  { label: '全部供应商', value: '' as const },
  ...suppliers.value.map(supplier => ({ label: supplier.name, value: supplier.id })),
])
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
      appToast.success('导出成功', actionGoods.value.code, 2000)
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

async function load(silent = false) {
  await reloadGoods({ silent })
}

async function refreshStats() {
  goodsStats.value = await getGoodsStats()
}

async function loadSuppliers() {
  suppliers.value = await getSuppliers()
}

async function loadUnits() {
  goodsUnits.value = await getGoodsUnits()
}

async function loadSpecs() {
  goodsSpecs.value = await getGoodsSpecs()
}

async function handleSave(data: CreateGoodsDto) {
  try {
    if (editingGoods.value) {
      await updateGoods(editingGoods.value.id, data)
      appToast.success('已更新', data.code, 2000)
    } else {
      await createGoods(data)
      appToast.success('已新增', data.code, 2000)
    }
    closeModal()
  } catch (error) {
    appToast.error('保存失败', error)
  } finally {
    await Promise.all([load(), refreshStats(), loadUnits(), loadSpecs()])
  }
}

function remove(item: Goods) {
  confirmDanger({
    message: `确认删除商品「${item.code} ${item.spec}」？`,
    onAccept: async () => {
      await deleteGoods(item.id)
      appToast.info('已删除', item.code, 2000)
      await Promise.all([load(), refreshStats(), loadSpecs()])
    },
  })
}

function onRowDoubleClick(event: DataTableRowClickEvent) {
  openEdit(event.data as Goods)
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

function downloadExcel(rows: Goods[]) {
  downloadExcelFile({
    filename: `goods-${new Date().toISOString().slice(0, 10)}.xls`,
    headers: ['编号', '品牌', '规格', '规格单位', '单位', '供应商', '单价', '备注'],
    rows,
    mapRow: row => [row.code, row.brand, row.spec, row.specUnit, row.unit, row.supplierName, Number(row.price).toFixed(2), row.remark],
  })
}

async function exportExcel() {
  if (exporting.value) return
  exporting.value = true
  try {
    const rows = selected.value.length > 0 ? selected.value : await getGoods({ ...filters.value })
    if (rows.length === 0) {
      appToast.warn('没有可导出的商品数据', undefined, 2000)
      return
    }
    downloadExcel(rows)
    appToast.success('导出成功', `${rows.length} 条`, 2000)
  } finally {
    exporting.value = false
  }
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
      const { header, rows } = readDelimitedRows(await file.text())
      if (header.length === 0 || rows.length === 0) {
        appToast.warn('文件为空或格式不正确', '需要表头行 + 数据行', 3000)
        return
      }
      const specUnitIndex = header.findIndex(h => /规格(?:的)?单位|规格单位|spec[_\s-]?unit|specUnit/i.test(h))
      const colMap = {
        code: header.findIndex(h => /编号|code/i.test(h)),
        spec: header.findIndex((h, index) => index !== specUnitIndex && /规格|spec/i.test(h)),
        specUnit: specUnitIndex,
        unit: header.findIndex((h, index) => index !== specUnitIndex && /单位|unit/i.test(h)),
        supplier: header.findIndex(h => /供[应货]商|supplier/i.test(h)),
        price: header.findIndex(h => /单价|price/i.test(h)),
        remark: header.findIndex(h => /备注|remark/i.test(h)),
      }
      if (colMap.code < 0) {
        appToast.error('导入失败', new Error('未找到"编号"列，请确认表头包含：编号、规格、单位、供应商、单价'))
        return
      }

      let success = 0
      let failed = 0
      for (const cols of rows) {
        const code = cols[colMap.code] || ''
        if (!code) {
          failed++
          continue
        }
        const supplierName = colMap.supplier >= 0 ? (cols[colMap.supplier] || '') : ''
        const matched = suppliers.value.find(supplier => supplier.name === supplierName)
        const dto: CreateGoodsDto = {
          code,
          brand: header.findIndex(h => /品牌|brand/i.test(h)) >= 0 ? (cols[header.findIndex(h => /品牌|brand/i.test(h))] || '') : '',
          spec: colMap.spec >= 0 ? (cols[colMap.spec] || '') : '',
          specUnit: colMap.specUnit >= 0 ? (cols[colMap.specUnit] || '') : '',
          unit: colMap.unit >= 0 ? (cols[colMap.unit] || '个') : '个',
          supplierId: matched?.id ?? 0,
          supplierName: matched?.name ?? supplierName,
          price: colMap.price >= 0 ? (parseFloat(cols[colMap.price]) || 0) : 0,
          remark: colMap.remark >= 0 ? (cols[colMap.remark] || '') : '',
        }
        try {
          await createGoods(dto)
          success++
        } catch {
          failed++
        }
      }
      const detail = `成功 ${success} 条${failed > 0 ? `，失败 ${failed} 条` : ''}`
      if (failed > 0) appToast.warn('导入完成', detail, 3000)
      else appToast.success('导入完成', detail, 3000)
      await Promise.all([load(), refreshStats(), loadSpecs()])
    } catch (error) {
      appToast.error('导入失败', error)
    } finally {
      importing.value = false
    }
  }
  input.click()
}

onMounted(async () => {
  await Promise.all([
    load(),
    loadSuppliers(),
    loadUnits(),
    loadSpecs(),
    refreshStats(),
  ])
})

useDataSyncRefresh(['goods', 'suppliers'], async () => {
  await Promise.all([load(true), loadSuppliers(), loadUnits(), loadSpecs(), refreshStats()])
})
</script>

<template>
  <div class="goods-workspace">
    <section class="goods-overview">
      <div class="overview-grid">
        <KpiCard title="商品总数" subtitle="(Total Goods)" :value="goodsStats.totalGoods.toLocaleString()" description="当前商品档案总量" icon="ti ti-package" tone="primary" />
        <KpiCard title="目录总价值" subtitle="(Catalog Value)" :value="catalogValueText" description="按商品当前单价汇总" icon="ti ti-currency-yen" tone="success" />
        <KpiCard title="关联供应商" subtitle="(Suppliers)" :value="goodsStats.linkedSupplierCount" description="已有商品关联的供应商" icon="ti ti-building-store" tone="info" />
        <KpiCard title="规格与单位" subtitle="(Attributes)" :value="configuredAttributeCount" :description="`${goodsSpecs.length} 个规格，${goodsUnits.length} 个单位`" icon="ti ti-ruler-measure" tone="warning" />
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
        <SearchBox v-model="filters.code" placeholder="按商品编号搜索" icon="ti ti-barcode" @search="applyFilters" />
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
                  <span :class="{ muted: !data.spec }">
                    {{ data.spec || '未填写规格' }}<template v-if="data.specUnit"> / {{ data.specUnit }}</template>
                  </span>
                </div>
              </div>
            </template>
          </Column>
          <Column field="unit" header="单位" style="width:100px">
            <template #body="{ data }"><span class="unit-pill">{{ data.unit || '未配置' }}</span></template>
          </Column>
          <Column field="brand" header="品牌" style="min-width:150px">
            <template #body="{ data }"><span :class="{ muted: !data.brand }">{{ data.brand || '未填写品牌' }}</span></template>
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
    @close="closeModal"
  />
</template>

<style scoped>
.goods-workspace {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  overflow: hidden;
  background: var(--pm-color-page);
  color: var(--pm-color-body);
}

.goods-overview { display: grid; grid-template-columns: minmax(0, 2fr) minmax(300px, .8fr); gap: 14px; flex-shrink: 0; }
.overview-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.quick-card {
  position: relative;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 15px;
  border: 1px solid var(--pm-color-border);
  border-radius: 11px;
  background: var(--pm-color-surface);
  color: var(--pm-color-body);
  box-shadow: var(--pm-shadow-sm);
}
.quick-card::after { content: ''; position: absolute; width: 150px; height: 150px; right: -60px; top: -70px; border-radius: 50%; background: var(--pm-color-primary-soft); opacity: .72; }
.quick-card > * { position: relative; z-index: 1; }
.quick-kicker { color: var(--pm-color-primary); font-size: 9px; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; }
.quick-card h2 { margin: 1px 0 0; font-size: 15px; font-weight: 750; }
.quick-card p { margin: 3px 0 0; color: var(--pm-color-muted); font-size: 11px; line-height: 1.35; }
.quick-actions { display: flex; flex-direction: column; gap: 6px; }
.quick-actions > div { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.quick-actions :deep(.p-button) { min-height: 29px; justify-content: center; padding: 0 9px; border-radius: 7px; font-size: 12px; font-weight: 700; }
.quick-actions :deep(.quick-primary.p-button) { border-color: var(--pm-color-primary); background: var(--pm-color-primary); color: #fff; }
.quick-actions :deep(.p-button.p-button-secondary) { border-color: var(--pm-color-border-strong); background: #fff; color: var(--pm-color-body); }

.goods-filter-card {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0 10px;
  padding: 10px 12px;
  border: 1px solid var(--pm-color-border);
  border-radius: 10px;
  background: #fff;
  box-shadow: 0 1px 3px rgba(15, 23, 42, .04);
  flex-shrink: 0;
}
.filter-title { display: inline-flex; align-items: center; gap: 6px; padding: 0 4px; color: var(--pm-color-muted); font-size: 11px; font-weight: 700; white-space: nowrap; }
.filter-title i { color: var(--pm-color-primary); font-size: 15px; }
.filter-fields { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; }
.supplier-filter { width: 210px; flex-shrink: 0; }
.spec-filter { width: 190px; flex-shrink: 0; }
.goods-filter-card :deep(.p-select) { height: 34px; border-color: var(--pm-color-border); border-radius: var(--pm-radius-md); font-size: 11px; }
.filter-actions { display: flex; align-items: center; gap: 7px; }
.filter-actions :deep(.p-button) { height: 34px; padding: 0 12px; border-radius: 7px; font-size: 11px; font-weight: 700; }

.goods-table-card {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--pm-color-border);
  border-radius: 11px;
  background: #fff;
  box-shadow: 0 2px 7px rgba(15, 23, 42, .06);
}
.table-card-header { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 11px 16px; border-bottom: 1px solid var(--pm-color-border); }
.table-card-header h3 { margin: 0; color: var(--pm-color-heading); font-size: 14px; font-weight: 750; }
.table-card-header p { margin: 2px 0 0; color: #94a3b8; font-size: 12px; }
.table-card-header > span { color: var(--pm-color-muted); font-size: 10.5px; font-weight: 600; white-space: nowrap; }
.goods-table-wrap { flex: 1; min-height: 0; display: flex; overflow: hidden; }
.goods-table { flex: 1; min-height: 0; }
.goods-table :deep(.p-datatable-table-container) { border-radius: 0; }
.goods-table :deep(.p-datatable-thead > tr > th) { padding: 10px 14px; border-width: 0 0 1px; border-color: var(--pm-color-border); background: var(--pm-color-page); color: var(--pm-color-muted); font-size: 10px; font-weight: 750; letter-spacing: .05em; }
.goods-table :deep(.p-datatable-tbody > tr) { cursor: pointer; transition: background-color .15s ease; }
.goods-table :deep(.p-datatable-tbody > tr > td) { padding: 9px 14px; border-width: 0 0 1px; border-color: var(--pm-color-border); color: var(--pm-color-body); font-size: 12.5px; }
.goods-table :deep(.p-datatable-tbody > tr:hover > td) { background: #f1f5f9; }
.goods-table :deep(.p-datatable-tbody > tr > td:first-child) { box-shadow: inset 3px 0 0 #cbd5e1; }
.goods-table :deep(.p-datatable-tbody > tr.row-missing-supplier > td:first-child) { box-shadow: inset 3px 0 0 #b45309; }
.goods-table :deep(.p-datatable-tbody > tr.row-missing-price > td:first-child) { box-shadow: inset 3px 0 0 #be123c; }
.goods-table :deep(.price-column), .goods-table :deep(.price-column .p-datatable-column-header-content) { justify-content: flex-end; text-align: right; }

.goods-identity { display: flex; align-items: center; gap: 10px; min-width: 0; }
.goods-icon { width: 34px; height: 34px; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; border: 1px solid #cbd8fa; border-radius: 8px; background: #f0f4ff; color: var(--pm-color-primary); }
.goods-icon i { font-size: 17px; }
.goods-identity > div { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.goods-identity strong { overflow: hidden; color: var(--pm-color-heading); font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; -webkit-text-stroke: .2px currentColor; }
.goods-identity span:not(.goods-icon) { overflow: hidden; color: #526177; font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 11px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.muted { color: #94a3b8 !important; }
.unit-pill { display: inline-flex; align-items: center; justify-content: center; min-width: 38px; padding: 2px 7px; border: 1px solid #dbe3ee; border-radius: 5px; background: var(--pm-color-page); color: #526177; font-size: 11px; font-weight: 650; }
.supplier-cell { min-width: 0; display: flex; align-items: center; gap: 6px; color: #526177; font-size: 12px; font-weight: 600; }
.supplier-cell i { flex-shrink: 0; color: #7c8ca3; font-size: 15px; }
.supplier-cell span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.price-cell { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; }
.price-cell strong { color: var(--pm-color-primary); font-family: 'PingFangSC-Semibold', var(--font-sans); font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; -webkit-text-stroke: .15px currentColor; }
.price-cell span { color: #94a3b8; font-size: 10.5px; }
.remark-cell { display: block; max-width: 100%; overflow: hidden; color: #64748b; font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.row-menu-btn { width: 29px; height: 29px; }
.goods-empty { min-height: 220px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 7px; color: #94a3b8; font-size: 11px; }
.goods-empty > i { color: #cbd5e1; font-size: 32px; }
.goods-empty strong { color: var(--pm-color-body); font-size: 12px; }
.goods-table-card :deep(.pg-bar) { justify-content: flex-end; min-height: 38px; padding: 6px 12px; border-top-color: var(--pm-color-border); background: var(--pm-color-page); }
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
  .supplier-filter, .spec-filter, .pm-search-box { width: 100%; max-width: none; flex-basis: 100%; }
  .filter-actions { width: 100%; justify-content: flex-end; }
}
</style>
