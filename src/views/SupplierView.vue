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
import StatusPill from '../components/common/StatusPill.vue'
import { useAppToast } from '../composables/useAppToast'
import { useConfirmDialog } from '../composables/useConfirmDialog'
import { useCrudModal } from '../composables/useCrudModal'
import { usePagedList } from '../composables/usePagedList'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { downloadExcel as downloadExcelFile, readDelimitedRows } from '../utils/excel'
import { supplierTypeClass, supplierTypeLabel, SUPPLIER_LABEL_TO_TYPE } from '../domain/labels'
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

function typeLabel(type: string) {
  return supplierTypeLabel(type)
}

function typeClass(type: string) {
  return supplierTypeClass(type)
}

function typeTone(type: string) {
  const className = typeClass(type)
  if (className === 'manufacturer') return 'info'
  if (className === 'agent') return 'warning'
  if (className === 'distributor') return 'success'
  return 'neutral'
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
  <div class="supplier-workspace">

    <section class="supplier-kpi-grid">
      <KpiCard title="供应商总数" subtitle="(Total Suppliers)" :value="allSuppliers.length.toLocaleString()" description="当前供应商档案总量" icon="ti ti-users-group" tone="primary" />
      <KpiCard title="生产厂家" subtitle="(Manufacturers)" :value="manufacturerCount" description="直接生产供货渠道" icon="ti ti-building-factory-2" tone="info" />
      <KpiCard title="代理商" subtitle="(Agents)" :value="agentCount" description="代理与渠道合作方" icon="ti ti-user-star" tone="warning" />
      <KpiCard title="资料完整" subtitle="(Complete Profiles)" :value="completeProfileCount" description="已填写电话与地址" icon="ti ti-circle-check" tone="success" />
    </section>

    <div class="supplier-toolbar-row">
      <section class="supplier-filter-card">
        <SearchBox v-model="filters.name" placeholder="按供应商名称或品牌搜索..." @search="applyFilters" />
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
                <StatusPill :label="typeLabel(supplier.type)" :tone="typeTone(supplier.type)" />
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
              <span class="supplier-brand-summary" :class="{ muted: !supplier.brands.length }" :title="supplier.brands.join('、')"><i class="ti ti-tags"></i>{{ supplier.brands.length ? supplier.brands.join('、') : '未维护品牌' }}</span>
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
    @close="closeModal"
  />
</template>

<style scoped>
.supplier-workspace {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  overflow: hidden;
  background: var(--color-canvas, #f8f6f0);
  color: var(--color-body, #605d52);
}
.supplier-toolbar-row { display: flex; align-items: stretch; gap: 12px; padding: 0; flex-shrink: 0; }
.page-actions { display: flex; align-items: center; gap: 7px; }
.page-actions :deep(.p-button) { height: 34px; padding: 0 12px; border-radius: var(--radius-md, 6px); font-size: 11.5px; font-weight: 700; }

.supplier-kpi-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; flex-shrink: 0; }
.supplier-filter-card, .page-actions-card { display: flex; align-items: center; gap: 10px; padding: 10px 14px; border: 1px solid var(--color-mute, #d8d3c5); border-radius: var(--radius-lg, 10px); background: #fff; box-shadow: var(--shadow-card, 0 1px 3px rgba(32, 21, 21, .06)); }
.supplier-filter-card { flex: 1; min-width: 0; }
.page-actions-card { flex-shrink: 0; }
.type-filter { width: 180px; }
.supplier-filter-card :deep(.p-select) { height: 34px; border-color: var(--color-mute, #d8d3c5); border-radius: var(--radius-md, 6px); font-size: 11.5px; }
.filter-actions { margin-left: auto; display: flex; align-items: center; gap: 7px; }
.filter-actions :deep(.p-button) { height: 34px; padding: 0 11px; font-size: 11.5px; font-weight: 700; }
.filter-actions :deep(.p-button.p-button-secondary:not(:disabled)) { border: 1px solid var(--color-mute, #d8d3c5); background: var(--color-canvas-soft, #f4efe9); color: var(--color-body, #605d52); }
.filter-actions :deep(.p-button.p-button-secondary:not(:disabled):hover) { border-color: var(--color-primary, #ff4f00); background: var(--color-primary-soft, #fff3ec); color: var(--color-primary, #ff4f00); }
.filter-actions :deep(.p-button:disabled) { opacity: .38; color: var(--color-ink-faint, #b8b4a8); border-color: transparent; background: transparent; cursor: not-allowed; }

.supplier-list-card { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--color-mute, #d8d3c5); border-radius: var(--radius-lg, 10px); background: #fff; box-shadow: var(--shadow-card, 0 1px 3px rgba(32, 21, 21, .06)); }
.supplier-list-header { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 16px; border-bottom: 1px solid var(--color-mute, #d8d3c5); flex-shrink: 0; }
.supplier-list-header h2 { margin: 0; color: var(--color-ink, #201515); font-size: 14px; font-weight: 750; }
.supplier-list-header p { margin: 2px 0 0; color: var(--color-body-mid, #939084); font-size: 12px; }
.supplier-list-header > span { color: var(--color-body-mid, #939084); font-size: 11px; font-weight: 600; }
.supplier-card-scroll { flex: 1; min-height: 0; padding: 14px; overflow: auto; }
.supplier-card-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.supplier-card { position: relative; min-width: 0; padding: 14px 88px 12px 16px; overflow: hidden; border: 1px solid var(--color-mute, #d8d3c5); border-radius: var(--radius-lg, 10px); background: #fff; transition: border-color .16s ease, box-shadow .16s ease, transform .16s ease; }
.supplier-card:hover { transform: translateY(-1px); border-color: var(--color-primary, #ff4f00); box-shadow: var(--shadow-card-hover, 0 4px 12px rgba(32, 21, 21, .08)); }
.supplier-accent { position: absolute; left: 0; top: 0; bottom: 0; width: 4px; background: var(--color-mute, #d8d3c5); }
.supplier-card.type-manufacturer .supplier-accent { background: var(--status-info-solid, #2563eb); }
.supplier-card.type-agent .supplier-accent { background: var(--status-warning-solid, #d97706); }
.supplier-card.type-distributor .supplier-accent { background: var(--status-success-solid, #16a34a); }
.supplier-card-top { display: flex; align-items: flex-start; gap: 9px; min-width: 0; }
.supplier-title { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 5px; }
.supplier-title > div { flex: 1; min-width: 0; }
.supplier-title h3 { margin: 0; overflow: hidden; color: var(--color-ink, #201515); font-family: var(--font-sans); font-size: 13.5px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.supplier-id { display: block; margin-top: 3px; color: var(--color-ink-faint, #b8b4a8); font-size: 10px; font-family: var(--font-mono); font-variant-numeric: tabular-nums; }
.supplier-actions { position: absolute; right: 7px; top: 7px; display: flex; align-items: center; gap: 1px; opacity: 0; pointer-events: none; transform: translateX(10px); transition: opacity .18s ease, transform .2s ease; }
.supplier-card:hover .supplier-actions { opacity: 1; pointer-events: auto; transform: translateX(0); }
.supplier-actions :deep(.p-checkbox) { margin: 0 4px 0 2px; flex-shrink: 0; }
.supplier-actions :deep(.p-button) { width: 28px; height: 28px; }
.supplier-details { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px 10px; margin: 11px 0 0; }
.supplier-details span { min-width: 0; display: flex; align-items: center; gap: 5px; overflow: hidden; color: var(--color-body, #605d52); font-family: var(--font-sans); font-size: 11.5px; font-weight: 550; text-overflow: ellipsis; white-space: nowrap; }
.supplier-details i { flex-shrink: 0; color: var(--color-body-mid, #939084); font-size: 13px; }
.supplier-details span:first-child { grid-column: 1 / -1; }
.supplier-details .supplier-brand-summary { grid-column: 1 / -1; }
.supplier-details .muted { color: var(--color-ink-faint, #b8b4a8); font-weight: 500; }
.supplier-goods-count { position: absolute; right: 13px; bottom: 12px; width: 58px; display: flex; flex-direction: column; align-items: flex-end; gap: 3px; padding-left: 9px; border-left: 1px solid var(--color-mute, #d8d3c5); }
.supplier-goods-count strong { color: var(--color-primary, #ff4f00); font-family: var(--font-mono); font-size: 22px; font-weight: 700; line-height: 1; font-variant-numeric: tabular-nums; }
.supplier-goods-count span { color: var(--color-body-mid, #939084); font-size: 10px; font-weight: 600; white-space: nowrap; }
.supplier-empty { min-height: 230px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 7px; color: var(--color-body-mid, #939084); font-size: 11px; }
.supplier-empty > i { color: var(--color-ink-faint, #b8b4a8); font-size: 34px; }
.supplier-empty strong { color: var(--color-ink, #201515); font-size: 12px; }
.supplier-list-card :deep(.pg-bar) { justify-content: flex-end; min-height: 38px; padding: 6px 12px; border-top-color: var(--color-mute, #d8d3c5); background: var(--color-canvas-soft, #f4efe9); }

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
  .pm-search-box, .type-filter { width: 100%; max-width: none; flex-basis: 100%; }
  .filter-actions { width: 100%; justify-content: flex-end; }
  .supplier-card-grid, .supplier-kpi-grid { grid-template-columns: 1fr; }
}
</style>
