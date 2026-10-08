<script setup lang="ts">
/**
 * 出库单明细录入：顶部一个编号搜索框 + 可编辑明细表。
 *
 * · 输入编号回车：唯一命中直接加一行（数量默认 1，光标落在这一行的数量框上），多个色号列出来挑一个。
 *   数量、单价都在明细行里直接改，不再有单独的数量 / 单价 / 加入明细。
 * · **色号即批次**。库存维度是 (编号, 色号, 仓库)，选商品时连色号一起选，
 *   候选里直接显示每个色号的库位、单价和可用量，录单员不用另开库存页。
 * · 系统没查到价的商品，单价先放 0 并提示去行里填；取价来源（客户价位、该客最近价）放在单价框的悬停提示里。
 *   手改单价只影响本单，来源转「手填」并落库。
 * · 明细表不单列「可用」：超量时数量框标红、悬停看可用量，页头提示条统一列出。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { searchSalesGoods } from '../../services/salesService'
import { useAppToast } from '../../composables/useAppToast'
import { formatMoney } from '../../utils/money'
import { conversionRowOf, lineCents, type SalesDraftItem } from './salesDraft'
import type { SalesGoodsOption } from '../../types'
import SalesGoodsAdvancedSearch from './SalesGoodsAdvancedSearch.vue'
import { useColorLabel } from '../../composables/useColorLabel'
import { useSalesConversion } from '../../composables/useSalesConversion'

const { colorLabel } = useColorLabel()
const { conversionOf, conversionTip } = useSalesConversion()

const props = defineProps<{
  customerId: number
  warehouseId: number
}>()

const items = defineModel<SalesDraftItem[]>({ required: true })

/** 每行的折合（和 items 下标对齐），改数量时跟着变；没有换算资料的行是 null */
const conversions = computed(() => items.value.map(item => conversionOf(conversionRowOf(item))))

const appToast = useAppToast()

const code = ref('')
/** 搜到的全部候选；页面上显示的见 shownOptions（可能隐藏了可用量为 0 的） */
const options = ref<SalesGoodsOption[]>([])
const codeRef = ref<HTMLInputElement | null>(null)
const popRef = ref<HTMLElement | null>(null)
const tableRef = ref<HTMLElement | null>(null)
const advancedVisible = ref(false)
/**
 * 候选里隐藏可用量为 0 的批次。开单时一直生效：记在本机，换单、刷新都保留；
 * 模块级共用一份，同时开着几个编辑器也一致。
 */
const HIDE_ZERO_KEY = 'pm.sales.hideZeroStock'
const hideZeroStock = ref(readHideZero())
function readHideZero() {
  try { return localStorage.getItem(HIDE_ZERO_KEY) === '1' } catch { return false }
}
const shownOptions = computed(() => hideZeroStock.value ? options.value.filter(option => option.availableQty > 0) : options.value)
watch(hideZeroStock, on => {
  try { localStorage.setItem(HIDE_ZERO_KEY, on ? '1' : '0') } catch { /* 存不下下次回到默认 */ }
})
const advancedCode = ref('')

/** 回车识别编号：唯一命中直接加行，多个色号列出来挑，一个都没有就地提示 */
async function recognize() {
  const keyword = code.value.trim()
  options.value = []
  if (!keyword) return
  if (!props.customerId) {
    appToast.warn('请先选择客户', '单价要按客户取，先选客户再录商品', 2500)
    return
  }
  try {
    const results = await searchSalesGoods(keyword, props.customerId, props.warehouseId)
    const shown = hideZeroStock.value ? results.filter(option => option.availableQty > 0) : results
    if (shown.length === 1) pick(shown[0])
    // 等结果回来的这会儿人已经点到别处去了：不再弹一个没人要的列表（回车可以重新识别）。
    // 过滤后一个都不剩也弹出来（列表里说明原因，底部能取消隐藏）
    else if (results.length) options.value = document.activeElement === codeRef.value ? results : []
    else appToast.warn('没有匹配的编号', keyword, 2500)
  } catch (err) {
    appToast.error('搜索失败', err)
  }
}

/**
 * 编号列表用 fixed 定位，按输入框的位置算：单据外框是 overflow:hidden（圆角），明细还没几行时
 * absolute 的列表会被外框在底边截掉。top 贴着输入框下边框，放不下 160px 就翻到上边。
 */
const popStyle = ref<Record<string, string>>({})
function placePop() {
  const input = codeRef.value
  if (!input || !options.value.length) return
  const rect = input.getBoundingClientRect()
  const below = window.innerHeight - rect.bottom - 12
  const above = rect.top - 12
  const flip = below < 160 && above > below
  const maxHeight = Math.max(120, Math.min(360, flip ? above : below))
  popStyle.value = {
    // 窄屏放不下 692px 就往左靠，不伸出窗口右边
    left: `${Math.round(Math.max(8, Math.min(rect.left, window.innerWidth - 692 - 12)))}px`,
    maxHeight: `${Math.round(maxHeight)}px`,
    ...(flip ? { bottom: `${Math.round(window.innerHeight - rect.top + 2)}px` } : { top: `${Math.round(rect.bottom + 2)}px` }),
  }
}
watch(() => options.value.length, count => { if (count) void nextTick(placePop) })
onMounted(() => {
  window.addEventListener('resize', placePop)
  window.addEventListener('scroll', placePop, true)
})
onBeforeUnmount(() => {
  window.removeEventListener('resize', placePop)
  window.removeEventListener('scroll', placePop, true)
})

/** 编号列表只在编号框（或列表自己）有焦点时开着：焦点去了别处就收起，不用非得选一个 */
function closeOptionsUnlessInside(next: EventTarget | null) {
  if (next instanceof Node && (popRef.value?.contains(next) || next === codeRef.value)) return
  options.value = []
}

/** 品牌、供货商合成一列：「品牌 · 供货商」，缺哪个就只显示另一个，都没有显示「—」 */
function brandSupplier(option: SalesGoodsOption) {
  return [option.brand, option.supplierName].filter(Boolean).join(' · ') || '—'
}

const rowKey = (goodsId: number, colorCode: string) => `${goodsId}|${colorCode}`

/** 把光标放到某一行的数量 / 单价框上（并选中里面的内容，直接打字就是覆盖） */
async function focusRow(goodsId: number, colorCode: string, field: 'qty' | 'price') {
  await nextTick()
  const row = [...(tableRef.value?.querySelectorAll<HTMLElement>('tr[data-row]') ?? [])]
    .find(el => el.dataset.row === rowKey(goodsId, colorCode))
  const input = row?.querySelector<HTMLInputElement>(`.${field}-input`)
  input?.focus()
  input?.select()
}

/** 选中一个商品 = 直接加一行（数量默认 1，由用户在行里改） */
function pick(option: SalesGoodsOption) {
  options.value = []
  code.value = ''
  const existing = items.value.find(item => item.goodsId === option.goodsId && item.colorCode === option.colorCode)
  if (existing) {
    // 同一 (编号, 色号) 只留一行：后端有唯一约束
    appToast.info('这个商品已经在明细里', `${option.code} / 色号 ${colorLabel(option.colorCode)}，直接改数量`, 2000)
    void focusRow(existing.goodsId, existing.colorCode, 'qty')
    return
  }
  // 取不到价就先放 0、来源转手填，并提示去行里填——0 是合法价格（赠品），所以要明确提醒
  const noPrice = option.priceCents == null
  items.value.push({
    goodsId: option.goodsId,
    code: option.code,
    spec: [option.spec, option.brand].filter(Boolean).join(' '),
    colorCode: option.colorCode,
    unit: option.unit,
    qty: 1,
    price: noPrice ? 0 : option.priceCents! / 100,
    priceSource: noPrice ? 'MANUAL' : option.priceSource,
    priceSourceNote: noPrice ? '' : option.priceSourceNote,
    remark: '',
    availableQty: option.availableQty,
    location: option.location,
    specId: option.specId ?? 0,
    goodsSpec: option.spec,
  })
  if (noPrice) appToast.warn('没有这个编号对该客户的价', `${option.code}：请在明细行里填写单价`, 3500)
  void focusRow(option.goodsId, option.colorCode, 'qty')
}

function setQty(item: SalesDraftItem, raw: string) {
  const qty = Number(raw)
  if (!Number.isFinite(qty) || qty <= 0) {
    appToast.warn('数量无效', `${item.code} 的数量需要大于 0，已恢复原值`, 2500)
    return
  }
  item.qty = qty
}

/** 行内改价同样把来源转成手填——事后查账要能看出这个数不是系统给的 */
function setPrice(item: SalesDraftItem, raw: string) {
  const price = Number(raw)
  if (raw.trim() === '' || !Number.isFinite(price) || price < 0) {
    appToast.warn('单价无效', `${item.code} 的单价不能为空或负数，已恢复原值`, 2500)
    return
  }
  if (price === item.price) return
  item.price = price
  item.priceSource = 'MANUAL'
  item.priceSourceNote = ''
}

function remove(index: number) {
  items.value.splice(index, 1)
}

/** 候选列表尾部的「高级搜索」：把已输入的编号带进去 */
function openAdvanced() {
  advancedCode.value = code.value
  options.value = []
  advancedVisible.value = true
}

function pickFromAdvanced(option: SalesGoodsOption) {
  advancedVisible.value = false
  pick(option)
}

/** 回车链：数量 → 单价 → 备注 → 回到编号框继续录下一个。在当前行里找下一个框 */
function enterTo(event: KeyboardEvent, next: 'price' | 'remark' | 'code') {
  event.preventDefault()
  if (next === 'code') {
    codeRef.value?.focus()
    return
  }
  const input = (event.target as HTMLElement).closest('tr')?.querySelector<HTMLInputElement>(`.${next}-input`)
  input?.focus()
  input?.select()
}

function focusCode() {
  codeRef.value?.focus()
}

defineExpose({ focusCode })
</script>

<template>
  <section class="items-section">
    <div class="sd-sec-head">
      <span>出库明细</span>
    </div>

    <div class="entry-strip">
      <div class="sd-field entry-code">
        <label>编号</label>
        <input
          ref="codeRef" v-model="code" class="sd-input tnum" placeholder=""
          @keydown.enter.prevent="recognize" @keydown.esc="options = []"
          @blur="closeOptionsUnlessInside(($event as FocusEvent).relatedTarget)"
        >
        <!-- fixed 定位，top 贴着输入框下边框（见 placePop）；点列表时别让输入框失焦（否则 blur 先把列表收了，点击落空） -->
        <div
          v-if="options.length" ref="popRef" class="entry-pop" :style="popStyle" tabindex="-1"
          @mousedown.prevent @focusout="closeOptionsUnlessInside(($event as FocusEvent).relatedTarget)"
        >
          <div class="entry-pop-head">
            <span>显示了 {{ shownOptions.length }} 个编号，完整结果请使用高级搜索。</span>
            <span class="entry-opt-side">库位 · 单价 · 可用量</span>
            <span>品牌 · 供货商</span>
          </div>
          <div v-if="!shownOptions.length" class="entry-pop-empty">匹配到的商品可用量都是 0，已隐藏；取消下面的勾选可以看到它们</div>
          <button
            v-for="option in shownOptions" :key="`${option.goodsId}|${option.colorCode}`"
            type="button" class="entry-opt" @click="pick(option)"
          >
            <span class="entry-opt-main">
              <span class="sd-batch" :class="{ 'is-df': option.colorCode === 'DF' }">{{ colorLabel(option.colorCode) }}</span>
              <span class="strong tnum">{{ option.code }}</span>
              <span class="muted">{{ option.spec }}</span>
            </span>
            <span class="entry-opt-side">
              <span v-if="option.location" class="sd-loc">{{ option.location }}</span>
              <span v-else class="sd-loc-none">未记库位</span>
              <span class="tnum">{{ option.priceCents == null ? '无参考价' : `¥${formatMoney(option.priceCents / 100)}` }}</span>
              <span class="tnum entry-opt-qty" :class="option.availableQty > 0 ? 'strong' : 'is-err-text'">{{ option.availableQty }} {{ option.unit }}</span>
            </span>
            <span class="entry-opt-cell" :title="brandSupplier(option)">{{ brandSupplier(option) }}</span>
          </button>
          <div class="entry-pop-foot">
            <label class="entry-hide-zero">
              <input v-model="hideZeroStock" type="checkbox"> 隐藏可用量为 0 的商品
            </label>
            <button type="button" class="entry-adv" @click="openAdvanced">
              <FluentIcon name="search" :size="13" />
              <span>高级搜索</span>
            </button>
          </div>
        </div>
      </div>
      <span class="sd-hint">输入编号回车，选择相应商品；数量、单价在行里修改</span>
    </div>

    <div ref="tableRef" class="sd-table-scroll"><table class="sd-table">
      <colgroup>
        <!-- 数量、单价、可用量一般不超过 4 位数，列收窄，省下的宽度都给「规格 / 品牌」（不定宽的那列）。
             数量列多留一个换算规则图标的位置 -->
        <col style="width: 40px"><col style="width: 132px"><col><col style="width: 56px"><col style="width: 136px">
        <col style="width: 128px"><col style="width: 100px"><col style="width: 100px"><col style="width: 240px"><col style="width: 40px">
      </colgroup>
      <thead>
        <tr>
          <th class="num">#</th><th>编号</th><th>规格 / 品牌</th><th>色号</th><th>库位 / 可用量</th>
          <th class="num">数量</th><th class="num">单价</th><th class="num">金额</th><th>备注</th><th />
        </tr>
      </thead>
      <tbody>
        <tr v-for="(item, index) in items" :key="rowKey(item.goodsId, item.colorCode)" :data-row="rowKey(item.goodsId, item.colorCode)">
          <td class="num muted">{{ index + 1 }}</td>
          <td class="strong tnum">{{ item.code }}</td>
          <td class="ellipsis" :title="item.spec">{{ item.spec || '—' }}</td>
          <td><span class="sd-batch" :class="{ 'is-df': item.colorCode === 'DF' }">{{ colorLabel(item.colorCode) }}</span></td>
          <td class="loc-qty">
            <span v-if="item.location" class="sd-loc">{{ item.location }}</span>
            <span v-else class="sd-loc-none">未记库位</span>
            <span class="tnum avail" :class="{ 'is-err-text': item.availableQty <= 0 }" :title="`可用量 ${item.availableQty} ${item.unit}`">{{ item.availableQty }}</span>
          </td>
          <td class="num">
            <input
              class="sd-cell-input qty-input" :class="{ 'is-err': item.qty > item.availableQty }"
              @keydown.enter="enterTo($event, 'price')"
              :value="item.qty" :title="item.qty > item.availableQty ? `超出可用库存（可用 ${item.availableQty}）` : undefined"
              @change="setQty(item, ($event.target as HTMLInputElement).value); ($event.target as HTMLInputElement).value = String(item.qty)"
            >
            <span class="muted unit">{{ item.unit }}</span>
            <FluentIcon
              v-if="conversions[index]" v-tooltip.top="conversionTip(conversions[index])"
              name="info" :size="14" class="sd-conv-icon"
            />
          </td>
          <td class="num">
            <span class="sd-price">
              <input
                class="sd-cell-input price-input" :value="item.price.toFixed(2)"
                @keydown.enter="enterTo($event, 'remark')"
                :title="item.priceSourceNote && item.priceSource !== 'LAST_GLOBAL' ? item.priceSourceNote : undefined"
                @change="setPrice(item, ($event.target as HTMLInputElement).value); ($event.target as HTMLInputElement).value = item.price.toFixed(2)"
              >
            </span>
          </td>
          <td class="num strong">¥{{ formatMoney(lineCents(item) / 100) }}</td>
          <td>
            <input v-model.trim="item.remark" class="sd-cell-input is-text remark-input" @keydown.enter="enterTo($event, 'code')" placeholder="" maxlength="100">
          </td>
          <td class="ctr">
            <button type="button" class="row-remove" title="删除这一行" @click="remove(index)">
              <FluentIcon name="dismiss" :size="12" />
            </button>
          </td>
        </tr>
        <tr v-if="!items.length" class="empty">
          <td colspan="10">还没有明细，在上方输入编号回车添加</td>
        </tr>
      </tbody>
    </table></div>

    <SalesGoodsAdvancedSearch
      :visible="advancedVisible" :customer-id="customerId" :warehouse-id="warehouseId" :initial-code="advancedCode"
      @close="advancedVisible = false" @pick="pickFromAdvanced"
    />
  </section>
</template>

<style scoped src="./sales-doc.css"></style>
<style scoped>
.items-section { border-top: 1px solid var(--fui-stroke-subtle); }
.items-section .sd-sec-head { border-bottom: none; }
.entry-strip {
  position: relative;
  padding: 12px 24px;
  display: flex;
  align-items: flex-end;
  gap: 10px;
}
.entry-code { position: relative; width: 300px; max-width: 100%; }
.entry-code .sd-input { width: 100%; }
.entry-strip .sd-hint { margin-left: auto; line-height: 32px; }
.entry-pop {
  position: fixed;
  z-index: 20;
  width: 690px;
  overflow-y: auto;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-flyout);
}
/* 表头和每一项共用同一套列：编号 | 品牌 · 供货商 | 库位 · 单价 · 可用量（后两组各自合在一起） */
.entry-pop-head, .entry-opt {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 230px 150px;
  align-items: center;
  column-gap: 10px;
}
.entry-pop-head {
  position: sticky;
  top: 0;
  padding: 8px 12px;
  border-bottom: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
}
.entry-opt {
  width: 100%;
  padding: 8px 12px;
  border: none;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  background: transparent;
  color: var(--fui-text-2);
  font: inherit;
  font-size: var(--fui-fs-sm);
  text-align: left;
  cursor: pointer;
}
.entry-opt:last-child { border-bottom: none; }
.entry-opt:hover, .entry-opt:focus-visible { background: var(--fui-neutral-hover); outline: none; }
.entry-opt-main { min-width: 0; display: flex; align-items: center; gap: 10px; }
.entry-pop-empty { padding: 16px 12px; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.entry-pop-foot {
  position: sticky;
  bottom: 0;
  padding: 6px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-top: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
}
.entry-hide-zero { display: inline-flex; align-items: center; gap: 6px; font-size: var(--fui-fs-sm); color: var(--fui-text-2); cursor: pointer; }
.entry-adv {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-brand);
  font: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  cursor: pointer;
}
.entry-adv:hover { background: var(--fui-neutral-hover); }
.entry-opt-cell { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.entry-opt-qty { font-weight: 600; }
.entry-opt-side { display: flex; align-items: center; justify-content: flex-end; gap: 10px; }

/* 4 位数 + 小数够用：数量「1234.5」、单价「9999.00」 */
.qty-input { width: 56px; }
.price-input { width: 72px; }
.unit { margin-left: 4px; }
.loc-qty { white-space: nowrap; }
.loc-qty .avail { margin-left: 6px; color: var(--fui-text-2); }
.loc-qty .avail.is-err-text { color: var(--fui-danger-fg); }
.row-remove {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--fui-danger-stroke);
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-danger-fg);
  cursor: pointer;
}
.row-remove:hover { background: var(--fui-danger-bg); }
</style>
