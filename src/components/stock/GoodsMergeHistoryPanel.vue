<script setup lang="ts">
/**
 * 合并记录（「库存管理」的「合并记录」页签，2026-10-15）。一行 = 一次编号合并，最新的在前；
 * 点左侧箭头展开看转移了哪些批次（色号 × 仓库、数量、合并调入记的成本）。
 *
 * 和编号合并工具一样只有管理员能看（路由 auth: 'admin'）。商品档案是全店共用的，
 * 所以这里不按顶栏「当前仓库」过滤，明细里写明每批在哪个仓库。
 * 被合并编号的档案已经删了，流水还在：点编号照样能进出入库流水页查它合并前的记录。
 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import FilterBar from '../common/FilterBar.vue'
import SearchBox from '../common/SearchBox.vue'
import Pagination from '../layout/Pagination.vue'
import { getGoodsMergeHistory } from '../../services/goodsMergeService'
import { usePagedList } from '../../composables/usePagedList'
import { useDataSyncRefresh } from '../../composables/useDataSyncRefresh'
import { useColorLabel } from '../../composables/useColorLabel'
import type { GoodsMergeHistoryPage, GoodsMergeHistoryRow, GoodsMergeHistorySummary } from '../../types'

const emit = defineEmits<{ summary: [value: GoodsMergeHistorySummary] }>()
const router = useRouter()
const { colorLabel } = useColorLabel()

const {
  rows,
  total,
  page,
  pageSize,
  loading,
  filters,
  resultFrom,
  resultTo,
  hasFilters,
  reload,
  applyFilters,
  resetFilters,
  onPageChange,
  onPageSizeChange,
} = usePagedList<GoodsMergeHistoryRow, { search: string }, GoodsMergeHistoryPage>({
  defaultFilters: () => ({ search: '' }),
  defaultPageSize: 25,
  load: params => getGoodsMergeHistory(params),
  onLoaded: result => {
    if (result.summary) {
      emit('summary', result.summary)
      return
    }
    const affected = new Set<number>()
    let mergedGoodsCount = 0
    let movedBatchCount = 0
    for (const row of result.rows) {
      if (row.targetGoodsId) affected.add(row.targetGoodsId)
      for (const m of row.merged) {
        mergedGoodsCount += 1
        if (m.id) affected.add(m.id)
      }
      movedBatchCount += row.lines.length
    }
    emit('summary', { mergedGoodsCount, affectedGoodsCount: affected.size, movedBatchCount })
  },
})

const expanded = ref(new Set<number>())
function toggle(id: number) {
  const next = new Set(expanded.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  expanded.value = next
}

const pageQty = computed(() => rows.value.reduce((n, row) => n + row.lines.length, 0))

function openLedger(goodsId: number, code: string) {
  if (!goodsId) return
  void router.push({ path: '/stock/ledger', query: { goodsId: String(goodsId), code } })
}

const yuan = (cents: number) => cents > 0 ? `¥${(cents / 100).toFixed(2)}` : '—'

onMounted(() => { void reload() })
useDataSyncRefresh(['stock', 'goods'], async () => { await reload({ silent: true }) })

defineExpose({ reload })
</script>

<template>
  <div class="sk-pane">
    <FilterBar aria-label="搜索" :clearable="hasFilters" @clear="resetFilters">
      <template #search>
        <SearchBox v-model="filters.search" placeholder="编号 / 被合并编号 / 供货商 / 操作人" :debounce="300" @search="applyFilters" />
      </template>
    </FilterBar>

    <section class="sk-card" aria-label="合并记录">
      <header class="sk-card-head">
        <h2 class="sk-card-title">合并记录</h2>
        <span class="sk-count">
          第 <strong>{{ resultFrom }}–{{ resultTo }}</strong> 次 / 共 {{ total }} 次
        </span>
      </header>

      <div class="sk-scroll">
        <div v-if="loading" class="sk-empty">
          <FluentIcon name="sync" :size="24" class="spin" />
          <span>正在加载...</span>
        </div>

        <div v-else-if="rows.length === 0" class="sk-empty">
          <FluentIcon :name="hasFilters ? 'search' : 'arrow-swap'" :size="32" class="sk-empty-icon" />
          <strong>{{ hasFilters ? '没有符合条件的合并记录' : '暂无合并记录' }}</strong>
          <button v-if="hasFilters" type="button" class="sk-clear" @click="resetFilters">清除筛选</button>
        </div>

        <table v-else class="sk-table gm-table">
          <thead>
            <tr>
              <th style="width: 240px">合并后编号</th>
              <th>被合并编号</th>
              <th style="width: 110px">规格</th>
              <th style="width: 140px">供货商</th>
              <th style="width: 80px" class="num">转移批次</th>
              <th style="width: 110px" class="num">转移数量</th>
              <th style="width: 100px">操作人</th>
              <th style="width: 154px">合并时间</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="row in rows" :key="row.id">
              <tr class="is-row" tabindex="0" @dblclick="toggle(row.id)" @keydown.enter="toggle(row.id)">
                <td class="gm-target-cell">
                  <div class="gm-target">
                    <button
                      v-if="row.lines.length" type="button" class="sk-caret" :class="{ 'is-open': expanded.has(row.id) }"
                      :aria-label="expanded.has(row.id) ? '收起' : '展开'" @click.stop="toggle(row.id)" @dblclick.stop
                    >
                      <FluentIcon name="chevron-right" :size="12" />
                    </button>
                    <span v-else class="sk-caret-gap" aria-hidden="true"></span>
                    <div class="gm-target-body">
                      <button
                        v-if="row.targetGoodsId" type="button" class="sk-link strong gm-target-code"
                        :title="row.targetCode" @click.stop="openLedger(row.targetGoodsId, row.targetCode)" @dblclick.stop
                      >{{ row.targetCode }}</button>
                      <strong v-else class="gm-target-code" :title="`${row.targetCode}（这个编号之后又被合并掉了）`">{{ row.targetCode }}</strong>
                      <span v-if="row.oldCode" class="gm-old" :title="`自定义了新编号，保留档案原来是 ${row.oldCode}`">原 {{ row.oldCode }}</span>
                    </div>
                  </div>
                </td>
                <td>
                  <span class="gm-merged">
                    <button
                      v-for="m in row.merged" :key="m.id" type="button" class="sk-link"
                      :title="`查看 ${m.code} 合并前的流水`" @click.stop="openLedger(m.id, m.code)" @dblclick.stop
                    >{{ m.code }}</button>
                  </span>
                </td>
                <td class="gm-clip" :class="{ muted: !row.spec }" :title="row.spec || undefined">{{ row.spec || '—' }}</td>
                <td class="sk-supplier" :class="{ muted: !row.supplierName }" :title="row.supplierName || undefined">{{ row.supplierName || '—' }}</td>
                <td class="num" :class="{ muted: !row.lines.length }">{{ row.lines.length }}</td>
                <td class="num nowrap">
                  <template v-if="row.lines.length"><span class="tnum">{{ row.totalQty.toLocaleString() }}</span> <span class="muted">{{ row.unit }}</span></template>
                  <span v-else class="muted" title="被合并的编号没有结存，只合并了档案">—</span>
                </td>
                <td class="gm-clip" :class="{ muted: !row.operatorName }" :title="row.operatorName || undefined">{{ row.operatorName || '—' }}</td>
                <td class="muted tnum nowrap">{{ row.createdAt }}</td>
              </tr>
              <tr v-if="expanded.has(row.id)" class="gm-detail-row">
                <td colspan="8">
                  <table class="gm-lines">
                    <colgroup><col style="width: 160px"><col style="width: 200px"><col style="width: 110px"><col style="width: 100px"><col style="width: 90px"></colgroup>
                    <thead>
                      <tr>
                        <th>来源编号</th>
                        <th>色号</th>
                        <th>仓库</th>
                        <th class="num">转移数量</th>
                        <th class="num" title="合并调入按这个单位成本记账（被合并批次合并时的加权平均入库成本）">调入单价</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="(line, index) in row.lines" :key="index">
                        <td>{{ line.fromCode }}</td>
                        <td class="nowrap">
                          <span class="batch" :class="{ 'batch--df': line.fromColor === 'DF' }">{{ colorLabel(line.fromColor) }}</span>
                          <template v-if="line.toColor.toUpperCase() !== line.fromColor.toUpperCase()">
                            <span class="gm-arrow">→</span>
                            <span class="batch" :class="{ 'batch--df': line.toColor === 'DF' }">{{ colorLabel(line.toColor) }}</span>
                            <span class="muted gm-xs">改为新色号</span>
                          </template>
                        </td>
                        <td class="muted">{{ line.warehouseName || '—' }}</td>
                        <td class="num tnum">{{ line.qty.toLocaleString() }} <span class="muted">{{ row.unit }}</span></td>
                        <td class="num tnum" :class="{ muted: !line.costCents }">{{ yuan(line.costCents) }}</td>
                      </tr>
                    </tbody>
                  </table>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>

      <Pagination
        class="gm-pagination"
        :total="total" :page="page" :page-size="pageSize"
        @change="onPageChange" @update:page-size="onPageSizeChange"
      >
        <span class="gm-summary">本页 {{ rows.length }} 次合并 · 共转移 {{ pageQty }} 个批次 · 全店所有仓库</span>
      </Pagination>
    </section>
  </div>
</template>

<style scoped src="./stock-page.css"></style>
<style scoped>
.sk-pane { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 12px; }
.sk-empty-icon { color: var(--fui-text-disabled); }
.gm-table { min-width: 1080px; table-layout: fixed; }
.gm-table > thead th:first-child,
.gm-table > tbody > tr:not(.gm-detail-row) > td:first-child { padding-left: 16px; }
.gm-table > thead th:last-child,
.gm-table > tbody > tr:not(.gm-detail-row) > td:last-child { padding-right: 16px; }
.gm-table > tbody > tr:last-child > td { border-bottom: none; }
.gm-clip { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sk-supplier { max-width: 140px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gm-target { display: flex; align-items: flex-start; min-width: 0; }
.gm-target > .sk-caret,
.gm-target > .sk-caret-gap { flex-shrink: 0; margin-top: 2px; }
.gm-target-body {
  flex: 1; min-width: 0;
  display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 6px; row-gap: 2px;
}
.gm-target-code { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gm-old {
  max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: var(--fui-fs-xs); color: var(--fui-text-3);
}
.gm-merged { display: inline-flex; flex-wrap: wrap; gap: 4px 12px; }
.gm-detail-row > td { padding: 0 16px 10px calc(16px + var(--sk-caret-w, 18px) + 12px); background: var(--fui-neutral-bg-2); }
.gm-lines { width: 660px; table-layout: fixed; border-collapse: collapse; font-size: var(--fui-fs-sm); }
.gm-lines th {
  padding: 6px 16px 6px 0; text-align: left; font-weight: 500; color: var(--fui-text-3);
  font-size: var(--fui-fs-xs); border-bottom: 1px solid var(--fui-stroke-2);
}
.gm-lines td { padding: 6px 16px 6px 0; border-bottom: 1px solid var(--fui-stroke-subtle); white-space: nowrap; }
.gm-lines tr:last-child td { border-bottom: none; }
.gm-lines .num { text-align: right; }
.gm-arrow { margin: 0 6px; color: var(--fui-text-3); }
.gm-xs { margin-left: 6px; font-size: var(--fui-fs-xs); }
.gm-summary { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.sk-card > .pg-bar.gm-pagination { padding: 6px 16px; }
</style>
