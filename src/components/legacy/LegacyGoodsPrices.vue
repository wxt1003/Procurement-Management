<script setup lang="ts">
/**
 * 浮窗的「商品价格」页签：某个商品在老系统里卖过的价格。
 * 默认显示开单页点「老价」的那个商品（没点过就是单据明细里第一个能对上的），按编号文字对到老商品。
 * 上方一条整宽的搜索框，可以搜别的老编号 / 货号；搜索框尾部的 × 清空并回到默认商品。
 * 不另放「清除筛选」按钮：它一出一隐，搜索框跟着忽长忽短（2026-10-21 用户定）。
 * 以前搜索框前面还有一排编号按钮，和下面的商品标题重复，2026-10-21 用户要求去掉；
 * 老系统同一编号有几个货号时，在商品标题后面切换。
 * 顶上三格：这位客户上次、最近一次售价、最近 10 次区间（不含 0 元）。
 * 表格里这位客户的记录底色标出来。进货记录和成本价只给能看成本的账号。
 */
import { computed, ref, watch } from 'vue'
import SearchBox from '../common/SearchBox.vue'
import {
  getLegacyGoodsPrices,
  legacyGoodsForNew,
  searchLegacyGoods,
  type LegacyGoodsOption,
  type LegacyGoodsPrices,
  type LegacyMatch,
} from '../../services/legacyService'
import { errMsg } from '../../utils/errors'
import { legacyMoney, legacyQty, legacyTypeTone } from './legacyFormat'

const props = defineProps<{
  match: LegacyMatch | null
  /** 当前单据明细里的新系统商品 */
  goodsIds: number[]
  /** 打开时定位到哪个新系统商品（出库单明细上点「老价」） */
  focusGoodsId?: number
}>()

const options = ref<LegacyGoodsOption[]>([])
const searchText = ref('')
const searchResults = ref<LegacyGoodsOption[]>([])
const gid = ref<number | null>(null)
/** 从搜索里挑的商品；为 null 时显示默认商品 */
const picked = ref<LegacyGoodsOption | null>(null)
const prices = ref<LegacyGoodsPrices | null>(null)
const loading = ref(false)
const error = ref('')

watch(() => props.goodsIds.join(','), async () => {
  try {
    options.value = await legacyGoodsForNew(props.goodsIds)
  } catch (err) {
    options.value = []
    error.value = errMsg(err, '读取商品失败')
  }
  // 开单页明细变了：没在看搜出来的商品时跟着换默认商品
  if (!picked.value) gid.value = defaultGid()
}, { immediate: true })

watch(() => props.focusGoodsId, pickFocus)

/** 默认商品：开单页点「老价」的那个，没有就是单据明细里第一个能对上的 */
function defaultGid() {
  const focused = props.focusGoodsId ? options.value.find(option => option.goodsId === props.focusGoodsId) : null
  return focused?.gid ?? options.value[0]?.gid ?? null
}

function pickFocus() {
  // 开单页点了「老价」：换成那个商品，之前搜的作废
  picked.value = null
  searchText.value = ''
  searchResults.value = []
  gid.value = defaultGid()
}

function clearFilter() {
  picked.value = null
  searchText.value = ''
  searchResults.value = []
  gid.value = defaultGid()
}

async function onSearch(text?: string) {
  const value = (text ?? '').trim()
  // 搜索框的 × 也算清除：回到默认商品
  if (!value) { clearFilter(); return }
  try {
    searchResults.value = await searchLegacyGoods(value)
  } catch (err) {
    error.value = errMsg(err, '搜索失败')
  }
}

function pick(option: LegacyGoodsOption) {
  picked.value = option
  gid.value = option.gid
  searchResults.value = []
  // 搜索框里留着挑中的编号，看得出现在是搜出来的
  searchText.value = option.name
}

/** 同一个编号在老系统里的几个货号（不同批进货），在标题后面切换 */
const siblings = computed(() => {
  const name = goods.value?.name.toUpperCase()
  if (!name) return []
  const list = [...options.value, ...(picked.value ? [picked.value] : [])]
    .filter(option => option.name.toUpperCase() === name)
  return list.filter((option, index) => list.findIndex(item => item.gid === option.gid) === index)
})

let requestSeq = 0
watch([gid, () => JSON.stringify(props.match ?? {})], async () => {
  if (gid.value == null) { prices.value = null; return }
  const seq = ++requestSeq
  loading.value = true
  error.value = ''
  try {
    const result = await getLegacyGoodsPrices(gid.value, props.match ?? {})
    if (seq === requestSeq) prices.value = result
  } catch (err) {
    if (seq === requestSeq) { prices.value = null; error.value = errMsg(err, '读取价格失败') }
  } finally {
    if (seq === requestSeq) loading.value = false
  }
}, { immediate: true })

const goods = computed(() => prices.value?.goods ?? null)
const who = (row: { contact: string; partner: string }) => row.contact || row.partner
</script>

<template>
  <div class="lgp">
    <div class="lgp-bar">
      <div class="lgp-search">
        <SearchBox v-model="searchText" placeholder="搜老编号 / 货号" :debounce="300" @search="onSearch" />
        <div v-if="searchResults.length" class="lgp-results" role="listbox">
          <button v-for="option in searchResults" :key="option.gid" type="button" class="lgp-result" @click="pick(option)">
            <span>{{ option.name }}</span>
            <span class="lg-muted">{{ [option.gcode, option.spec].filter(Boolean).join(' · ') }}</span>
          </button>
        </div>
      </div>
    </div>

    <div v-if="!options.length && gid == null" class="lgp-empty">
      当前单据里的商品在老系统里都没有记录。<br>可以在上面搜老编号、货号查价格。
    </div>
    <div v-else-if="error" class="lgp-empty is-error">{{ error }}</div>
    <div v-else-if="loading && !prices" class="lgp-empty">正在读取…</div>

    <template v-else-if="prices && goods">
      <div class="lgp-title">
        <b>{{ goods.name }}</b>
        <span class="lg-muted">货号</span>
        <template v-if="siblings.length > 1">
          <button
            v-for="option in siblings" :key="option.gid" type="button" class="lgp-gcode" :class="{ 'is-on': option.gid === gid }"
            title="老系统里同一个编号的不同货号" @click="gid = option.gid"
          >{{ option.gcode }}</button>
        </template>
        <span v-else class="lg-muted tnum">{{ goods.gcode }}</span>
        <span v-if="goods.spec" class="lg-muted">· {{ goods.spec }}</span>
      </div>
      <div class="lgp-cards">
        <div class="lgp-card">
          <div class="lgp-k">这位客户上次</div>
          <div class="lgp-v">{{ prices.lastForCustomer ? legacyMoney(prices.lastForCustomer.price) : '—' }}</div>
          <div class="lgp-s">
            <template v-if="prices.lastForCustomer">{{ prices.lastForCustomer.date }} · {{ legacyQty(prices.lastForCustomer.qty) }} {{ prices.lastForCustomer.unit }}</template>
            <template v-else>{{ match ? '没买过' : '未按客户匹配' }}</template>
          </div>
        </div>
        <div class="lgp-card">
          <div class="lgp-k">最近一次售价</div>
          <div class="lgp-v">{{ prices.lastSale ? legacyMoney(prices.lastSale.price) : '—' }}</div>
          <div class="lgp-s">{{ prices.lastSale?.date ?? '' }}</div>
        </div>
        <div class="lgp-card">
          <div class="lgp-k">最近 {{ prices.recentRange?.count ?? 10 }} 次区间</div>
          <div class="lgp-v">
            <template v-if="prices.recentRange">{{ legacyMoney(prices.recentRange.min) }} ~ {{ legacyMoney(prices.recentRange.max) }}</template>
            <template v-else>—</template>
          </div>
          <div class="lgp-s">不含 0 元</div>
        </div>
      </div>

      <table v-if="prices.rows.length" class="lgp-table">
        <thead>
          <tr>
            <th>日期</th><th>类型</th><th>客户 / 联系人</th><th>色号</th>
            <th class="lg-num">数量</th><th class="lg-num">单价</th>
            <th v-if="prices.canViewCost" class="lg-num">成本价</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in prices.rows" :key="`${row.billId}-${row.date}-${row.pattern}-${row.qty}`" :class="{ 'is-mine': row.hits.length }" :title="row.code">
            <td class="tnum">{{ row.date }}</td>
            <td><span class="lg-type" :class="legacyTypeTone(row.type)">{{ row.typeLabel }}</span></td>
            <td>{{ who(row) }} <span v-if="row.hits.length" class="lg-hit">这位客户</span></td>
            <td>{{ row.pattern }}</td>
            <td class="lg-num">{{ legacyQty(row.qty) }}</td>
            <td class="lg-num">{{ legacyMoney(row.price) }}</td>
            <td v-if="prices.canViewCost" class="lg-num lg-muted">{{ legacyMoney(row.cost) }}</td>
          </tr>
        </tbody>
      </table>
      <div v-else class="lgp-empty">老系统里没卖过这个商品</div>
    </template>
  </div>
</template>

<style scoped src="./legacy.css"></style>
<style scoped>
.lgp { padding: 12px; overflow: auto; flex: 1; min-height: 0; }
.lgp-bar { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
.lgp-gcode {
  height: 20px; padding: 0 6px; border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-2); font: inherit; font-size: var(--fui-fs-xs);
  font-family: var(--fui-font-number); cursor: pointer;
}
.lgp-gcode:hover { background: var(--fui-neutral-hover); }
.lgp-gcode.is-on { border-color: var(--fui-brand-border); background: var(--fui-brand-subtle); color: var(--fui-brand); }
.lgp-search { position: relative; flex: 1; min-width: 0; display: flex; }
/* 搜索框占满整行（SearchBox 默认最宽 430px） */
.lgp-search :deep(.pm-search-box) { max-width: none; }
.lgp-results {
  position: absolute; top: 100%; left: 0; right: 0; z-index: var(--fui-z-popover); margin-top: 4px; max-height: 280px; overflow: auto;
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md); background: var(--fui-neutral-bg-1); box-shadow: var(--fui-shadow-flyout);
}
.lgp-result {
  display: flex; gap: 8px; width: 100%; padding: 8px 10px; border: 0; background: transparent; text-align: left;
  font: inherit; font-size: var(--fui-fs-sm); color: var(--fui-text-1); cursor: pointer;
}
.lgp-result:hover { background: var(--fui-neutral-hover); }
.lgp-title { display: flex; flex-wrap: wrap; gap: 6px; align-items: baseline; margin-bottom: 8px; font-size: var(--fui-fs-sm); color: var(--fui-text-1); }
.lgp-cards { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin-bottom: 12px; }
.lgp-card { border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md); padding: 8px 10px; min-width: 0; }
.lgp-k { font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.lgp-v { font-family: var(--fui-font-number); font-size: var(--fui-fs-md); font-weight: 600; color: var(--fui-text-1); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.lgp-s { font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.lgp-table { width: 100%; border-collapse: collapse; font-size: var(--fui-fs-sm); }
.lgp-table th {
  position: sticky; top: 0; padding: 6px; background: var(--fui-neutral-bg-2); border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3); font-size: var(--fui-fs-xs); font-weight: 600; text-align: left; white-space: nowrap;
}
.lgp-table th.lg-num { text-align: right; }
.lgp-table td { padding: 6px; border-bottom: 1px solid var(--fui-stroke-subtle); color: var(--fui-text-1); }
.lgp-table tr.is-mine td { background: var(--fui-brand-subtle); }
.lgp-empty { padding: 32px 0; text-align: center; color: var(--fui-text-3); font-size: var(--fui-fs-sm); line-height: 1.8; }
.lgp-empty.is-error { color: var(--fui-danger-fg); }
</style>
