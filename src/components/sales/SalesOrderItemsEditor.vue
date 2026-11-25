<script setup lang="ts">
/**
 * 出库单明细录入：可编辑明细表，编号列是带搜索的下拉框（原型 sales-workbench.html S2 的 Add Row）。
 *
 * · 表格下方「新增行」加一行空白行，在它的编号框里边输边搜；回车唯一命中直接带出（数量默认 1，
 *   光标落在数量框上），多个色号列出来挑一个（↑↓ 选、回车确认）。没有明细时总留一行空白行。
 * · 已有行点编号同样弹出搜索，选了别的商品就把这一行换掉（数量、备注保留，单价按新商品重新取）。
 * · 数量、单价都在明细行里直接改；备注里回车 = 新增一行继续录。
 * · **色号即批次**。库存维度是 (编号, 色号, 仓库)，选商品时连色号一起选，
 *   候选里直接显示每个色号的库位、单价和可用量，录单员不用另开库存页。
 * · 系统没查到价的商品，单价先放 0 并提示去行里填；取价来源（客户价位、该客最近价）放在单价框的悬停提示里。
 *   手改单价只影响本单，来源转「手填」并落库。
 * · 明细表不单列「可用」：超量时数量框标红、悬停看可用量，页头提示条统一列出。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRaw, watch } from 'vue'
import { searchSalesGoods } from '../../services/salesService'
import { useAppToast } from '../../composables/useAppToast'
import { formatMoney } from '../../utils/money'
import { batchShortages, conversionRowOf, lineCents, locationShortLines, type SalesColorChoice, type SalesDraftItem } from './salesDraft'
import type { SalesGoodsOption } from '../../types'
import SalesGoodsAdvancedSearch from './SalesGoodsAdvancedSearch.vue'
import SalesColorSelect from './SalesColorSelect.vue'
import { useColorLabel } from '../../composables/useColorLabel'
import { useSalesConversion } from '../../composables/useSalesConversion'

const { colorLabel } = useColorLabel()
const { conversionOf, conversionTip } = useSalesConversion()

const props = defineProps<{
  customerId: number
  warehouseId: number
  /** 本门店有老系统数据：单价旁出「老价」，点了发 legacy-price（商品 id） */
  legacyPrice?: boolean
}>()
const emit = defineEmits<{ 'legacy-price': [goodsId: number] }>()

const items = defineModel<SalesDraftItem[]>({ required: true })

/** 每行的折合（和 items 下标对齐），改数量时跟着变；没有换算资料的行是 null */
const conversions = computed(() => items.value.map(item => conversionOf(conversionRowOf(item))))

const appToast = useAppToast()

const code = ref('')
/** 搜到的全部候选；页面上显示的见 shownOptions（可能隐藏了可用量为 0 的） */
const options = ref<SalesGoodsOption[]>([])
const popRef = ref<HTMLElement | null>(null)
const tableRef = ref<HTMLElement | null>(null)
const advancedVisible = ref(false)
/**
 * 编号列是「带搜索的下拉框」：哪一行的编号格正在输入。-1 = 末尾的空白行，null = 都没在输入。
 * 同一时刻只有一个编号框在搜，所以 code / options / 候选列表全表共用一份。
 */
const activeIndex = ref<number | null>(null)
/** 点「新增行」加出来的空白行，选了编号才真正进明细（不进 items，保存时自然丢弃）；没有明细时总留一行空白行 */
const blankRow = ref(false)
const showBlank = computed(() => blankRow.value || !items.value.length)
/** 候选里用 ↑↓ 选中的那一项；-1 = 没选，回车按编号识别 */
const highlight = ref(-1)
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
watch(shownOptions, () => { highlight.value = -1 })
const advancedCode = ref('')

/** 整张单换了（载入、保存后回填）：空白行丢掉，编号框收起 */
watch(items, () => {
  blankRow.value = false
  stopEdit()
})

/** 正在输入的那个编号框 */
function codeInput() {
  return tableRef.value?.querySelector<HTMLInputElement>('.code-input.is-active') ?? null
}

/** 点某一行的编号（或空白行）开始搜：已有的行带出原编号并全选，直接打字就是换一个 */
async function startEdit(index: number) {
  if (activeIndex.value !== index) {
    activeIndex.value = index
    code.value = index >= 0 ? items.value[index]?.code ?? '' : ''
    options.value = []
  }
  await nextTick()
  const input = codeInput()
  input?.focus()
  input?.select()
}

let searchTimer: ReturnType<typeof setTimeout> | undefined

function stopEdit() {
  clearTimeout(searchTimer)
  activeIndex.value = null
  code.value = ''
  options.value = []
}

function search(keyword: string) {
  return searchSalesGoods(keyword, props.customerId, props.warehouseId)
}

/** 边输边搜：停顿一下再查，只把候选列出来，不自动加行（选哪个色号由人定） */
function onCodeInput() {
  clearTimeout(searchTimer)
  const keyword = code.value.trim()
  if (!keyword || !props.customerId) {
    options.value = []
    return
  }
  searchTimer = setTimeout(async () => {
    const results = await search(keyword)
    // 结果回来时人已经改了字或点到别处：作废
    if (keyword !== code.value.trim() || document.activeElement !== codeInput()) return
    options.value = results
  }, 250)
}

/** 回车：用 ↑↓ 选中了候选就加它；否则按编号识别——唯一命中直接加，多个色号列出来挑，一个都没有就地提示 */
async function onCodeEnter() {
  clearTimeout(searchTimer)
  const chosen = shownOptions.value[highlight.value]
  if (chosen) {
    pick(chosen)
    return
  }
  const keyword = code.value.trim()
  options.value = []
  if (!keyword) return
  if (!props.customerId) {
    appToast.warn('请先选择客户', '单价要按客户取，先选客户再录商品', 2500)
    return
  }
  try {
    const results = await search(keyword)
    const shown = hideZeroStock.value ? results.filter(option => option.availableQty > 0) : results
    if (shown.length === 1) pick(shown[0])
    // 等结果回来的这会儿人已经点到别处去了：不再弹一个没人要的列表（回车可以重新识别）。
    // 过滤后一个都不剩也弹出来（列表里说明原因，底部能取消隐藏）
    else if (results.length) options.value = document.activeElement === codeInput() ? results : []
    else appToast.warn('没有匹配的编号', keyword, 2500)
  } catch (err) {
    appToast.error('搜索失败', err)
  }
}

/** ↑↓ 在候选里移动 */
function moveHighlight(step: number) {
  const count = shownOptions.value.length
  if (!count) return
  highlight.value = (highlight.value + step + count) % count
  void nextTick(() => popRef.value?.querySelector('.entry-opt.is-hl')?.scrollIntoView({ block: 'nearest' }))
}

function onCodeEsc() {
  if (options.value.length) options.value = []
  else stopEdit()
}

/**
 * 编号列表用 fixed 定位，按输入框的位置算：单据外框是 overflow:hidden（圆角），明细还没几行时
 * absolute 的列表会被外框在底边截掉。top 贴着输入框下边框，放不下 160px 就翻到上边。
 */
const popStyle = ref<Record<string, string>>({})
function placePop() {
  const input = codeInput()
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
  clearTimeout(searchTimer)
  window.removeEventListener('resize', placePop)
  window.removeEventListener('scroll', placePop, true)
})

/** 编号列表只在编号框（或列表自己）有焦点时开着：焦点去了别处就收起，编号格回到显示状态 */
function closeOptionsUnlessInside(next: EventTarget | null) {
  if (next instanceof Node && (popRef.value?.contains(next) || next === codeInput())) return
  // 去「高级搜索」时编号框会失焦，但选中的商品还要落到这一行
  if (advancedVisible.value) {
    options.value = []
    return
  }
  stopEdit()
}

/** 品牌、供货商合成一列：「品牌 · 供货商」，缺哪个就只显示另一个，都没有显示「—」 */
function brandSupplier(option: SalesGoodsOption) {
  return [option.brand, option.supplierName].filter(Boolean).join(' · ') || '—'
}

/**
 * 候选按 编号 × 色号 × 库位 分（2026-10-23）：同一批货分放几处时，A 库位不够、要出 B 库位的货，
 * 就再选一次 B 库位那一项，各开一行、过账各从各的库位扣。
 * 明细不去重（2026-10-25）：同一商品（同色号同库位也行）再选一次就是再开一行，不跳回已有的那行。
 */
const optionKey = (option: SalesGoodsOption) => `${option.goodsId}|${option.colorCode}|${option.location}`
const sameLine = (item: SalesDraftItem, option: SalesGoodsOption) =>
  item.goodsId === option.goodsId && item.colorCode === option.colorCode && item.location === option.location
/** 行标识按原始对象分配：新增时的对象和渲染时的响应式代理必须对应同一行 */
const rowIds = new WeakMap<SalesDraftItem, number>()
let nextRowId = 0
function rowIdOf(item: SalesDraftItem) {
  const raw = toRaw(item)
  let id = rowIds.get(raw)
  if (id === undefined) rowIds.set(raw, id = ++nextRowId)
  return id
}

/** 把光标放到某一行的数量 / 单价框上（并选中里面的内容，直接打字就是覆盖） */
async function focusRow(item: SalesDraftItem, field: 'qty' | 'price') {
  await nextTick()
  const row = tableRef.value?.querySelector<HTMLElement>(`tr[data-row="${rowIdOf(item)}"]`)
  const input = row?.querySelector<HTMLInputElement>(`.${field}-input`)
  input?.focus()
  input?.select()
}

/**
 * 选中一个商品：在空白行里选 = 加一行（数量默认 1，由用户在行里改），已经有同一商品的行也照样加；
 * 在已有的行里选 = 把这一行换成新商品，数量和备注留着，单价按新商品重新取；
 * 只是换色号（同一编号）且单价是手填的，手填的单价也留着。target 默认是正在输入编号的那一行。
 */
function pick(option: SalesGoodsOption, target = activeIndex.value ?? -1) {
  stopEdit()
  const current = target >= 0 ? items.value[target] : undefined
  // 在这一行里选了它本来的商品：什么都不变
  if (current && sameLine(current, option)) {
    void focusRow(current, 'qty')
    return
  }
  // 在这一行里换了同色号的另一处库位：只换库位和可用量，数量、单价都留着
  if (current && current.goodsId === option.goodsId && current.colorCode === option.colorCode) {
    current.location = option.location
    current.locationSummary = ''
    current.availableQty = option.availableQty
    current.batchQty = option.batchQty
    void focusRow(current, 'qty')
    return
  }
  // 取不到价就先放 0、来源转手填，并提示去行里填——0 是合法价格（赠品），所以要明确提醒
  const old = target >= 0 ? items.value[target] : undefined
  const keepPrice = old?.goodsId === option.goodsId && old.priceSource === 'MANUAL'
  const noPrice = !keepPrice && option.priceCents == null
  const next: SalesDraftItem = {
    goodsId: option.goodsId,
    code: option.code,
    spec: [option.spec, option.brand].filter(Boolean).join(' '),
    colorCode: option.colorCode,
    unit: option.unit,
    qty: old?.qty ?? 1,
    price: keepPrice ? old.price : noPrice ? 0 : option.priceCents! / 100,
    priceSource: keepPrice || noPrice ? 'MANUAL' : option.priceSource,
    priceSourceNote: keepPrice || noPrice ? '' : option.priceSourceNote,
    remark: old?.remark ?? '',
    availableQty: option.availableQty,
    batchQty: option.batchQty,
    location: option.location,
    locationSummary: '',
    specId: option.specId ?? 0,
    goodsSpec: option.spec,
  }
  if (old) {
    items.value.splice(target, 1, next)
  } else {
    items.value.push(next)
    blankRow.value = false
  }
  if (noPrice) appToast.warn('没有这个编号对该客户的价', `${option.code}：请在明细行里填写单价`, 3500)
  void focusRow(next, 'qty')
}

/** 色号下拉的候选：同一编号在当前仓库的各色号，带库位和可用量（可用量为 0 的也列出来，标红） */
async function loadColors(item: SalesDraftItem): Promise<SalesColorChoice<SalesGoodsOption>[]> {
  const results = await searchSalesGoods(item.code, props.customerId, props.warehouseId)
  return results
    .filter(option => option.goodsId === item.goodsId)
    .map(option => ({
      colorCode: option.colorCode,
      side: `${option.location || '未记库位'} · 可用 ${option.availableQty} ${option.unit}`,
      warn: option.availableQty <= 0,
      key: optionKey(option),
      current: option.colorCode === item.colorCode && option.location === item.location,
      value: option,
    }))
}

/** 整批都不够的「编号 × 色号」（同色号各库位行合计和结存比）：数量框标红 */
const shortBatches = computed(() => new Set(batchShortages(items.value).map(group => `${group.goodsId}|${group.colorCode}`)))
const isBatchShort = (item: SalesDraftItem) => shortBatches.value.has(`${item.goodsId}|${item.colorCode}`)
/** 选了库位、那一处不够（整批够，同一处的几行合计了比）：数量框标黄，过账时不足的部分从别处补 */
const locationKey = (item: SalesDraftItem) => `${item.goodsId}|${item.colorCode}|${item.location}`
const shortLocations = computed(() => new Map(locationShortLines(items.value).map(group => [locationKey(group), group])))
const isLocationShort = (item: SalesDraftItem) => shortLocations.value.has(locationKey(item))
function qtyTitle(item: SalesDraftItem) {
  if (isBatchShort(item)) return `超出可用库存（整批结存 ${item.batchQty}）`
  const group = shortLocations.value.get(locationKey(item))
  if (group) return `${item.location} 只有 ${item.availableQty}，本单这一处共 ${group.qty}，过账时不足的 ${Math.round((group.qty - item.availableQty) * 10000) / 10000} 从别处补`
  return undefined
}

function pickColor(index: number, choice: SalesColorChoice<SalesGoodsOption>) {
  pick(choice.value, index)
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

/** 候选列表尾部的「高级搜索」：把已输入的编号带进去，选中的商品还是落到正在输入的那一行 */
function openAdvanced() {
  advancedCode.value = code.value
  options.value = []
  advancedVisible.value = true
}

function pickFromAdvanced(option: SalesGoodsOption) {
  advancedVisible.value = false
  pick(option)
}

function closeAdvanced() {
  advancedVisible.value = false
  stopEdit()
}

/** 回车链：数量 → 单价 → 备注 → 新增一行继续录下一个。在当前行里找下一个框 */
function enterTo(event: KeyboardEvent, next: 'price' | 'remark' | 'code') {
  event.preventDefault()
  if (next === 'code') {
    addRow()
    return
  }
  const input = (event.target as HTMLElement).closest('tr')?.querySelector<HTMLInputElement>(`.${next}-input`)
  input?.focus()
  input?.select()
}

/** 「新增行」：末尾加一行空白行（已经有空白行就不再加），光标落在它的编号框上 */
function addRow() {
  blankRow.value = true
  void startEdit(-1)
}

function focusCode() {
  addRow()
}

defineExpose({ focusCode })
</script>

<template>
  <section class="items-section">
    <div class="sd-sec-head">
      <span>出库明细</span>
    </div>

    <!-- 编号候选：fixed 定位，贴着正在输入的那个编号框（见 placePop）；点列表时别让输入框失焦（否则 blur 先把列表收了，点击落空） -->
    <div
      v-if="options.length" ref="popRef" class="entry-pop" :style="popStyle" tabindex="-1"
      @mousedown.prevent @focusout="closeOptionsUnlessInside(($event as FocusEvent).relatedTarget)"
    >
      <div class="entry-pop-head">
        <span>显示了 {{ shownOptions.length }} 个编号，完整结果请使用高级搜索。</span>
        <span>色号</span>
        <span class="num">可用量</span>
        <span>库位</span>
        <span class="num">单价</span>
      </div>
      <div v-if="!shownOptions.length" class="entry-pop-empty">匹配到的商品可用量都是 0，已隐藏；取消下面的勾选可以看到它们</div>
      <button
        v-for="(option, i) in shownOptions" :key="optionKey(option)"
        type="button" class="entry-opt" :class="{ 'is-hl': i === highlight }" @click="pick(option)"
      >
        <span class="entry-opt-main">
          <span class="strong tnum">{{ option.code }}</span>
          <span class="muted">{{ option.spec }}</span>
          <span class="entry-opt-cell muted" :title="brandSupplier(option)">{{ brandSupplier(option) }}</span>
        </span>
        <span class="entry-opt-cell" :title="colorLabel(option.colorCode)"><span class="sd-batch" :class="{ 'is-df': option.colorCode === 'DF' }">{{ colorLabel(option.colorCode) }}</span></span>
        <span class="num tnum entry-opt-qty" :class="option.availableQty > 0 ? 'strong' : 'is-err-text'">{{ option.availableQty }} {{ option.unit }}</span>
        <span class="entry-opt-cell" :title="option.location || undefined">
          <span v-if="option.location" class="sd-loc">{{ option.location }}</span>
          <span v-else class="sd-loc-none">未记库位</span>
        </span>
        <span class="num tnum">{{ option.priceCents == null ? '无参考价' : `¥${formatMoney(option.priceCents / 100)}` }}</span>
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

    <div ref="tableRef" class="sd-table-scroll"><table class="sd-table">
      <colgroup>
        <!-- 数量、单价、可用量一般不超过 4 位数，列收窄，省下的宽度都给「规格 / 品牌」（不定宽的那列）。
             数量列多留一个换算规则图标的位置。
             编号 180：13px 粗体约 8.5px/字，放得下 14 个字符（现有编号 99% 不超过 12 个），更长的省略、悬停看全。
             色号 104：单元格左右收到 6px，徽标和下拉箭头留足间距，更长的省略、悬停看全。
             库位 / 可用量 104：表头「库位 / 可用量」和单元格同用左右 6px 内边距，避免表头拥挤、多库位徽标挤掉可用量 -->
        <col style="width: 40px"><col style="width: 180px"><col><col style="width: 104px"><col style="width: 104px">
        <col style="width: 128px"><col style="width: 100px"><col style="width: 100px"><col style="width: 164px"><col style="width: 40px">
      </colgroup>
      <thead>
        <tr>
          <th class="num">#</th><th>编号</th><th>规格 / 品牌</th><th>色号</th><th class="loc-qty">库位 / 可用量</th>
          <th class="num">数量</th><th class="num">单价</th><th class="num">金额</th><th>备注</th><th />
        </tr>
      </thead>
      <tbody>
        <tr v-for="(item, index) in items" :key="rowIdOf(item)" :data-row="rowIdOf(item)">
          <td class="num muted">{{ index + 1 }}</td>
          <td>
            <span class="sd-code-select" :class="{ 'is-open': activeIndex === index }">
              <input
                v-if="activeIndex === index" v-model="code" class="code-input is-active tnum" placeholder="编号搜索"
                @input="onCodeInput" @keydown.enter.prevent="onCodeEnter" @keydown.esc.prevent="onCodeEsc"
                @keydown.down.prevent="moveHighlight(1)" @keydown.up.prevent="moveHighlight(-1)"
                @blur="closeOptionsUnlessInside(($event as FocusEvent).relatedTarget)"
              >
              <button v-else type="button" class="code-trigger strong tnum" :title="`${item.code} · 点击换一个编号`" @click="startEdit(index)">{{ item.code }}</button>
              <FluentIcon name="chevron-down" :size="12" class="sd-code-chevron" />
            </span>
          </td>
          <td class="ellipsis" :title="item.spec">{{ item.spec || '—' }}</td>
          <td class="color-cell">
            <SalesColorSelect :color-code="item.colorCode" :load="() => loadColors(item)" @pick="pickColor(index, $event)" />
          </td>
          <td class="loc-qty" :title="`${item.location || item.locationSummary || '未记库位'} · 可用 ${item.availableQty} ${item.unit}`">
            <span v-if="item.location || item.locationSummary" class="sd-loc">{{ item.location || item.locationSummary }}</span>
            <span v-else class="sd-loc-none">未记库位</span>
            <span class="tnum avail" :class="{ 'is-err-text': item.availableQty <= 0 }" :title="`可用量 ${item.availableQty} ${item.unit}`">{{ item.availableQty }}</span>
          </td>
          <td class="num">
            <input
              class="sd-cell-input qty-input" :class="{ 'is-err': isBatchShort(item), 'is-warn': isLocationShort(item) }"
              @keydown.enter="enterTo($event, 'price')"
              :value="item.qty" :title="qtyTitle(item)"
              @change="setQty(item, ($event.target as HTMLInputElement).value); ($event.target as HTMLInputElement).value = String(item.qty)"
            >
            <span class="muted unit">{{ item.unit }}</span>
            <FluentIcon
              v-if="conversions[index]" v-tooltip.top="conversionTip(conversions[index])"
              name="info" :size="14" class="sd-conv-icon"
            />
          </td>
          <td class="num price-cell">
            <span class="sd-price">
              <input
                class="sd-cell-input price-input" :value="item.price.toFixed(2)"
                @keydown.enter="enterTo($event, 'remark')"
                :title="item.priceSourceNote && item.priceSource !== 'LAST_GLOBAL' ? item.priceSourceNote : undefined"
                @change="setPrice(item, ($event.target as HTMLInputElement).value); ($event.target as HTMLInputElement).value = item.price.toFixed(2)"
              >
              <button
                v-if="legacyPrice" type="button" class="row-legacy" title="老价：看这个商品在老系统卖过的价格"
                @click="emit('legacy-price', item.goodsId)"
              >
                <FluentIcon name="history" :size="12" />
              </button>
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
        <!-- 空白行：选了编号才进明细，保存时不带它 -->
        <tr v-if="showBlank" class="is-blank">
          <td class="num muted">{{ items.length + 1 }}</td>
          <td>
            <span class="sd-code-select" :class="{ 'is-open': activeIndex === -1 }">
              <input
                :value="activeIndex === -1 ? code : ''" class="code-input tnum" :class="{ 'is-active': activeIndex === -1 }"
                @focus="startEdit(-1)" @input="code = ($event.target as HTMLInputElement).value; onCodeInput()"
                @keydown.enter.prevent="onCodeEnter" @keydown.esc.prevent="onCodeEsc"
                @keydown.down.prevent="moveHighlight(1)" @keydown.up.prevent="moveHighlight(-1)"
                @blur="closeOptionsUnlessInside(($event as FocusEvent).relatedTarget)"
              >
              <FluentIcon name="chevron-down" :size="12" class="sd-code-chevron" />
            </span>
          </td>
          <td />
          <td class="color-cell"><SalesColorSelect color-code="" disabled :load="async () => []" /></td>
          <td colspan="6" />
        </tr>
      </tbody>
    </table></div>

    <div class="sd-grid-foot">
      <button type="button" class="sd-add-row" @click="addRow">
        <FluentIcon name="add" :size="12" />
        <span>新增一行</span>
      </button>
    </div>

    <SalesGoodsAdvancedSearch
      :visible="advancedVisible" :customer-id="customerId" :warehouse-id="warehouseId" :initial-code="advancedCode"
      @close="closeAdvanced" @pick="pickFromAdvanced"
    />
  </section>
</template>

<style scoped src="./sales-doc.css"></style>
<style scoped>
.items-section { border-top: 1px solid var(--fui-stroke-subtle); }
.items-section .sd-sec-head { border-bottom: none; }
/* 固定列之和为 960px，提高最小宽度保证「规格 / 品牌」列在常见笔记本屏宽下至少保留 160px */
.items-section .sd-table { min-width: 1120px; }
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
/*
 * 表头和每一项共用同一套列（2026-10-24 用户定的顺序）：
 * 编号 规格 品牌 · 供货商（合在第一列，品牌供货商放不下就截断）| 色号 | 可用量 | 库位 | 单价
 */
.entry-pop-head, .entry-opt {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 76px 76px 64px 76px;
  align-items: center;
  column-gap: 12px;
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
.entry-opt:hover, .entry-opt:focus-visible, .entry-opt.is-hl { background: var(--fui-neutral-hover); outline: none; }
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
.entry-pop-head .num, .entry-opt .num { text-align: right; white-space: nowrap; }

/* 4 位数 + 小数够用：数量「1234.5」、单价「9999.00」 */
.qty-input { width: 56px; }
.price-input { width: 72px; }
.unit { margin-left: 4px; }
.sd-table th.loc-qty, .sd-table td.loc-qty { padding: 0 6px; }
.sd-table td.loc-qty { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.loc-qty .sd-loc { max-width: calc(100% - 36px); }
.loc-qty .avail { margin-left: 6px; color: var(--fui-text-2); }
.loc-qty .avail.is-err-text { color: var(--fui-danger-fg); }
/* 「老价」放在单价格左边的内边距里（列宽 100 只够放输入框），不挤别的列 */
.sd-table td.price-cell { position: relative; }
.row-legacy {
  position: absolute; left: 0; top: 50%; transform: translateY(-50%);
  display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 20px; padding: 0;
  border: 0; border-radius: var(--fui-radius-sm); background: transparent; color: var(--fui-text-disabled); cursor: pointer;
}
.row-legacy:hover { background: var(--fui-brand-subtle); color: var(--fui-brand); }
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
