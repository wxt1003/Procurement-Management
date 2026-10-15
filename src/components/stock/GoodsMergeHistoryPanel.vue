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
import SearchBox from '../common/SearchBox.vue'
import Pagination from '../layout/Pagination.vue'
import { getGoodsMergeHistory } from '../../services/goodsMergeService'
import { usePagedList } from '../../composables/usePagedList'
import { useDataSyncRefresh } from '../../composables/useDataSyncRefresh'
import { useColorLabel } from '../../composables/useColorLabel'
import type { GoodsMergeHistoryRow } from '../../types'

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
  onPageChange,
  onPageSizeChange,
} = usePagedList<GoodsMergeHistoryRow, { search: string }>({
  defaultFilters: () => ({ search: '' }),
  defaultPageSize: 25,
  load: params => getGoodsMergeHistory(params),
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
    <div class="sk-toolbar sk-fbar" aria-label="搜索">
      <div class="sk-fgroup">
        <span class="gm-hint">编号合并工具每做一次合并，这里记一行</span>
      </div>
      <div class="sk-fgroup sk-fgroup-search">
        <SearchBox v-model="filters.search" placeholder="编号 / 被合并编号 / 供货商 / 操作人" :debounce="300" @search="applyFilters" />
      </div>
    </div>

    <section class="sk-card" aria-label="合并记录">
      <header class="sk-card-head">
        <div>
          <h2 class="sk-card-title">合并记录</h2>
          <p class="sk-card-sub">点箭头展开批次明细 · 点编号查看出入库流水（被合并的编号档案已删，流水仍可查）</p>
        </div>
        <span class="sk-count">
          显示 <strong>{{ resultFrom }}–{{ resultTo }}</strong> / {{ total }} 次
        </span>
      </header>

      <div class="sk-scroll">
        <div v-if="loading" class="sk-empty">
          <FluentIcon name="sync" :size="24" class="spin" />
          <span>正在加载...</span>
        </div>

        <div v-else-if="rows.length === 0" class="sk-empty">
          <FluentIcon name="arrow-swap" :size="32" />
          <strong>{{ hasFilters ? '没有符合条件的合并记录' : '还没有合并过编号' }}</strong>
          <span>{{ hasFilters ? '换个关键字再试' : '在「库存台账」页签点「编号合并工具」合并重复的编号' }}</span>
        </div>

        <table v-else class="sk-table">
          <thead>
            <tr>
              <th style="width: 170px">合并后编号</th>
              <th>被合并编号</th>
              <th style="width: 110px">规格</th>
              <th style="width: 140px">供货商</th>
              <th style="width: 80px" class="num">转移批次</th>
              <th style="width: 110px" class="num">转移数量</th>
              <th style="width: 100px">操作人</th>
              <th style="width: 150px">合并时间</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="row in rows" :key="row.id">
              <tr class="is-row" tabindex="0" @dblclick="toggle(row.id)" @keydown.enter="toggle(row.id)">
                <td class="nowrap">
                  <button
                    v-if="row.lines.length" type="button" class="sk-caret" :class="{ 'is-open': expanded.has(row.id) }"
                    :aria-label="expanded.has(row.id) ? '收起' : '展开'" @click.stop="toggle(row.id)" @dblclick.stop
                  >
                    <FluentIcon name="chevron-right" :size="12" />
                  </button>
                  <span v-else class="sk-caret-gap" aria-hidden="true"></span>
                  <button
                    v-if="row.targetGoodsId" type="button" class="sk-link strong"
                    @click.stop="openLedger(row.targetGoodsId, row.targetCode)" @dblclick.stop
                  >{{ row.targetCode }}</button>
                  <strong v-else :title="'这个编号之后又被合并掉了'">{{ row.targetCode }}</strong>
                  <span v-if="row.oldCode" class="gm-old" :title="`自定义了新编号，保留档案原来是 ${row.oldCode}`">原 {{ row.oldCode }}</span>
                </td>
                <td>
                  <span class="gm-merged">
                    <button
                      v-for="m in row.merged" :key="m.id" type="button" class="sk-link"
                      :title="`查看 ${m.code} 合并前的流水`" @click.stop="openLedger(m.id, m.code)" @dblclick.stop
                    >{{ m.code }}</button>
                  </span>
                </td>
                <td :class="{ muted: !row.spec }">{{ row.spec || '—' }}</td>
                <td class="sk-supplier" :class="{ muted: !row.supplierName }" :title="row.supplierName">{{ row.supplierName || '—' }}</td>
                <td class="num" :class="{ muted: !row.lines.length }">{{ row.lines.length }}</td>
                <td class="num">
                  <template v-if="row.lines.length"><span class="tnum">{{ row.totalQty.toLocaleString() }}</span> <span class="muted">{{ row.unit }}</span></template>
                  <span v-else class="muted" title="被合并的编号没有结存，只合并了档案">—</span>
                </td>
                <td :class="{ muted: !row.operatorName }">{{ row.operatorName || '—' }}</td>
                <td class="muted tnum">{{ row.createdAt }}</td>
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

      <footer class="sk-foot">
        <span>本页 {{ rows.length }} 次合并 · 共转移 {{ pageQty }} 个批次 · 全店所有仓库</span>
        <Pagination
          :total="total" :page="page" :page-size="pageSize"
          @change="onPageChange" @update:page-size="onPageSizeChange"
        />
      </footer>
    </section>
  </div>
</template>

<style scoped src="./stock-page.css"></style>
<style scoped>
.sk-pane { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 12px; }
.gm-hint { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.sk-supplier { max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gm-old { margin-left: 6px; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.gm-merged { display: inline-flex; flex-wrap: wrap; gap: 4px 12px; }
.gm-detail-row > td { padding: 0 12px 10px calc(12px + var(--sk-caret-w, 18px) + 12px); background: var(--fui-neutral-bg-2); }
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
</style>
