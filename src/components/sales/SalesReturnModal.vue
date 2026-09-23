<script setup lang="ts">
/**
 * 销售退货录入 —— **按地址退货**。
 *
 * 实际业务：一个工地服务过程中开很多张销售单，完工后余料一起退回。
 * 退回的货天然跨很多张单，所以这里不让人去找原单：
 *
 * 1. 选客户 → 选地址；
 * 2. 列出这个地址**卖出过、还能退**的「编号 × 色号」（跨所有已过账的出库单汇总）；
 * 3. 只填「本次退」这一列。出自哪几张原单由系统按「最近的先退」分摊，
 *    每一片按它当初卖的价退——点行尾的「N 张单」可以看分摊明细，平时不用看。
 *
 * 一次退货只出一张 XSTHD 单，不按原单拆。保存出来是草稿，过账才回补库存。
 */
import { computed, nextTick, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import FbSearchSelect from '../frappe/FbSearchSelect.vue'
import { createSalesReturn, prepareLedgerReturn } from '../../services/salesService'
import { getCustomers, getLedgers, getLedgersByCustomer } from '../../services/debtService'
import { useAppToast } from '../../composables/useAppToast'
import { formatMoney } from '../../utils/money'
import type { Customer, Ledger, LedgerReturnable, LedgerReturnableLine, SalesOrder } from '../../types'

const props = defineProps<{
  visible: boolean
  /** 从某张销售单点「退货」进来时，预选它的地址 */
  prefillLedgerId?: number
}>()

const emit = defineEmits<{ saved: [order: SalesOrder]; close: [] }>()

const appToast = useAppToast()

/** 「完工退货」覆盖 95% 的场景，排第一并默认选中；原因整体选填，再点一次可取消 */
const REASONS = ['完工退货', '色差', '破损', '多发', '客户取消', '规格不符']

const customers = ref<Customer[]>([])
const ledgers = ref<Ledger[]>([])
const customerId = ref(0)
const ledgerId = ref(0)
const ledgersLoading = ref(false)

const prepared = ref<LedgerReturnable | null>(null)
const loading = ref(false)
const saving = ref(false)
const date = ref('')
const reason = ref('')
const remark = ref('')
/** 本次退货量，key = `${goodsId}|${colorCode}` */
const qtyMap = ref<Record<string, string>>({})
const search = ref('')
const hideDone = ref(true)
const expanded = ref<Set<string>>(new Set())
const qtyInputs = ref<Record<string, HTMLInputElement | null>>({})

const keyOf = (line: LedgerReturnableLine) => `${line.goodsId}|${line.colorCode}`

const customerOptions = computed(() =>
  customers.value.map(c => ({ label: c.name, value: c.id, subtext: c.phone })),
)

/**
 * 已归档的地址**也列出来**：工地完工 → 退余料 → 归档，顺序不一定。
 * 归档的账本只是不能再记账，退货本身没问题（冲减欠款那一步会提示）。
 */
const ledgerOptions = computed(() =>
  ledgers.value.map(l => ({
    label: l.address,
    value: l.id,
    subtext: [l.status === 'ARCHIVED' ? '已归档' : '', l.recipient].filter(Boolean).join(' · '),
  })),
)

const visibleLines = computed(() => {
  const keyword = search.value.trim().toLowerCase()
  return (prepared.value?.lines ?? []).filter(line => {
    if (hideDone.value && line.returnableQty <= 0 && !qtyOf(line)) return false
    if (!keyword) return true
    return line.code.toLowerCase().includes(keyword) || line.colorCode.toLowerCase().includes(keyword)
  })
})

const doneCount = computed(() => (prepared.value?.lines ?? []).filter(l => l.returnableQty <= 0).length)

function qtyOf(line: LedgerReturnableLine): number {
  const raw = qtyMap.value[keyOf(line)]
  if (!raw || !raw.trim()) return 0
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : 0
}

/**
 * 分摊预览：最近的单先退，每片按原单价。
 *
 * 这里只是给人看的；**以后端建单时算出来的为准**（salesReturn.ts 的 allocateLifo），
 * 两边规则一致。保存后的草稿里能看到后端落下的真实分摊。
 */
function previewAllocations(line: LedgerReturnableLine) {
  let left = qtyOf(line)
  const result: Array<{ orderNo: string; date: string; qty: number; priceCents: number }> = []
  for (const source of line.sources) {
    if (left <= 0) break
    if (source.returnableQty <= 0) continue
    const take = Math.min(left, source.returnableQty)
    result.push({ orderNo: source.orderNo, date: source.date, qty: take, priceCents: source.priceCents })
    left = Math.round((left - take) * 10000) / 10000
  }
  return result
}

function amountOf(line: LedgerReturnableLine) {
  return previewAllocations(line).reduce((sum, a) => sum + Math.round(a.priceCents * a.qty), 0)
}

/** 这一行的单价显示：只分摊到一个价就显示那个价，多个价显示「混合」 */
function priceLabel(line: LedgerReturnableLine) {
  const allocations = qtyOf(line) > 0 ? previewAllocations(line) : []
  const prices = new Set((allocations.length ? allocations : line.sources.filter(s => s.returnableQty > 0))
    .map(a => a.priceCents))
  if (prices.size === 0) return '—'
  if (prices.size === 1) return formatMoney([...prices][0] / 100)
  return '混合'
}

const overLines = computed(() =>
  (prepared.value?.lines ?? []).filter(line => qtyOf(line) > line.returnableQty),
)

const totals = computed(() => {
  let qty = 0
  let cents = 0
  let lines = 0
  const orders = new Set<string>()
  for (const line of prepared.value?.lines ?? []) {
    const q = qtyOf(line)
    if (!(q > 0)) continue
    lines += 1
    qty += q
    cents += amountOf(line)
    for (const a of previewAllocations(line)) orders.add(a.orderNo)
  }
  return { qty: Math.round(qty * 10000) / 10000, cents, lines, orders: orders.size }
})

const canSave = computed(() =>
  Boolean(ledgerId.value) && totals.value.qty > 0 && overLines.value.length === 0 && !saving.value,
)

function reset() {
  prepared.value = null
  qtyMap.value = {}
  search.value = ''
  expanded.value = new Set()
  reason.value = '完工退货'
  remark.value = ''
  date.value = new Date().toISOString().slice(0, 10)
}

watch(() => props.visible, async (open) => {
  if (!open) return
  reset()
  customerId.value = 0
  ledgerId.value = 0
  ledgers.value = []
  customers.value = await getCustomers()
  if (props.prefillLedgerId) await applyPrefill(props.prefillLedgerId)
})

async function applyPrefill(id: number) {
  const hit = (await getLedgers()).find(l => l.id === id)
  if (!hit) return
  customerId.value = hit.customerId
  ledgers.value = await getLedgersByCustomer(hit.customerId)
  ledgerId.value = id
  await loadReturnable()
}

async function onCustomerChange() {
  ledgerId.value = 0
  ledgers.value = []
  prepared.value = null
  qtyMap.value = {}
  if (!customerId.value) return
  ledgersLoading.value = true
  try {
    ledgers.value = await getLedgersByCustomer(customerId.value)
    // 只有一个地址就直接选上——多点一次没有信息量
    if (ledgers.value.length === 1) {
      ledgerId.value = ledgers.value[0].id
      await loadReturnable()
    }
  } finally {
    ledgersLoading.value = false
  }
}

async function loadReturnable() {
  prepared.value = null
  qtyMap.value = {}
  expanded.value = new Set()
  if (!ledgerId.value) return
  loading.value = true
  try {
    prepared.value = await prepareLedgerReturn(ledgerId.value)
  } catch (err) {
    appToast.error('读取可退清单失败', err)
  } finally {
    loading.value = false
  }
}

function fillLine(line: LedgerReturnableLine) {
  qtyMap.value = { ...qtyMap.value, [keyOf(line)]: String(line.returnableQty) }
}

function toggleExpand(line: LedgerReturnableLine) {
  const next = new Set(expanded.value)
  const key = keyOf(line)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  expanded.value = next
}

function toggleReason(item: string) {
  reason.value = reason.value === item ? '' : item
}

/** 编号框回车：跳到第一条匹配行的「本次退」输入框，手不用离开键盘 */
async function focusFirstMatch() {
  const first = visibleLines.value.find(line => line.returnableQty > 0)
  if (!first) {
    if (search.value.trim()) appToast.warn('这个地址没有卖出过这个编号', search.value.trim(), 2500)
    return
  }
  await nextTick()
  qtyInputs.value[keyOf(first)]?.focus()
}

async function save() {
  if (!canSave.value) return
  saving.value = true
  try {
    const saved = await createSalesReturn({
      ledgerId: ledgerId.value,
      date: date.value,
      reason: reason.value || undefined,
      remark: remark.value.trim(),
      lines: (prepared.value?.lines ?? [])
        .filter(line => qtyOf(line) > 0)
        .map(line => ({ goodsId: line.goodsId, colorCode: line.colorCode, qty: qtyOf(line) })),
    })
    appToast.success(
      '退货草稿已保存',
      `${totals.value.lines} 行 · 共退 ${totals.value.qty} · 退款 ¥${formatMoney(saved.totalCents / 100)}，过账后回补库存`,
      4000,
    )
    emit('saved', saved)
  } catch (err) {
    appToast.error('保存失败', err)
  } finally {
    saving.value = false
  }
}

function onUpdateVisible(v: boolean) {
  if (!v) emit('close')
}
</script>

<template>
  <Dialog
    :visible="visible"
    @update:visible="onUpdateVisible"
    modal
    :style="{ width: '1020px' }"
    :draggable="false"
    :dismissable-mask="false"
  >
    <template #header>
      <div class="sr-head">
        <span class="sr-head-icon"><FluentIcon name="arrow-undo" :size="20" /></span>
        <div>
          <div class="sr-head-title">新建销售退货单</div>
          <div class="sr-head-sub">
            按地址退货 · 只填退多少，出自哪几张销售单由系统按「最近的先退」分摊 · 一次退货出一张单
          </div>
        </div>
      </div>
    </template>

    <div class="sr-body">
      <!-- 单头：客户 → 地址 -->
      <div class="sr-grid">
        <div class="sr-field">
          <label>客户 <span class="req">*</span></label>
          <FbSearchSelect
            v-model="customerId"
            :options="customerOptions"
            :allow-custom="false"
            placeholder="选择客户..."
            search-placeholder="输入客户名或电话..."
            @change="onCustomerChange"
          />
        </div>
        <div class="sr-field sr-span2">
          <label>地址（退货按地址开） <span class="req">*</span></label>
          <FbSearchSelect
            v-model="ledgerId"
            :options="ledgerOptions"
            :disabled="!customerId || ledgersLoading"
            :allow-custom="false"
            :placeholder="customerId ? (ledgersLoading ? '加载中...' : '选择地址...') : '请先选客户'"
            search-placeholder="输入地址关键字..."
            @change="loadReturnable"
          />
        </div>
        <div class="sr-field">
          <label>退货日期 <span class="req">*</span></label>
          <input v-model="date" type="date" class="sr-inp" />
        </div>
      </div>

      <div class="sr-field">
        <label>退货原因 <span class="sr-optional">选填</span></label>
        <div class="sr-reasons">
          <button
            v-for="item in REASONS" :key="item"
            type="button" class="sr-reason"
            :class="{ active: reason === item }"
            @click="toggleReason(item)"
          >{{ item }}</button>
        </div>
      </div>

      <div v-if="!ledgerId" class="sr-empty">
        <FluentIcon name="location" :size="24" />
        <strong>先选客户和地址</strong>
        <span>选好后会列出这个地址卖出过、还能退的所有商品——不用去找是哪张销售单</span>
      </div>

      <div v-else-if="loading" class="sr-empty">
        <FluentIcon name="sync" :size="20" class="spin" />
        <span>正在汇总这个地址的销售单...</span>
      </div>

      <div v-else-if="prepared && prepared.lines.length === 0" class="sr-empty">
        <FluentIcon name="cart" :size="24" />
        <strong>这个地址还没有已过账的销售单</strong>
        <span>没卖出过就没有可退的货</span>
      </div>

      <div v-else-if="prepared" class="sr-items">
        <div class="sr-items-head">
          <div class="sr-search">
            <FluentIcon name="search" :size="13" />
            <input
              v-model="search"
              class="sr-search-inp"
              placeholder="输入编号回车，跳到那一行"
              @keydown.enter.prevent="focusFirstMatch"
            />
          </div>
          <label v-if="doneCount > 0" class="sr-hide-done">
            <input v-model="hideDone" type="checkbox" />
            <span>隐藏已退完的 {{ doneCount }} 项</span>
          </label>
          <span class="sr-items-sum">
            <template v-if="totals.qty > 0">
              {{ totals.lines }} 行 · 退 <strong class="tnum">{{ totals.qty }}</strong>
              · 涉及 {{ totals.orders }} 张原单
              <span class="sr-sep">·</span>
              退款 <strong class="tnum sr-amount">−¥{{ formatMoney(totals.cents / 100) }}</strong>
            </template>
            <template v-else>可退 {{ prepared.totalReturnableQty }}</template>
          </span>
        </div>

        <div class="sr-items-scroll">
          <table class="sr-table">
            <thead>
              <tr>
                <th style="width: 104px">编号</th>
                <th style="width: 92px">规格</th>
                <th class="ctr" style="width: 72px">色号</th>
                <th class="num" style="width: 80px">累计发出</th>
                <th class="num" style="width: 64px">已退</th>
                <th class="num" style="width: 70px">可退</th>
                <th class="num" style="width: 112px">本次退</th>
                <th class="num" style="width: 70px">单价</th>
                <th class="num" style="width: 90px">退款额</th>
                <th class="ctr" style="width: 78px">来源</th>
              </tr>
            </thead>
            <tbody>
              <template v-for="line in visibleLines" :key="keyOf(line)">
                <tr
                  :class="{
                    'is-over': qtyOf(line) > line.returnableQty,
                    'is-done': line.returnableQty <= 0,
                    'is-filled': qtyOf(line) > 0 && qtyOf(line) <= line.returnableQty,
                  }"
                >
                  <td class="strong tnum">{{ line.code }}</td>
                  <td class="muted">{{ line.spec }}</td>
                  <td class="ctr">
                    <span class="batch" :class="{ 'batch--df': line.colorCode === 'DF' }">{{ line.colorCode }}</span>
                  </td>
                  <td class="num muted">{{ line.soldQty }}</td>
                  <td class="num muted">{{ line.returnedQty || '—' }}</td>
                  <td class="num strong">{{ line.returnableQty }}</td>
                  <td class="num">
                    <div class="sr-qty-cell">
                      <input
                        :ref="el => { qtyInputs[keyOf(line)] = el as HTMLInputElement | null }"
                        v-model="qtyMap[keyOf(line)]"
                        class="sr-inp sr-inp--sm tnum"
                        inputmode="decimal"
                        :disabled="line.returnableQty <= 0"
                        :placeholder="line.returnableQty <= 0 ? '已退完' : '0'"
                      />
                      <button
                        v-if="line.returnableQty > 0"
                        type="button" class="sr-fill" title="填满可退量"
                        @click="fillLine(line)"
                      >满</button>
                    </div>
                  </td>
                  <td class="num muted">{{ priceLabel(line) }}</td>
                  <td class="num strong">
                    {{ qtyOf(line) > 0 ? `−${formatMoney(amountOf(line) / 100)}` : '—' }}
                  </td>
                  <td class="ctr">
                    <button
                      type="button" class="sr-src-btn"
                      :class="{ open: expanded.has(keyOf(line)) }"
                      :title="qtyOf(line) > 0 ? '看这一行分摊到了哪几张原单' : '看这个编号出自哪几张原单'"
                      @click="toggleExpand(line)"
                    >
                      {{ line.sources.length }} 张单
                    </button>
                  </td>
                </tr>
                <!-- 分摊明细：填了退货量就显示「本次从哪几张单退多少」，没填就显示各原单还能退多少 -->
                <tr v-if="expanded.has(keyOf(line))" class="sr-alloc-row">
                  <td colspan="10">
                    <div class="sr-alloc">
                      <template v-if="qtyOf(line) > 0">
                        <span class="sr-alloc-title">本次分摊（最近的单先退）：</span>
                        <span v-for="a in previewAllocations(line)" :key="a.orderNo" class="sr-alloc-chip">
                          <span class="tnum">{{ a.orderNo }}</span>
                          <span class="muted">{{ a.date.slice(5) }}</span>
                          退 <strong class="tnum">{{ a.qty }}</strong>
                          × ¥{{ formatMoney(a.priceCents / 100) }}
                        </span>
                      </template>
                      <template v-else>
                        <span class="sr-alloc-title">出自：</span>
                        <span v-for="s in line.sources" :key="s.sourceItemId" class="sr-alloc-chip" :class="{ done: s.returnableQty <= 0 }">
                          <span class="tnum">{{ s.orderNo }}</span>
                          <span class="muted">{{ s.date.slice(5) }}</span>
                          发 {{ s.soldQty }}<template v-if="s.returnedQty">，已退 {{ s.returnedQty }}</template>
                          · ¥{{ formatMoney(s.priceCents / 100) }}
                        </span>
                      </template>
                    </div>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
          <div v-if="visibleLines.length === 0" class="sr-no-match">
            {{ search.trim() ? `这个地址没有卖出过「${search.trim()}」` : '已经全部退完了' }}
          </div>
        </div>

        <div v-if="overLines.length > 0" class="sr-items-warn">
          <FluentIcon name="warning" :size="13" />
          <span>{{ overLines.length }} 行的退货量超过了可退量（这个地址累计发出 − 已退）。</span>
        </div>
        <div v-else class="sr-items-note">
          色号只能退回卖出过的批次；单价按分摊到的原单各自的价，不重新取价。
        </div>
      </div>

      <div v-if="prepared && prepared.lines.length > 0" class="sr-field">
        <label>备注</label>
        <input v-model="remark" class="sr-inp" placeholder="选填" />
      </div>
    </div>

    <template #footer>
      <div class="sr-footer">
        <span class="sr-footer-hint">
          退货计入销售统计（负数）。如果某张单从头到尾就是个错误，该用的是那张单的「红冲」
        </span>
        <Button label="关闭" severity="secondary" outlined size="small" @click="emit('close')" />
        <Button size="small" :disabled="!canSave" @click="save">
          <FluentIcon :name="saving ? 'sync' : 'save'" :size="14" :class="{ spin: saving }" />
          <span>保存草稿</span>
        </Button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.sr-head { display: flex; align-items: center; gap: 12px; }
.sr-head-icon {
  display: inline-flex; align-items: center; justify-content: center;
  width: 36px; height: 36px; flex-shrink: 0;
  border-radius: 10px; background: var(--fui-brand, #0F6CBD); color: #fff;
}
.sr-head-title { font-size: 16px; font-weight: 600; color: var(--fui-text-1); line-height: 24px; }
.sr-head-sub { font-size: 12px; color: var(--fui-text-3); line-height: 18px; }

.sr-body { display: flex; flex-direction: column; gap: 14px; }

.sr-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px 14px; }
.sr-span2 { grid-column: span 2; }
.sr-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.sr-field > label { font-size: 12px; color: var(--fui-text-3); font-weight: 500; }
.req { color: var(--fui-danger-fg); }
.sr-optional { margin-left: 4px; font-size: 11px; font-weight: 400; color: var(--fui-text-3); }

.sr-inp {
  height: 32px; padding: 0 9px; width: 100%;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1);
  font-family: inherit; font-size: 13px; outline: none;
  transition: border-color 0.12s ease;
}
.sr-inp:focus { border-color: var(--fui-stroke-focus-1); }
.sr-inp:disabled { background: var(--fui-neutral-bg-2); color: var(--fui-text-3); }
.sr-inp--sm { height: 26px; font-size: 12px; padding: 0 7px; }
.sr-inp.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; text-align: right; }

.sr-reasons { display: flex; flex-wrap: wrap; gap: 6px; }
.sr-reason {
  height: 28px; padding: 0 14px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-2);
  font-family: inherit; font-size: 12px; cursor: pointer;
  transition: all 0.12s ease;
}
.sr-reason:hover { background: var(--fui-neutral-hover); }
.sr-reason.active {
  background: var(--fui-brand-subtle);
  border-color: var(--fui-brand-border);
  color: var(--fui-brand); font-weight: 600;
}

.sr-empty {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 7px; padding: 38px; text-align: center;
  border: 1px dashed var(--fui-stroke-1);
  border-radius: var(--fui-radius-lg, 8px);
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-3); font-size: 12.5px;
}
.sr-empty strong { color: var(--fui-text-1); font-size: 14px; }

.sr-items {
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg, 8px);
  overflow: hidden;
}
.sr-items-head {
  display: flex; align-items: center; gap: 14px;
  padding: 8px 12px; background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2); font-size: 13px;
}
.sr-search {
  display: flex; align-items: center; gap: 6px;
  width: 240px; height: 28px; padding: 0 8px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-3);
}
.sr-search:focus-within { border-color: var(--fui-stroke-focus-1); }
.sr-search-inp {
  flex: 1; min-width: 0; border: none; outline: none; background: transparent;
  font-family: inherit; font-size: 12.5px; color: var(--fui-text-1);
}
.sr-hide-done { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: var(--fui-text-3); cursor: pointer; }
.sr-items-sum { margin-left: auto; font-size: 12px; color: var(--fui-text-3); white-space: nowrap; }
.sr-items-sum strong { color: var(--fui-text-1); }
.sr-amount { font-size: 13.5px; color: var(--fui-danger-fg) !important; }
.sr-sep { margin: 0 6px; color: var(--fui-stroke-1); }

.sr-items-scroll { max-height: 380px; overflow: auto; }
.sr-no-match { padding: 22px; text-align: center; font-size: 12.5px; color: var(--fui-text-3); }

.sr-items-note {
  padding: 7px 12px; font-size: 11px; color: var(--fui-text-3);
  background: var(--fui-neutral-bg-2); border-top: 1px solid var(--fui-stroke-subtle);
}
.sr-items-warn {
  display: flex; align-items: flex-start; gap: 6px;
  padding: 7px 12px; font-size: 11.5px; line-height: 1.6;
  color: var(--fui-danger-fg); background: var(--fui-danger-bg);
  border-top: 1px solid var(--fui-danger-stroke);
}

.sr-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.sr-table thead th {
  position: sticky; top: 0; z-index: 1;
  padding: 6px 9px; background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3); font-size: 11px; font-weight: 600;
  text-align: left; white-space: nowrap;
}
.sr-table tbody td { padding: 5px 9px; border-bottom: 1px solid var(--fui-stroke-subtle); }
.sr-table tbody tr.is-over { background: var(--fui-danger-bg); }
.sr-table tbody tr.is-filled { background: var(--fui-brand-subtle); }
.sr-table tbody tr.is-done { opacity: 0.5; }
.sr-table .num, .sr-table th.num {
  text-align: right; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;
}
.sr-table .ctr, .sr-table th.ctr { text-align: center; }
.sr-table .muted { color: var(--fui-text-3); }
.sr-table .strong { font-weight: 600; color: var(--fui-text-1); }

.sr-qty-cell { display: flex; align-items: center; gap: 3px; }
.sr-fill {
  flex-shrink: 0; width: 22px; height: 26px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-2); color: var(--fui-text-3);
  font-family: inherit; font-size: 11px; cursor: pointer;
}
.sr-fill:hover { background: var(--fui-brand-subtle); color: var(--fui-brand); border-color: var(--fui-brand-border); }

.sr-src-btn {
  height: 22px; padding: 0 8px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-circular, 9999px);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-3);
  font-family: inherit; font-size: 11px; cursor: pointer; white-space: nowrap;
}
.sr-src-btn:hover, .sr-src-btn.open { color: var(--fui-brand); border-color: var(--fui-brand-border); background: var(--fui-brand-subtle); }

.sr-alloc-row td { background: var(--fui-neutral-bg-2); padding: 6px 12px !important; }
.sr-alloc { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 11.5px; }
.sr-alloc-title { color: var(--fui-text-3); }
.sr-alloc-chip {
  display: inline-flex; align-items: center; gap: 5px;
  height: 22px; padding: 0 8px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-2);
}
.sr-alloc-chip.done { opacity: 0.5; }
.sr-alloc-chip .muted { color: var(--fui-text-3); }

.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
.batch {
  display: inline-flex; align-items: center; height: 18px; padding: 0 6px;
  border-radius: var(--fui-radius-md, 4px);
  font-family: var(--fui-font-number); font-size: 10.5px; font-weight: 600;
  border: 1px solid var(--fui-brand-border);
  background: var(--fui-brand-subtle); color: var(--fui-brand);
}
.batch--df { border-color: var(--fui-stroke-2); background: var(--fui-neutral-bg-3); color: var(--fui-text-3); }

.sr-footer { display: flex; align-items: center; justify-content: flex-end; gap: 8px; width: 100%; }
.sr-footer-hint { flex: 1; text-align: left; font-size: 11.5px; color: var(--fui-text-3); }
</style>
