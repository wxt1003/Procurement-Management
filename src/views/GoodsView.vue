<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import DataTable, { type DataTableRowClickEvent } from 'primevue/datatable'
import Column from 'primevue/column'
import Button from 'primevue/button'
import Menu from 'primevue/menu'
import FbSearchSelect from '../components/frappe/FbSearchSelect.vue'
import FbComboboxInput from '../components/frappe/FbComboboxInput.vue'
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

// Translate legacy English supplier type values to Chinese labels
const SUPPLIER_TYPE_LABEL: Record<string, string> = {
  manufacturer: '生产厂家',
  agent: '代理商',
  distributor: '经销商',
}
function supplierTypeLabel(type: string) {
  return SUPPLIER_TYPE_LABEL[type] ?? type
}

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
const supplierOptions = computed(() => {
  return suppliers.value.map(supplier => {
    const subParts = [supplier.type ? supplierTypeLabel(supplier.type) : '', supplier.address].filter(Boolean)
    return {
      label: supplier.name,
      value: supplier.id,
      subtext: subParts.join(' · '),
    }
  })
})
const specOptionsList = computed(() => {
  return Array.from(new Set(goodsSpecs.value.filter(Boolean)))
})

const actionItems = computed(() => [
  {
    label: '编辑商品',
    icon: 'edit',
    command: () => {
      if (actionGoods.value) openEdit(actionGoods.value)
    },
  },
  {
    label: '导出该商品',
    icon: 'arrow-upload',
    command: () => {
      if (!actionGoods.value) return
      downloadExcel([actionGoods.value])
      appToast.success('导出成功', actionGoods.value.code, 2000)
    },
  },
  { separator: true },
  {
    label: '删除商品',
    icon: 'delete',
    command: () => {
      if (actionGoods.value) remove(actionGoods.value)
    },
  },
])

function clearSelection() {
  selected.value = []
}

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
  <main class="fui-goods-workspace" aria-label="商品档案管理工作台">
    <!-- ── 1. Top KPI Summary Grid ── -->
    <section class="fui-goods-kpi-grid" aria-label="商品指标概览">
      <KpiCard
        title="商品总数"
        subtitle="(Total Goods)"
        :value="goodsStats.totalGoods.toLocaleString()"
        description="当前商品档案总量"
        icon="package"
        tone="primary"
      />
      <KpiCard
        title="目录总价值"
        subtitle="(Catalog Value)"
        :value="catalogValueText"
        description="按商品当前单价汇总"
        icon="currency-yen"
        tone="success"
      />
      <KpiCard
        title="关联供应商"
        subtitle="(Suppliers)"
        :value="goodsStats.linkedSupplierCount"
        description="已有商品关联的供应商"
        icon="building-store"
        tone="info"
      />
      <KpiCard
        title="规格与单位"
        subtitle="(Attributes)"
        :value="configuredAttributeCount"
        :description="`${goodsSpecs.length} 个规格 · ${goodsUnits.length} 个单位`"
        icon="ruler-measure"
        tone="warning"
      />
    </section>

    <!-- ── 2. Unified Toolbar & Actions ── -->
    <div class="fui-toolbar-row">
      <section class="fui-filter-card" aria-label="商品筛选">
        <FbSearchSelect
          v-model="filters.supplierId"
          :options="supplierOptions"
          placeholder="全部供应商"
          search-placeholder="搜索供应商名称/地址..."
          :allow-custom="false"
          :clearable="true"
          class="fui-supplier-select"
          @change="applyFilters"
        />
        <FbComboboxInput
          v-model="filters.spec"
          :options="specOptionsList"
          placeholder="全部规格或输入规格..."
          class="fui-spec-combobox"
          @change="applyFilters"
          @enter="applyFilters"
        />
        <SearchBox
          v-model="filters.code"
          placeholder="按商品编号搜索..."
          icon="barcode"
          :debounce="300"
          @search="applyFilters"
        />
        <Button
          v-if="hasFilters"
          size="small"
          severity="secondary"
          text
          class="fui-filter-reset-btn"
          title="重置所有筛选条件"
          @click="resetFilters"
        >
          <FluentIcon name="dismiss" :size="12" />
          <span>重置筛选</span>
        </Button>
      </section>

      <section class="fui-action-card" aria-label="操作指令栏">
        <div class="fui-page-actions">
          <Button
            size="small"
            class="fui-btn-primary"
            @click="openAdd"
          >
            <FluentIcon name="add" :size="14" />
            <span>新增商品</span>
          </Button>
          <Button
            size="small"
            severity="secondary"
            outlined
            :disabled="importing"
            @click="importFile"
          >
            <FluentIcon :name="importing ? 'sync' : 'arrow-download'" :size="14" :class="{ spin: importing }" />
            <span>导入 CSV</span>
          </Button>
          <Button
            size="small"
            severity="secondary"
            outlined
            :disabled="exporting || total === 0"
            @click="exportExcel"
          >
            <FluentIcon :name="exporting ? 'sync' : 'arrow-upload'" :size="14" :class="{ spin: exporting }" />
            <span>{{ selected.length ? `导出已选 (${selected.length})` : '导出 Excel' }}</span>
          </Button>
        </div>
      </section>
    </div>

    <!-- ── 3. Main Goods DataTable Card ── -->
    <section class="fui-goods-table-card" aria-label="商品档案列表">
      <header class="fui-table-header">
        <div class="fui-header-left">
          <h2 class="fui-header-title">商品档案</h2>
          <p class="fui-header-subtitle">双击商品行可快速编辑 · 支持多选批量导出</p>
        </div>

        <div class="fui-header-right">
          <!-- Selection info badge -->
          <div v-if="selected.length > 0" class="fui-selection-badge">
            <span class="fui-selection-count">已选 {{ selected.length }} 件商品</span>
            <button type="button" class="fui-selection-clear-btn" @click="clearSelection">清空</button>
          </div>

          <span class="fui-count-display">
            显示 <strong>{{ resultFrom }} - {{ resultTo }}</strong> / {{ total }} 件
          </span>
        </div>
      </header>

      <div class="fui-table-wrap">
        <DataTable
          v-model:selection="selected"
          :value="goods"
          :loading="loading"
          data-key="id"
          scrollable
          scroll-height="flex"
          :row-hover="true"
          :row-class="rowClass"
          class="fui-goods-table"
          @row-dblclick="onRowDoubleClick"
        >
          <template #empty>
            <div class="fui-empty-state">
              <FluentIcon name="box-dismiss" :size="36" />
              <strong>暂无匹配商品</strong>
              <span>{{ hasFilters ? '请调整筛选条件或重置后重试' : '添加商品后可在这里统一管理' }}</span>
              <Button v-if="hasFilters" size="small" severity="secondary" outlined class="mt-2" @click="resetFilters">
                <FluentIcon name="dismiss" :size="14" />
                <span>重置筛选</span>
              </Button>
              <Button v-else size="small" class="fui-btn-primary mt-2" @click="openAdd">
                <FluentIcon name="add" :size="14" />
                <span>新增首个商品</span>
              </Button>
            </div>
          </template>
          <template #loading>
            <div class="fui-empty-state">
              <FluentIcon name="sync" :size="24" class="spin" />
              <span>正在加载商品数据...</span>
            </div>
          </template>

          <Column selection-mode="multiple" header-style="width:42px;text-align:center" body-style="width:42px;text-align:center" />
          <Column field="code" header="商品编号 / 规格" style="min-width:270px">
            <template #body="{ data }">
              <div class="goods-identity">
                <span class="goods-icon">
                  <FluentIcon name="package" :size="15" />
                </span>
                <div class="goods-identity-text">
                  <strong class="goods-code">{{ data.code }}</strong>
                  <span class="goods-spec" :class="{ 'fui-muted': !data.spec }">
                    {{ data.spec || '未填写规格' }}<template v-if="data.specUnit"> / {{ data.specUnit }}</template>
                  </span>
                </div>
              </div>
            </template>
          </Column>
          <Column field="unit" header="单位" style="width:100px;text-align:center" header-style="text-align:center">
            <template #body="{ data }">
              <span class="fui-unit-pill">{{ data.unit || '未配置' }}</span>
            </template>
          </Column>
          <Column field="brand" header="品牌" style="min-width:140px">
            <template #body="{ data }">
              <span class="goods-brand" :class="{ 'fui-muted': !data.brand }">{{ data.brand || '未填写品牌' }}</span>
            </template>
          </Column>
          <Column field="supplierName" header="供应商" style="min-width:210px">
            <template #body="{ data }">
              <div class="supplier-cell" :class="{ 'fui-muted': !data.supplierName }">
                <FluentIcon name="building-store" :size="14" />
                <span>{{ data.supplierName || '未关联供应商' }}</span>
              </div>
            </template>
          </Column>
          <Column field="price" header="商品单价" style="width:160px" header-class="price-column" body-class="price-column">
            <template #body="{ data }">
              <div class="price-cell">
                <strong class="price-val tnum">¥{{ Number(data.price).toFixed(2) }}</strong>
                <span class="price-unit">/ {{ data.unit || '单位' }}</span>
              </div>
            </template>
          </Column>
          <Column field="remark" header="备注" style="min-width:200px">
            <template #body="{ data }">
              <span class="remark-cell" :class="{ 'fui-muted': !data.remark }" :title="data.remark">{{ data.remark || '暂无备注' }}</span>
            </template>
          </Column>
          <Column header="操作" header-style="width:72px;text-align:center" body-style="width:72px;text-align:center">
            <template #body="{ data }">
              <Button
                severity="secondary"
                text
                rounded
                class="row-menu-btn"
                v-tooltip.top="'操作'"
                @click.stop="openActionMenu($event, data)"
              >
                <FluentIcon name="more-vertical" :size="14" />
              </Button>
            </template>
          </Column>
        </DataTable>
      </div>

      <Pagination
        :total="total"
        :page="page"
        :pageSize="pageSize"
        @change="onPageChange"
        @update:pageSize="onPageSizeChange"
      />
    </section>
  </main>

  <Menu ref="actionMenu" :model="actionItems" popup class="goods-action-menu">
    <template #item="{ item, props }">
      <a v-bind="props.action" class="p-menu-item-link">
        <FluentIcon v-if="item.icon" :name="item.icon" :size="14" class="p-menu-item-icon" />
        <span class="p-menu-item-label">{{ item.label }}</span>
      </a>
    </template>
  </Menu>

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
/* ═══════════════════════════════════════════════════════════════
   Microsoft Fluent 2 Design System — Goods Workspace
   ═══════════════════════════════════════════════════════════════ */

.fui-goods-workspace {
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
  --fui-neutral-hover: rgba(0, 0, 0, .035);
  --fui-neutral-pressed: rgba(0, 0, 0, .06);

  --fui-text-1: #242424;
  --fui-text-2: #424242;
  --fui-text-3: #616161;
  --fui-text-disabled: #A6A6A6;

  --fui-stroke-1: #D1D1D1;
  --fui-stroke-2: #E5E5E5;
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

  /* Clean feather-light elevation */
  --fui-shadow-subtle: 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04);
  --fui-shadow-card: 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04);
  --fui-shadow-flyout: 0 2px 6px rgba(0, 0, 0, 0.06), 0 0 1px rgba(0, 0, 0, 0.04);

  --fui-radius-sm: 2px;
  --fui-radius-md: 4px;
  --fui-radius-lg: 8px;
  --fui-radius-circular: 9999px;

  --fui-font-base: var(--font-ui, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  --fui-font-number: var(--font-ui, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif);

  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 20px;
  overflow: hidden;
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-2);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}

:global(.dark) .fui-goods-workspace,
:global([data-theme="dark"]) .fui-goods-workspace {
  --fui-brand: #479EF5;
  --fui-brand-hover: #62ABF5;
  --fui-brand-pressed: #2886DE;
  --fui-brand-subtle: #0E2942;
  --fui-brand-border: #1E4976;

  --fui-neutral-bg-1: #242424;
  --fui-neutral-bg-2: #1F1F1F;
  --fui-neutral-bg-3: #141414;
  --fui-neutral-bg-4: #0C0C0C;
  --fui-neutral-bg-5: #2E2E2E;
  --fui-neutral-hover: rgba(255, 255, 255, .05);
  --fui-neutral-pressed: rgba(255, 255, 255, .08);

  --fui-text-1: #FFFFFF;
  --fui-text-2: #D6D6D6;
  --fui-text-3: #ADADAD;
  --fui-text-disabled: #5C5C5C;

  --fui-stroke-1: #525252;
  --fui-stroke-2: #383838;
  --fui-stroke-subtle: #292929;

  --fui-shadow-subtle: 0 1px 3px rgba(0, 0, 0, 0.28), 0 0 1px rgba(0, 0, 0, 0.24);
  --fui-shadow-card: 0 1px 3px rgba(0, 0, 0, 0.28), 0 0 1px rgba(0, 0, 0, 0.24);
  --fui-shadow-flyout: 0 2px 6px rgba(0, 0, 0, 0.36), 0 0 1px rgba(0, 0, 0, 0.24);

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

/* ── 1. Top KPI Summary Grid ── */
.fui-goods-kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  flex-shrink: 0;
}

.fui-goods-kpi-grid :deep(.pm-kpi-card) {
  height: 110px;
  min-height: 110px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
  transition: border-color 0.12s ease, box-shadow 0.12s ease;
}

.fui-goods-kpi-grid :deep(.pm-kpi-card:hover) {
  transform: none;
  border-color: var(--fui-stroke-1);
  box-shadow: var(--fui-shadow-flyout);
}

.fui-goods-kpi-grid :deep(.pm-kpi-card.tone-primary) { --kpi-accent: var(--fui-brand); }
.fui-goods-kpi-grid :deep(.pm-kpi-card.tone-info) { --kpi-accent: var(--fui-info-fg); }
.fui-goods-kpi-grid :deep(.pm-kpi-card.tone-success) { --kpi-accent: var(--fui-success-fg); }
.fui-goods-kpi-grid :deep(.pm-kpi-card.tone-warning) { --kpi-accent: var(--fui-warning-fg); }

/* ── 2. Toolbar & Actions ── */
.fui-toolbar-row {
  display: flex;
  align-items: stretch;
  gap: 12px;
  flex-shrink: 0;
}

.fui-filter-card {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
}

.fui-supplier-select {
  width: 220px;
  flex-shrink: 0;
}

.fui-spec-combobox {
  width: 190px;
  flex-shrink: 0;
}

.fui-filter-card :deep(.p-select) {
  height: 34px;
  border-color: var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font-size: 13px;
  font-weight: 400 !important;
  box-shadow: none !important;
  outline: none !important;
}

.fui-filter-card :deep(.p-select .p-select-label) {
  display: flex;
  align-items: center;
  font-family: inherit;
  font-size: 13px !important;
  font-weight: 400 !important;
  color: var(--fui-text-1) !important;
}

.fui-filter-card :deep(.p-select .p-select-label.p-placeholder),
.fui-filter-card :deep(.p-select .p-placeholder) {
  font-weight: 400 !important;
  color: var(--fui-text-3) !important;
}

:deep(.p-select-option),
:global(.p-select-overlay .p-select-option) {
  font-family: var(--fui-font-base) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
}

:deep(.p-select-overlay .p-select-filter-input),
:global(.p-select-overlay .p-select-filter-input) {
  font-family: var(--fui-font-base) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
}

.fui-filter-card :deep(.p-select:hover) {
  border-color: var(--fui-text-3);
}

.fui-filter-card :deep(.p-select.p-focus),
.fui-filter-card :deep(.p-select:focus),
.fui-filter-card :deep(.p-select:focus-visible),
.fui-filter-card :deep(.p-select:focus-within) {
  border-color: var(--fui-brand) !important;
  box-shadow: none !important;
  outline: none !important;
}

.fui-filter-card :deep(.pm-search-box) {
  flex: 1;
  min-width: 180px;
  max-width: 320px;
}

.fui-filter-card :deep(.pm-search-box .p-inputtext) {
  height: 34px;
  border-color: var(--fui-stroke-1) !important;
  border-radius: var(--fui-radius-md) !important;
  background: var(--fui-neutral-bg-1) !important;
  color: var(--fui-text-1);
  font-size: 13px;
  box-shadow: none !important;
  outline: none !important;
}

.fui-filter-card :deep(.pm-search-box .p-inputtext:hover) {
  border-color: var(--fui-text-3) !important;
}

.fui-filter-card :deep(.pm-search-box .p-inputtext:focus),
.fui-filter-card :deep(.pm-search-box .p-inputtext:focus-visible) {
  border-color: var(--fui-brand) !important;
  box-shadow: none !important;
  outline: none !important;
}

.fui-filter-reset-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 34px;
  padding: 0 10px;
  border-radius: var(--fui-radius-md);
  color: var(--fui-text-2);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  margin-left: auto;
  transition: background-color 100ms ease, color 100ms ease;
}

.fui-filter-reset-btn:hover {
  color: var(--fui-brand);
  background: var(--fui-neutral-hover);
}

.fui-action-card {
  display: flex;
  align-items: center;
  padding: 8px 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
  flex-shrink: 0;
}

.fui-page-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.fui-page-actions :deep(.p-button) {
  height: 34px;
  padding: 0 14px;
  border-radius: var(--fui-radius-md);
  font-size: 13px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-shadow: none;
}

.fui-page-actions :deep(.fui-btn-primary.p-button) {
  border-color: var(--fui-brand);
  background: var(--fui-brand);
  color: #FFFFFF;
}

.fui-page-actions :deep(.fui-btn-primary.p-button:hover) {
  border-color: var(--fui-brand-hover);
  background: var(--fui-brand-hover);
}

.fui-page-actions :deep(.p-button.p-button-secondary) {
  border-color: var(--fui-stroke-1);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
}

.fui-page-actions :deep(.p-button.p-button-secondary:hover) {
  border-color: var(--fui-text-3);
  background: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}

/* ── 3. Main Goods Table Card ── */
.fui-goods-table-card {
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

.fui-table-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
}

.fui-header-left {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.fui-header-title {
  margin: 0;
  color: var(--fui-text-1);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.3;
}

.fui-header-subtitle {
  margin: 0;
  color: var(--fui-text-3);
  font-size: 12px;
  line-height: 1.2;
}

.fui-header-right {
  display: flex;
  align-items: center;
  gap: 12px;
}

.fui-selection-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--fui-brand-border);
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-size: 12px;
  font-weight: 600;
}

.fui-selection-clear-btn {
  padding: 0;
  border: none;
  background: none;
  color: var(--fui-brand);
  font-size: 11px;
  text-decoration: underline;
  cursor: pointer;
}

.fui-selection-clear-btn:hover {
  opacity: 0.8;
}

.fui-count-display {
  color: var(--fui-text-3);
  font-family: var(--fui-font-number);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
}

.fui-count-display strong {
  color: var(--fui-text-1);
}

.fui-table-wrap {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}

.fui-goods-table {
  flex: 1;
  min-height: 0;
}

.fui-goods-table :deep(.p-datatable-table-container) {
  border-radius: 0;
}

.fui-goods-table :deep(.p-datatable-thead > tr > th) {
  height: 38px;
  padding: 0 14px;
  border-width: 0 0 1px;
  border-color: var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-2);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0;
}

.fui-goods-table :deep(.p-datatable-tbody > tr) {
  cursor: pointer;
  transition: background-color 0.12s ease;
}

.fui-goods-table :deep(.p-datatable-tbody > tr > td) {
  padding: 8px 14px;
  border-width: 0 0 1px;
  border-color: var(--fui-stroke-subtle);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  font-size: 13px;
}

.fui-goods-table :deep(.p-datatable-tbody > tr:hover > td) {
  background: var(--fui-neutral-hover);
}

.fui-goods-table :deep(.p-datatable-tbody > tr.p-datatable-row-selected > td) {
  background: var(--fui-brand-subtle);
  color: var(--fui-text-1);
}

.fui-goods-table :deep(.p-datatable-tbody > tr > td:first-child) {
  box-shadow: inset 3px 0 0 transparent;
}

.fui-goods-table :deep(.p-datatable-tbody > tr.row-missing-supplier > td:first-child) {
  box-shadow: inset 3px 0 0 var(--fui-warning-fg);
}

.fui-goods-table :deep(.p-datatable-tbody > tr.row-missing-price > td:first-child) {
  box-shadow: inset 3px 0 0 var(--fui-danger-fg);
}

.fui-goods-table :deep(.price-column),
.fui-goods-table :deep(.price-column .p-datatable-column-header-content) {
  justify-content: flex-end;
  text-align: right;
}

/* ── Identity & Cell Elements ── */
.goods-identity {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.goods-icon {
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  border: 1px solid var(--fui-brand-border);
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.goods-identity-text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.goods-code {
  overflow: hidden;
  color: var(--fui-text-1);
  font-family: var(--fui-font-base);
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.goods-spec {
  overflow: hidden;
  color: var(--fui-text-2);
  font-family: var(--fui-font-number);
  font-size: 12px;
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fui-unit-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 38px;
  padding: 2px 8px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-4);
  color: var(--fui-text-2);
  font-size: 11px;
  font-weight: 600;
}

.goods-brand {
  color: var(--fui-text-1);
  font-size: 13px;
  font-weight: 500;
}

.supplier-cell {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--fui-text-1);
  font-size: 13px;
  font-weight: 400;
}

.supplier-cell .fluent-icon,
.supplier-cell i {
  flex-shrink: 0;
  color: var(--fui-text-3);
  font-size: 14px;
}

.supplier-cell span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.price-cell {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 1px;
}

.price-val {
  color: var(--fui-text-1);
  font-family: var(--fui-font-number);
  font-size: 13px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.price-unit {
  color: var(--fui-text-3);
  font-size: 11px;
}

.remark-cell {
  display: block;
  max-width: 100%;
  overflow: hidden;
  color: var(--fui-text-3);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row-menu-btn {
  width: 30px;
  height: 30px;
  color: var(--fui-text-3);
}

.row-menu-btn:hover {
  background: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}

.fui-muted {
  color: var(--fui-text-disabled) !important;
}

.tnum {
  font-variant-numeric: tabular-nums;
}

.fui-empty-state {
  min-height: 220px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--fui-text-3);
  font-size: 13px;
}

.fui-empty-state .fluent-icon {
  color: var(--fui-text-disabled);
}

.fui-empty-state strong {
  color: var(--fui-text-1);
  font-size: 14px;
}

.goods-action-menu {
  min-width: 145px;
}

.goods-workspace :deep(button:focus-visible),
.goods-workspace :deep([role="button"]:focus-visible) {
  outline: 2px solid var(--fui-brand);
  outline-offset: 2px;
}

/* ── Responsive rules ── */
@media (max-width: 1280px) {
  .fui-goods-kpi-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  .fui-toolbar-row {
    flex-wrap: wrap;
  }
  .fui-filter-card {
    width: 100%;
  }
  .fui-action-card {
    width: 100%;
    justify-content: flex-end;
  }
}

@media (max-width: 980px) {
  .fui-goods-workspace {
    overflow-y: auto;
  }
  .fui-goods-kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .fui-filter-card {
    flex-wrap: wrap;
  }
  .fui-goods-table-card {
    min-height: 520px;
  }
}

@media (max-width: 700px) {
  .fui-goods-workspace {
    padding: 10px;
  }
  .fui-goods-kpi-grid {
    grid-template-columns: 1fr;
  }
  .fui-page-actions {
    width: 100%;
    flex-wrap: wrap;
  }
  .fui-supplier-select,
  .fui-spec-combobox,
  .fui-filter-card :deep(.pm-search-box) {
    width: 100%;
    max-width: none;
  }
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
  .fui-goods-workspace *,
  .fb-goods-form-dialog *,
  .goods-action-menu * {
    animation-duration: .01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: .01ms !important;
  }
}
</style>
