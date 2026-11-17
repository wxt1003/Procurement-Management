<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import Button from 'primevue/button'
import Checkbox from 'primevue/checkbox'
import { getSuppliers, getSuppliersPaged, getSupplierTypes, createSupplier, updateSupplier, deleteSupplier } from '../services/supplierService'
import SupplierFormModal from '../components/supplier/SupplierFormModal.vue'
import Pagination from '../components/layout/Pagination.vue'
import SearchBox from '../components/common/SearchBox.vue'
import FilterBar from '../components/common/FilterBar.vue'
import SegFilter from '../components/common/SegFilter.vue'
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

/* 供应商类型只有几种，用分段按钮（2026-10-16 过滤栏统一） */
function setType(type: string) {
  filters.value.type = type
  applyFilters()
}
const typeOptions = computed(() => [
  { label: '全部', value: '' },
  ...supplierTypes.value.map(type => ({ label: supplierTypeLabel(type), value: type })),
])

/** 按类型统计供应商数量，供「供应商总数」的悬浮明细使用 */
const typeBreakdown = computed(() => {
  const counts = new Map<string, number>()
  for (const s of allSuppliers.value) {
    const label = supplierTypeLabel(s.type) || '未分类'
    counts.set(label, (counts.get(label) || 0) + 1)
  }
  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-CN'))
})

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] as string))
}

const totalTooltip = computed(() => {
  const rows = typeBreakdown.value.length
    ? typeBreakdown.value
        .map(item => `<div class="stat-tt-row"><span class="stat-tt-label">${escapeHtml(item.label)}</span><span class="stat-tt-count">${item.count}</span></div>`)
        .join('')
    : '<div class="stat-tt-empty">暂无供应商数据</div>'
  return {
    value: `<div class="stat-tt-card"><div class="stat-tt-title">各类型供应商数量</div>${rows}</div>`,
    escape: false,
    class: 'stat-detail-tooltip',
    showDelay: 120,
  }
})

function isSelected(supplier: Supplier) {
  return selected.value.some(s => s.id === supplier.id)
}

/**
 * 按复选框报上来的结果**赋值**，不是取反。
 *
 * 之前这里是 toggleSelect + 卡片上 @click 手动翻转，等于这个复选框有两个状态源：
 * 我们的 selected，和 PrimeVue Checkbox 内部的 d_value。点一下两边各翻一次，
 * 而浏览器在 click 监听器返回后会跑一次 microtask checkpoint —— Vue 正好在这里
 * 把新的 modelValue 同步进 d_value；紧接着 change 的激活行为才触发 onChange，
 * 它拿已经更新过的 checked 再取反一次，把 d_value 翻回旧值。
 * 结果就是 selected 对、勾选样式反。改成由 Checkbox 报状态、这里照着设置，
 * 只留一个状态源，也不怕事件重复触发。
 */
function setSelected(supplier: Supplier, on: boolean) {
  const index = selected.value.findIndex(s => s.id === supplier.id)
  if (on && index < 0) selected.value.push(supplier)
  else if (!on && index >= 0) selected.value.splice(index, 1)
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
    accentColor: '#3B7DDD',
    pillBg: '#EDF4FD',
    pillColor: '#1E56A0',
    pillBorder: '#BFD8FA',
    darkAccentColor: '#5B9BF0',
    darkPillBg: '#172942',
    darkPillColor: '#93C1FA',
    darkPillBorder: '#264B7A',
  },
  agent: {
    accentColor: '#DF9A28',
    pillBg: '#FDF6E7',
    pillColor: '#99610B',
    pillBorder: '#F5DA9B',
    darkAccentColor: '#F0B44A',
    darkPillBg: '#38290C',
    darkPillColor: '#F8CE78',
    darkPillBorder: '#6D4B13',
  },
  distributor: {
    accentColor: '#1F9D75',
    pillBg: '#EAF7F2',
    pillColor: '#106E50',
    pillBorder: '#B2E3D2',
    darkAccentColor: '#3CC497',
    darkPillBg: '#0F3227',
    darkPillColor: '#7CE3BF',
    darkPillBorder: '#1B5E47',
  },
}

const CUSTOM_PALETTES: SupplierTypeTheme[] = [
  // 0: 暮紫 / 鸢尾紫
  {
    accentColor: '#7C5CE0',
    pillBg: '#F3F0FD',
    pillColor: '#5739B8',
    pillBorder: '#D6CBFA',
    darkAccentColor: '#9D84EE',
    darkPillBg: '#241B44',
    darkPillColor: '#C2B2F8',
    darkPillBorder: '#48328C',
  },
  // 1: 青黛 / 湖青
  {
    accentColor: '#1696A8',
    pillBg: '#EAF7F9',
    pillColor: '#0E6875',
    pillBorder: '#B3E1E8',
    darkAccentColor: '#39BACB',
    darkPillBg: '#0E2E34',
    darkPillColor: '#7CDCE8',
    darkPillBorder: '#185661',
  },
  // 2: 陶土橘 / 柔珊瑚
  {
    accentColor: '#DF6B43',
    pillBg: '#FDF1EC',
    pillColor: '#A34120',
    pillBorder: '#F6C9B8',
    darkAccentColor: '#EF8965',
    darkPillBg: '#3A1C12',
    darkPillColor: '#F7B39B',
    darkPillBorder: '#78321A',
  },
  // 3: 干枯玫瑰 / 莓果粉
  {
    accentColor: '#CF567F',
    pillBg: '#FDF0F4',
    pillColor: '#982F54',
    pillBorder: '#F2C3D3',
    darkAccentColor: '#E6799E',
    darkPillBg: '#381623',
    darkPillColor: '#F4A9C2',
    darkPillBorder: '#6E2842',
  },
  // 4: 靛青 / 霁蓝
  {
    accentColor: '#5468D9',
    pillBg: '#EEF0FC',
    pillColor: '#3749AA',
    pillBorder: '#C5CDFA',
    darkAccentColor: '#7B8CEB',
    darkPillBg: '#1B2145',
    darkPillColor: '#ABB6F7',
    darkPillBorder: '#344187',
  },
  // 5: 橄榄青 / 苔绿
  {
    accentColor: '#6FA03D',
    pillBg: '#F1F7EA',
    pillColor: '#476C21',
    pillBorder: '#CBE0B3',
    darkAccentColor: '#8EC059',
    darkPillBg: '#1E2D11',
    darkPillColor: '#B5DB8D',
    darkPillBorder: '#3D5C20',
  },
]

function presetTheme(norm: string): SupplierTypeTheme | undefined {
  if (['生产厂家', 'manufacturer'].includes(norm)) return PRESET_THEMES.manufacturer
  if (['代理商', 'agent'].includes(norm)) return PRESET_THEMES.agent
  if (['经销商', 'distributor'].includes(norm)) return PRESET_THEMES.distributor
  if (!norm) return PRESET_THEMES.manufacturer
  return undefined
}

/**
 * 自定义类型按类型列表的顺序依次分配配色，前 6 个各不相同（超过 6 个才循环）。
 * 以前按名字哈希挑，「四川厂家」「本地批发商」撞到了同一套（2026-10-25）
 */
const customThemeIndex = computed(() => {
  const index = new Map<string, number>()
  for (const type of supplierTypes.value) {
    const norm = type.trim().toLowerCase()
    if (presetTheme(norm) || index.has(norm)) continue
    index.set(norm, index.size)
  }
  return index
})

function getSupplierTheme(type: string): SupplierTypeTheme {
  const norm = (type || '').trim().toLowerCase()
  const preset = presetTheme(norm)
  if (preset) return preset
  const ordered = customThemeIndex.value.get(norm)
  if (ordered !== undefined) return CUSTOM_PALETTES[ordered % CUSTOM_PALETTES.length]

  // 类型列表里还没有（刚加的、列表没刷新）：按名字哈希兜底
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
  const cleanName = data.name.trim()
  const isDuplicate = allSuppliers.value.some(s => {
    if (editingSupplier.value && s.id === editingSupplier.value.id) return false
    return s.name.trim().toLowerCase() === cleanName.toLowerCase()
  })
  if (isDuplicate) {
    appToast.warn('供应商已存在', `已存在名为「${cleanName}」的供应商，不允许重复添加`, 3000)
    return
  }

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
    headers: ['供应商名称', '类型', '联系人', '品牌', '地址', '电话', '备注'],
    rows,
    mapRow: row => [row.name, typeLabel(row.type), row.contact, row.brands.join('、'), row.address, row.phone, row.remark],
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
        contact: header.findIndex(h => /联系人|contact/i.test(h)),
        address: header.findIndex(h => /地址|address/i.test(h)),
        phone: header.findIndex(h => /电话|phone|tel/i.test(h)),
        brands: header.findIndex(h => /品牌|brands?/i.test(h)),
        remark: header.findIndex(h => /备注|remark/i.test(h)),
      }
      if (colMap.name < 0) {
        appToast.error('导入失败', new Error('未找到"名称"列，请确认表头包含：名称（或供应商）、类型、联系人、地址、电话'))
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
          contact: colMap.contact >= 0 ? (cols[colMap.contact] || '') : '',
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
    <!-- ── 1. 顶部标题与极简统计条 ── -->
    <header class="page-bar" role="region" aria-label="供应商指标概览">
      <div class="page-heading">
        <h1>供应商管理</h1>
        <p class="heading-desc">统一维护供应商档案、品牌代理与联系方式</p>
      </div>

      <div class="stat-chips">
        <div class="stat-chip is-hoverable" v-tooltip.bottom="totalTooltip">
          <span class="stat-label">供应商总数</span>
          <span class="stat-value tnum">{{ allSuppliers.length }}</span>
          <span class="stat-label">家</span>
        </div>
      </div>
      <!-- 新增 / 导入 / 导出：2026-10-16 从过滤栏右边挪到页头，过滤栏只放筛选和搜索 -->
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
    </header>

    <!-- ── 2. 过滤栏 ── -->
    <FilterBar aria-label="搜索与筛选" :clearable="hasFilters" @clear="resetFilters">
      <SegFilter :model-value="filters.type" :options="typeOptions" label="供应商类型" @update:model-value="value => setType(String(value ?? ''))" />
      <template #search>
        <SearchBox
          v-model="filters.name"
          placeholder="按供应商名称、联系人或品牌搜索..."
          :debounce="300"
          @search="applyFilters"
        />
      </template>
    </FilterBar>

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
            <FluentIcon :name="isAllSelected ? 'checkbox-checked' : 'square'" :size="14" />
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

              <!--
                Floating Action Bar
                卡片是 @dblclick="openEdit"，而各控件上的 @click.stop 拦不住 dblclick——
                dblclick 是独立的一个事件，照样会冒泡上去。在操作条这层统一挡掉：
                复选框连点两下（勾上又取消）、删除按钮手抖点两下，都不该顺手弹出编辑框。
              -->
              <div
                class="fui-card-actions"
                :class="{ 'has-selection': isSelected(supplier) }"
                @dblclick.stop
              >
                <Checkbox
                  :model-value="isSelected(supplier)"
                  :binary="true"
                  :input-id="`supplier-${supplier.id}`"
                  :aria-label="`选择 ${supplier.name}`"
                  @update:model-value="(on: boolean) => setSelected(supplier, on)"
                  @click.stop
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
              <span :class="{ 'is-muted': !supplier.contact }" :title="supplier.contact">
                <FluentIcon name="person" :size="12" />
                <span class="fui-detail-text">{{ supplier.contact || '未填联系人' }}</span>
              </span>
              <span :class="{ 'is-muted': !supplier.phone }" :title="supplier.phone">
                <FluentIcon name="phone" :size="12" />
                <span class="fui-detail-text">{{ supplier.phone || '未填写电话' }}</span>
              </span>
              <span
                class="fui-address-summary"
                :class="{ 'is-muted': !supplier.address }"
                :title="supplier.address"
              >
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
    :existing-suppliers="allSuppliers"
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




  /* Feather-light clean elevation */



  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 0 20px 24px;
  overflow: hidden;
  background-color: var(--fui-page-bg);
  color: var(--fui-text-2);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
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
  font-size: var(--fui-fs-xl);
  font-weight: 600;
  color: var(--fui-text-1);
}

.fui-header-subtitle {
  margin: 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.fui-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* ── PrimeVue 组件观感 = 全局 Aura token（src/primevue.ts）；此处仅保留布局/宽度 ── */

/* ── 2. 顶部标题与极简统计条 (对齐 CustomerView 的 .page-bar / .stat-chips) ── */
/* 通栏：抵消 workspace 的左右内边距，横贯整个右侧内容区，不做成卡片 */
.page-bar {
  min-height: 52px;
  margin: 0 -20px;
  padding: 0 20px;
  background-color: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex: 0 0 auto;
}

.page-heading {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  min-width: 0;
}

.page-heading h1 {
  margin: 0;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
  line-height: 1.25;
  letter-spacing: -0.2px;
  white-space: nowrap;
}

.heading-desc {
  margin: 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  line-height: 1.2;
  white-space: nowrap;
}

.stat-chips {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: 16px;
  padding-left: 20px;
  margin-left: 4px;
  border-left: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
  overflow: hidden;
  min-width: 0;
}

.stat-chip {
  display: flex;
  align-items: baseline;
  gap: 4px;
  white-space: nowrap;
}

/* 可悬浮查看明细的统计项 */
.stat-chip.is-hoverable {
  cursor: default;
  border-bottom: 1px dashed var(--fui-stroke-1);
  padding-bottom: 2px;
}

.stat-chip.is-hoverable:hover .stat-value,
.stat-chip.is-hoverable:hover .stat-label {
  color: var(--fui-brand);
}

.stat-label {
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-3);
  white-space: nowrap;
}

.stat-value {
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1);
  white-space: nowrap;
}

.stat-divider {
  width: 1px;
  height: 14px;
  background-color: var(--fui-stroke-1);
  flex-shrink: 0;
}

.tnum {
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
}

/* ── 3. 页头右侧的新增 / 导入 / 导出（过滤栏在 FilterBar 组件里） ── */
.fui-action-card {
  display: flex;
  align-items: center;
  flex-shrink: 0;
}

.fui-page-actions {
  display: flex;
  align-items: center;
  gap: 8px;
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
  background-color: var(--fui-card-head-bg);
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
  font-size: var(--fui-fs-base);
  font-weight: 600;
  line-height: 18px;
}

.fui-supplier-list-header .fui-header-subtitle {
  margin: 0;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  line-height: 14px;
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
  padding: 2px 8px;
  border-radius: var(--fui-radius-circular);
  background-color: var(--fui-brand-subtle);
  border: 1px solid var(--fui-brand-border);
  font-size: var(--fui-fs-sm);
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
  font-size: var(--fui-fs-xs);
  cursor: pointer;
  text-decoration: underline;
}

.fui-selection-clear-btn:hover {
  color: var(--fui-danger-fg);
}

.fui-count-display {
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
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
  /* 右侧留给悬浮操作条（勾选框 + 两个按钮），属于布局尺寸，不走间距档位 */
  --card-actions-w: 76px;
  padding: 12px var(--card-actions-w) 12px 16px;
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
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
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
  font-size: var(--fui-fs-md);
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
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  color: var(--fui-text-3);
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.2px;
}

.fui-type-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: var(--fui-radius-circular);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  line-height: 16px;
  white-space: nowrap;
  background-color: var(--pill-bg, #EDF4FD);
  color: var(--pill-color, #1E56A0);
  border: 1px solid var(--pill-border, #BFD8FA);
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
  background-color: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  box-shadow: var(--fui-shadow-flyout);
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
  transform: none;
}

.fui-card-actions :deep(.p-checkbox) {
  margin: 0 4px;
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
  gap: 6px;
  overflow: hidden;
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
  line-height: 16px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.fui-card-details i {
  flex-shrink: 0;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-base);
}

.fui-detail-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fui-card-details .fui-address-summary,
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
  gap: 2px;
  padding-left: 8px;
  border-left: 1px solid var(--fui-stroke-2);
}

.fui-goods-val {
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-xl);
  font-weight: 600;
  line-height: 1.1;
  color: var(--fui-brand);
  font-variant-numeric: tabular-nums;
}

.fui-goods-lbl {
  font-size: var(--fui-fs-xs);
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
  font-size: var(--fui-fs-base);
}

.fui-empty-state > i {
  font-size: var(--fui-icon-xl);
  color: var(--fui-text-3);
}

.fui-empty-state strong {
  color: var(--fui-text-1);
  font-size: var(--fui-fs-md);
}

/* ── 8. Pagination Wrap ── */
.fui-pagination-wrap {
  border-top: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-table-footer-bg);
  padding: 6px 12px;
  display: flex;
  justify-content: flex-end;
}

/* ── 9. Dark Theme Adaptations ── */
/* 工具栏已经没有底色和描边，不再列在这里 */
.dark .page-bar,
.dark .fui-supplier-list-card {
  background-color: var(--fui-neutral-bg-2);
  border-color: var(--fui-stroke-2);
}
.dark .fui-supplier-list-header,
.dark .fui-pagination-wrap {
  border-color: var(--fui-stroke-2);
}

.dark .fui-supplier-card {
  background-color: var(--fui-neutral-bg-1);
  border-color: var(--fui-stroke-2);
}

.dark .fui-supplier-card:hover {
  border-color: var(--fui-stroke-1);
}

.dark .fui-supplier-card.is-selected {
  background-color: var(--fui-brand-subtle);
  border-color: var(--fui-brand);
}

.dark .fui-card-accent {
  background-color: var(--supplier-dark-accent-color, var(--fui-brand));
}

.dark .fui-type-pill {
  background-color: var(--dark-pill-bg, var(--fui-brand-subtle));
  color: var(--dark-pill-color, var(--fui-brand));
  border-color: var(--dark-pill-border, var(--fui-brand-border));
}

.dark .fui-card-actions {
  border-color: var(--fui-stroke-1);
}

.dark .fui-card-goods-count {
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
  .stat-chips {
    display: none;
  }
  .fui-supplier-list-card {
    min-height: 520px;
  }
}

@media (max-width: 760px) {
  .fui-supplier-workspace {
    padding: 0 10px 10px;
  }
  .page-bar {
    margin: 0 -10px;
    padding: 0 10px;
  }
  .fui-page-actions {
    flex-wrap: wrap;
  }
  .fui-supplier-card-grid {
    grid-template-columns: 1fr;
  }
}
</style>

