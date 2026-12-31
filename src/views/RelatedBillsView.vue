<script setup lang="ts">
/** 原型 legacy-bills.html 场景②：跨来源单据、跟随开单页、只读详情。 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import LegacyBillDetail from '../components/legacy/LegacyBillDetail.vue'
import LegacyGoodsPrices from '../components/legacy/LegacyGoodsPrices.vue'
import RelatedSalesDetail from '../components/legacy/RelatedSalesDetail.vue'
import DateRangeFilter from '../components/common/DateRangeFilter.vue'
import Pagination from '../components/layout/Pagination.vue'
import { listRelatedBills, type RelatedBillPage, type RelatedBillQuery, type RelatedBillRow, type RelatedHit } from '../services/relatedBillsService'
import { contextFromQuery, legacyContextIdentityKey, onLegacyContext, canHideLegacyWindow, hasLegacyWindowControls, hideLegacyWindow, openLegacySalesOrder, toggleLegacyMaximize, closeLegacySelf, type LegacyWindowContext } from '../services/legacyWindow'
import { ensureCurrentWarehouse } from '../composables/useCurrentWarehouse'
import { errMsg } from '../utils/errors'
import { formatMoney } from '../utils/money'
import type { LegacyMatch } from '../services/legacyService'

const route = useRoute()
const router = useRouter()
const context = ref<LegacyWindowContext>(contextFromQuery(route.query))
const pending = ref<LegacyWindowContext | null>(null)
const follow = ref(localStorage.getItem('legacy.followSalesDoc') !== '0')
const tab = ref<'bills' | 'goods'>(context.value.tab || 'bills')
const scope = ref<'address' | 'customer'>('address')
const manual = ref(!context.value.phone && !context.value.addr && !context.value.customerId && !context.value.ledgerId)
const filters = reactive({ source: 'all' as RelatedBillQuery['source'], segment: '' as RelatedBillQuery['segment'], from: '', to: '', search: '', showRed: false, includeInactive: false })
const page = ref(1)
const pageSize = ref(25)
const result = ref<RelatedBillPage | null>(null)
const selected = ref<RelatedBillRow | null>(null)
const loading = ref(false)
const error = ref('')
const listRef = ref<HTMLElement | null>(null)
const detailRef = ref<HTMLElement | null>(null)
const searchRef = ref<HTMLInputElement | null>(null)
const savedScroll = ref(0)
const ready = ref(false)
const fallbackWarehouseId = ref(0)
const canHide = canHideLegacyWindow()
const hasControls = hasLegacyWindowControls()
let stopContext: (() => void) | undefined
let seq = 0
let timer: ReturnType<typeof setTimeout> | undefined
let disposed = false
let latestContext = context.value
const hitLabel: Record<RelatedHit, string> = { ledger: '同一地址账本', phone: '电话相同', addr: '地址包含', cust: '同一客户 / 客户名' }
const hitText = (row: RelatedBillRow, hit: RelatedHit) => hit === 'cust' ? row.source === 'current' ? '同一客户' : '客户名称相同' : hitLabel[hit]
const sources = [{ value: 'all' as const, label: '全部来源' }, { value: 'current' as const, label: '本系统' }, { value: 'legacy' as const, label: '老系统' }]
const query = computed<RelatedBillQuery>(() => ({ ...context.value, ...filters, scope: scope.value, manual: manual.value,
  warehouseId: context.value.warehouseId || fallbackWarehouseId.value, page: page.value, pageSize: pageSize.value }))
const goodsMatch = computed<LegacyMatch | null>(() => manual.value ? null : ({ phone: context.value.phone, addr: context.value.addr, cust: scope.value === 'customer' ? context.value.cust : '' }))
const who = computed(() => manual.value ? '手动搜索' : context.value.label || context.value.cust || '当前单据')
const legacyAvailable = ref(false)
const rows = computed(() => result.value?.rows ?? [])
const phoneDigits = computed(() => String(context.value.phone || '').split(/[/,，、;；]+/).map(part => part.replace(/\D/g, '')).sort((a, b) => b.length - a.length)[0] || '')
const invalidContext = computed(() => !manual.value && !(context.value.ledgerId && !context.value.isWalkIn) && phoneDigits.value.length < 7 && String(context.value.addr || '').replace(/\s/g, '').length < 6 && !(scope.value === 'customer' && context.value.customerId && !context.value.isWalkIn))
const rowKey = (row: RelatedBillRow) => `${row.source}:${row.id}`
const statusText = (row: RelatedBillRow) => row.red ? row.red === 2 ? '红冲单' : '已红冲' : row.status === 'DRAFT' ? '草稿' : row.status === 'VOID' ? '已作废' : ''

async function load() {
  if (!ready.value) return
  const current = ++seq
  loading.value = true
  error.value = ''
  try { const value = await listRelatedBills(query.value); if (current === seq && !disposed) { result.value = value; legacyAvailable.value = value.legacyAvailable } }
  catch (e) { if (current === seq && !disposed) { error.value = errMsg(e, '读取相关单据失败'); result.value = null } }
  finally { if (current === seq && !disposed) loading.value = false }
}
function schedule() {
  ++seq
  if (timer) clearTimeout(timer)
  page.value = 1
  savedScroll.value = 0
  result.value = null
  loading.value = true
  timer = setTimeout(() => { timer = undefined; void load() }, 300)
}
watch(() => JSON.stringify([legacyContextIdentityKey(context.value), scope.value, manual.value, filters]), schedule)
function reset() {
  Object.assign(filters, { source: 'all', segment: '', from: '', to: '', search: '', showRed: false, includeInactive: false })
  scope.value = 'address'
}
function applyContext(next: LegacyWindowContext) {
  latestContext = next
  context.value = next
  pending.value = null
  selected.value = null
  manual.value = !next.phone && !next.addr && !next.customerId && !next.ledgerId
  tab.value = next.tab || 'bills'
  reset()
  // 再次点入口即刷新，即使身份和筛选没有变化也要取最新单据。
  schedule()
}
function sameIdentity(a: LegacyWindowContext, b: LegacyWindowContext) {
  return legacyContextIdentityKey(a) === legacyContextIdentityKey(b)
}
function receive(next: LegacyWindowContext) {
  latestContext = next
  if (next.source === 'push' && !follow.value) return
  if (next.source === 'push' && sameIdentity(context.value, next)) {
    // 更新商品上下文，不改变当前列表筛选或阅读位置。
    context.value = { ...context.value, label: next.label, goodsIds: next.goodsIds }
    pending.value = null
    return
  }
  if (next.source === 'push' && selected.value && tab.value === 'bills') pending.value = next
  else applyContext(next)
}
watch(follow, value => { localStorage.setItem('legacy.followSalesDoc', value ? '1' : '0'); if (!value) pending.value = null; else receive({ ...latestContext, source: 'push' }) })
async function openDetail(row: RelatedBillRow) {
  savedScroll.value = listRef.value?.scrollTop || 0
  selected.value = row
  await nextTick()
  detailRef.value?.querySelector<HTMLButtonElement>('[data-back], .lbd-back')?.focus()
}
async function closeDetail() {
  const key = selected.value && rowKey(selected.value)
  selected.value = null
  await nextTick()
  if (listRef.value) {
    listRef.value.scrollTop = savedScroll.value
    listRef.value.querySelector<HTMLButtonElement>(`[data-key="${key}"]`)?.focus({ preventScroll: true })
  }
}
async function searchManually() { manual.value = true; selected.value = null; await nextTick(); searchRef.value?.focus() }
function restoreMatch() { manual.value = false; filters.search = '' }
function pillLabel() { return `${who.value}${result.value ? ` · ${result.value.total} 张` : ''}` }
function hide() { void hideLegacyWindow(pillLabel()) }
async function openOriginal(id: number) {
  const handled = await openLegacySalesOrder(id, pillLabel())
  if (!handled && !hasControls) await router.push(`/sales-orders/${id}`)
}
function dateChange(range: { from?: string; to?: string }) { filters.from = range.from || ''; filters.to = range.to || '' }
function changePage(value: number) { page.value = value; savedScroll.value = 0; if (timer) clearTimeout(timer); timer = undefined; void load() }
onMounted(async () => {
  stopContext = onLegacyContext(receive)
  fallbackWarehouseId.value = await ensureCurrentWarehouse()
  if (disposed) return
  ready.value = true
  await load()
})
onBeforeUnmount(() => { disposed = true; ++seq; stopContext?.(); if (timer) clearTimeout(timer) })
watch(() => route.fullPath, () => applyContext(contextFromQuery(route.query)))
</script>

<template>
  <div class="rb" @keydown.esc="selected && closeDetail()">
    <header class="rb-title" @dblclick="hasControls && !($event.target as HTMLElement).closest('button') && toggleLegacyMaximize()">
      <FluentIcon name="history" :size="14" class="rb-title-icon" />
      <strong class="rb-title-name">相关单据</strong>
      <span class="rb-title-sep" aria-hidden="true">·</span>
      <span class="rb-who">{{ who }}</span>
      <span class="sp" />
      <div v-if="hasControls" class="rb-controls">
        <button v-if="canHide" type="button" aria-label="收起相关单据" @click="hide"><FluentIcon name="subtract" :size="12" /></button>
        <button type="button" aria-label="最大化或还原" @click="toggleLegacyMaximize()"><FluentIcon name="square-multiple" :size="12" /></button>
        <button type="button" aria-label="关闭相关单据" @click="closeLegacySelf()"><FluentIcon name="dismiss" :size="12" /></button>
      </div>
    </header>
    <div class="rb-context">
      <div class="rb-context-top">
        <strong class="rb-subject">{{ who }}</strong>
        <div class="rb-context-actions">
          <label for="rb-follow" class="rb-follow"><input id="rb-follow" v-model="follow" type="checkbox"><span>跟随开单页</span></label>
          <span class="rb-vsep" aria-hidden="true"></span>
          <button type="button" class="link" @click="manual ? restoreMatch() : searchManually()">{{ manual ? '按当前单据匹配' : '手动搜索' }}</button>
        </div>
      </div>
      <template v-if="!manual">
        <div class="rb-context-values">
          <span v-if="context.phone" class="rb-ctx-item"><FluentIcon name="phone" :size="12" /><span class="tnum">{{ context.phone }}</span></span>
          <span class="rb-ctx-item" :class="{ 'is-empty': !context.addr }"><FluentIcon name="location" :size="12" /><span>{{ context.addr || '未填写地址' }}</span></span>
        </div>
        <div class="rb-scope">
          <div class="rb-seg" role="group" aria-label="查询范围">
            <button type="button" :aria-pressed="scope === 'address'" @click="scope = 'address'">当前地址</button>
            <button v-if="!context.isWalkIn && context.customerId" type="button" :aria-pressed="scope === 'customer'" @click="scope = 'customer'">整个客户</button>
          </div>
          <span class="rb-scope-hint">{{ context.isWalkIn ? '散客按电话 / 地址匹配' : scope === 'customer' ? '包含客户其他地址' : '同一地址账本，或电话 / 地址匹配' }}</span>
        </div>
      </template>
    </div>
    <div v-if="pending" class="rb-pending" role="status">
      <FluentIcon name="warning" :size="14" class="rb-pending-icon" />
      <span>开单页查询条件已变化（{{ pending.label || pending.cust || '当前单据' }}），当前详情已保留。</span>
      <button type="button" @click="applyContext(pending!)">查看新结果</button>
    </div>
    <div class="rb-tabs" role="group" aria-label="查询内容">
      <button type="button" :aria-pressed="tab === 'bills'" @click="tab = 'bills'">
        <span>单据</span>
        <span v-if="result" class="rb-tab-count tnum">{{ result.total }}</span>
      </button>
      <button v-if="legacyAvailable" type="button" :aria-pressed="tab === 'goods'" @click="tab = 'goods'">
        <span>商品价格</span>
        <small>老系统</small>
      </button>
    </div>
    <template v-if="tab === 'goods'">
      <LegacyGoodsPrices v-if="legacyAvailable" :match="goodsMatch" :goods-ids="context.goodsIds || []" :focus-goods-id="context.goodsId" />
      <div v-else class="rb-empty">这个门店没有老系统商品价格记录。<button type="button" @click="tab = 'bills'">查看相关单据</button></div>
    </template>
    <template v-else-if="selected">
      <div class="rb-detail-source">
        <span class="source" :class="selected.source">{{ selected.source === 'current' ? '本系统' : '老系统' }}</span>
        <span class="rb-detail-ro">只读查看</span>
        <span class="sp" />
        <button
          v-if="selected.source === 'current'"
          type="button"
          class="rb-orig-link"
          title="在主窗口跳转到这张销售单"
          @click="openOriginal(selected.id)"
        >
          <span>打开原单</span>
          <FluentIcon name="arrow-up-right" :size="12" />
        </button>
      </div>
      <div ref="detailRef" class="rb-detail"><RelatedSalesDetail v-if="selected.source === 'current'" :order-id="selected.id" @close="closeDetail" /><LegacyBillDetail v-else :bill-id="selected.id" compact @close="closeDetail" /></div>
    </template>
    <template v-else>
      <div class="rb-toolbar">
        <div class="rb-sources" role="group" aria-label="单据来源">
          <button v-for="source in sources" :key="source.value" type="button" :aria-pressed="filters.source === source.value" @click="filters.source = source.value">
            {{ source.label }}<span class="tnum">{{ result?.sourceCounts[source.value] ?? '…' }}</span>
          </button>
        </div>
        <div class="rb-filters">
          <div class="rb-filter-row">
            <label class="rb-select-wrap" for="rb-kind">
              <span class="rb-filter-lbl">类型</span>
              <select id="rb-kind" v-model="filters.segment">
                <option value="">全部单据</option>
                <option value="out">销售出库</option>
                <option value="ret">销售退货</option>
                <option value="exchange">老系统换货</option>
              </select>
            </label>
            <DateRangeFilter :from="filters.from" :to="filters.to" :presets="['90d', '180d', 'year', 'last-year']" @change="dateChange" />
            <details class="rb-more">
              <summary :class="{ 'has-active': filters.showRed || filters.includeInactive }">
                <span>更多筛选</span>
                <span v-if="filters.showRed || filters.includeInactive" class="rb-more-dot" aria-hidden="true"></span>
                <FluentIcon name="chevron-down" :size="12" />
              </summary>
              <div class="rb-more-pop">
                <label for="rb-red"><input id="rb-red" v-model="filters.showRed" type="checkbox">显示红冲单</label>
                <label for="rb-inactive"><input id="rb-inactive" v-model="filters.includeInactive" type="checkbox">显示草稿 / 作废单</label>
              </div>
            </details>
          </div>
          <label class="rb-search" for="rb-search" :aria-label="manual ? '搜索单据' : '范围内搜索'">
            <FluentIcon name="search" :size="13" class="rb-search-icon" />
            <input id="rb-search" ref="searchRef" v-model="filters.search" type="search" :placeholder="manual ? '搜索单号 / 联系人 / 电话 / 地址 / 编号 / 货号' : '范围内搜索：单号 / 联系人 / 电话 / 地址 / 编号'">
          </label>
        </div>
      </div>
      <div ref="listRef" class="rb-list" :aria-busy="loading">
        <div v-if="error" class="rb-empty is-error" role="alert">{{ error }}<button type="button" @click="load">重试</button></div>
        <div v-else-if="loading" class="rb-empty">正在读取…</div>
        <div v-else-if="!rows.length" class="rb-empty"><strong>{{ invalidContext ? '还没有可匹配的条件' : manual && filters.search.trim().length < 2 ? '输入关键词查询单据' : '没有符合条件的相关单据' }}</strong><p>{{ invalidContext ? '请填写至少 7 位电话或 6 个字的地址，也可以手动搜索。' : manual && filters.search.trim().length < 2 ? '输入至少 2 个字的单号、电话、地址或商品编号。' : '可以调整日期、来源或单据类型后再查。' }}</p><button type="button" @click="reset">重置筛选</button></div>
        <template v-else>
          <button
            v-for="row in rows"
            :key="rowKey(row)"
            type="button"
            class="rb-card"
            :class="{ 'is-muted': Boolean(row.red) || row.status === 'VOID' }"
            :data-key="rowKey(row)"
            @click="openDetail(row)"
          >
            <span class="rb-card-head">
              <strong class="rb-card-code tnum">{{ row.code }}</strong>
              <span class="type" :class="row.type">{{ row.typeLabel }}</span>
              <span class="source" :class="row.source">{{ row.source === 'current' ? '本系统' : '老系统' }}</span>
              <span v-if="statusText(row)" class="status" :class="{ 'is-danger': Boolean(row.red) || row.status === 'VOID' }">{{ statusText(row) }}</span>
              <time class="tnum">{{ row.date }}</time>
            </span>
            <span class="rb-card-who">
              <span class="rb-card-contact">{{ row.contact || row.partner || '—' }}</span>
              <span v-if="row.phone" class="rb-card-phone tnum">{{ row.phone }}</span>
              <span v-if="row.hits.length" class="rb-card-hits">
                <span v-for="hit in row.hits" :key="hit" class="hit">{{ hitText(row, hit) }}</span>
              </span>
            </span>
            <span class="rb-card-addr" :class="{ 'is-empty': !row.addr }">{{ row.addr || '未填写地址' }}</span>
            <span v-if="row.remark" class="rb-card-remark">备注：{{ row.remark }}</span>
            <span class="rb-card-goods">
              <span class="rb-card-summary">{{ row.goodsSummary || '—' }}</span>
              <b class="rb-card-amt tnum" :class="{ 'is-neg': row.amountCents < 0 }">¥{{ formatMoney(row.amountCents / 100) }}</b>
            </span>
          </button>
        </template>
      </div>
      <Pagination v-if="result && result.total > pageSize" compact :total="result.total" :page="page" :page-size="pageSize" @change="changePage" @update:page-size="pageSize = $event" />
    </template>
    <footer><span>{{ selected ? '只读查看' : result ? `${result.total} 张 · ${filters.from || filters.to ? '已筛选日期' : '全部日期'} · 日期新到旧` : '' }}</span><button type="button" class="link" @click="selected = null; reset()">重置筛选</button></footer>
  </div>
</template>

<style scoped src="../components/legacy/related-bills.css"></style>
