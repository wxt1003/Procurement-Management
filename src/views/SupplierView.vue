<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import Button from 'primevue/button'
import Select from 'primevue/select'
import Checkbox from 'primevue/checkbox'
import { getSuppliers, getSuppliersPaged, getSupplierTypes, createSupplier, updateSupplier, deleteSupplier } from '../services/supplierService'
import SupplierFormModal from '../components/supplier/SupplierFormModal.vue'
import Pagination from '../components/layout/Pagination.vue'
import KpiCard from '../components/common/KpiCard.vue'
import SearchBox from '../components/common/SearchBox.vue'
import { useAppToast } from '../composables/useAppToast'
import { useConfirmDialog } from '../composables/useConfirmDialog'
import { useCrudModal } from '../composables/useCrudModal'
import { usePagedList } from '../composables/usePagedList'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { downloadExcel as downloadExcelFile, readDelimitedRows } from '../utils/excel'
import { supplierTypeLabel, SUPPLIER_LABEL_TO_TYPE } from '../domain/labels'
import type { Supplier, SupplierFilters, CreateSupplierDto } from '../types'

const allSuppliers = ref<Supplier[]>([])
const exporting = ref(false)
const importing = ref(false)
const selected = ref<Supplier[]>([])
const supplierTypes = ref<string[]>([])

const appToast = useAppToast()
const { confirmDanger } = useConfirmDialog()
const {
  visible: modalVisible,
  editing: editingSupplier,
  openAdd,
  openEdit,
  close: closeModal,
} = useCrudModal<Supplier>()

const {
  rows: suppliers,
  total,
  page,
  pageSize,
  loading,
  filters,
  resultFrom,
  resultTo,
  hasFilters,
  reload: reloadSuppliers,
  applyFilters,
  resetFilters,
  onPageChange,
  onPageSizeChange,
} = usePagedList<Supplier, SupplierFilters>({
  defaultFilters: () => ({ type: '', name: '' }),
  defaultPageSize: 50,
  load: params => getSuppliersPaged(params),
})

const typeOptions = computed(() => [
  { label: '全部类型', value: '' },
  ...supplierTypes.value.map(type => ({ label: supplierTypeLabel(type), value: type })),
])

const manufacturerCount = computed(() => allSuppliers.value.filter(s => ['manufacturer', '生产厂家'].includes(s.type)).length)
const agentCount = computed(() => allSuppliers.value.filter(s => ['agent', '代理商'].includes(s.type)).length)
const completeProfileCount = computed(() => allSuppliers.value.filter(s => s.phone.trim() && s.address.trim()).length)

function isSelected(supplier: Supplier) {
  return selected.value.some(s => s.id === supplier.id)
}

function toggleSelect(supplier: Supplier) {
  const index = selected.value.findIndex(s => s.id === supplier.id)
  if (index >= 0) {
    selected.value.splice(index, 1)
  } else {
    selected.value.push(supplier)
  }
}

const isAllSelected = computed(() => {
  if (!suppliers.value.length) return false
  return suppliers.value.every(s => selected.value.some(sel => sel.id === s.id))
})

function toggleSelectAll() {
  if (isAllSelected.value) {
    const pageIds = new Set(suppliers.value.map(s => s.id))
    selected.value = selected.value.filter(s => !pageIds.has(s.id))
  } else {
    const currentSelectedIds = new Set(selected.value.map(s => s.id))
    for (const s of suppliers.value) {
      if (!currentSelectedIds.has(s.id)) {
        selected.value.push(s)
      }
    }
  }
}

function clearSelection() {
  selected.value = []
}

export interface SupplierTypeTheme {
  accentColor: string
  pillBg: string
  pillColor: string
  pillBorder: string
  darkAccentColor: string
  darkPillBg: string
  darkPillColor: string
  darkPillBorder: string
}

const PRESET_THEMES: Record<string, SupplierTypeTheme> = {
  manufacturer: {
    accentColor: '#0F6CBD',
    pillBg: '#EBF3FC',
    pillColor: '#0F6CBD',
    pillBorder: '#B4D6FA',
    darkAccentColor: '#2886DE',
    darkPillBg: '#162B44',
    darkPillColor: '#70B8FF',
    darkPillBorder: '#20456E',
  },
  agent: {
    accentColor: '#D97706',
    pillBg: '#FFF4CE',
    pillColor: '#8A6600',
    pillBorder: '#FCE183',
    darkAccentColor: '#F59E0B',
    darkPillBg: '#3D2E0A',
    darkPillColor: '#FCD34D',
    darkPillBorder: '#784E07',
  },
  distributor: {
    accentColor: '#107C41',
    pillBg: '#DFF6DD',
    pillColor: '#0E700E',
    pillBorder: '#A8E5A4',
    darkAccentColor: '#22C55E',
    darkPillBg: '#12331D',
    darkPillColor: '#86EFAC',
    darkPillBorder: '#1B542F',
  },
}

const CUSTOM_PALETTES: SupplierTypeTheme[] = [
  // 0: Violet / Purple (紫罗兰)
  {
    accentColor: '#744DA9',
    pillBg: '#F3EDF9',
    pillColor: '#5C2E91',
    pillBorder: '#D6C5EC',
    darkAccentColor: '#A855F7',
    darkPillBg: '#2C1844',
    darkPillColor: '#D8B4FE',
    darkPillBorder: '#582B8A',
  },
  // 1: Teal / Cyan (青蓝)
  {
    accentColor: '#038387',
    pillBg: '#E0F4F5',
    pillColor: '#005B5E',
    pillBorder: '#9DE0E2',
    darkAccentColor: '#14B8A6',
    darkPillBg: '#0B2F31',
    darkPillColor: '#5EEAD4',
    darkPillBorder: '#0E5B5E',
  },
  // 2: Magenta / Rose (品红/玫红)
  {
    accentColor: '#C239B3',
    pillBg: '#FDF0FA',
    pillColor: '#881798',
    pillBorder: '#F6B8EB',
    darkAccentColor: '#EC4899',
    darkPillBg: '#38142A',
    darkPillColor: '#F472B6',
    darkPillBorder: '#6E1F52',
  },
  // 3: Cobalt / Indigo (靛蓝)
  {
    accentColor: '#4F6BED',
    pillBg: '#EFF2FD',
    pillColor: '#2B44B8',
    pillBorder: '#BDCBFA',
    darkAccentColor: '#6366F1',
    darkPillBg: '#191D45',
    darkPillColor: '#A5B4FC',
    darkPillBorder: '#3730A3',
  },
  // 4: Coral / Terracotta (珊瑚橙红)
  {
    accentColor: '#D83B01',
    pillBg: '#FDF2EC',
    pillColor: '#A82A00',
    pillBorder: '#F5C2A5',
    darkAccentColor: '#FB923C',
    darkPillBg: '#3A190C',
    darkPillColor: '#FDBA74',
    darkPillBorder: '#7C2D12',
  },
  // 5: Emerald / Forest (墨绿/松绿)
  {
    accentColor: '#008272',
    pillBg: '#E6F5F3',
    pillColor: '#005A4E',
    pillBorder: '#9FE0D8',
    darkAccentColor: '#2DD4BF',
    darkPillBg: '#0D332D',
    darkPillColor: '#99F6E4',
    darkPillBorder: '#134E48',
  },
]

function getSupplierTheme(type: string): SupplierTypeTheme {
  const norm = (type || '').trim().toLowerCase()
  if (['生产厂家', 'manufacturer'].includes(norm)) return PRESET_THEMES.manufacturer
  if (['代理商', 'agent'].includes(norm)) return PRESET_THEMES.agent
  if (['经销商', 'distributor'].includes(norm)) return PRESET_THEMES.distributor
  if (!norm) return PRESET_THEMES.manufacturer

  let hash = 0
  for (let i = 0; i < norm.length; i++) {
    hash = (hash * 31 + norm.charCodeAt(i)) >>> 0
  }
  return CUSTOM_PALETTES[hash % CUSTOM_PALETTES.length]
}

function typeLabel(type: string) {
  return supplierTypeLabel(type)
}

async function load(silent = false) {
  const [, catalog] = await Promise.all([
    reloadSuppliers({ silent }),
    getSuppliers(),
  ])
  allSuppliers.value = catalog
}

async function loadTypes() {
  supplierTypes.value = await getSupplierTypes()
}

async function onSave(data: CreateSupplierDto) {
  try {
    if (editingSupplier.value) {
      await updateSupplier(editingSupplier.value.id, data)
      appToast.success('已更新', data.name, 2000)
    } else {
      await createSupplier(data)
      appToast.success('已新增', data.name, 2000)
    }
    closeModal()
  } catch (error) {
    console.error('onSave error:', error)
    appToast.error('保存失败', error)
  } finally {
    await load()
  }
}

function remove(supplier: Supplier) {
  const goodsCount = Number(supplier.goodsCount || 0)
  if (goodsCount > 0) {
    appToast.warn('无法删除供应商', `该供应商名下还有 ${goodsCount} 个商品，请先处理关联商品`, 3000)
    return
  }

  confirmDanger({
    message: `确认删除供应商「${supplier.name}」？`,
    onAccept: async () => {
      await deleteSupplier(supplier.id)
      appToast.info('已删除', supplier.name, 2000)
      await load()
    },
  })
}

function downloadExcel(rows: Supplier[]) {
  downloadExcelFile({
    filename: `suppliers-${new Date().toISOString().slice(0, 10)}.xls`,
    headers: ['供应商名称', '类型', '品牌', '地址', '电话', '备注'],
    rows,
    mapRow: row => [row.name, typeLabel(row.type), row.brands.join('、'), row.address, row.phone, row.remark],
  })
}

async function exportExcel() {
  if (exporting.value) return
  exporting.value = true
  try {
    const rows = selected.value.length > 0 ? selected.value : await getSuppliers({ ...filters.value })
    if (rows.length === 0) {
      appToast.warn('没有可导出的供应商数据', undefined, 2000)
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
      const colMap = {
        name: header.findIndex(h => /名称|供[应货]商|name/i.test(h)),
        type: header.findIndex(h => /类型|type/i.test(h)),
        address: header.findIndex(h => /地址|address/i.test(h)),
        phone: header.findIndex(h => /电话|phone|tel/i.test(h)),
        brands: header.findIndex(h => /品牌|brands?/i.test(h)),
        remark: header.findIndex(h => /备注|remark/i.test(h)),
      }
      if (colMap.name < 0) {
        appToast.error('导入失败', new Error('未找到"名称"列，请确认表头包含：名称（或供应商）、类型、地址、电话'))
        return
      }

      let success = 0
      let failed = 0
      for (const cols of rows) {
        const name = cols[colMap.name] || ''
        if (!name) {
          failed++
          continue
        }
        const rawType = colMap.type >= 0 ? (cols[colMap.type] || '') : ''
        const dto: CreateSupplierDto = {
          name,
          type: SUPPLIER_LABEL_TO_TYPE[rawType] ?? (rawType || '生产厂家'),
          address: colMap.address >= 0 ? (cols[colMap.address] || '') : '',
          phone: colMap.phone >= 0 ? (cols[colMap.phone] || '') : '',
          brands: colMap.brands >= 0 ? (cols[colMap.brands] || '').split(/[、,，]/).map(item => item.trim()).filter(Boolean) : [],
          remark: colMap.remark >= 0 ? (cols[colMap.remark] || '') : '',
        }
        try {
          await createSupplier(dto)
          success++
        } catch {
          failed++
        }
      }
      const detail = `成功 ${success} 条${failed > 0 ? `，失败 ${failed} 条` : ''}`
      if (failed > 0) appToast.warn('导入完成', detail, 3000)
      else appToast.success('导入完成', detail, 3000)
      await load()
    } catch (error) {
      appToast.error('导入失败', error)
    } finally {
      importing.value = false
    }
  }
  input.click()
}

onMounted(async () => {
  await Promise.all([load(), loadTypes()])
})

useDataSyncRefresh(['suppliers', 'goods'], async () => {
  await Promise.all([load(true), loadTypes()])
})
</script>

<template>
  <div class="fui-supplier-workspace">
    <!-- ── 1. Top KPI Summary Cards ── -->
    <section class="fui-supplier-kpi-grid" aria-label="供应商指标概览">
      <KpiCard
        title="供应商总数"
        subtitle="(Total Suppliers)"
        :value="allSuppliers.length.toLocaleString()"
        description="当前供应商档案总量"
        icon="users-group"
        tone="primary"
      />
      <KpiCard
        title="生产厂家"
        subtitle="(Manufacturers)"
        :value="manufacturerCount"
        description="直接生产供货渠道"
        icon="building"
        tone="info"
      />
      <KpiCard
        title="代理商"
        subtitle="(Agents)"
        :value="agentCount"
        description="代理与渠道合作方"
        icon="star"
        tone="warning"
      />
      <KpiCard
        title="资料完整"
        subtitle="(Complete Profiles)"
        :value="completeProfileCount"
        description="已填写电话与地址"
        icon="checkmark-circle"
        tone="success"
      />
    </section>

    <!-- ── 2. Unified Toolbar & Actions ── -->
    <div class="fui-toolbar-row">
      <section class="fui-filter-card" aria-label="搜索与筛选">
        <Select
          v-model="filters.type"
          :options="typeOptions"
          option-label="label"
          option-value="value"
          placeholder="全部类型"
          class="fui-type-select"
          @change="applyFilters"
        />
        <SearchBox
          v-model="filters.name"
          placeholder="按供应商名称或品牌搜索..."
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
            <span>新增供应商</span>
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

    <!-- ── 3. Main Supplier Card Grid ── -->
    <section class="fui-supplier-list-card" aria-label="供应商档案列表">
      <header class="fui-supplier-list-header">
        <div class="fui-header-left">
          <h2 class="fui-header-title">供应商档案</h2>
          <p class="fui-header-subtitle">双击卡片可快速编辑信息 · 勾选卡片支持批量导出</p>
        </div>

        <div class="fui-header-right">
          <!-- Select all on current page button -->
          <Button
            severity="secondary"
            text
            size="small"
            class="fui-btn-select-all"
            @click="toggleSelectAll"
          >
            <FluentIcon :name="isAllSelected ? 'checkbox' : 'square'" :size="14" />
            <span>{{ isAllSelected ? '取消本页全选' : '全选本页' }}</span>
          </Button>

          <!-- Selection info badge -->
          <div v-if="selected.length > 0" class="fui-selection-badge">
            <span class="fui-selection-count">已选 {{ selected.length }} 家</span>
            <button type="button" class="fui-selection-clear-btn" @click="clearSelection">清空</button>
          </div>

          <span class="fui-count-display">
            显示 <strong>{{ resultFrom }} - {{ resultTo }}</strong> / {{ total }} 家
          </span>
        </div>
      </header>

      <div class="fui-card-scroll">
        <div v-if="loading" class="fui-empty-state">
          <FluentIcon name="sync" :size="24" class="spin" />
          <span>正在加载供应商数据...</span>
        </div>

        <div v-else-if="suppliers.length === 0" class="fui-empty-state">
          <FluentIcon name="building-shop" :size="32" />
          <strong>暂无匹配的供应商</strong>
          <span>{{ hasFilters ? '请调整筛选条件或重置后重试' : '新增供应商后可在这里集中统一管理' }}</span>
          <Button
            v-if="hasFilters"
            size="small"
            severity="secondary"
            outlined
            class="mt-2"
            @click="resetFilters"
          >
            <FluentIcon name="dismiss" :size="14" />
            <span>重置筛选</span>
          </Button>
          <Button
            v-else
            size="small"
            class="fui-btn-primary mt-2"
            @click="openAdd"
          >
            <FluentIcon name="add" :size="14" />
            <span>新增首个供应商</span>
          </Button>
        </div>

        <div v-else class="fui-supplier-card-grid">
          <article
            v-for="supplier in suppliers"
            :key="supplier.id"
            class="fui-supplier-card"
            :class="{ 'is-selected': isSelected(supplier) }"
            :style="{
              '--supplier-accent-color': getSupplierTheme(supplier.type).accentColor,
              '--supplier-dark-accent-color': getSupplierTheme(supplier.type).darkAccentColor,
            }"
            tabindex="0"
            role="button"
            :aria-label="`供应商 ${supplier.name}`"
            @dblclick="openEdit(supplier)"
          >
            <!-- Left Accent Status Stripe -->
            <div class="fui-card-accent"></div>

            <!-- Card Header Row -->
            <div class="fui-card-top">
              <div class="fui-card-title-wrap">
                <div class="fui-card-title-row">
                  <h3 class="fui-card-name" :title="supplier.name">{{ supplier.name }}</h3>
                </div>
                <div class="fui-card-meta-row">
                  <span class="fui-supplier-id">#SUP-{{ String(supplier.id).padStart(4, '0') }}</span>
                  <span
                    class="fui-type-pill"
                    :style="{
                      '--pill-bg': getSupplierTheme(supplier.type).pillBg,
                      '--pill-color': getSupplierTheme(supplier.type).pillColor,
                      '--pill-border': getSupplierTheme(supplier.type).pillBorder,
                      '--dark-pill-bg': getSupplierTheme(supplier.type).darkPillBg,
                      '--dark-pill-color': getSupplierTheme(supplier.type).darkPillColor,
                      '--dark-pill-border': getSupplierTheme(supplier.type).darkPillBorder,
                    }"
                  >
                    {{ typeLabel(supplier.type) || '未分类' }}
                  </span>
                </div>
              </div>

              <!-- Floating Action Bar -->
              <div class="fui-card-actions" :class="{ 'has-selection': isSelected(supplier) }">
                <Checkbox
                  :model-value="isSelected(supplier)"
                  :binary="true"
                  :input-id="`supplier-${supplier.id}`"
                  @click.stop="toggleSelect(supplier)"
                />
                <Button
                  severity="secondary"
                  text
                  rounded
                  size="small"
                  v-tooltip.top="'编辑档案'"
                  @click.stop="openEdit(supplier)"
                >
                  <FluentIcon name="edit" :size="14" />
                </Button>
                <Button
                  severity="danger"
                  text
                  rounded
                  size="small"
                  v-tooltip.top="'删除档案'"
                  @click.stop="remove(supplier)"
                >
                  <FluentIcon name="delete" :size="14" />
                </Button>
              </div>
            </div>

            <!-- Card Details Grid -->
            <div class="fui-card-details">
              <span :class="{ 'is-muted': !supplier.phone }" :title="supplier.phone">
                <FluentIcon name="phone" :size="12" />
                <span class="fui-detail-text">{{ supplier.phone || '未填写电话' }}</span>
              </span>
              <span :class="{ 'is-muted': !supplier.address }" :title="supplier.address">
                <FluentIcon name="location" :size="12" />
                <span class="fui-detail-text">{{ supplier.address || '未填写地址' }}</span>
              </span>
              <span
                class="fui-brand-summary"
                :class="{ 'is-muted': !supplier.brands.length }"
                :title="supplier.brands.join('、')"
              >
                <FluentIcon name="tag" :size="12" />
                <span class="fui-detail-text">{{ supplier.brands.length ? supplier.brands.join('、') : '未维护品牌' }}</span>
              </span>
              <span
                class="fui-remark-summary"
                :class="{ 'is-muted': !supplier.remark }"
                :title="supplier.remark"
              >
                <FluentIcon name="info" :size="12" />
                <span class="fui-detail-text">{{ supplier.remark || '暂无备注' }}</span>
              </span>
            </div>

            <!-- Goods Count Badge -->
            <div class="fui-card-goods-count" title="关联商品数量">
              <strong class="fui-goods-val">{{ supplier.goodsCount || 0 }}</strong>
              <span class="fui-goods-lbl">个商品</span>
            </div>
          </article>
        </div>
      </div>

      <!-- Pagination Footer -->
      <footer class="fui-pagination-wrap">
        <Pagination
          :total="total"
          :page="page"
          :page-size="pageSize"
          @change="onPageChange"
          @update:page-size="onPageSizeChange"
        />
      </footer>
    </section>
  </div>

  <!-- ── 4. Form Modal ── -->
  <SupplierFormModal
    :visible="modalVisible"
    :editing="editingSupplier"
    :supplier-types="supplierTypes"
    @save="onSave"
    @type-added="loadTypes"
    @close="closeModal"
  />
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════
   Microsoft Fluent 2 — Supplier Workspace View (Clean Style)
   ═══════════════════════════════════════════════════════════════ */

.fui-supplier-workspace {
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

  /* Feather-light clean elevation */
  --fui-shadow-subtle: 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04);
  --fui-shadow-card: 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04);
  --fui-shadow-flyout: 0 2px 6px rgba(0, 0, 0, 0.06), 0 0 1px rgba(0, 0, 0, 0.04);

  --fui-radius-sm: 4px;
  --fui-radius-md: 6px;
  --fui-radius-lg: 8px;
  --fui-radius-circular: 9999px;

  --fui-font-base: var(--font-ui, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  --fui-font-number: var(--font-ui, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif);

  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px 20px 24px;
  overflow: hidden;
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-2);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}

:global(.dark) .fui-supplier-workspace,
:global([data-theme="dark"]) .fui-supplier-workspace {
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
}

/* ── 1. Page Header & Actions ── */
.fui-supplier-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-shrink: 0;
}

.fui-header-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.fui-header-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--fui-text-1);
}

.fui-header-subtitle {
  margin: 0;
  font-size: 12px;
  color: var(--fui-text-3);
}

.fui-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.fui-btn-primary {
  height: 34px;
  padding: 0 14px;
  border-radius: var(--fui-radius-sm);
  background-color: var(--fui-brand) !important;
  border-color: var(--fui-brand) !important;
  color: #FFFFFF !important;
  font-size: 13px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-shadow: none !important;
  transition: all 0.12s ease;
}

.fui-btn-primary:hover {
  background-color: var(--fui-brand-hover) !important;
  border-color: var(--fui-brand-hover) !important;
}

.fui-btn-secondary {
  height: 34px;
  padding: 0 12px;
  border-radius: var(--fui-radius-sm);
  border-color: var(--fui-stroke-1) !important;
  background: var(--fui-neutral-bg-1) !important;
  color: var(--fui-text-1) !important;
  font-size: 13px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-shadow: none !important;
}

.fui-btn-secondary:hover {
  border-color: var(--fui-text-3) !important;
  background: var(--fui-neutral-hover) !important;
}

/* ── 2. KPI Summary Grid ── */
.fui-supplier-kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  flex-shrink: 0;
}

/* ── 3. Toolbar & Filter Row ── */
.fui-toolbar-row {
  display: flex;
  align-items: stretch;
  gap: 12px;
  padding: 0;
  flex-shrink: 0;
}

.fui-filter-card,
.fui-action-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-subtle);
}

.fui-filter-card {
  flex: 1;
  min-width: 0;
}

.fui-action-card {
  flex-shrink: 0;
}

.fui-page-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

:deep(.fui-type-select.p-select) {
  width: 156px;
  height: 32px;
  border: 1px solid var(--fui-stroke-1) !important;
  border-radius: var(--fui-radius-md, 4px) !important;
  background: var(--fui-neutral-bg-1) !important;
  box-shadow: none !important;
  outline: none !important;
  transition: border-color 0.12s ease;
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
}

:deep(.fui-type-select.p-select:hover) {
  border-color: var(--fui-text-3) !important;
}

:deep(.fui-type-select.p-select:focus),
:deep(.fui-type-select.p-select.p-focus),
:deep(.fui-type-select.p-select:focus-visible),
:deep(.fui-type-select.p-select:focus-within) {
  border-color: var(--fui-brand) !important;
  box-shadow: none !important;
  outline: none !important;
}

:deep(.fui-type-select .p-select-label) {
  display: flex;
  align-items: center;
  padding: 0 6px 0 10px;
  font-family: inherit;
  font-size: 12px;
  font-weight: 400 !important;
  color: var(--fui-text-1);
  line-height: 30px;
}

:deep(.fui-type-select .p-select-label.p-placeholder),
:deep(.fui-type-select .p-placeholder) {
  color: var(--fui-text-3) !important;
  font-weight: 400 !important;
}

:deep(.p-select-option),
:global(.p-select-overlay .p-select-option) {
  font-family: var(--fui-font-base) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
}

:deep(.fui-type-select .p-select-dropdown) {
  width: 26px;
  color: var(--fui-text-3);
}

.fui-filter-reset-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 32px;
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

/* ── 4. Main List Card Container ── */
.fui-supplier-list-card {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-subtle);
}

.fui-supplier-list-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-2);
  flex-shrink: 0;
}

.fui-header-left {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.fui-supplier-list-header .fui-header-title {
  margin: 0;
  color: var(--fui-text-1);
  font-size: 13px;
  font-weight: 600;
  line-height: 18px;
}

.fui-supplier-list-header .fui-header-subtitle {
  margin: 0;
  color: var(--fui-text-3);
  font-size: 11px;
  line-height: 14px;
}

.fui-header-right {
  display: flex;
  align-items: center;
  gap: 12px;
}

.fui-btn-select-all {
  font-size: 12px;
  color: var(--fui-text-2);
}

.fui-selection-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 8px;
  border-radius: var(--fui-radius-circular);
  background-color: var(--fui-brand-subtle);
  border: 1px solid var(--fui-brand-border);
  font-size: 12px;
}

.fui-selection-count {
  color: var(--fui-brand);
  font-weight: 600;
}

.fui-selection-clear-btn {
  background: none;
  border: none;
  padding: 0;
  color: var(--fui-text-3);
  font-size: 11px;
  cursor: pointer;
  text-decoration: underline;
}

.fui-selection-clear-btn:hover {
  color: var(--fui-danger-fg);
}

.fui-count-display {
  color: var(--fui-text-3);
  font-size: 12px;
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
}

.fui-count-display strong {
  color: var(--fui-text-1);
  font-weight: 600;
}

/* ── 5. Card Scroll & Grid ── */
.fui-card-scroll {
  flex: 1;
  min-height: 0;
  padding: 12px;
  overflow-y: auto;
}

.fui-supplier-card-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

/* ── 6. Individual Supplier Card ── */
.fui-supplier-card {
  position: relative;
  min-width: 0;
  padding: 14px 76px 12px 16px;
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-subtle);
  cursor: pointer;
  outline: none;
  transition: border-color 0.12s ease, box-shadow 0.12s ease, background-color 0.12s ease, transform 0.12s ease;
}

.fui-supplier-card:hover {
  border-color: var(--supplier-accent-color, var(--fui-brand));
  box-shadow: var(--fui-shadow-flyout);
  transform: translateY(-1px);
}

.fui-supplier-card:focus-visible {
  outline: 2px solid var(--fui-brand);
  outline-offset: 1px;
}

/* Card Selection State */
.fui-supplier-card.is-selected {
  border-color: var(--fui-brand);
  background-color: var(--fui-brand-subtle);
  box-shadow: 0 0 0 1px var(--fui-brand), var(--fui-shadow-subtle);
}

/* Left Accent Stripe */
.fui-card-accent {
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 4px;
  background-color: var(--supplier-accent-color, var(--fui-brand));
  transition: background-color 0.12s ease;
}

/* Card Top */
.fui-card-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.fui-card-title-wrap {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.fui-card-title-row {
  display: flex;
  align-items: center;
  min-width: 0;
}

.fui-card-name {
  margin: 0;
  color: var(--fui-text-1);
  font-size: 14px;
  font-weight: 600;
  line-height: 18px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.fui-card-meta-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.fui-supplier-id {
  font-family: var(--fui-font-number);
  font-size: 11px;
  font-weight: 500;
  color: var(--fui-text-3);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.2px;
}

.fui-type-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 8px;
  border-radius: var(--fui-radius-circular);
  font-size: 11px;
  font-weight: 600;
  line-height: 16px;
  white-space: nowrap;
  background-color: var(--pill-bg, #EBF3FC);
  color: var(--pill-color, #0F6CBD);
  border: 1px solid var(--pill-border, #B4D6FA);
  transition: background-color 0.12s ease, color 0.12s ease, border-color 0.12s ease;
}

/* Floating Action Bar on Card */
.fui-card-actions {
  position: absolute;
  right: 6px;
  top: 6px;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px 4px;
  border-radius: var(--fui-radius-sm);
  background-color: rgba(255, 255, 255, 0.95);
  backdrop-filter: blur(4px);
  border: 1px solid var(--fui-stroke-2);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.08);
  opacity: 0;
  pointer-events: none;
  transform: translateY(-2px);
  transition: opacity 0.12s ease, transform 0.12s ease;
  z-index: 2;
}

.fui-supplier-card:hover .fui-card-actions,
.fui-card-actions.has-selection {
  opacity: 1;
  pointer-events: auto;
  transform: translateY(0);
}

.fui-card-actions :deep(.p-checkbox) {
  margin: 0 3px;
}

.fui-card-actions :deep(.p-button) {
  width: 26px;
  height: 26px;
  padding: 0;
}

/* Card Details */
.fui-card-details {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 6px 10px;
  margin-top: 10px;
}

.fui-card-details span {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 5px;
  overflow: hidden;
  color: var(--fui-text-2);
  font-size: 12px;
  line-height: 16px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.fui-card-details i {
  flex-shrink: 0;
  color: var(--fui-text-3);
  font-size: 13px;
}

.fui-detail-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fui-card-details .fui-brand-summary,
.fui-card-details .fui-remark-summary {
  grid-column: 1 / -1;
}

.fui-card-details .is-muted {
  color: var(--fui-text-3);
}

/* Goods Count Pill */
.fui-card-goods-count {
  position: absolute;
  right: 12px;
  bottom: 10px;
  width: 54px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 1px;
  padding-left: 8px;
  border-left: 1px solid var(--fui-stroke-2);
}

.fui-goods-val {
  font-family: var(--fui-font-number);
  font-size: 18px;
  font-weight: 700;
  line-height: 1.1;
  color: var(--fui-brand);
  font-variant-numeric: tabular-nums;
}

.fui-goods-lbl {
  font-size: 11px;
  font-weight: 500;
  color: var(--fui-text-3);
  white-space: nowrap;
}

/* ── 7. Empty State ── */
.fui-empty-state {
  min-height: 260px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--fui-text-3);
  font-size: 13px;
}

.fui-empty-state > i {
  font-size: 38px;
  color: var(--fui-text-3);
}

.fui-empty-state strong {
  color: var(--fui-text-1);
  font-size: 14px;
}

/* ── 8. Pagination Wrap ── */
.fui-pagination-wrap {
  border-top: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-2);
  padding: 6px 12px;
  display: flex;
  justify-content: flex-end;
}

/* ── 9. Dark Theme Adaptations ── */
:global(.dark) .fui-filter-card,
:global([data-theme="dark"]) .fui-filter-card,
:global(.dark) .fui-action-card,
:global([data-theme="dark"]) .fui-action-card,
:global(.dark) .fui-supplier-list-card,
:global([data-theme="dark"]) .fui-supplier-list-card,
:global(.dark) .fui-supplier-list-header,
:global([data-theme="dark"]) .fui-supplier-list-header,
:global(.dark) .fui-pagination-wrap,
:global([data-theme="dark"]) .fui-pagination-wrap {
  background-color: var(--fui-neutral-bg-2);
  border-color: var(--fui-stroke-2);
}

:global(.dark) .fui-supplier-card,
:global([data-theme="dark"]) .fui-supplier-card {
  background-color: var(--fui-neutral-bg-1);
  border-color: var(--fui-stroke-2);
}

:global(.dark) .fui-supplier-card:hover,
:global([data-theme="dark"]) .fui-supplier-card:hover {
  border-color: var(--fui-stroke-1);
}

:global(.dark) .fui-supplier-card.is-selected,
:global([data-theme="dark"]) .fui-supplier-card.is-selected {
  background-color: var(--fui-brand-subtle);
  border-color: var(--fui-brand);
}

:global(.dark) .fui-card-accent,
:global([data-theme="dark"]) .fui-card-accent {
  background-color: var(--supplier-dark-accent-color, var(--fui-brand));
}

:global(.dark) .fui-type-pill,
:global([data-theme="dark"]) .fui-type-pill {
  background-color: var(--dark-pill-bg, var(--fui-brand-subtle));
  color: var(--dark-pill-color, var(--fui-brand));
  border-color: var(--dark-pill-border, var(--fui-brand-border));
}

:global(.dark) :deep(.fui-type-select.p-select),
:global([data-theme="dark"]) :deep(.fui-type-select.p-select) {
  background-color: var(--fui-neutral-bg-1);
  border-color: var(--fui-stroke-2);
}

:global(.dark) :deep(.fui-type-select .p-select-label),
:global([data-theme="dark"]) :deep(.fui-type-select .p-select-label) {
  color: var(--fui-text-1);
}

:global(.dark) .fui-card-actions,
:global([data-theme="dark"]) .fui-card-actions {
  background-color: rgba(36, 36, 36, 0.95);
  border-color: var(--fui-stroke-1);
}

:global(.dark) .fui-card-goods-count,
:global([data-theme="dark"]) .fui-card-goods-count {
  border-left-color: var(--fui-stroke-2);
}

/* ── 10. Responsive Breakpoints ── */
@media (max-width: 1450px) {
  .fui-supplier-card-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 1050px) {
  .fui-supplier-workspace {
    overflow-y: auto;
  }
  .fui-supplier-kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .fui-supplier-list-card {
    min-height: 520px;
  }
}

@media (max-width: 760px) {
  .fui-supplier-workspace {
    padding: 10px;
  }
  .fui-toolbar-row {
    flex-direction: column;
  }
  .fui-filter-card,
  .fui-action-card,
  .fui-page-actions {
    width: 100%;
    flex-wrap: wrap;
  }
  :deep(.fui-type-select.p-select) {
    width: 100%;
    flex-basis: 100%;
  }
  .fui-supplier-card-grid,
  .fui-supplier-kpi-grid {
    grid-template-columns: 1fr;
  }
}
</style>
