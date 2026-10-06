<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import DataTable, { type DataTableRowClickEvent } from 'primevue/datatable'
import Column from 'primevue/column'
import Button from 'primevue/button'
import Menu from 'primevue/menu'
import FbSearchSelect from '../components/frappe/FbSearchSelect.vue'
import FbComboboxInput from '../components/frappe/FbComboboxInput.vue'
import { getGoods, getGoodsPaged, getGoodsStats, getGoodsUnits, getGoodsSpecs, getSpecProfiles, createGoods, updateGoods, deleteGoods } from '../services/goodsService'
import { formatSpecConversion, resolveSpecProfile } from '../domain/specProfile'
import { getSuppliers } from '../services/supplierService'
import { getPriceTiers, setGoodsPrices } from '../services/pricingService'
import { errMsg } from '../utils/errors'
import GoodsFormModal from '../components/goods/GoodsFormModal.vue'
import Pagination from '../components/layout/Pagination.vue'
import SearchBox from '../components/common/SearchBox.vue'
import { useAppToast } from '../composables/useAppToast'
import { useConfirmDialog } from '../composables/useConfirmDialog'
import { useCrudModal } from '../composables/useCrudModal'
import { usePagedList } from '../composables/usePagedList'
import { useDataSyncRefresh } from '../composables/useDataSyncRefresh'
import { downloadExcel as downloadExcelFile, readDelimitedRows } from '../utils/excel'
import type { Goods, Supplier, GoodsFilters, GoodsStats, CreateGoodsDto, SpecProfile } from '../types'
import type { IconName, IconMenuItem } from '../components/common/icons'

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
const specProfiles = ref<SpecProfile[]>([])

/**
 * 列表里每一行用的换算。跟随默认和显式绑定要能一眼分开（备忘录 5.2）。
 * 解析不到就没有这一行——规格资料要几周才补得齐，这期间不该让列表挂满「无换算」。
 *
 * 按 (spec, specId) 预先算好：模板里每行会取好几次，一行一次解析就够了。
 */
const conversionByGoods = computed(() => {
  const cache = new Map<string, { text: string; isDefault: boolean } | null>()
  for (const row of goods.value) {
    const key = conversionKey(row)
    if (cache.has(key)) continue
    // 单位一起参与解析：同一尺寸下按片卖和按平方卖的编号不共用一条规则
    const resolved = resolveSpecProfile(specProfiles.value, row.spec, row.specId, row.unit)
    const text = resolved ? formatSpecConversion(resolved.profile) : ''
    cache.set(key, text ? { text, isDefault: resolved!.source === 'default' } : null)
  }
  return cache
})

function conversionKey(row: Pick<Goods, 'spec' | 'specId' | 'unit'>) {
  return `${row.spec}|${row.unit}|${row.specId ?? 0}`
}

function goodsConversion(row: Goods) {
  return conversionByGoods.value.get(conversionKey(row)) ?? null
}
const exporting = ref(false)
const importing = ref(false)
const selected = ref<Goods[]>([])
const actionMenu = ref()
const actionGoods = ref<Goods | null>(null)
const goodsFormModal = ref<InstanceType<typeof GoodsFormModal> | null>(null)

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

/** 「规格与单位」悬浮明细：拆分展示规格数与单位数 */
const attributeTooltip = computed(() => {
  const rows = [
    { label: '规格', count: goodsSpecs.value.length },
    { label: '单位', count: goodsUnits.value.length },
  ]
    .map(item => `<div class="stat-tt-row"><span class="stat-tt-label">${item.label}</span><span class="stat-tt-count">${item.count}</span></div>`)
    .join('')
  return {
    value: `<div class="stat-tt-card"><div class="stat-tt-title">已配置的商品属性</div>${rows}</div>`,
    escape: false,
    class: 'stat-detail-tooltip',
    showDelay: 120,
  }
})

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

const actionItems = computed<IconMenuItem[]>(() => [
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

async function loadSpecProfiles() {
  specProfiles.value = await getSpecProfiles()
}

async function handleSave(
  data: CreateGoodsDto,
  options: { closeAfterSave: boolean } = { closeAfterSave: true },
  salePrices: Array<{ tier: string; price: number | string }> = [],
) {
  try {
    if (editingGoods.value) {
      await updateGoods(editingGoods.value.id, data)
      await saveSalePrices(editingGoods.value.id, salePrices)
      appToast.success('已更新', data.code, 2000)
    } else {
      const created = await createGoods(data)
      // 售价要等商品有了 id 才能写。失败不回滚商品本身——
      // 档案已经建好了，价没存上补填一次就行，回滚反而更难解释
      await saveSalePrices(created.id, salePrices)
      appToast.success('已新增', data.code, 2000)
    }
    if (options.closeAfterSave) {
      closeModal()
    } else {
      // 新增并继续：不关弹窗，只清编号，保留其余录入内容
      goodsFormModal.value?.resetCodeForContinue()
    }
  } catch (error) {
    appToast.error('保存失败', error)
  } finally {
    await Promise.all([load(), refreshStats(), loadUnits(), loadSpecs(), loadSpecProfiles()])
  }
}

/**
 * 没配任何档位时整段跳过，免得给没用到价位功能的库打无谓的请求。
 *
 * `quiet` 给批量导入用：一次几百行，每行失败都弹一次 toast 会把屏幕刷满，
 * 由调用方汇总成一句。
 */
async function saveSalePrices(
  goodsId: number,
  prices: Array<{ tier: string; price: number | string }>,
  quiet = false,
) {
  if (!goodsId || prices.length === 0) return
  try {
    await setGoodsPrices(goodsId, prices)
  } catch (error) {
    if (!quiet) appToast.warn('售价未保存', errMsg(error), 4000)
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

      /* 各价位售价列。按档位的显示名或标识去认表头（「经销价」或「C」都行），
         认不到就是这次不导这一档——不是把它清成 0。 */
      const tiers = await getPriceTiers()
      const tierCols = tiers
        .map(tier => ({
          tier: tier.code,
          index: header.findIndex(
            h => h.trim() === tier.label || h.trim().toUpperCase() === tier.code,
          ),
        }))
        .filter(item => item.index >= 0)

      let success = 0
      let failed = 0
      // 导入是第二个规格产生入口，而且过程里没有任何提示。至少把「多少条没匹配到换算」报出来，
      // 否则一次导进几百条无规格的编号，没人会发现。
      let noProfile = 0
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
          const created = await createGoods(dto)
          if (tierCols.length > 0) {
            await saveSalePrices(
              created.id,
              tierCols.map(item => ({ tier: item.tier, price: cols[item.index] ?? '' })),
              true,
            )
          }
          success++
          if (!resolveSpecProfile(specProfiles.value, dto.spec, 0, dto.unit)) noProfile++
        } catch {
          failed++
        }
      }
      const detail = [
        `成功 ${success} 条`,
        failed > 0 ? `失败 ${failed} 条` : '',
        noProfile > 0 ? `${noProfile} 条未匹配到规格换算` : '',
        tierCols.length > 0 ? `含 ${tierCols.length} 个价位售价` : '',
      ].filter(Boolean).join('，')
      if (failed > 0 || noProfile > 0) appToast.warn('导入完成', detail, 4500)
      else appToast.success('导入完成', detail, 3000)
      await Promise.all([load(), refreshStats(), loadSpecs(), loadSpecProfiles()])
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
    loadSpecProfiles(),
    refreshStats(),
  ])
})

useDataSyncRefresh(['goods', 'suppliers'], async () => {
  await Promise.all([load(true), loadSuppliers(), loadUnits(), loadSpecs(), loadSpecProfiles(), refreshStats()])
})
</script>

<template>
  <main class="fui-goods-workspace" aria-label="商品档案管理工作台">
    <!-- ── 1. 顶部标题与极简统计条 ── -->
    <header class="page-bar" role="region" aria-label="商品指标概览">
      <div class="page-heading">
        <h1>商品管理</h1>
        <p class="heading-desc">统一维护商品档案、规格单位与供应商关联</p>
      </div>

      <div class="stat-chips">
        <div class="stat-chip" title="档案库中商品总数">
          <span class="stat-label">商品总数</span>
          <span class="stat-value tnum">{{ goodsStats.totalGoods }}</span>
          <span class="stat-label">件</span>
        </div>

        <div class="stat-divider"></div>

        <div class="stat-chip is-hoverable" v-tooltip.bottom="attributeTooltip">
          <span class="stat-label">规格与单位</span>
          <span class="stat-value tnum">{{ configuredAttributeCount }}</span>
          <span class="stat-label">项</span>
        </div>
      </div>
    </header>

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
        <button
          v-if="hasFilters"
          type="button"
          class="clear-filter-btn"
          title="重置所有筛选条件"
          @click="resetFilters"
        >
          <FluentIcon name="filter-dismiss" :size="13" />
          <span>重置筛选</span>
        </button>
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
          <Column field="code" header="商品编号 / 规格" style="min-width:330px">
            <template #body="{ data }">
              <div class="goods-identity">
                <span class="goods-icon">
                  <FluentIcon name="box" :size="15" />
                </span>
                <div class="goods-identity-text">
                  <strong class="goods-code">{{ data.code }}</strong>
                  <!--
                    换算规则接在规格**后面**（同一行），不另起一行：换算是这个规格的参数，
                    跟着规格看最省眼力；同一行也意味着配了换算的行不会比没配的高，整列行高一致。
                    这一行整体 nowrap，装不下先截换算不截规格。
                  -->
                  <span class="goods-spec-line">
                    <span class="goods-spec" :class="{ 'fui-muted': !data.spec }">
                      {{ data.spec || '未填写规格' }}<template v-if="data.specUnit"> / {{ data.specUnit }}</template>
                    </span>
                    <span
                      v-if="goodsConversion(data)"
                      class="goods-conversion"
                      :class="{ 'is-bound': !goodsConversion(data)!.isDefault }"
                      :title="goodsConversion(data)!.isDefault
                        ? `跟随该尺寸的默认规格：${goodsConversion(data)!.text}`
                        : `这个编号单独指定了规格：${goodsConversion(data)!.text}`"
                    >
                      <span v-if="!goodsConversion(data)!.isDefault" class="goods-conversion-tag">指定</span>
                      {{ goodsConversion(data)!.text }}
                    </span>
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
                <FluentIcon name="building-shop" :size="14" />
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
        <FluentIcon v-if="item.icon" :name="(item.icon as IconName)" :size="14" class="p-menu-item-icon" />
        <span class="p-menu-item-label">{{ item.label }}</span>
      </a>
    </template>
  </Menu>

  <GoodsFormModal
    ref="goodsFormModal"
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








  /* Clean feather-light elevation */



  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 0 20px 16px;
  overflow: hidden;
  background: var(--bg-app, #F8F8F8);
  color: var(--fui-text-2);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}


/* ── 1. 顶部标题与极简统计条 (对齐 CustomerView 的 .page-bar / .stat-chips) ── */
/* 通栏：抵消 workspace 的左右内边距，横贯整个右侧内容区，不做成卡片 */
.page-bar {
  min-height: 52px;
  margin: 0 -20px;
  padding: 0 20px;
  background: var(--fui-neutral-bg-1);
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
  padding-bottom: 1px;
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
  font-weight: 700;
  color: var(--fui-text-1);
  white-space: nowrap;
}

.stat-divider {
  width: 1px;
  height: 14px;
  background: var(--fui-stroke-1);
  flex-shrink: 0;
}

/* ── 2. Toolbar & Actions ── */
/*
 * 工具栏**不做成卡片**（2026-09-08 全局统一）：控件直接落在画布上，
 * 页面里只留表格这一个「面」。原来筛选卡片和表格卡片同样是白底+描边+阴影，
 * 两个同级容器抢视觉权重，是典型的后台模板观感。
 * 控件左边缘跟下面表格卡片对齐，所以这里不留左右内边距。
 */
.fui-toolbar-row {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
}

.fui-filter-card {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
}

.fui-supplier-select {
  width: 220px;
  flex-shrink: 0;
}

.fui-spec-combobox {
  width: 190px;
  flex-shrink: 0;
}

.fui-filter-card :deep(.pm-search-box) {
  flex: 1;
  min-width: 180px;
  max-width: 320px;
}

/* 与 CustomerView 的「清除筛选」同一种无边框品牌色文字按钮，hover 才上底色。
   紧跟在最后一个筛选控件后面，不靠 margin-left:auto 推到工具栏尾部 */
.clear-filter-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  border: none;
  background: transparent;
  padding: 4px 8px;
  border-radius: var(--fui-radius-md);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  color: var(--fui-brand);
  cursor: pointer;
  white-space: nowrap;
  max-width: 320px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.clear-filter-btn:hover {
  background-color: var(--fui-brand-subtle);
}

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
  font-size: var(--fui-fs-md);
  font-weight: 600;
  line-height: 1.3;
}

.fui-header-subtitle {
  margin: 0;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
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
  font-size: var(--fui-fs-sm);
  font-weight: 600;
}

.fui-selection-clear-btn {
  padding: 0;
  border: none;
  background: none;
  color: var(--fui-brand);
  font-size: var(--fui-fs-xs);
  text-decoration: underline;
  cursor: pointer;
}

.fui-selection-clear-btn:hover {
  opacity: 0.8;
}

.fui-count-display {
  color: var(--fui-text-3);
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-sm);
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

.fui-goods-table :deep(.p-datatable-tbody > tr) {
  cursor: pointer;
  transition: background-color 0.12s ease;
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
  /* 编号列固定两行（编号 + 规格），和单位列的两行对齐，行高不随内容变 */
  min-height: 38px;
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
  font-size: var(--fui-fs-base);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 规格 + 换算共用一行：规格不缩，宽度不够时先截换算 */
.goods-spec-line {
  min-width: 0;
  display: flex;
  align-items: baseline;
  gap: 5px;
  overflow: hidden;
  white-space: nowrap;
}

/*
 * 换算文字：跟随默认是常态（3000+ 个编号里绝大多数），所以默认那条低调显示，
 * 反过来给「单独指定」加标记——标记例外比标记常态噪音小（备忘录 5.2 的意图不变）。
 */
.goods-conversion {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--fui-text-3);
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-xs);
  line-height: 16px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.goods-conversion::before {
  content: '·';
  margin-right: 5px;
  color: var(--fui-text-3);
}

.goods-conversion.is-bound {
  color: var(--fui-text-2);
}

.goods-conversion-tag {
  margin-right: 3px;
  padding: 0 4px;
  border-radius: 3px;
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-family: var(--fui-font-base);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
}

.goods-spec {
  flex: 0 0 auto;
  overflow: hidden;
  color: var(--fui-text-2);
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-sm);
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
  font-size: var(--fui-fs-xs);
  font-weight: 600;
}

.goods-brand {
  color: var(--fui-text-1);
  font-size: var(--fui-fs-base);
  font-weight: 500;
}

.supplier-cell {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--fui-text-1);
  font-size: var(--fui-fs-base);
  font-weight: 400;
}

.supplier-cell .fluent-icon,
.supplier-cell i {
  flex-shrink: 0;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-md);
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
  font-size: var(--fui-fs-base);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.price-unit {
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
}

.remark-cell {
  display: block;
  max-width: 100%;
  overflow: hidden;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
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
  color: var(--fui-text-disabled);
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
  font-size: var(--fui-fs-base);
}

.fui-empty-state .fluent-icon {
  color: var(--fui-text-disabled);
}

.fui-empty-state strong {
  color: var(--fui-text-1);
  font-size: var(--fui-fs-md);
}

.goods-action-menu {
  min-width: 145px;
}

.goods-workspace :deep(button:focus-visible),
.goods-workspace :deep([role="button"]:focus-visible) {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

/* ── Responsive rules ── */
@media (max-width: 1280px) {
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
  .stat-chips {
    display: none;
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
    padding: 0 10px 10px;
  }
  .page-bar {
    margin: 0 -10px;
    padding: 0 10px;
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
  --fui-shadow-card: 0 0 2px rgba(0, 0, 0, .12), 0 1px 2px rgba(0, 0, 0, .14);
  --fui-font-base: var(--font-ui, "HarmonyOS Sans SC", "Microsoft YaHei UI", sans-serif);
}

.fb-goods-form-dialog .fb-btn {
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font: 600 var(--fui-fs-sm) var(--fui-font-base);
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

.dark .fb-goods-form-dialog,
.dark .goods-action-menu {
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
