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
  <main class="goods-workspace" aria-label="商品档案管理工作台">
    <section class="goods-overview" aria-label="商品档案概览与快捷操作">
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

    <section class="goods-filter-card" aria-label="商品筛选">
      <div class="filter-fields">
        <Select v-model="filters.supplierId" :options="supplierOptions" option-label="label" option-value="value"
                :filter="suppliers.length > 8" placeholder="全部供应商" filter-placeholder="搜索供应商"
                class="supplier-filter" @change="applyFilters" />
        <Select v-model="filters.spec" :options="specOptions" option-label="label" option-value="value"
                :filter="specOptions.length > 8" placeholder="全部规格" filter-placeholder="搜索规格"
                class="spec-filter" @change="applyFilters" />
        <SearchBox v-model="filters.code" placeholder="按商品编号搜索" icon="ti ti-barcode" :debounce="300" @search="applyFilters" />
      </div>
    </section>

    <section class="goods-table-card" aria-label="商品档案列表">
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
  </main>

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
  --fui-brand: #0F6CBD;
  --fui-brand-hover: #115EA3;
  --fui-brand-pressed: #0C3B5E;
  --fui-brand-subtle: #EBF3FC;
  --fui-brand-border: #B4D6FA;
  --fui-neutral-bg-1: #FFFFFF;
  --fui-neutral-bg-2: #FAFAFA;
  --fui-neutral-bg-3: #F5F5F5;
  --fui-neutral-bg-4: #F0F0F0;
  --fui-neutral-bg-5: #EBEBEB;
  --fui-neutral-hover: rgba(0, 0, 0, .04);
  --fui-neutral-pressed: rgba(0, 0, 0, .07);
  --fui-text-1: #242424;
  --fui-text-2: #424242;
  --fui-text-3: #616161;
  --fui-text-disabled: #A6A6A6;
  --fui-stroke-1: #D1D1D1;
  --fui-stroke-2: #E0E0E0;
  --fui-stroke-subtle: #F0F0F0;
  --fui-success-bg: #DFF6DD;
  --fui-success-fg: #0E700E;
  --fui-success-stroke: #B1E5AF;
  --fui-warning-bg: #FFF4CE;
  --fui-warning-fg: #835B00;
  --fui-warning-stroke: #FFE17B;
  --fui-danger-bg: #FDF3F4;
  --fui-danger-fg: #BC1010;
  --fui-danger-stroke: #F8B6BC;
  --fui-info-bg: #EFF6FC;
  --fui-info-fg: #0F6CBD;
  --fui-info-stroke: #B8D9F8;
  --fui-shadow-card: 0 0 2px rgba(0, 0, 0, .12), 0 1px 2px rgba(0, 0, 0, .14);
  --fui-shadow-flyout: 0 0 2px rgba(0, 0, 0, .12), 0 4px 8px rgba(0, 0, 0, .14);
  --fui-radius-sm: 2px;
  --fui-radius-md: 4px;
  --fui-radius-lg: 8px;
  --fui-radius-full: 9999px;
  --fui-font-base: var(--font-ui, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  --fui-font-number: var(--font-ui, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif);
  --color-primary: var(--fui-brand);
  --color-primary-hover: var(--fui-brand-hover);
  --color-primary-soft: var(--fui-brand-subtle);
  --color-canvas: var(--fui-neutral-bg-3);
  --color-canvas-soft: var(--fui-neutral-bg-2);
  --color-canvas-card: var(--fui-neutral-bg-1);
  --color-ink: var(--fui-text-1);
  --color-ink-faint: var(--fui-text-3);
  --color-body: var(--fui-text-2);
  --color-body-mid: var(--fui-text-3);
  --color-mute: var(--fui-stroke-1);
  --color-border-subtle: var(--fui-stroke-2);
  --text-primary: var(--fui-text-1);
  --text-secondary: var(--fui-text-2);
  --text-tertiary: var(--fui-text-3);
  --text-disabled: var(--fui-text-disabled);
  --border: var(--fui-stroke-2);
  --border-strong: var(--fui-stroke-1);
  --surface-hover: var(--fui-neutral-hover);
  --surface-subtle: var(--fui-neutral-bg-2);
  --primary-bg: var(--fui-brand);
  --status-success-solid: var(--fui-success-fg);
  --status-success-bg: var(--fui-success-bg);
  --status-success-border: var(--fui-success-stroke);
  --status-warning-solid: var(--fui-warning-fg);
  --status-warning-bg: var(--fui-warning-bg);
  --status-warning-border: var(--fui-warning-stroke);
  --status-danger-solid: var(--fui-danger-fg);
  --status-danger-bg: var(--fui-danger-bg);
  --status-danger-border: var(--fui-danger-stroke);
  --status-info-solid: var(--fui-info-fg);
  --status-info-bg: var(--fui-info-bg);
  --status-info-border: var(--fui-info-stroke);
  --radius-sm: var(--fui-radius-sm);
  --radius-md: var(--fui-radius-md);
  --radius-lg: var(--fui-radius-lg);
  --shadow-card: var(--fui-shadow-card);
  --font-number: var(--fui-font-number);
  --font-mono: var(--fui-font-number);
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 16px 20px;
  overflow: hidden;
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-2);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}

:global(.dark) .goods-workspace,
:global([data-theme="dark"]) .goods-workspace {
  --fui-brand: #115EA3;
  --fui-brand-hover: #0F6CBD;
  --fui-brand-pressed: #0C3B5E;
  --fui-brand-subtle: #0E2942;
  --fui-brand-border: #1E4976;
  --fui-neutral-bg-1: #242424;
  --fui-neutral-bg-2: #1F1F1F;
  --fui-neutral-bg-3: #141414;
  --fui-neutral-bg-4: #0C0C0C;
  --fui-neutral-bg-5: #2E2E2E;
  --fui-neutral-hover: rgba(255, 255, 255, .06);
  --fui-neutral-pressed: rgba(255, 255, 255, .09);
  --fui-text-1: #FFFFFF;
  --fui-text-2: #D6D6D6;
  --fui-text-3: #ADADAD;
  --fui-text-disabled: #5C5C5C;
  --fui-stroke-1: #525252;
  --fui-stroke-2: #3D3D3D;
  --fui-stroke-subtle: #292929;
  --fui-success-bg: #0B2912;
  --fui-success-fg: #54B054;
  --fui-success-stroke: #1B5E28;
  --fui-warning-bg: #2B2004;
  --fui-warning-fg: #FCE183;
  --fui-warning-stroke: #6B531D;
  --fui-danger-bg: #381316;
  --fui-danger-fg: #F8727E;
  --fui-danger-stroke: #782229;
  --fui-info-bg: #0A243D;
  --fui-info-fg: #6EB3F7;
  --fui-info-stroke: #164877;
}

.goods-overview { display: grid; grid-template-columns: minmax(0, 2fr) minmax(300px, .8fr); gap: 12px; flex-shrink: 0; }
.overview-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.overview-grid :deep(.pm-kpi-card) {
  height: 124px;
  min-height: 124px;
  border: 1px solid var(--fui-stroke-2);
  border-left-width: 1px;
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
  transition: border-color 120ms ease, box-shadow 120ms ease;
}
.overview-grid :deep(.pm-kpi-card:hover) {
  transform: none;
  border-color: var(--fui-stroke-1);
  box-shadow: var(--fui-shadow-flyout);
}
.overview-grid :deep(.pm-kpi-card.tone-primary) { --kpi-accent: var(--fui-brand); }
.overview-grid :deep(.pm-kpi-card.tone-info) { --kpi-accent: var(--fui-info-fg); }
.overview-grid :deep(.pm-kpi-card.tone-success) { --kpi-accent: var(--fui-success-fg); }
.overview-grid :deep(.pm-kpi-card.tone-warning) { --kpi-accent: var(--fui-warning-fg); }
.quick-card {
  position: relative;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 15px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  box-shadow: var(--fui-shadow-card);
}
.quick-card::after { content: ''; position: absolute; inset: 0 auto 0 0; width: 3px; background: var(--fui-brand); }
.quick-card > * { position: relative; z-index: 1; }
.quick-kicker { color: var(--fui-brand); font-size: 11px; font-weight: 500; letter-spacing: 0; text-transform: uppercase; }
.quick-card h2 { margin: 1px 0 0; font-size: 15px; font-weight: 600; color: var(--fui-text-1); }
.quick-card p { margin: 3px 0 0; color: var(--fui-text-3); font-size: 12px; line-height: 1.35; }
.quick-actions { display: flex; flex-direction: column; gap: 6px; }
.quick-actions > div { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.quick-actions :deep(.p-button) { min-height: 32px; justify-content: center; padding: 0 10px; border-radius: var(--fui-radius-md); font-size: 12px; font-weight: 600; box-shadow: none; }
.quick-actions :deep(.quick-primary.p-button) { border-color: var(--fui-brand); background: var(--fui-brand); color: #fff; }
.quick-actions :deep(.quick-primary.p-button:hover) { border-color: var(--fui-brand-hover); background: var(--fui-brand-hover); }
.quick-actions :deep(.p-button.p-button-secondary) { border-color: var(--fui-stroke-1); background: var(--fui-neutral-bg-1); color: var(--fui-text-2); }
.quick-actions :deep(.p-button.p-button-secondary:hover) { border-color: var(--fui-text-3); background: var(--fui-neutral-hover); color: var(--fui-text-1); }

.goods-filter-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
  flex-shrink: 0;
}
.filter-title { display: inline-flex; align-items: center; gap: 6px; padding: 0 4px; color: var(--text-secondary, #525866); font-size: 12px; font-weight: 500; white-space: nowrap; }
.filter-title i { color: var(--fui-brand); font-size: 15px; }
.filter-fields { flex: 1; min-width: 0; display: flex; align-items: center; gap: 8px; }
.supplier-filter { width: 210px; flex-shrink: 0; }
.spec-filter { width: 190px; flex-shrink: 0; }
.goods-filter-card :deep(.p-select) { height: 32px; border-color: var(--fui-stroke-1); border-radius: var(--fui-radius-md); background: var(--fui-neutral-bg-1); color: var(--fui-text-1); font-size: 12px; box-shadow: none; }
.goods-filter-card :deep(.p-select:hover) { border-color: var(--fui-text-3); }
.goods-filter-card :deep(.p-select.p-focus) { border-color: var(--fui-brand); box-shadow: 0 0 0 1px var(--fui-brand); }
.goods-filter-card :deep(.pm-search-box .p-inputtext) { height: 32px; border-color: var(--fui-stroke-1) !important; border-radius: var(--fui-radius-md) !important; background: var(--fui-neutral-bg-1) !important; color: var(--fui-text-1); }
.goods-filter-card :deep(.pm-search-box .p-inputtext:hover) { border-color: var(--fui-text-3) !important; }
.goods-filter-card :deep(.pm-search-box .p-inputtext:focus) { border-color: var(--fui-brand) !important; box-shadow: 0 0 0 1px var(--fui-brand) !important; }

.goods-table-card {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
}
.table-card-header { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 10px 16px; border-bottom: 1px solid var(--fui-stroke-2); background: var(--fui-neutral-bg-2); }
.table-card-header h3 { margin: 0; color: var(--fui-text-1); font-size: 14px; font-weight: 600; }
.table-card-header p { margin: 2px 0 0; color: var(--fui-text-3); font-size: 12px; }
.table-card-header > span { color: var(--fui-text-3); font-family: var(--fui-font-number); font-size: 12px; font-weight: 500; white-space: nowrap; }
.goods-table-wrap { flex: 1; min-height: 0; display: flex; overflow: hidden; }
.goods-table { flex: 1; min-height: 0; }
.goods-table :deep(.p-datatable-table-container) { border-radius: 0; }
.goods-table :deep(.p-datatable-thead > tr > th) { height: 36px; padding: 0 14px; border-width: 0 0 1px; border-color: var(--fui-stroke-2); background: var(--fui-neutral-bg-2); color: var(--fui-text-2); font-size: 12px; font-weight: 600; letter-spacing: 0; }
.goods-table :deep(.p-datatable-tbody > tr) { cursor: pointer; transition: background-color .15s ease; }
.goods-table :deep(.p-datatable-tbody > tr > td) { padding: 8px 14px; border-width: 0 0 1px; border-color: var(--fui-stroke-subtle); background: var(--fui-neutral-bg-1); color: var(--fui-text-2); font-size: 13px; }
.goods-table :deep(.p-datatable-tbody > tr:hover > td) { background: var(--fui-neutral-hover); }
.goods-table :deep(.p-datatable-tbody > tr.p-datatable-row-selected > td) { background: var(--fui-brand-subtle); color: var(--fui-text-1); }
.goods-table :deep(.p-datatable-tbody > tr > td:first-child) { box-shadow: inset 3px 0 0 var(--fui-stroke-1); }
.goods-table :deep(.p-datatable-tbody > tr.row-missing-supplier > td:first-child) { box-shadow: inset 3px 0 0 var(--fui-warning-fg); }
.goods-table :deep(.p-datatable-tbody > tr.row-missing-price > td:first-child) { box-shadow: inset 3px 0 0 var(--fui-danger-fg); }
.goods-table :deep(.price-column), .goods-table :deep(.price-column .p-datatable-column-header-content) { justify-content: flex-end; text-align: right; }

.goods-identity { display: flex; align-items: center; gap: 10px; min-width: 0; }
.goods-icon { width: 32px; height: 32px; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; border: 1px solid var(--fui-brand-border); border-radius: var(--fui-radius-md); background: var(--fui-brand-subtle); color: var(--fui-brand); }
.goods-icon i { font-size: 17px; }
.goods-identity > div { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.goods-identity strong { overflow: hidden; color: var(--text-primary, #272835); font-family: var(--font-ui); font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.goods-identity span:not(.goods-icon) { overflow: hidden; color: var(--text-secondary, #525866); font-family: var(--font-number); font-size: 12px; font-weight: 400; text-overflow: ellipsis; white-space: nowrap; }
.muted { color: var(--text-tertiary, #868C98) !important; }
.unit-pill { display: inline-flex; align-items: center; justify-content: center; min-width: 38px; padding: 2px 7px; border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md); background: var(--fui-neutral-bg-4); color: var(--fui-text-2); font-size: 11px; font-weight: 500; }
.supplier-cell { min-width: 0; display: flex; align-items: center; gap: 6px; color: var(--text-primary, #272835); font-size: 13px; font-weight: 400; }
.supplier-cell i { flex-shrink: 0; color: var(--text-secondary, #525866); font-size: 15px; }
.supplier-cell span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.price-cell { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; }
.price-cell strong { color: var(--fui-text-1); font-family: var(--fui-font-number); font-size: 13px; font-weight: 600; font-variant-numeric: tabular-nums; }
.price-cell span { color: var(--text-secondary, #525866); font-size: 12px; }
.remark-cell { display: block; max-width: 100%; overflow: hidden; color: var(--text-secondary, #525866); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.row-menu-btn { width: 29px; height: 29px; }
.goods-empty { min-height: 220px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 7px; color: var(--text-secondary, #525866); font-size: 12px; }
.goods-empty > i { color: var(--color-ink-faint, #64748B); font-size: 32px; }
.goods-empty strong { color: var(--fui-text-1); font-size: 12px; }
.goods-table-card :deep(.pg-bar) { justify-content: flex-end; min-height: 38px; padding: 6px 12px; border-top-color: var(--fui-stroke-2); background: var(--fui-neutral-bg-2); }
:deep(.pg-btn.active) { border-color: var(--fui-brand); background: var(--fui-brand); color: #FFFFFF; }
:deep(.pg-size:focus) { border-color: var(--fui-brand); box-shadow: 0 0 0 1px var(--fui-brand); }
:deep(.goods-action-menu) { min-width: 145px; }

.goods-workspace :deep(button:focus-visible),
.goods-workspace :deep([role="button"]:focus-visible) { outline: 2px solid var(--fui-brand); outline-offset: 2px; }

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
}
</style>

<style>
/* Goods overlays are teleported and need their own Fluent token scope. */
.fb-goods-form-dialog,
.goods-action-menu {
  --fui-brand: #0F6CBD;
  --fui-brand-hover: #115EA3;
  --fui-brand-pressed: #0C3B5E;
  --fui-brand-subtle: #EBF3FC;
  --fui-brand-border: #B4D6FA;
  --fui-neutral-bg-1: #FFFFFF;
  --fui-neutral-bg-2: #FAFAFA;
  --fui-neutral-bg-3: #F5F5F5;
  --fui-neutral-bg-4: #F0F0F0;
  --fui-neutral-hover: rgba(0, 0, 0, .04);
  --fui-text-1: #242424;
  --fui-text-2: #424242;
  --fui-text-3: #616161;
  --fui-text-disabled: #A6A6A6;
  --fui-stroke-1: #D1D1D1;
  --fui-stroke-2: #E0E0E0;
  --fui-status-danger-bg: #FDF3F4;
  --fui-status-danger-fg: #BC1010;
  --fui-status-danger-stroke: #F8B6BC;
  --fui-radius-sm: 2px;
  --fui-radius-md: 4px;
  --fui-radius-lg: 8px;
  --fui-shadow-card: 0 0 2px rgba(0, 0, 0, .12), 0 1px 2px rgba(0, 0, 0, .14);
  --fui-shadow-dialog: 0 0 8px rgba(0, 0, 0, .12), 0 16px 32px rgba(0, 0, 0, .16);
  --fui-font-base: var(--font-ui, "PingFang SC", "Microsoft YaHei UI", sans-serif);
}

.fb-goods-form-dialog.p-dialog {
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-dialog);
}

.fb-goods-form-dialog .p-dialog-header {
  padding: 16px 20px 12px;
  border-bottom: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-1);
}

.fb-goods-form-dialog .p-dialog-content {
  padding: 16px 20px;
  background: var(--fui-neutral-bg-3);
}

.fb-goods-form-dialog .p-dialog-footer {
  padding: 12px 20px 16px;
  border-top: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-1);
}

.fb-goods-form-dialog .fb-btn {
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font: 600 12px var(--fui-font-base);
  cursor: pointer;
}

.fb-goods-form-dialog .fb-btn:hover {
  border-color: var(--fui-text-3);
  background: var(--fui-neutral-hover);
}

.fb-goods-form-dialog .fb-btn.primary {
  border-color: var(--fui-brand);
  background: var(--fui-brand);
  color: #FFFFFF;
}

.fb-goods-form-dialog .fb-btn.primary:hover {
  border-color: var(--fui-brand-hover);
  background: var(--fui-brand-hover);
}

.goods-action-menu.p-menu {
  padding: 4px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-dialog);
}

.goods-action-menu .p-menu-item-link {
  border-radius: var(--fui-radius-md);
  color: var(--fui-text-2);
}

.goods-action-menu .p-menu-item-link:hover {
  background: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}

.dark .fb-goods-form-dialog,
.dark .goods-action-menu,
[data-theme="dark"] .fb-goods-form-dialog,
[data-theme="dark"] .goods-action-menu {
  --fui-brand: #479EF5;
  --fui-brand-hover: #62ABF5;
  --fui-brand-subtle: #0E2942;
  --fui-brand-border: #1E4976;
  --fui-neutral-bg-1: #242424;
  --fui-neutral-bg-2: #1F1F1F;
  --fui-neutral-bg-3: #141414;
  --fui-neutral-bg-4: #0C0C0C;
  --fui-neutral-hover: rgba(255, 255, 255, .06);
  --fui-text-1: #FFFFFF;
  --fui-text-2: #D6D6D6;
  --fui-text-3: #ADADAD;
  --fui-text-disabled: #5C5C5C;
  --fui-stroke-1: #525252;
  --fui-stroke-2: #3D3D3D;
  --fui-status-danger-bg: #381316;
  --fui-status-danger-fg: #F8727E;
  --fui-status-danger-stroke: #782229;
}

@media (prefers-reduced-motion: reduce) {
  .goods-workspace *,
  .fb-goods-form-dialog *,
  .goods-action-menu * {
    animation-duration: .01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: .01ms !important;
  }
}
</style>
