<script setup lang="ts">
/**
 * 采购单明细录入（原型 specs/002-inventory/prototypes/purchase-doc.html v3），交互对齐销售的 SalesOrderItemsEditor：
 *
 * · 明细最后一行总是空白行：输编号边输边搜，**只列当前供货商名下的商品**（一张采购单只对一家供货商）；
 *   回车唯一命中直接成为一行，光标跳到数量；多个候选 ↑↓ 选。没建档的编号不能进明细，
 *   候选浮层里直接给「新增商品档案」（编号、供货商带过去）。
 * · 色号、开单数量、单价、上车费、备注都在行里改；回车依次跳格，备注里回车回到空白行继续录。
 * · 已开单的单据多一列「提货」：「提 N」点开行内提货浮层（父组件处理）。
 * · 已提过货的行不能删、开单量不能小于已提量；已入库的行色号不能再改（库存按原色号记过账）。
 * · readonly（作废的单）：整张表只读，没有空白行和「新增行」，提货列只显示「—」/ 已提完。
 * · locked（已开单 = 过账，2026-10-14 用户定）：明细只显示不能改、不能增删，提货列照常可点。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { searchByCode } from '../../services/goodsService'
import { formatMoney } from '../../utils/money'
import { useSalesConversion } from '../../composables/useSalesConversion'
import { draftFromGoods, lineFee, lineGoods, num, type PurchaseDraftItem } from './purchaseDraft'
import type { Goods } from '../../types'

const props = defineProps<{
  supplierId: number
  supplierName: string
  /** 已开单：显示「提货」列、已提量 */
  opened: boolean
  /** 正在行内提货的那一行（按钮高亮） */
  pickingKey?: number | null
  /** 只读（作废的单）：输入框、按钮全部禁用 */
  readonly?: boolean
  /** 锁定（已开单）：明细只显示、不能增删改，只留提货 */
  locked?: boolean
}>()
/** 明细内容不能改：作废或已开单 */
const frozen = computed(() => Boolean(props.readonly || props.locked))

const items = defineModel<PurchaseDraftItem[]>({ required: true })
const { conversionOf, conversionTip } = useSalesConversion()
const conversions = computed(() => items.value.map(item => num(item.qty) > 0 ? conversionOf(item) : null))

const emit = defineEmits<{
  pick: [item: PurchaseDraftItem, anchor: HTMLElement]
  quickAdd: [code: string]
}>()

const tableRef = ref<HTMLElement | null>(null)
const codeRef = ref<HTMLInputElement | null>(null)
const popRef = ref<HTMLElement | null>(null)
const code = ref('')
const options = ref<Goods[]>([])
/** 搜过了、这家名下没有这个编号：浮层里给「新增商品档案」 */
const missCode = ref('')
const highlight = ref(-1)
const popOpen = computed(() => options.value.length > 0 || missCode.value !== '')
const hasSupplier = computed(() => props.supplierId > 0)

let searchTimer: ReturnType<typeof setTimeout> | undefined
let searchSeq = 0

async function searchMine(keyword: string) {
  const all = await searchByCode(keyword, 30, props.supplierId)
  return all.filter(goods => goods.supplierId === props.supplierId)
}

function closePop() {
  clearTimeout(searchTimer)
  options.value = []
  missCode.value = ''
  highlight.value = -1
}

/** 边输边搜：停一下再查，只列候选，不自动加行 */
function onCodeInput() {
  clearTimeout(searchTimer)
  missCode.value = ''
  const keyword = code.value.trim()
  if (!keyword || !hasSupplier.value) {
    options.value = []
    return
  }
  const seq = ++searchSeq
  searchTimer = setTimeout(async () => {
    const results = await searchMine(keyword)
    // 结果回来时人已经改了字或点到别处：作废
    if (seq !== searchSeq || document.activeElement !== codeRef.value) return
    options.value = results
    highlight.value = results.length ? 0 : -1
    if (!results.length) missCode.value = keyword
  }, 250)
}

/** 回车：选中了候选就加它；否则按编号识别——唯一命中直接加（完全相同的编号优先），多个列出来挑，没有就提示建档 */
async function onCodeEnter() {
  clearTimeout(searchTimer)
  const chosen = options.value[highlight.value]
  if (chosen) {
    addGoods(chosen)
    return
  }
  const keyword = code.value.trim()
  if (!keyword || !hasSupplier.value) return
  const seq = ++searchSeq
  const results = await searchMine(keyword)
  if (seq !== searchSeq) return
  const exact = results.filter(goods => goods.code.toLowerCase() === keyword.toLowerCase())
  if (results.length === 1 || exact.length === 1) {
    addGoods(exact.length === 1 ? exact[0] : results[0])
    return
  }
  options.value = results
  highlight.value = results.length ? 0 : -1
  missCode.value = results.length ? '' : keyword
}

function moveHighlight(step: number) {
  const count = options.value.length
  if (!count) return
  highlight.value = (highlight.value + step + count) % count
  void nextTick(() => popRef.value?.querySelector('.entry-opt.is-hl')?.scrollIntoView({ block: 'nearest' }))
}

function onCodeEsc() {
  if (popOpen.value) closePop()
  else codeRef.value?.blur()
}

/** 选中一个商品 = 加一行：单价取商品档案的参考价，上车费沿用上一行（往往整单一个价），光标落到数量 */
function addGoods(goods: Goods) {
  closePop()
  code.value = ''
  const last = items.value[items.value.length - 1]
  const row = draftFromGoods(goods, last ? last.feeRate : null)
  items.value.push(row)
  void focusField(row.key, 'qty')
}

function quickAdd() {
  const value = missCode.value || code.value.trim()
  closePop()
  emit('quickAdd', value)
}

async function focusField(rowKey: number, field: 'qty' | 'price' | 'fee' | 'remark') {
  await nextTick()
  const input = tableRef.value?.querySelector<HTMLInputElement>(`tr[data-key="${rowKey}"] .${field}-input`)
  input?.focus()
  input?.select()
}

function focusCode() {
  void nextTick(() => codeRef.value?.focus())
}

defineExpose({ focusCode, addGoods })

/** 行内回车依次跳格：数量 → 单价 → 上车费 → 备注 → 空白行的编号 */
const FIELD_ORDER = ['qty', 'price', 'fee', 'remark'] as const
function enterNext(item: PurchaseDraftItem, field: typeof FIELD_ORDER[number]) {
  const next = FIELD_ORDER[FIELD_ORDER.indexOf(field) + 1]
  if (next) void focusField(item.key, next)
  else focusCode()
}

function readNumber(event: Event): number | null {
  const raw = (event.target as HTMLInputElement).value.trim()
  if (raw === '') return null
  const value = Number(raw)
  return Number.isFinite(value) ? value : null
}

function remove(index: number) {
  items.value.splice(index, 1)
}

const remainOf = (item: PurchaseDraftItem) => Math.round((num(item.qty) - item.pickedQty) * 10000) / 10000
/** 全部提完而且提到的都入库了 */
const allDone = (item: PurchaseDraftItem) => remainOf(item) <= 0 && item.receivedQty >= item.pickedQty

function onPick(item: PurchaseDraftItem, event: MouseEvent) {
  emit('pick', item, event.currentTarget as HTMLElement)
}

/* 候选浮层 fixed 定位贴着编号框：单据外框 overflow:hidden（圆角），absolute 会被截掉 */
const popStyle = ref<Record<string, string>>({})
function placePop() {
  const input = codeRef.value
  if (!input || !popOpen.value) return
  const rect = input.getBoundingClientRect()
  const below = window.innerHeight - rect.bottom - 12
  const above = rect.top - 12
  const flip = below < 160 && above > below
  const maxHeight = Math.max(120, Math.min(360, flip ? above : below))
  popStyle.value = {
    left: `${Math.round(Math.max(8, Math.min(rect.left, window.innerWidth - 600 - 12)))}px`,
    maxHeight: `${Math.round(maxHeight)}px`,
    ...(flip ? { bottom: `${Math.round(window.innerHeight - rect.top + 2)}px` } : { top: `${Math.round(rect.bottom + 2)}px` }),
  }
}
watch(() => `${options.value.length}|${missCode.value}`, () => { void nextTick(placePop) })
onMounted(() => {
  window.addEventListener('resize', placePop)
  window.addEventListener('scroll', placePop, true)
})
onBeforeUnmount(() => {
  clearTimeout(searchTimer)
  window.removeEventListener('resize', placePop)
  window.removeEventListener('scroll', placePop, true)
})

function onCodeBlur(event: FocusEvent) {
  const next = event.relatedTarget
  if (next instanceof Node && popRef.value?.contains(next)) return
  closePop()
}
</script>

<template>
  <section class="items-section">
    <div class="sd-sec-head">
      <span>开单明细</span>
      <span class="sd-hint">{{ hasSupplier ? `编号在「${supplierName}」名下识别` : '先选供货商，再录编号' }}</span>
    </div>

    <!-- 编号候选：fixed 定位，贴着空白行的编号框；点列表时别让输入框失焦 -->
    <div
      v-if="popOpen" ref="popRef" class="entry-pop" :style="popStyle" tabindex="-1"
      @mousedown.prevent
    >
      <template v-if="options.length">
        <div class="entry-pop-head">
          <span>编号 · 规格</span>
          <span class="entry-opt-side">参考价</span>
          <span class="entry-opt-side">单位</span>
        </div>
        <button
          v-for="(goods, i) in options" :key="goods.id" type="button"
          class="entry-opt" :class="{ 'is-hl': i === highlight }" @click="addGoods(goods)"
        >
          <span class="entry-opt-main">
            <span class="strong tnum">{{ goods.code }}</span>
            <span class="muted ellipsis">{{ [goods.spec, goods.brand].filter(Boolean).join(' · ') }}</span>
          </span>
          <span class="entry-opt-side tnum">{{ goods.price ? `¥${formatMoney(goods.price)}` : '—' }}</span>
          <span class="entry-opt-side">{{ goods.unit }}</span>
        </button>
      </template>
      <div v-else class="entry-miss">
        <span>「{{ supplierName }}」名下没有编号 <strong class="tnum">{{ missCode }}</strong>，没建档的编号不能进采购单。</span>
        <button type="button" class="sd-link-btn" @click="quickAdd">
          <FluentIcon name="add" :size="12" />
          <span>新增商品档案（编号、供货商已带入）</span>
        </button>
      </div>
    </div>

    <!-- 表格是固定布局，只有「规格」列不定宽：最小宽度要给规格留出位置，窄屏横向滚动，不能把它挤成 0 -->
    <!-- 只读时用 fieldset disabled 一次禁用表里所有输入框和按钮 -->
    <fieldset class="ro-fieldset" :disabled="readonly">
    <div ref="tableRef" class="sd-table-scroll"><table class="sd-table" :class="opened ? 'is-opened' : 'is-draft'">
      <colgroup>
        <col style="width: 40px"><col :style="{ width: opened ? '140px' : '150px' }"><col><col :style="{ width: opened ? '72px' : '78px' }">
        <col :style="{ width: opened ? '128px' : '138px' }">
        <col v-if="opened" style="width: 140px">
        <col :style="{ width: opened ? '96px' : '104px' }"><col :style="{ width: opened ? '88px' : '96px' }">
        <col :style="{ width: opened ? '104px' : '110px' }"><col :style="{ width: opened ? '130px' : '180px' }">
        <col v-if="opened" style="width: 48px"><col style="width: 48px">
      </colgroup>
      <thead>
        <tr>
          <th class="num">#</th><th>编号</th><th>规格</th><th>色号</th>
          <th class="num">开单数量</th>
          <th v-if="opened" class="num" title="该编号已提货 / 已入库 / 还没提的数量；提完且都入库后显示绿色">已提 / 已入库 / 未提</th>
          <th class="num">单价</th>
          <th class="num" title="按开单数量收取的上车费，每单位多少钱">上车费/单位</th>
          <th class="num">金额</th><th>备注</th>
          <th v-if="opened" class="ctr" title="点提货图标登记这个编号的提货；一车多个编号用页头「登记提货」">提货</th>
          <th />
        </tr>
      </thead>
      <tbody>
        <tr v-for="(item, index) in items" :key="item.key" :data-key="item.key">
          <td class="num muted">{{ index + 1 }}</td>
          <td class="strong tnum ellipsis" :title="item.code">{{ item.code }}</td>
          <td class="ellipsis" :title="item.spec">{{ item.spec ? `${item.spec}${item.specUnit}` : '—' }}</td>
          <td>
            <span v-if="frozen" class="ro-cell tnum">{{ item.colorCode || '—' }}</span>
            <input
              v-else
              v-model.trim="item.colorCode" class="sd-cell-input is-text color-input tnum" placeholder="—" maxlength="30"
              :disabled="item.receivedQty > 0"
              :title="item.receivedQty > 0 ? `已入库 ${item.receivedQty}，色号不能再改` : '同一编号色号不同 = 不同批次（有色差），保存时不合并'"
            >
          </td>
          <td class="num">
            <div class="qty-main">
              <span v-if="frozen" class="ro-cell tnum">{{ item.qty ?? 0 }}</span>
              <input
                v-else
                class="sd-cell-input qty-input"
                :class="{ 'is-err': num(item.qty) < item.pickedQty }"
                :value="item.qty ?? ''" placeholder="0" inputmode="decimal"
                :title="num(item.qty) < item.pickedQty ? `已提货 ${item.pickedQty}，开单量不能小于已提量` : undefined"
                @input="item.qty = readNumber($event)" @keydown.enter.prevent="enterNext(item, 'qty')"
              >
              <span class="muted unit">{{ item.unit }}</span>
              <FluentIcon v-if="conversions[index]" name="error-circle" :size="14" class="sd-conv-icon"
                          :aria-label="`数量换算：${conversions[index]!.boxText}`"
                          v-tooltip.top="conversionTip(conversions[index])" />
            </div>
          </td>
          <td v-if="opened" class="num tnum" :class="{ 'is-done-text': item.id && allDone(item) }">
            <template v-if="item.id">
              {{ item.pickedQty }} / {{ item.receivedQty }} /
              <span :class="{ 'is-warn-text': remainOf(item) > 0 }">{{ remainOf(item) }}</span>
            </template>
            <template v-else>—</template>
          </td>
          <td class="num">
            <span v-if="frozen" class="ro-cell tnum">{{ formatMoney(num(item.price)) }}</span>
            <input
              v-else
              class="sd-cell-input price-input" :value="item.price ?? ''" placeholder="0.00" inputmode="decimal"
              @input="item.price = readNumber($event)" @keydown.enter.prevent="enterNext(item, 'price')"
            >
          </td>
          <td class="num">
            <span v-if="frozen" class="ro-cell tnum">{{ num(item.feeRate) ? formatMoney(num(item.feeRate)) : '—' }}</span>
            <input
              v-else
              class="sd-cell-input fee-input" :value="item.feeRate ?? ''" placeholder="0.00" inputmode="decimal"
              :title="`每${item.unit || '单位'}收多少上车费，不收就空着`"
              @input="item.feeRate = readNumber($event)" @keydown.enter.prevent="enterNext(item, 'fee')"
            >
          </td>
          <td class="num strong" :title="`货款 ¥${formatMoney(lineGoods(item))} + 上车费 ¥${formatMoney(lineFee(item))}`">
            ¥{{ formatMoney(lineGoods(item) + lineFee(item)) }}
          </td>
          <td>
            <span v-if="frozen" class="ro-cell ellipsis" :title="item.remark">{{ item.remark || '—' }}</span>
            <input
              v-else
              v-model="item.remark" class="sd-cell-input is-text remark-input" maxlength="100"
              @keydown.enter.prevent="enterNext(item, 'remark')"
            >
          </td>
          <td v-if="opened" class="ctr">
            <template v-if="readonly"><span class="muted">—</span></template>
            <template v-else-if="!item.id"><span class="muted" title="保存修改后才能提货">—</span></template>
            <button
              v-else-if="remainOf(item) > 0" type="button" class="pick-btn" :class="{ 'is-open': pickingKey === item.key }"
              title="登记这个编号的提货" :aria-label="`登记 ${item.code} 的提货`" @click="onPick(item, $event)"
            >
              <FluentIcon name="box" :size="13" />
            </button>
            <span v-else class="done-txt" title="已提完"><FluentIcon name="checkmark" :size="13" /></span>
          </td>
          <td class="ctr">
            <button
              v-if="!frozen" type="button" class="row-remove" :disabled="item.pickedQty > 0"
              :title="item.pickedQty > 0 ? `已提货 ${item.pickedQty}，不能删除` : '删除这一行'"
              @click="remove(index)"
            >
              <FluentIcon name="delete" :size="13" />
            </button>
          </td>
        </tr>

        <!-- 空白行：选了编号才成为一行 -->
        <tr v-if="!frozen" class="is-blank">
          <td class="num muted">{{ items.length + 1 }}</td>
          <td>
            <span class="sd-code-select" :class="{ 'is-open': popOpen }">
              <input
                ref="codeRef" v-model="code" class="code-input tnum" autocomplete="off"
                :placeholder="hasSupplier ? '编号搜索' : '先选供货商'" :disabled="!hasSupplier"
                @input="onCodeInput" @keydown.enter.prevent="onCodeEnter" @keydown.esc.prevent="onCodeEsc"
                @keydown.down.prevent="moveHighlight(1)" @keydown.up.prevent="moveHighlight(-1)"
                @blur="onCodeBlur"
              >
              <FluentIcon name="chevron-down" :size="12" class="sd-code-chevron" />
            </span>
          </td>
          <td :colspan="opened ? 10 : 8" />
        </tr>
      </tbody>
    </table></div>
    </fieldset>

    <div v-if="!frozen" class="sd-grid-foot">
      <button type="button" class="sd-add-row" :disabled="!hasSupplier" @click="focusCode">
        <FluentIcon name="add" :size="12" />
        <span>新增一行</span>
      </button>
      <span class="sd-hint">数量、单价、上车费在行里改；同编号同色号同价的行保存时合并</span>
    </div>
  </section>
</template>

<style scoped src="../sales/sales-doc.css"></style>
<style scoped>
.items-section { border-top: 1px solid var(--fui-stroke-subtle); }
.items-section .sd-sec-head { border-bottom: none; }
.ro-fieldset { min-width: 0; margin: 0; padding: 0; border: none; }
/* 锁定 / 作废时单元格只显示文字，和输入框对齐 */
.ro-cell { display: inline-block; max-width: 100%; padding: 0 6px; color: var(--fui-text-1); vertical-align: middle; }
.entry-pop {
  position: fixed;
  z-index: 20;
  width: 600px;
  overflow-y: auto;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-flyout);
}
.entry-pop-head, .entry-opt {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 96px 48px;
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
.entry-opt:hover, .entry-opt:focus-visible, .entry-opt.is-hl { background: var(--fui-neutral-hover); outline: none; }
.entry-opt-main { min-width: 0; display: flex; align-items: center; gap: 10px; }
.entry-opt-side { text-align: right; }
.ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.entry-miss { padding: 12px; display: flex; flex-direction: column; align-items: flex-start; gap: 8px; font-size: var(--fui-fs-sm); color: var(--fui-text-2); }

/* 定宽列之和 + 规格列至少 140px */
.sd-table.is-draft { min-width: 1090px; }
.sd-table.is-opened { min-width: 1180px; }
.qty-input { width: 64px; }
.qty-main { white-space: nowrap; }
.price-input { width: 72px; }
.fee-input { width: 56px; }
.color-input { width: 100%; }
.unit { margin-left: 4px; }
.is-done-text { color: var(--fui-success-fg); }
.pick-btn {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--fui-brand-border);
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  cursor: pointer;
}
.pick-btn:hover { border-color: var(--fui-brand); }
.pick-btn.is-open { border-color: var(--fui-brand); background: var(--fui-brand); color: var(--fui-on-brand); }
.done-txt { display: inline-flex; color: var(--fui-success-fg); }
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
.row-remove:hover:not(:disabled) { background: var(--fui-danger-bg); }
.row-remove:disabled { border-color: var(--fui-stroke-2); color: var(--fui-text-disabled); cursor: not-allowed; }
</style>
