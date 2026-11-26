<script setup lang="ts">
/**
 * 老系统（lk361 来肯云商）单据查询，只读。原型：specs/002-inventory/prototypes/legacy-bills.html
 *
 * 两种用法，同一个页面：
 * · 侧边栏「历史数据 → 老系统单据」（宽版）：列表 + 右侧明细，页头「在新窗口打开」。
 *   页头下两个页签：「单据」和「商品」（老商品档案查询，LegacyGoodsCatalog，2026-10-24；第一次切过去才加载）。
 * · 开单时的浮窗（/legacy-window，compact）：按开单页的收货电话 / 地址 / 客户匹配这位客户的老单，
 *   卡片列表、明细替换列表；「商品价格」页签看某个商品卖过的价格。开着「跟随开单页」时，
 *   开单页换客户这里跟着换；「收起」隐藏窗口，主窗口右下角出小条。
 * 老系统基本没建客户档案（销售单客户九成以上是「零售」），所以按电话 / 地址认人，不按客户名。
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import Button from 'primevue/button'
import FilterBar from '../components/common/FilterBar.vue'
import SegFilter from '../components/common/SegFilter.vue'
import FilterToggle from '../components/common/FilterToggle.vue'
import DateRangeFilter from '../components/common/DateRangeFilter.vue'
import SearchBox from '../components/common/SearchBox.vue'
import Pagination from '../components/layout/Pagination.vue'
import LegacyBillDetail from '../components/legacy/LegacyBillDetail.vue'
import LegacyGoodsPrices from '../components/legacy/LegacyGoodsPrices.vue'
import LegacyGoodsCatalog from '../components/legacy/LegacyGoodsCatalog.vue'
import PageTabs, { type PageTab } from '../components/layout/PageTabs.vue'
import { useRouteTab } from '../composables/useRouteTab'
import {
  getLegacyStatus,
  listLegacyBills,
  type LegacyBillPage,
  type LegacyBillRow,
  type LegacyMatch,
  type LegacyStatus,
} from '../services/legacyService'
import {
  canHideLegacyWindow,
  closeLegacySelf,
  contextFromQuery,
  hasLegacyWindowControls,
  hideLegacyWindow,
  onLegacyContext,
  openLegacyWindow,
  toggleLegacyMaximize,
  type LegacyWindowContext,
} from '../services/legacyWindow'
import { errMsg } from '../utils/errors'
import { dateToIso } from '../utils/date'
import { HIT_LABEL, RED_LABEL, legacyCustomerName, legacyMoney, legacyQty, legacyTypeTone, legacyWho } from '../components/legacy/legacyFormat'

const props = defineProps<{ compact?: boolean }>()
const route = useRoute()

const DATE_PRESETS = ['month', '90d', '180d', 'year', 'last-year']
const FOLLOW_KEY = 'legacy.followSalesDoc'

/** 浮窗默认只看近 6 个月（同 DateRangeFilter 的「近 6 个月」）：查老客户绝大多数在这个范围里，不用全量加载 */
function recentRange() {
  const from = new Date()
  from.setDate(from.getDate() - 179)
  return { from: dateToIso(from), to: dateToIso(new Date()) }
}
/** 查询页默认只看今年（同 DateRangeFilter 的「今年」）：全部老单据太多，一次加载慢 */
function thisYearRange() {
  return { from: `${new Date().getFullYear()}-01-01`, to: dateToIso(new Date()) }
}

/* ── 查询页的页签：单据 / 商品（浮窗不用） ── */
type PageTabKey = 'bills' | 'goods'
const pageTab = useRouteTab<PageTabKey>('/legacy-bills', ['bills', 'goods'], 'bills')
const pageTabs: PageTab<PageTabKey>[] = [{ value: 'bills', label: '单据' }, { value: 'goods', label: '商品' }]
const goodsMounted = ref(pageTab.value === 'goods')
watch(pageTab, value => { if (value === 'goods') goodsMounted.value = true })

const status = ref<LegacyStatus | null>(null)
const statusError = ref('')
const filters = reactive({ segment: '', showRed: false, search: '', ...(props.compact ? recentRange() : thisYearRange()) })
const page = ref(1)
const pageSize = ref(props.compact ? 25 : 50)
const result = ref<LegacyBillPage | null>(null)
const loading = ref(false)
const loadError = ref('')
const selectedId = ref<number | null>(null)

/* ── 浮窗：按开单页匹配 ── */
const context = ref<LegacyWindowContext>(props.compact ? contextFromQuery(route.query) : {})
const matchOn = reactive({ phone: true, addr: true, cust: true })
const matchActive = ref(true)
const follow = ref(localStorage.getItem(FOLLOW_KEY) !== '0')
const tab = ref<'bills' | 'goods'>(context.value.tab === 'goods' ? 'goods' : 'bills')
const focusGoodsId = ref<number | undefined>(context.value.goodsId)
watch(follow, value => localStorage.setItem(FOLLOW_KEY, value ? '1' : '0'))

/** 开单页给的条件里能用来匹配的几项（太短的后端也会忽略，这里先不显示） */
const matchFields = computed(() => {
  const c = context.value
  const phone = (c.phone ?? '').replace(/\D/g, '')
  const addr = (c.addr ?? '').replace(/\s+/g, '')
  return {
    phone: phone.length >= 7 ? c.phone ?? '' : '',
    addr: addr.length >= 6 ? c.addr ?? '' : '',
    cust: c.cust && c.cust !== '零售' ? c.cust : '',
  }
})
const hasMatchFields = computed(() => Boolean(matchFields.value.phone || matchFields.value.addr || matchFields.value.cust))
const match = computed<LegacyMatch | null>(() => {
  if (!props.compact || !matchActive.value || !hasMatchFields.value) return null
  const m = {
    phone: matchOn.phone ? matchFields.value.phone : '',
    addr: matchOn.addr ? matchFields.value.addr : '',
    cust: matchOn.cust ? matchFields.value.cust : '',
  }
  return m.phone || m.addr || m.cust ? m : null
})

function applyContext(next: LegacyWindowContext) {
  context.value = next
  matchOn.phone = true
  matchOn.addr = true
  matchOn.cust = true
  matchActive.value = true
  // 换了客户：日期回到近 6 个月
  Object.assign(filters, recentRange())
  selectedId.value = null
  if (next.tab) tab.value = next.tab
  focusGoodsId.value = next.goodsId
}

/* ── 列表 ── */
const segmentOptions = computed(() => {
  const counts = result.value?.segmentCounts
  const options = [
    { label: '全部', value: '', count: counts?.all },
    { label: '出库', value: 'out', count: counts?.out },
    { label: '退货', value: 'ret', count: counts?.ret },
    { label: '进货', value: 'in', count: counts?.in },
    { label: '其他', value: 'other', count: counts?.other, title: '换货、报损、报溢、成本调价、付款' },
  ]
  return result.value?.canViewCost === false ? options.filter(option => option.value !== 'in') : options
})
const rows = computed<LegacyBillRow[]>(() => result.value?.rows ?? [])
const total = computed(() => result.value?.total ?? 0)
const hasFilters = computed(() => Boolean(filters.segment || filters.from || filters.to || filters.showRed || filters.search))

let requestSeq = 0
async function load() {
  if (!status.value?.available) return
  const seq = ++requestSeq
  loading.value = true
  loadError.value = ''
  try {
    const data = await listLegacyBills({ ...filters, ...(match.value ?? {}), page: page.value, pageSize: pageSize.value })
    if (seq === requestSeq) result.value = data
  } catch (err) {
    if (seq === requestSeq) loadError.value = errMsg(err, '老单据读取失败')
  } finally {
    if (seq === requestSeq) loading.value = false
  }
}

function reload() {
  page.value = 1
  void load()
}
watch(() => [filters.segment, filters.from, filters.to, filters.showRed, JSON.stringify(match.value)], reload)

function setDateRange(range: { from?: string; to?: string }) {
  filters.from = range.from ?? ''
  filters.to = range.to ?? ''
}
function clearFilters() {
  Object.assign(filters, { segment: '', from: '', to: '', showRed: false, search: '' })
  reload()
}
function onPageChange(next: number) {
  page.value = next
  void load()
}
function onPageSizeChange(size: number) {
  pageSize.value = size
  reload()
}
function toggleRow(row: LegacyBillRow) {
  selectedId.value = selectedId.value === row.id ? null : row.id
}

/* ── 浮窗的动作 ── */
function popout() {
  void openLegacyWindow({})
}
const canHide = canHideLegacyWindow()
const hasControls = hasLegacyWindowControls()
const maximized = ref(false)
async function toggleMax() {
  maximized.value = await toggleLegacyMaximize()
}
function onTitleDblclick(event: MouseEvent) {
  if (hasControls && !(event.target as HTMLElement).closest('button')) void toggleMax()
}
function closeSelf() {
  void closeLegacySelf()
}
function hide() {
  void hideLegacyWindow(match.value ? context.value.label || '' : '')
}
const goodsIds = computed(() => context.value.goodsIds ?? [])
/** 标题栏副标题：说的是列表里现在看的是什么，不是浮窗打开时的那位客户 */
const titleSub = computed(() => {
  const search = filters.search.trim()
  const who = match.value ? (context.value.label || match.value.phone || match.value.addr || match.value.cust || '当前客户') : ''
  if (tab.value === 'goods') return who
  if (who && search) return `${who} · 搜索「${search}」`
  if (who) return who
  return search ? `搜索「${search}」` : '全部单据'
})

let stopContext: (() => void) | null = null
onMounted(async () => {
  try {
    status.value = await getLegacyStatus()
  } catch (err) {
    statusError.value = errMsg(err, '读取老系统数据失败')
    return
  }
  void load()
  if (props.compact) {
    // 开单页点按钮（open）一定换；开单页自动推送（push）只在开着「跟随」时换
    stopContext = onLegacyContext((next) => {
      if (next.source === 'push' && !follow.value) return
      applyContext(next)
    })
  }
})
onBeforeUnmount(() => stopContext?.())
// 浏览器里（不是桌面版）再点一次按钮是改这个窗口的地址
watch(() => route.fullPath, () => {
  if (props.compact && route.path === '/legacy-window') applyContext(contextFromQuery(route.query))
})

const descText = computed(() => {
  const s = status.value
  if (!s?.available) return ''
  return `${s.source || '来肯云商'} · ${s.firstDate} ～ ${s.lastDate} · 共 ${s.billCount.toLocaleString()} 张`
})
</script>

<template>
  <!-- ══════════ 浮窗（窄版） ══════════ -->
  <div v-if="compact" class="lgw">
    <!-- 标题栏：浮窗不带系统标题栏，这里画一条同主窗口样式的；空白处可拖动窗口 -->
    <header class="lgw-titlebar" @dblclick="onTitleDblclick">
      <FluentIcon name="history" :size="14" class="lgw-title-icon" />
      <span class="lgw-title">老系统单据</span>
      <span class="lgw-title-sub" :title="titleSub">来肯云商 · 只读<template v-if="titleSub"> · {{ titleSub }}</template></span>
      <span class="lgw-spacer" />
      <div v-if="hasControls" class="lgw-winctl" aria-label="窗口控制">
        <button v-if="canHide" type="button" class="lgw-winbtn" title="收起到主窗口右下角" @click="hide">
          <FluentIcon name="subtract" :size="12" />
        </button>
        <button type="button" class="lgw-winbtn" :title="maximized ? '还原' : '最大化'" @click="toggleMax">
          <FluentIcon :name="maximized ? 'square-multiple' : 'square'" :size="12" />
        </button>
        <button type="button" class="lgw-winbtn is-close" title="关闭" @click="closeSelf">
          <FluentIcon name="dismiss" :size="12" />
        </button>
      </div>
    </header>

    <div v-if="statusError" class="lgw-empty is-error">{{ statusError }}</div>
    <div v-else-if="status && !status.available" class="lgw-empty">这个门店没有老系统数据</div>
    <template v-else>
      <div class="lgw-match">
        <template v-if="match || (matchActive && hasMatchFields)">
          <span class="lgw-match-label">按当前单据匹配：</span>
          <button
            v-for="key in (['phone', 'addr', 'cust'] as const)" v-show="matchFields[key]" :key="key" type="button"
            class="lgw-chip" :class="{ 'is-off': !matchOn[key] }" :title="matchOn[key] ? '点一下不按这一项匹配' : '点一下恢复'"
            @click="matchOn[key] = !matchOn[key]"
          >
            <b>{{ HIT_LABEL[key] }}</b><span>{{ matchFields[key] }}</span>
          </button>
          <button type="button" class="lgw-link" @click="matchActive = false">清除筛选</button>
        </template>
        <template v-else>
          <span class="lgw-match-label">{{ hasMatchFields ? '显示全部老单据' : '当前单据没有可匹配的电话 / 地址，显示全部老单据' }}</span>
          <button v-if="hasMatchFields" type="button" class="lgw-link" @click="matchActive = true">按当前单据匹配</button>
        </template>
        <span class="lgw-spacer" />
        <label class="lgw-follow" title="开单页换了客户，这里跟着换">
          <input v-model="follow" type="checkbox">跟随开单页
        </label>
      </div>

      <div class="lgw-tabs" role="tablist">
        <button type="button" role="tab" :class="{ 'is-on': tab === 'bills' }" :aria-selected="tab === 'bills'" @click="tab = 'bills'">
          单据 <span class="tnum">{{ total }}</span>
        </button>
        <button type="button" role="tab" :class="{ 'is-on': tab === 'goods' }" :aria-selected="tab === 'goods'" @click="tab = 'goods'">商品价格</button>
      </div>

      <LegacyGoodsPrices v-if="tab === 'goods'" :match="match" :goods-ids="goodsIds" :focus-goods-id="focusGoodsId" />

      <template v-else>
        <LegacyBillDetail v-if="selectedId" class="lgw-detail" :bill-id="selectedId" compact @close="selectedId = null" />
        <template v-else>
          <div class="lgw-filters">
            <FilterBar aria-label="筛选老单据" :clearable="hasFilters" @clear="clearFilters">
              <SegFilter v-model="filters.segment as any" :options="segmentOptions" label="单据类型" />
              <DateRangeFilter :from="filters.from" :to="filters.to" :presets="DATE_PRESETS" @change="setDateRange" />
              <FilterToggle v-model="filters.showRed" label="显示红冲单" />
              <template #search>
                <SearchBox v-model="filters.search" placeholder="单号 / 联系人 / 电话 / 地址 / 备注 / 编号 / 货号" :debounce="300" @search="reload" />
              </template>
            </FilterBar>
          </div>
          <div class="lgw-list">
            <div v-if="loadError" class="lgw-empty is-error">{{ loadError }}</div>
            <div v-else-if="loading && !result" class="lgw-empty">正在读取…</div>
            <div v-else-if="!rows.length" class="lgw-empty">
              <template v-if="match && (filters.from || filters.to)">这段时间里没有这位客户的老单据<br>可以把日期改成「全部日期」再看</template>
              <template v-else-if="match">老系统里没有这位客户的单据<br>可以点上面「清除筛选」再搜索</template>
              <template v-else>没有符合条件的老单据</template>
            </div>
            <table v-else class="lgw-table">
              <colgroup>
                <col class="w-date"><col class="w-code"><col class="w-who"><col><col class="w-amount">
              </colgroup>
              <thead>
                <tr><th>日期</th><th>单号</th><th>联系人 / 电话</th><th>地址 / 备注</th><th class="lg-num">金额</th></tr>
              </thead>
              <tbody>
                <tr
                  v-for="row in rows" :key="row.id" :class="{ 'is-red': row.red }" tabindex="0"
                  @click="toggleRow(row)" @keydown.enter="toggleRow(row)"
                >
                  <td class="tnum lgw-date">{{ row.date }}</td>
                  <td>
                    <div class="lgw-code tnum">{{ row.code }}</div>
                    <div class="lgw-sub">
                      <span class="lg-type" :class="legacyTypeTone(row.type)">{{ row.typeLabel }}</span>
                      <span v-if="row.red" class="lg-red">{{ RED_LABEL[row.red] }}</span>
                    </div>
                  </td>
                  <td>
                    <div class="lgw-line" title="联系人">
                      <FluentIcon name="person" :size="12" class="lgw-line-icon" /><span class="lgw-clip">{{ legacyWho(row) }}</span>
                    </div>
                    <div v-if="row.phone" class="lgw-line lgw-phone" title="电话">
                      <FluentIcon name="phone" :size="12" class="lgw-line-icon" /><span class="tnum lgw-clip">{{ row.phone }}</span>
                    </div>
                  </td>
                  <td>
                    <div v-if="row.addr" class="lgw-line" title="地址">
                      <FluentIcon name="location" :size="12" class="lgw-line-icon" /><span class="lgw-wrap">{{ row.addr }}</span>
                    </div>
                    <div v-if="row.remark" class="lgw-line lgw-remark" title="单据备注">
                      <FluentIcon name="note" :size="12" class="lgw-line-icon" /><span class="lgw-wrap">{{ row.remark }}</span>
                    </div>
                    <div v-if="!row.addr && !row.remark" class="lgw-none">—</div>
                  </td>
                  <td class="lg-num lgw-amount" :class="{ 'lg-neg': row.amount < 0 }">{{ legacyMoney(row.amount) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <footer v-if="total > pageSize" class="lgw-foot">
            <Pagination compact :total="total" :page="page" :page-size="pageSize" @change="onPageChange" @update:page-size="onPageSizeChange" />
          </footer>
        </template>
      </template>
    </template>
  </div>

  <!-- ══════════ 查询页（宽版） ══════════ -->
  <div v-else class="sk-page">
    <header class="sk-bar" :class="{ 'has-tabs': status?.available }" role="region" aria-label="老系统单据">
      <div class="sk-bar-row">
        <div class="lgv-meta">
          <span class="lgv-ro">只读</span>
          <span class="sk-desc">{{ descText || '老系统（来肯云商）的历史单据' }}</span>
        </div>
        <div v-if="status?.available && pageTab === 'bills'" class="sk-actions">
          <Button size="small" severity="secondary" outlined title="开一个浮在上面的小窗口，可以拖到第二块屏幕" @click="popout">
            <FluentIcon name="arrow-up-right" :size="14" />
            <span>在新窗口打开</span>
          </Button>
        </div>
      </div>
      <PageTabs v-if="status?.available" v-model="pageTab" :tabs="pageTabs" aria-label="老系统单据页签" />
    </header>

    <div v-if="statusError" class="sk-empty"><strong>{{ statusError }}</strong></div>
    <div v-else-if="status && !status.available" class="sk-empty">
      <strong>这个门店没有老系统数据</strong>
      <span>老系统单据只导入了渝北店</span>
    </div>

    <LegacyGoodsCatalog v-if="status?.available && goodsMounted" v-show="pageTab === 'goods'" />

    <div v-if="status?.available" v-show="pageTab === 'bills'" class="lgv-pane">
      <FilterBar aria-label="筛选老单据" :clearable="hasFilters" @clear="clearFilters">
        <SegFilter v-model="filters.segment as any" :options="segmentOptions" label="单据类型" />
        <DateRangeFilter :from="filters.from" :to="filters.to" :presets="DATE_PRESETS" @change="setDateRange" />
        <FilterToggle v-model="filters.showRed" label="显示红冲单" title="红冲单是老系统冲销时生成的负数单，默认不列；被冲的原单照常列，标「已红冲」" />
        <template #search>
          <SearchBox v-model="filters.search" placeholder="搜索单号 / 联系人 / 电话 / 地址 / 备注 / 编号 / 货号" :debounce="300" @search="reload" />
        </template>
      </FilterBar>

      <section class="sk-card" aria-label="老单据列表">
        <header class="sk-card-head">
          <div>
            <h2 class="sk-card-title">单据</h2>
            <p class="sk-card-sub">日期新→旧 · 点一行在右侧看明细</p>
          </div>
          <span class="sk-count">共 <strong>{{ total.toLocaleString() }}</strong> 张</span>
        </header>

        <div class="lgv-body" :class="{ 'has-detail': selectedId }">
          <div class="sk-scroll">
            <div v-if="loadError" class="sk-empty"><strong>{{ loadError }}</strong></div>
            <div v-else-if="loading && !result" class="sk-empty"><span>正在读取…</span></div>
            <div v-else-if="!rows.length" class="sk-empty">
              <strong>没有符合条件的老单据</strong>
              <button v-if="hasFilters" type="button" class="sk-clear" @click="clearFilters">清除筛选</button>
            </div>
            <table v-else class="sk-table lgv-table">
              <thead>
                <tr>
                  <th class="c-date">日期</th>
                  <th class="c-code">单号</th>
                  <th class="c-type">类型</th>
                  <th class="c-who">客户 / 联系人</th>
                  <th class="c-phone c-side">电话</th>
                  <th class="c-wide">地址</th>
                  <th class="c-wide">备注</th>
                  <th class="c-wide">商品摘要</th>
                  <th class="num c-qty c-side">数量</th>
                  <th class="num c-amount">金额</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="row in rows" :key="row.id" class="is-row"
                  :class="{ 'is-selected': selectedId === row.id, 'is-red': row.red }"
                  tabindex="0" @click="toggleRow(row)" @keydown.enter="toggleRow(row)"
                >
                  <td class="tnum lgv-date">{{ row.date }}</td>
                  <td class="tnum lgv-code">{{ row.code }}</td>
                  <td class="nowrap">
                    <span class="lg-type" :class="legacyTypeTone(row.type)">{{ row.typeLabel }}</span>
                    <span v-if="row.red" class="lg-red">{{ RED_LABEL[row.red] }}</span>
                  </td>
                  <td>
                    <div class="lgv-clip lgv-who">{{ legacyWho(row) }}</div>
                    <div v-if="row.contact && legacyCustomerName(row)" class="lgv-clip lgv-sub-who">{{ legacyCustomerName(row) }}</div>
                  </td>
                  <td class="tnum muted lgv-clip c-side" :title="row.phone">{{ row.phone }}</td>
                  <td class="muted c-wide"><div class="lgv-clip" :title="row.addr">{{ row.addr }}</div></td>
                  <td class="muted c-wide"><div class="lgv-clip" :title="row.remark">{{ row.remark }}</div></td>
                  <td class="c-wide"><div class="lgv-clip" :title="row.goodsSummary">{{ row.goodsSummary }}</div></td>
                  <td class="num c-side">{{ legacyQty(row.qty) }}</td>
                  <td class="num lgv-amount" :class="{ 'lg-neg': row.amount < 0 }">{{ legacyMoney(row.amount) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <aside v-if="selectedId" class="lgv-detail" aria-label="单据明细">
            <LegacyBillDetail :bill-id="selectedId" @close="selectedId = null" />
          </aside>
        </div>

        <footer class="sk-foot">
          <span>老系统的单据只能查看，不能修改</span>
          <Pagination :total="total" :page="page" :page-size="pageSize" @change="onPageChange" @update:page-size="onPageSizeChange" />
        </footer>
      </section>
    </div>
  </div>
</template>

<style scoped src="../components/stock/stock-page.css"></style>
<style scoped src="../components/legacy/legacy.css"></style>
<style scoped>
/* ── 查询页（ERPNext 极简白底 + 细线分割 + 主次排版） ── */
.lgv-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.lgv-ro {
  font-size: var(--fui-fs-xs);
  padding: 0 8px;
  line-height: 18px;
  border: none;
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
}
.sk-actions :deep(.p-button) { gap: 6px; }
/* 「单据」页签的内容：过滤栏 + 列表，高度撑满（同库存管理的 .sk-pane） */
.lgv-pane { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 12px; }
.lgv-body { flex: 1; min-height: 0; display: flex; }
.lgv-body > .sk-scroll { flex: 1; min-width: 0; }
.lgv-detail {
  width: 52%;
  flex-shrink: 0;
  overflow: auto;
  border-left: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-1);
}

.lgv-table { table-layout: fixed; min-width: 1100px; }
.lgv-table thead th { font-weight: 500; color: var(--fui-text-3); }
.lgv-table tbody td { padding: 10px 12px; color: var(--fui-text-2); vertical-align: middle; }
.lgv-table th:first-child,
.lgv-table td:first-child { padding-left: 16px; }
.lgv-table th:last-child,
.lgv-table td:last-child { padding-right: 16px; }
.sk-foot { padding: 6px 16px; }

.has-detail .lgv-table { min-width: 0; }
/* 右侧开着明细时，列表只留日期、单号、类型、客户、金额 */
.has-detail .c-wide, .has-detail .c-side { display: none; }
.lgv-table .c-date { width: 104px; }
.lgv-table .c-code { width: 180px; }
.lgv-table .c-type { width: 136px; }
.lgv-table .c-who { width: 140px; }
.lgv-table .c-phone { width: 140px; }
.lgv-table .c-qty { width: 80px; }
.lgv-table .c-amount { width: 112px; }
.has-detail .lgv-table .c-date { width: 92px; }
.has-detail .lgv-table .c-code { width: 152px; }
.has-detail .lgv-table .c-type { width: 120px; }
.has-detail .lgv-table .c-who { width: auto; min-width: 96px; }
.has-detail .lgv-table .c-amount { width: 96px; }

.lgv-clip { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lgv-date { color: var(--fui-text-3); font-size: var(--fui-fs-sm); }
.lgv-code { color: var(--fui-text-1); font-weight: 500; }
.lgv-who { color: var(--fui-text-1); font-weight: 500; }
.lgv-sub-who { margin-top: 2px; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.lgv-amount { font-weight: 600; color: var(--fui-text-1); }
.lgv-amount.lg-neg { color: var(--fui-danger-fg); }

/* 选中行：不用整行蓝色底块，用左侧 3px 品牌细线 + 极浅悬停底色标出 */
.sk-table tbody tr.is-selected td { background: var(--fui-neutral-bg-2); }
.sk-table tbody tr.is-selected td:first-child { box-shadow: inset 3px 0 0 var(--fui-brand); }
.sk-table tbody tr.is-selected .lgv-code { color: var(--fui-brand); font-weight: 600; }

.sk-table tbody tr.is-red td,
.sk-table tbody tr.is-red .lgv-code,
.sk-table tbody tr.is-red .lgv-who,
.sk-table tbody tr.is-red .lgv-amount { color: var(--fui-text-3); font-weight: 400; }
.sk-table tbody tr.is-red .lgv-amount.lg-neg { color: var(--fui-danger-fg); }

/* ── 浮窗 ── */
.lgw {
  height: 100vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font-size: var(--fui-fs-sm);
}
/* 标题栏：同主窗口顶栏（AppTopBar）的高度和窗口按钮；空白处拖动窗口 */
.lgw-titlebar {
  height: 36px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  padding-left: 16px;
  background: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-subtle);
  user-select: none;
  -webkit-app-region: drag;
}
.lgw-title-icon { color: var(--fui-text-3); }
.lgw-title { font-size: var(--fui-fs-sm); font-weight: 600; color: var(--fui-text-1); white-space: nowrap; }
.lgw-title-sub { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.lgw-winctl { display: inline-flex; align-self: stretch; -webkit-app-region: no-drag; }
.lgw-winbtn {
  width: 40px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}
.lgw-winbtn:hover { background: var(--fui-neutral-hover); color: var(--fui-text-1); }
.lgw-winbtn.is-close:hover { background: var(--fui-danger-bg); color: var(--fui-danger-fg); }
.lgw-match {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 10px 16px;
  background: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  flex-shrink: 0;
}
.lgw-spacer { flex: 1; }
.lgw-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--fui-brand-border);
  border-radius: var(--fui-radius-full);
  background: transparent;
  color: var(--fui-brand);
  font: inherit;
  font-size: var(--fui-fs-xs);
  cursor: pointer;
}
.lgw-chip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 200px; }
.lgw-chip.is-off {
  border-color: var(--fui-stroke-2);
  background: transparent;
  color: var(--fui-text-3);
  text-decoration: line-through;
}
.lgw-link { border: 0; background: transparent; padding: 0 4px; color: var(--fui-brand); font: inherit; font-size: var(--fui-fs-xs); cursor: pointer; }
.lgw-link:hover { text-decoration: underline; }
.lgw-follow { display: inline-flex; align-items: center; gap: 4px; color: var(--fui-text-2); cursor: pointer; white-space: nowrap; }
.lgw-follow input { margin: 0; accent-color: var(--fui-brand); }
.lgw-tabs { display: flex; gap: 24px; padding: 0 16px; border-bottom: 1px solid var(--fui-stroke-2); flex-shrink: 0; }
.lgw-tabs button {
  position: relative;
  height: 36px;
  border: 0;
  background: transparent;
  padding: 0;
  font: inherit;
  font-size: var(--fui-fs-base);
  font-weight: 500;
  color: var(--fui-text-3);
  cursor: pointer;
}
.lgw-tabs button:hover { color: var(--fui-text-1); }
.lgw-tabs button.is-on { color: var(--fui-text-1); font-weight: 600; }
.lgw-tabs button.is-on::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 2px;
  background: var(--fui-brand);
}
.lgw-filters { padding: 8px 16px; border-bottom: 1px solid var(--fui-stroke-2); flex-shrink: 0; }
.lgw-filters :deep(.fbar-search) { flex: 1 1 100%; max-width: none; }
.lgw-filters :deep(.fbar-search .pm-search-box) { max-width: none; }
.lgw-list { flex: 1; min-height: 0; overflow: auto; }
.lgw-detail { flex: 1; min-height: 0; overflow: auto; }
/* 单据表格：日期 | 单号（下面类型）| 联系人 / 电话 | 地址 / 备注 | 金额 */
.lgw-table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: var(--fui-fs-sm); }
.lgw-table .w-date { width: 88px; }
.lgw-table .w-code { width: 168px; }
.lgw-table .w-who { width: 120px; }
.lgw-table .w-amount { width: 96px; }
.lgw-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  padding: 8px;
  background: var(--fui-table-header-bg);
  border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  text-align: left;
  white-space: nowrap;
}
.lgw-table th.lg-num { text-align: right; }
.lgw-table td { padding: 10px 8px; border-bottom: 1px solid var(--fui-stroke-subtle); vertical-align: top; color: var(--fui-text-2); }
.lgw-table th:first-child,
.lgw-table td:first-child { padding-left: 16px; }
.lgw-table th:last-child,
.lgw-table td:last-child { padding-right: 16px; }
.lgw-table tbody tr { cursor: pointer; }
.lgw-table tbody tr:hover td { background: var(--fui-neutral-hover); }
.lgw-table tbody tr:focus-visible { outline: 1px solid var(--fui-stroke-focus-1); outline-offset: -1px; }
.lgw-table tbody tr.is-red td,
.lgw-table tbody tr.is-red .lgw-code,
.lgw-table tbody tr.is-red .lgw-amount { color: var(--fui-text-3); font-weight: 400; }
.lgw-table tbody tr.is-red .lgw-amount.lg-neg { color: var(--fui-danger-fg); }
.lgw-date { color: var(--fui-text-3); white-space: nowrap; }
.lgw-code { font-weight: 500; color: var(--fui-text-1); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.lgw-sub { display: flex; align-items: center; gap: 4px; min-width: 0; margin-top: 2px; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.lgw-sub .lg-red { margin-left: 0; }
.lgw-clip { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* 联系人、电话、地址、备注各占一行，前面用图标标明是哪项 */
.lgw-line { display: flex; align-items: flex-start; gap: 4px; min-width: 0; }
.lgw-line + .lgw-line { margin-top: 2px; }
.lgw-line-icon { margin-top: 2px; color: var(--fui-text-3); }
.lgw-phone, .lgw-remark { color: var(--fui-text-2); }
/* 地址是认人的主要依据，备注里也常写着出货地址：都写全，长的折行 */
.lgw-wrap { min-width: 0; overflow-wrap: anywhere; }
.lgw-none { color: var(--fui-text-disabled); }
.lgw-amount { font-weight: 600; color: var(--fui-text-1); }
.lgw-amount.lg-neg { color: var(--fui-danger-fg); }
.lgw-foot { padding: 6px 16px; border-top: 1px solid var(--fui-stroke-2); background: var(--fui-table-footer-bg); flex-shrink: 0; }
.lgw-empty { padding: 48px 20px; text-align: center; color: var(--fui-text-3); line-height: 1.8; }
.lgw-empty.is-error { color: var(--fui-danger-fg); }
</style>
