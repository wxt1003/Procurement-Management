<script setup lang="ts">
/**
 * 销售出库单录入。
 *
 * 三件事在这张表单里必须做对：
 *
 * · **客户 → 地址两层级联**。单据挂的是地址账本而不是客户——欠款按地址记，
 *   同一个客户在三个工地拿货就是三本账。选了客户才能选地址，不给跳过。
 * · **色号即批次**。库存维度是 (编号, 色号, 仓库)，所以选商品时必须连色号一起选，
 *   下拉里直接显示每个色号的可用量——不然录单员要另开库存页去查。
 * · **取价显示来源**。不做静默预填：单价旁边永远写着这个数是哪来的
 *   （「经销价」还是「上次 ¥4.60 · 09-08 · 唐老师」）。手改单价只影响本单，
 *   不回写商品档案的价位表。
 *
 * 草稿不占单号，所以这里看不到单号——号在过账那一刻才分配。
 */
import { computed, nextTick, reactive, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import Select from 'primevue/select'
import FbSearchSelect from '../frappe/FbSearchSelect.vue'
import { createSalesOrder, searchSalesGoods, updateSalesOrder } from '../../services/salesService'
import { getCustomers, getLedgers, getLedgersByCustomer } from '../../services/debtService'
import { getWarehouses } from '../../services/stockService'
import { useAppToast } from '../../composables/useAppToast'
import { formatMoney } from '../../utils/money'
import type {
  Customer,
  Ledger,
  SalesGoodsOption,
  SalesOrder,
  SalesOrderItemDto,
  PriceSource,
  Warehouse,
} from '../../types'

const props = defineProps<{
  visible: boolean
  editing: SalesOrder | null
  /** 从待入库队列「谁要的货」反向带出时的预填账本（T3.9） */
  prefillLedgerId?: number
}>()

const emit = defineEmits<{ saved: [order: SalesOrder]; close: [] }>()

const appToast = useAppToast()

interface DraftItem {
  goodsId: number
  code: string
  spec: string
  colorCode: string
  unit: string
  qty: number
  /** 界面用元，提交前换算成整数分。整张单只在 toDto 一处做换算 */
  price: number
  priceSource: PriceSource
  priceSourceNote: string
  remark: string
  /** 加入时的可用库存快照，仅用于提示，不提交 */
  availableQty: number
}

const form = reactive({
  date: new Date().toISOString().slice(0, 10),
  customerId: 0,
  ledgerId: 0,
  warehouseId: 0,
  remark: '',
})

const items = ref<DraftItem[]>([])
const customers = ref<Customer[]>([])
const ledgers = ref<Ledger[]>([])
const warehouses = ref<Warehouse[]>([])
const ledgersLoading = ref(false)
const saving = ref(false)

/** 已过账/已作废的单只读打开 */
/**
 * 只读：已过账/已作废的单，以及**退货单和冲销单**（草稿也只读）。
 * 退货单的明细带着分摊记录，用出库单的表单改会把分摊冲掉；要改就删了重开。
 */
const readonly = computed(() => Boolean(
  props.editing && (props.editing.status !== 'DRAFT' || props.editing.docType !== 'OUT'),
))

const docLabel = computed(() => {
  switch (props.editing?.docType) {
    case 'RETURN': return '销售退货单'
    case 'REVERSAL': return '冲销单'
    default: return '销售单'
  }
})

const customerOptions = computed(() =>
  customers.value.map(c => ({
    label: c.name,
    value: c.id,
    subtext: [c.phone, c.priceTier ? `价位 ${c.priceTier}` : ''].filter(Boolean).join(' · '),
  })),
)

/**
 * 取该客户可开单的送货地址。**已归档的在这里就滤掉，不进 `ledgers`。**
 *
 * 归档账本记不了欠款（`createDebtTransaction` 会拒），但库存照扣——
 * 选中它就会走进「货发出去了、账记不上」的死局。后端建单时也会拦一道。
 *
 * `keepLedgerId` 是唯一的例外：打开一张已有单据时，它自己挂的那个账本
 * 必须留下，哪怕后来被归档了——否则历史单的送货地址会整个显示不出来。
 */
async function loadSelectableLedgers(customerId: number, keepLedgerId = 0) {
  const all = await getLedgersByCustomer(customerId)
  archivedLedgerCount.value = all.filter(
    l => l.status === 'ARCHIVED' && l.id !== keepLedgerId,
  ).length
  return all.filter(l => l.status !== 'ARCHIVED' || l.id === keepLedgerId)
}

/** 本次加载被滤掉的归档地址数，用来解释「为什么这个客户没有地址可选」 */
const archivedLedgerCount = ref(0)

const ledgerOptions = computed(() =>
  ledgers.value.map(l => ({
    label: l.address,
    value: l.id,
    subtext: [l.recipient, l.recipientPhone].filter(Boolean).join(' · '),
  })),
)

/** 一个可选地址都没有，但确实滤掉了归档的 = 该客户的地址全归档了 */
const allLedgersArchived = computed(
  () => ledgers.value.length === 0 && archivedLedgerCount.value > 0,
)

const selectedCustomer = computed(() => customers.value.find(c => c.id === form.customerId) ?? null)
const selectedLedger = computed(() => ledgers.value.find(l => l.id === form.ledgerId) ?? null)

// ── 商品 + 色号选择：一次搜索，按色号铺开 ───────────────────
//
// 后端返回的是 (编号 × 色号) 的笛卡尔行，**零结存的色号也返回**——
// 录单员需要知道「这个色号有过但卖完了」，隐藏会让他以为从来没进过货。
const entry = reactive({ code: '', qty: '', price: '', remark: '' })
const entryLoading = ref(false)
const entryOptions = ref<SalesGoodsOption[]>([])
/** 已选定的 (编号, 色号)。null = 还没选，此时「加入」不可用 */
const entryPicked = ref<SalesGoodsOption | null>(null)
const entryMiss = ref(false)
/** 用户手动改过单价——改过就不再被自动取价覆盖，且来源转 MANUAL */
const priceTouched = ref(false)
const codeInputRef = ref<HTMLInputElement | null>(null)
const qtyInputRef = ref<HTMLInputElement | null>(null)

const canAddEntry = computed(
  () => Boolean(entryPicked.value) && entry.qty.trim() !== '' && Number(entry.qty) > 0,
)

const SOURCE_LABEL: Record<PriceSource, string> = {
  TIER: '客户价位',
  LAST_CUSTOMER: '该客户最近成交',
  LAST_GLOBAL: '最近成交',
  MANUAL: '手工填写',
}

const entrySubtotal = computed(() => {
  const qty = Number(entry.qty)
  const price = Number(entry.price)
  if (!Number.isFinite(qty) || !Number.isFinite(price)) return 0
  return Math.round(qty * price * 100) / 100
})

function resetEntrySelection() {
  entryPicked.value = null
  entryOptions.value = []
  entryMiss.value = false
  priceTouched.value = false
}

function clearEntry() {
  entry.code = ''
  entry.qty = ''
  entry.price = ''
  entry.remark = ''
  resetEntrySelection()
}

/**
 * 回车搜编号。唯一命中（只有一个色号）直接选中，多个色号列出来让人挑，
 * 一个都没有就地提示——与进货录入、盘点录入是同一套交互。
 */
async function recognizeCode() {
  const code = entry.code.trim()
  resetEntrySelection()
  if (!code) return
  if (!form.customerId) {
    appToast.warn('请先选择客户', '取价要按客户算，先选客户再录商品', 2500)
    return
  }

  entryLoading.value = true
  try {
    const results = await searchSalesGoods(code, form.customerId, form.warehouseId)
    if (results.length === 1) {
      pickOption(results[0])
    } else if (results.length > 1) {
      entryOptions.value = results
    } else {
      entryMiss.value = true
    }
  } catch (err) {
    appToast.error('搜索失败', err)
  } finally {
    entryLoading.value = false
  }
}

function pickOption(option: SalesGoodsOption) {
  entryPicked.value = option
  entryOptions.value = []
  entry.code = option.code
  entryMiss.value = false
  priceTouched.value = false
  // 取到价就填上，取不到留空手填——**不兜底成 0**，
  // 0 是合法价格（赠品），和「系统没查到价」必须能分开
  entry.price = option.priceCents == null ? '' : String(option.priceCents / 100)
  void nextTick(() => qtyInputRef.value?.focus())
}

function onPriceInput() {
  priceTouched.value = true
}

/** 换客户要重算价：同一个编号对不同客户是不同的价 */
async function onCustomerChange() {
  form.ledgerId = 0
  ledgers.value = []
  archivedLedgerCount.value = 0
  resetEntrySelection()
  if (!form.customerId) return

  ledgersLoading.value = true
  try {
    ledgers.value = await loadSelectableLedgers(form.customerId)
    // 只有一个可用地址就直接选上——多点一次没有信息量
    if (ledgers.value.length === 1) form.ledgerId = ledgers.value[0].id
  } finally {
    ledgersLoading.value = false
  }

  if (allLedgersArchived.value) {
    appToast.warn(
      '该客户名下的地址账本全部已归档',
      '归档账本记不了欠款，不能开销售单。请先到「地址账本」恢复，或新建一个地址。',
      6000,
    )
  }

  if (items.value.length > 0) {
    appToast.info(
      '客户已切换',
      '已录入的明细单价不会自动重算，如需按新客户取价请删行重录',
      3500,
    )
  }
}

function addEntry() {
  if (!entryPicked.value) {
    void recognizeCode()
    return
  }
  const qty = Number(entry.qty)
  if (!Number.isFinite(qty) || qty <= 0) {
    appToast.warn('数量无效', '需要是大于 0 的数字', 2500)
    void nextTick(() => qtyInputRef.value?.focus())
    return
  }
  if (entry.price.trim() === '') {
    appToast.warn('请填写单价', '系统没查到这个编号对该客户的价，需要手填', 3000)
    return
  }
  const price = Number(entry.price)
  if (!Number.isFinite(price) || price < 0) {
    appToast.warn('单价无效', '不能为负数', 2500)
    return
  }

  const picked = entryPicked.value
  const existing = items.value.findIndex(
    item => item.goodsId === picked.goodsId && item.colorCode === picked.colorCode,
  )
  // 手改过价，来源就是手填——事后查账要能看出这个数不是系统给的
  const source: PriceSource = priceTouched.value ? 'MANUAL' : picked.priceSource
  const note = priceTouched.value ? '' : picked.priceSourceNote

  if (existing >= 0) {
    // 同一 (编号, 色号) 覆盖而不是新增：后端有唯一约束，这里先挡一次并告知
    items.value[existing].qty = qty
    items.value[existing].price = price
    items.value[existing].priceSource = source
    items.value[existing].priceSourceNote = note
    appToast.info('已更新该行', `${picked.code} / 色号 ${picked.colorCode}`, 2000)
  } else {
    items.value.push({
      goodsId: picked.goodsId,
      code: picked.code,
      spec: picked.spec,
      colorCode: picked.colorCode,
      unit: picked.unit,
      qty,
      price,
      priceSource: source,
      priceSourceNote: note,
      remark: entry.remark.trim(),
      availableQty: picked.availableQty,
    })
  }
  clearEntry()
  void nextTick(() => codeInputRef.value?.focus())
}

function removeItem(index: number) {
  items.value.splice(index, 1)
}

/** 行内改价同样要把来源转成手填 */
function onItemPriceChange(item: DraftItem) {
  item.priceSource = 'MANUAL'
  item.priceSourceNote = ''
}

const totals = computed(() => {
  let qty = 0
  let amount = 0
  for (const item of items.value) {
    qty += Number(item.qty) || 0
    amount += Math.round((Number(item.qty) || 0) * (Number(item.price) || 0) * 100)
  }
  return { qty: Math.round(qty * 10000) / 10000, amount: amount / 100 }
})

/** 开单量超过当时看到的可用库存的行。只提示，拦不拦由负库存策略在后端决定 */
const overdraftLines = computed(
  () => items.value.filter(item => item.qty > item.availableQty),
)

watch(() => props.visible, async (open) => {
  if (!open) return
  clearEntry()
  archivedLedgerCount.value = 0
  const [customerList, warehouseList] = await Promise.all([getCustomers(), getWarehouses()])
  customers.value = customerList
  warehouses.value = warehouseList

  if (props.editing) {
    form.date = props.editing.date
    form.customerId = props.editing.customerId
    form.ledgerId = props.editing.ledgerId
    form.warehouseId = props.editing.warehouseId
    form.remark = props.editing.remark
    // 保留本单自己挂的账本：它后来可能被归档了，滤掉的话送货地址会整个空掉
    ledgers.value = props.editing.customerId
      ? await loadSelectableLedgers(props.editing.customerId, props.editing.ledgerId)
      : []
    items.value = (props.editing.items ?? []).map(item => ({
      goodsId: item.goodsId,
      code: item.code,
      spec: item.spec,
      colorCode: item.colorCode,
      unit: item.unit,
      qty: item.qty,
      price: item.priceCents / 100,
      priceSource: item.priceSource,
      priceSourceNote: item.priceSourceNote,
      remark: item.remark,
      // 已过账的单不带可用量（后端不现取），用开单量兜住，免得整列标红
      availableQty: item.availableQty ?? item.qty,
    }))
  } else {
    form.date = new Date().toISOString().slice(0, 10)
    form.customerId = 0
    form.ledgerId = 0
    form.warehouseId = warehouses.value.find(w => w.isDefault)?.id ?? warehouses.value[0]?.id ?? 0
    form.remark = ''
    items.value = []
    ledgers.value = []

    // 反向带出：入库时登记过「这批货是谁要的」，开单时直接把客户+地址填上
    if (props.prefillLedgerId) await applyPrefillLedger(props.prefillLedgerId)
  }
})

/**
 * 按账本 id 反查客户再回填。**先定客户再定地址**，顺序不能反——
 * 地址下拉的选项来自客户，客户没定时下拉是空的，写进去也选不中。
 *
 * 用一次 `getLedgers()` 全量反查，而不是按客户逐个试：后者是 105 个客户
 * 就打 105 发请求。
 */
async function applyPrefillLedger(ledgerId: number) {
  const hit = (await getLedgers()).find(l => l.id === ledgerId)
  if (!hit) return
  // 入库时绑的账本后来被归档了就不预填——预填一个开不了单的地址只会更费解
  if (hit.status === 'ARCHIVED') {
    appToast.warn(
      '这批货登记的送货地址已归档',
      `「${hit.address}」已归档，不能开单。请另选地址，或先到「地址账本」恢复它。`,
      6000,
    )
    return
  }
  form.customerId = hit.customerId
  ledgers.value = await loadSelectableLedgers(hit.customerId)
  form.ledgerId = ledgerId
}

function toDto() {
  return {
    date: form.date,
    ledgerId: form.ledgerId,
    customerId: form.customerId,
    warehouseId: form.warehouseId,
    remark: form.remark,
    items: items.value.map<SalesOrderItemDto>(item => ({
      goodsId: item.goodsId,
      code: item.code,
      spec: item.spec,
      colorCode: item.colorCode,
      unit: item.unit,
      qty: Number(item.qty),
      // 元 → 整数分只在这一处发生，避免多点换算各自舍入
      priceCents: Math.round(Number(item.price) * 100),
      priceSource: item.priceSource,
      priceSourceNote: item.priceSourceNote,
      remark: item.remark,
    })),
  }
}

async function save() {
  if (saving.value || readonly.value) return
  if (!form.ledgerId) {
    appToast.warn('请选择送货地址', '单据挂的是地址账本，欠款按地址记', 3000)
    return
  }
  if (items.value.length === 0) {
    appToast.warn('销售单没有明细', '至少录入一行才能保存', 2500)
    return
  }
  saving.value = true
  try {
    const dto = toDto()
    const saved = props.editing
      ? await updateSalesOrder(props.editing.id, dto)
      : await createSalesOrder(dto)
    appToast.success('已保存草稿', `${items.value.length} 行 · 合计 ¥${formatMoney(totals.value.amount)}`, 2500)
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
    :style="{ width: '1040px' }"
    :draggable="false"
    :dismissable-mask="false"
  >
    <template #header>
      <div class="sof-head">
        <span class="sof-head-icon"><FluentIcon name="cart" :size="20" /></span>
        <div>
          <div class="sof-head-title">
            {{ editing ? (readonly ? `查看${docLabel}` : '编辑销售单') : '新建销售单' }}
            <span v-if="editing?.orderNo" class="sof-head-no">{{ editing.orderNo }}</span>
          </div>
          <div class="sof-head-sub">
            <template v-if="editing?.docType === 'RETURN'">
              涉及原单：{{ editing.returnSourceNos.join('、') || '—' }}
              <template v-if="editing.reason"> · 原因：{{ editing.reason }}</template>
              <template v-if="editing.status === 'DRAFT'"> · 退货草稿不能修改，要改请删除后重开</template>
            </template>
            <template v-else>
              {{ readonly
                ? '已过账的单据只读，如需更正请开销售退货单'
                : '草稿不占单号 · 单号在过账那一刻才分配' }}
            </template>
          </div>
        </div>
      </div>
    </template>

    <div class="sof-body">
      <!-- 单头：客户 → 地址两层级联 -->
      <div class="sof-grid">
        <div class="sof-field">
          <label>开单日期 <span class="req">*</span></label>
          <input v-model="form.date" type="date" class="sof-inp" :disabled="readonly" />
        </div>
        <div class="sof-field">
          <label>客户 <span class="req">*</span></label>
          <FbSearchSelect
            v-model="form.customerId"
            :options="customerOptions"
            :disabled="readonly"
            :allow-custom="false"
            placeholder="选择客户..."
            search-placeholder="输入客户名或电话..."
            @change="onCustomerChange"
          />
        </div>
        <div class="sof-field">
          <label>送货地址 <span class="req">*</span></label>
          <FbSearchSelect
            v-model="form.ledgerId"
            :options="ledgerOptions"
            :disabled="readonly || !form.customerId || ledgersLoading"
            :allow-custom="false"
            :placeholder="form.customerId
              ? (ledgersLoading ? '加载中...' : (allLedgersArchived ? '地址全部已归档' : '选择地址...'))
              : '请先选客户'"
            search-placeholder="输入地址关键字..."
          />
          <small v-if="allLedgersArchived" class="sof-field-err">
            该客户名下的地址账本全部已归档，归档账本记不了欠款，不能开单
          </small>
        </div>
        <div class="sof-field">
          <label>仓库</label>
          <Select
            v-model="form.warehouseId"
            :options="warehouses" option-label="name" option-value="id"
            :disabled="readonly" class="sof-full"
          />
        </div>
      </div>

      <!-- 选中的收货信息：地址账本上已经登记过，不用再问一遍 -->
      <div v-if="selectedLedger" class="sof-ledger-bar">
        <span class="sof-chip is-ok">
          <FluentIcon name="location" :size="11" /> {{ selectedLedger.address }}
        </span>
        <span v-if="selectedLedger.recipient" class="sof-chip">
          收货人 {{ selectedLedger.recipient }}
        </span>
        <span v-if="selectedLedger.recipientPhone" class="sof-chip tnum">
          {{ selectedLedger.recipientPhone }}
        </span>
        <span v-if="selectedCustomer?.priceTier" class="sof-chip is-tier">
          <FluentIcon name="tag" :size="11" /> 指定价位 {{ selectedCustomer.priceTier }}
        </span>
        <span v-else class="sof-chip muted">未指定价位 · 取最近成交价</span>
        <input
          v-model="form.remark" class="sof-inp sof-remark"
          :disabled="readonly" placeholder="整单备注（选填）"
        />
      </div>

      <!-- 商品录入 -->
      <div v-if="!readonly" class="sof-entry">
        <div class="sof-entry-row">
          <div class="sof-field" style="flex: 1.2">
            <label>商品编号（回车搜索） <span class="req">*</span></label>
            <div class="sof-code-box" :class="{ 'is-ok': entryPicked, 'is-miss': entryMiss }">
              <input
                ref="codeInputRef"
                v-model="entry.code"
                class="sof-inp sof-inp--bare tnum"
                placeholder="输入编号 回车搜索..."
                @input="resetEntrySelection"
                @keydown.enter.prevent="recognizeCode"
              />
              <button
                type="button" class="sof-code-btn" title="搜索编号"
                :disabled="entryLoading" @click="recognizeCode"
              >
                <FluentIcon :name="entryLoading ? 'sync' : 'search'" :size="13" :class="{ spin: entryLoading }" />
                <span>搜索</span>
              </button>
            </div>
          </div>
          <div class="sof-field" style="width: 96px">
            <label>色号</label>
            <input class="sof-inp tnum" disabled :value="entryPicked?.colorCode ?? ''" />
          </div>
          <div class="sof-field" style="width: 96px">
            <label>可用量</label>
            <input
              class="sof-inp tnum" disabled
              :class="{ 'is-zero': entryPicked && entryPicked.availableQty <= 0 }"
              :value="entryPicked ? entryPicked.availableQty : ''"
            />
          </div>
          <div class="sof-field" style="width: 100px">
            <label>数量 <span class="req">*</span></label>
            <input
              ref="qtyInputRef"
              v-model="entry.qty" class="sof-inp tnum" inputmode="decimal"
              :disabled="!entryPicked"
              @keydown.enter.prevent="addEntry"
            />
          </div>
          <div class="sof-field" style="width: 110px">
            <label>单价 <span class="req">*</span></label>
            <input
              v-model="entry.price" class="sof-inp tnum" inputmode="decimal"
              :disabled="!entryPicked" placeholder="—"
              @input="onPriceInput"
              @keydown.enter.prevent="addEntry"
            />
          </div>
          <Button size="small" class="sof-add-btn" :disabled="!canAddEntry" @click="addEntry">
            <FluentIcon name="add" :size="14" />
            <span>加入</span>
          </Button>
        </div>

        <!-- 多个色号：让人挑哪一批。零结存的也列出来但标灰，
             隐藏会让录单员以为这个色号从来没进过货 -->
        <div v-if="entryOptions.length > 0" class="sof-options">
          <div class="sof-options-title">
            <FluentIcon name="layers-intersect" :size="12" />
            <span>{{ entryOptions.length }} 个 编号 × 色号，选一个：</span>
          </div>
          <div class="sof-options-list">
            <button
              v-for="opt in entryOptions"
              :key="`${opt.goodsId}-${opt.colorCode}`"
              type="button"
              class="sof-option"
              :class="{ 'is-empty': opt.availableQty <= 0 }"
              @click="pickOption(opt)"
            >
              <span class="sof-option-code tnum">{{ opt.code }}</span>
              <span class="batch" :class="{ 'batch--df': opt.colorCode === 'DF' }">{{ opt.colorCode }}</span>
              <span class="sof-option-spec">{{ opt.spec || '无规格' }}</span>
              <span class="sof-option-qty tnum" :class="{ 'is-out': opt.availableQty <= 0 }">
                {{ opt.availableQty }}{{ opt.unit }}
              </span>
              <span v-if="opt.priceCents != null" class="sof-option-price tnum">
                ¥{{ formatMoney(opt.priceCents / 100) }}
              </span>
              <span v-else class="sof-option-price muted">无价</span>
            </button>
          </div>
        </div>

        <!-- 取价来源。不做静默预填：这个数是哪来的，永远写在旁边 -->
        <div v-else-if="entryPicked" class="sof-recognized">
          <span class="sof-chip is-ok"><FluentIcon name="checkmark" :size="11" /> 已选定</span>
          <span class="sof-chip">{{ entryPicked.spec || '无规格' }}</span>
          <span class="batch" :class="{ 'batch--df': entryPicked.colorCode === 'DF' }">
            {{ entryPicked.colorCode }}
          </span>
          <span
            class="sof-chip"
            :class="priceTouched ? 'is-manual' : (entryPicked.priceCents == null ? 'is-warn' : 'is-price')"
          >
            <FluentIcon name="tag" :size="11" />
            {{ priceTouched
              ? '手工改价 · 只影响本单'
              : (entryPicked.priceSourceNote || SOURCE_LABEL[entryPicked.priceSource]) }}
          </span>
          <span v-if="entryPicked.availableQty <= 0" class="sof-chip is-warn">
            <FluentIcon name="warning" :size="11" /> 该色号当前无库存
          </span>
          <span v-if="entrySubtotal > 0" class="sof-entry-sub">
            小计 <strong class="tnum">¥{{ formatMoney(entrySubtotal) }}</strong>
          </span>
        </div>

        <div v-else-if="entryMiss" class="sof-miss">
          <FluentIcon name="warning" :size="13" />
          <span>没有匹配「{{ entry.code }}」的商品。编号必须来自商品档案，不能手打——请先到「商品资料库」建档。</span>
        </div>

        <div v-else class="sof-hint">
          先选客户再录商品——取价要按客户算。单价取不到时会留空，需要手填。
        </div>
      </div>

      <!-- 明细 -->
      <div class="sof-items">
        <div class="sof-items-head">
          <span><strong>明细</strong> · {{ items.length }} 行</span>
          <span class="sof-items-sum">
            数量合计 <strong class="tnum">{{ totals.qty }}</strong>
            <span class="sof-sep">·</span>
            金额合计 <strong class="tnum sof-amount">¥{{ formatMoney(totals.amount) }}</strong>
          </span>
        </div>

        <div v-if="items.length === 0" class="sof-items-empty">
          还没有明细。上面输入商品编号回车，选定色号后填数量加入。
        </div>

        <div v-else class="sof-items-scroll">
          <table class="sof-table">
            <thead>
              <tr>
                <th style="width: 36px" class="ctr">#</th>
                <th style="width: 110px">编号</th>
                <th style="width: 110px">规格</th>
                <th style="width: 78px" class="ctr">色号</th>
                <th style="width: 82px" class="num">可用</th>
                <th style="width: 88px" class="num">数量</th>
                <th style="width: 44px" class="ctr">单位</th>
                <th style="width: 96px" class="num">单价</th>
                <th style="width: 100px" class="num">金额</th>
                <th style="width: 150px">价格来源</th>
                <th v-if="!readonly" style="width: 44px" class="ctr"></th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="(item, index) in items"
                :key="`${item.goodsId}-${item.colorCode}`"
                :class="{ 'is-over': item.qty > item.availableQty }"
              >
                <td class="ctr muted">{{ index + 1 }}</td>
                <td class="strong tnum">{{ item.code }}</td>
                <td class="muted">{{ item.spec }}</td>
                <td class="ctr">
                  <span class="batch" :class="{ 'batch--df': item.colorCode === 'DF' }">{{ item.colorCode }}</span>
                </td>
                <td class="num muted">{{ item.availableQty }}</td>
                <td class="num">
                  <input
                    v-if="!readonly"
                    v-model.number="item.qty"
                    class="sof-inp sof-inp--sm tnum" inputmode="decimal"
                  />
                  <span v-else>{{ item.qty }}</span>
                </td>
                <td class="ctr muted">{{ item.unit }}</td>
                <td class="num">
                  <input
                    v-if="!readonly"
                    v-model.number="item.price"
                    class="sof-inp sof-inp--sm tnum" inputmode="decimal"
                    @change="onItemPriceChange(item)"
                  />
                  <span v-else>{{ formatMoney(item.price) }}</span>
                </td>
                <td class="num strong">{{ formatMoney((Number(item.qty) || 0) * (Number(item.price) || 0)) }}</td>
                <td>
                  <span class="sof-src" :class="`sof-src--${item.priceSource.toLowerCase()}`">
                    {{ item.priceSourceNote || SOURCE_LABEL[item.priceSource] }}
                  </span>
                </td>
                <td v-if="!readonly" class="ctr">
                  <Button text size="small" severity="danger" @click="removeItem(index)">
                    <FluentIcon name="dismiss" :size="12" />
                  </Button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="overdraftLines.length > 0" class="sof-items-warn">
          <FluentIcon name="warning" :size="13" />
          <span>
            {{ overdraftLines.length }} 行开单量超过可用库存。能否过账由系统设置里的
            「负库存策略」决定——设为「严格禁止」时过账会被拒绝。
          </span>
        </div>
        <div v-else-if="items.length > 0 && !readonly" class="sof-items-note">
          手改的单价只影响本单，不会回写商品档案的价位表。
        </div>
      </div>
    </div>

    <template #footer>
      <div class="sof-footer">
        <span v-if="!readonly" class="sof-footer-hint">
          保存后仍是草稿，需要再点「过账」才会扣库存
        </span>
        <Button label="关闭" severity="secondary" outlined size="small" @click="emit('close')" />
        <Button v-if="!readonly" size="small" :disabled="saving || items.length === 0" @click="save">
          <FluentIcon :name="saving ? 'sync' : 'save'" :size="14" :class="{ spin: saving }" />
          <span>保存草稿</span>
        </Button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.sof-head { display: flex; align-items: center; gap: 12px; }
.sof-head-icon {
  display: inline-flex; align-items: center; justify-content: center;
  width: 36px; height: 36px; flex-shrink: 0;
  border-radius: 10px; background: var(--fui-brand, #0F6CBD); color: #fff;
}
.sof-head-title { font-size: 16px; font-weight: 600; color: var(--fui-text-1); line-height: 24px; }
.sof-head-no {
  margin-left: 8px; font-family: var(--fui-font-number);
  font-size: 12px; font-weight: 500; color: var(--fui-text-3);
}
.sof-head-sub { font-size: 12px; color: var(--fui-text-3); line-height: 18px; }

.sof-body { display: flex; flex-direction: column; gap: 14px; }

.sof-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px 14px; }
.sof-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.sof-field > label { font-size: 12px; color: var(--fui-text-3); font-weight: 500; }
.req { color: var(--fui-danger-fg); }
.sof-full { width: 100%; }
.sof-field-err { font-size: 11px; line-height: 1.5; color: var(--fui-danger-fg); }

.sof-inp {
  height: 32px; padding: 0 9px; width: 100%;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1);
  font-family: inherit; font-size: 13px; outline: none;
  transition: border-color 0.12s ease;
}
.sof-inp:focus { border-color: var(--fui-stroke-focus-1); }
.sof-inp:disabled { background: var(--fui-neutral-bg-2); color: var(--fui-text-3); }
.sof-inp--sm { height: 26px; font-size: 12px; padding: 0 7px; }
.sof-inp.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; text-align: right; }
.sof-inp.is-zero { color: var(--fui-danger-fg); font-weight: 600; }

/* 收货信息条 */
.sof-ledger-bar {
  display: flex; align-items: center; flex-wrap: wrap; gap: 6px;
  padding: 8px 10px;
  background: var(--fui-neutral-bg-2);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 6px);
}
.sof-remark { flex: 1; min-width: 160px; height: 28px; font-size: 12px; }

.sof-chip {
  display: inline-flex; align-items: center; gap: 4px;
  height: 20px; padding: 0 8px;
  border-radius: var(--fui-radius-circular, 9999px);
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  font-size: 11px; color: var(--fui-text-2); white-space: nowrap;
}
.sof-chip.is-ok {
  background: var(--fui-success-bg); border-color: var(--fui-success-stroke);
  color: var(--fui-success-fg); font-weight: 600;
}
.sof-chip.is-tier {
  background: var(--fui-brand-subtle); border-color: var(--fui-brand-border);
  color: var(--fui-brand); font-weight: 600;
}
.sof-chip.is-price {
  background: var(--fui-info-bg); border-color: var(--fui-info-stroke); color: var(--fui-info-fg);
}
.sof-chip.is-manual {
  background: var(--fui-warning-bg); border-color: var(--fui-warning-stroke);
  color: var(--fui-warning-fg); font-weight: 600;
}
.sof-chip.is-warn {
  background: var(--fui-danger-bg); border-color: var(--fui-danger-stroke); color: var(--fui-danger-fg);
}
.sof-chip.muted { color: var(--fui-text-3); }

/* 录入区 */
.sof-entry {
  padding: 10px 12px;
  background: var(--fui-neutral-bg-2);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 6px);
}
.sof-entry-row { display: flex; gap: 8px; align-items: flex-end; }
.sof-add-btn { height: 32px !important; }

.sof-code-box {
  display: flex; align-items: center; height: 32px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1);
  overflow: hidden; transition: border-color 0.12s ease;
}
.sof-code-box:focus-within { border-color: var(--fui-stroke-focus-1); }
.sof-code-box.is-ok { border-color: var(--fui-success-fg); }
.sof-code-box.is-miss { border-color: var(--fui-danger-fg); }
.sof-inp--bare { border: none !important; background: transparent !important; height: 30px; flex: 1; min-width: 0; }
.sof-inp--bare:focus { border: none !important; }

.sof-code-btn {
  display: inline-flex; align-items: center; gap: 4px;
  height: 30px; padding: 0 9px; flex-shrink: 0;
  border: none; border-left: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2); color: var(--fui-text-2);
  font-family: inherit; font-size: 11.5px; cursor: pointer;
  transition: background-color 0.12s ease;
}
.sof-code-btn:hover:not(:disabled) { background: var(--fui-neutral-hover); color: var(--fui-brand); }
.sof-code-btn:disabled { opacity: 0.5; cursor: not-allowed; }

/* 色号候选 */
.sof-options { margin-top: 9px; }
.sof-options-title {
  display: flex; align-items: center; gap: 5px;
  font-size: 11.5px; color: var(--fui-text-3); margin-bottom: 6px;
}
.sof-options-list { display: flex; flex-direction: column; gap: 4px; max-height: 190px; overflow: auto; }
.sof-option {
  display: flex; align-items: center; gap: 10px;
  padding: 5px 9px; width: 100%; text-align: left;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1);
  font-family: inherit; font-size: 12px; color: var(--fui-text-2);
  cursor: pointer; transition: all 0.12s ease;
}
.sof-option:hover { background: var(--fui-brand-subtle); border-color: var(--fui-brand-border); }
.sof-option.is-empty { opacity: 0.6; }
.sof-option-code { font-weight: 600; color: var(--fui-text-1); width: 96px; flex-shrink: 0; }
.sof-option-spec { flex: 1; color: var(--fui-text-3); min-width: 0; }
.sof-option-qty { width: 84px; text-align: right; flex-shrink: 0; }
.sof-option-price { width: 76px; text-align: right; flex-shrink: 0; color: var(--fui-text-1); }

.sof-recognized {
  display: flex; align-items: center; flex-wrap: wrap; gap: 6px;
  margin-top: 8px; min-height: 22px;
}
.sof-entry-sub { font-size: 11.5px; color: var(--fui-text-3); margin-left: 2px; }
.sof-entry-sub strong { margin-left: 3px; font-size: 12.5px; color: var(--fui-text-1); }

.sof-miss {
  display: flex; align-items: flex-start; gap: 6px;
  margin-top: 8px; min-height: 22px;
  font-size: 11.5px; line-height: 1.6; color: var(--fui-danger-fg);
}
.sof-hint {
  margin-top: 8px; min-height: 22px;
  font-size: 11.5px; line-height: 1.6; color: var(--fui-text-3);
}

/* 明细 */
.sof-items {
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg, 8px);
  overflow: hidden;
}
.sof-items-head {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 9px 12px; background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2); font-size: 13px;
}
.sof-items-sum { font-size: 12px; color: var(--fui-text-3); }
.sof-items-sum strong { color: var(--fui-text-1); }
.sof-amount { font-size: 13.5px; color: var(--fui-brand) !important; }
.sof-sep { margin: 0 7px; color: var(--fui-stroke-1); }
.sof-items-empty { padding: 30px; text-align: center; color: var(--fui-text-3); font-size: 12.5px; }
.sof-items-scroll { max-height: 300px; overflow: auto; }
.sof-items-note {
  padding: 7px 12px; font-size: 11px; color: var(--fui-text-3);
  background: var(--fui-neutral-bg-2); border-top: 1px solid var(--fui-stroke-subtle);
}
.sof-items-warn {
  display: flex; align-items: flex-start; gap: 6px;
  padding: 7px 12px; font-size: 11.5px; line-height: 1.6;
  color: var(--fui-warning-fg); background: var(--fui-warning-bg);
  border-top: 1px solid var(--fui-warning-stroke);
}

.sof-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.sof-table thead th {
  position: sticky; top: 0; z-index: 1;
  padding: 6px 9px; background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3); font-size: 11px; font-weight: 600;
  text-align: left; white-space: nowrap;
}
.sof-table tbody td { padding: 5px 9px; border-bottom: 1px solid var(--fui-stroke-subtle); }
.sof-table tbody tr.is-over { background: var(--fui-warning-bg); }
.sof-table .num, .sof-table th.num {
  text-align: right; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;
}
.sof-table .ctr, .sof-table th.ctr { text-align: center; }
.sof-table .muted { color: var(--fui-text-3); }
.sof-table .strong { font-weight: 600; color: var(--fui-text-1); }
.sof-table .is-out { color: var(--fui-danger-fg); }

.sof-src {
  display: inline-block; max-width: 100%;
  font-size: 11px; color: var(--fui-text-3);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.sof-src--tier { color: var(--fui-brand); font-weight: 600; }
.sof-src--manual { color: var(--fui-warning-fg); }

.tnum { font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }

.batch {
  display: inline-flex; align-items: center; height: 18px; padding: 0 6px;
  border-radius: var(--fui-radius-md, 4px);
  font-family: var(--fui-font-number); font-size: 10.5px; font-weight: 600;
  border: 1px solid var(--fui-brand-border);
  background: var(--fui-brand-subtle); color: var(--fui-brand);
}
.batch--df { border-color: var(--fui-stroke-2); background: var(--fui-neutral-bg-3); color: var(--fui-text-3); }

.sof-footer { display: flex; align-items: center; justify-content: flex-end; gap: 8px; width: 100%; }
.sof-footer-hint { flex: 1; text-align: left; font-size: 11.5px; color: var(--fui-text-3); }
</style>
