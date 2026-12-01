<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, watch } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import InputNumber, { type InputNumberInputEvent } from 'primevue/inputnumber'
import { useAccountWorkspace } from '../../composables/useAccountWorkspace'
import { useConfirmDialog } from '../../composables/useConfirmDialog'
import { formatMoney, formatSignedMoney } from '../../composables/account/format'
import { expenseItemDiffCents, isExpenseItemLegacyExempt, type ExpenseSelectedItem } from '../../composables/account/expenses'
import {
  allowedPurchaseDiffReasons,
  purchaseDiffReasonLabel,
  type PurchasePaymentDiffReason,
} from '../../domain/accountExpense'
import { paymentMethodIcon, paymentMethodPillStyle } from '../../domain/accountPresentation'
import type { PurchaseRecord } from '../../types'

const {
  expenseCanEditPurchase, expenseKind, expenseEditorVisible, expenseBusy, expenseLoading, expenseError, expenseTarget, expenseMethod, expenseTracking,
  expenseTrackingInput, expenseTrackingPreviewChips,
  expenseStep, expenseCandidates, expenseSelected, expenseSubmitAttempted, expenseSearch, expenseStatus, expenseSupplier, expenseSupplierSearch,
  expensePendingSwitchSupplier, expensePage, expenseCandidateTotal, expenseSupplierSummaries,
  filteredExpenseSuppliers, activeSupplierSummary, expenseOwnedIds, expenseCandidateError, expensePendingRequest,
  expenseEditing, expensePaymentTotal, expenseRefundTotal, expenseNetTotal, expensePages, expenseFrozen,
  paymentMethods, closeExpenseEditor, saveExpenseEditor, revokeExpensePayment, changeExpenseTracking,
  checkExpenseTracking, commitExpenseTrackingInput, removeExpenseTracking, clearExpenseTracking,
  loadExpenseCandidates, toggleExpensePurchase, syncExpenseItemDiff, setExpenseItemDiffReason, restoreExpenseItemFullAmount,
  enterSupplierStep, pickExpenseSupplier,
  confirmSwitchExpenseSupplier, cancelSwitchExpenseSupplier,
} = useAccountWorkspace()

const { askConfirm } = useConfirmDialog()

const STATUS_FILTERS: Array<{ label: string; value: 'all' | 'in' | 'out' }> = [
  { label: '全部', value: 'all' },
  { label: '未付款', value: 'in' },
  { label: '待退款', value: 'out' },
]

let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(expenseSearch, () => {
  if (expenseKind.value !== 'PURCHASE' || expenseStep.value !== 'records') return
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => { expensePage.value = 1; void loadExpenseCandidates() }, 300)
})
onBeforeUnmount(() => clearTimeout(searchTimer))

watch([expenseEditorVisible, expenseStep, expenseKind], async ([visible, step, kind]) => {
  if (!visible) return
  await nextTick()
  if (kind === 'LOGISTICS') {
    document.querySelector<HTMLInputElement>('#expense-tracking-input')?.focus()
  } else if (kind === 'PURCHASE') {
    const targetId = step === 'supplier' ? '#expense-supplier-search' : '#expense-candidate-search'
    document.querySelector<HTMLInputElement>(targetId)?.focus()
  }
})

const selectedIdSet = computed(() => new Set(expenseSelected.value.map(item => item.record.id)))
const selectedOnPageCount = computed(() => expenseCandidates.value.filter(record => selectedIdSet.value.has(record.id)).length)
const pageAllSelected = computed(() => expenseCandidates.value.length > 0 && selectedOnPageCount.value === expenseCandidates.value.length)
const pageIndeterminate = computed(() => selectedOnPageCount.value > 0 && selectedOnPageCount.value < expenseCandidates.value.length)

const pageNumberList = computed(() => {
  const total = expensePages.value
  const current = expensePage.value
  if (total <= 7) return Array.from({ length: total }, (_, idx) => idx + 1)
  const pages = new Set<number>([1, total, current - 1, current, current + 1].filter(p => p >= 1 && p <= total))
  return [...pages].sort((a, b) => a - b)
})

const dialogHeader = computed(() => {
  if (expenseKind.value === 'LOGISTICS') return '登记物流单号'
  return expenseEditing.value ? '编辑调货货款' : '登记调货货款'
})

const dialogSubtitle = computed(() => {
  if (expenseKind.value === 'LOGISTICS') return '录入并核验物流单号，确认后自动格式化回填每日流水科目。'
  return expenseEditing.value
    ? '可增减当前供应商调货记录或采购单、调整实付 / 实退金额或收付款方式，也可撤销本笔合并流水。'
    : '按供应商选择未付款采购单、未付款或待退款调货记录，核对实际金额后合并写入 1 条每日流水。'
})

const submitLabel = computed(() => {
  if (expenseBusy.value) return '处理中…'
  if (expensePendingRequest.value) return '重试原请求'
  if (expenseKind.value === 'LOGISTICS') return '确认并回填科目'
  const count = expenseSelected.value.length
  if (expenseEditing.value) return count ? `保存修改（合并 ${count} 笔）` : '保存修改'
  return count ? `合并回填 1 条流水（${count} 笔）` : '确认并合并回填'
})

const netDisplayText = computed(() => {
  const net = expenseNetTotal.value
  if (net < 0) return `−¥${formatMoney(Math.abs(net))}`
  if (net > 0) return `+¥${formatMoney(net)}`
  return '¥0.00'
})

const netDisplayClass = computed(() => ({
  'expense-income': expenseNetTotal.value > 0,
  'expense-negative': expenseNetTotal.value < 0,
  'expense-zero': expenseNetTotal.value === 0,
}))

async function submit() {
  await saveExpenseEditor()
  if (!expenseError.value) return
  await nextTick()
  const invalid = document.querySelector<HTMLInputElement>('.account-expense-dialog [aria-invalid="true"]')
  if (invalid) invalid.focus()
  else document.querySelector<HTMLElement>('#expense-submit-error')?.focus()
}

async function confirmRevoke() {
  if (!expenseCanEditPurchase.value || !expenseEditing.value || !expenseTarget.value || expenseFrozen.value) return
  const count = expenseOwnedIds.value.length || expenseTarget.value.purchaseItems?.length || (expenseTarget.value.purchaseRecordId ? 1 : 0)
  const supplierLabel = expenseSupplier.value || expenseTarget.value.subject.split(' · ')[0] || '调货'
  const isDraft = Boolean(expenseTarget.value.purchasePayment)
  const ok = await askConfirm({
    header: isDraft ? '移除货款草稿' : '撤销货款登记',
    message: isDraft
      ? `将从对账助手草稿中移除「${supplierLabel}」的 ${count} 笔调货货款选择（尚未同步到每日流水）。`
      : `将撤销「${supplierLabel}」合并登记的 ${count} 笔货款（流水金额 ${formatSignedMoney(expenseTarget.value.amount || 0)}），删除对应的每日流水，并恢复所含调货记录或采购单登记前的付款状态。`,
    acceptLabel: isDraft ? '确认移除' : '确认撤销',
    rejectLabel: '保留记录',
    danger: true,
  })
  if (ok) await revokeExpensePayment()
}

async function focusTrackingInput() {
  await nextTick()
  document.querySelector<HTMLInputElement>('#expense-tracking-input')?.focus()
}
async function commitTrackingInput() {
  await commitExpenseTrackingInput()
  await focusTrackingInput()
}
async function trackingEnter(event: KeyboardEvent) {
  if (event.isComposing) return
  event.preventDefault()
  if (!expenseTrackingInput.value.value.trim()) {
    if (!expenseTracking.value.length) expenseTrackingInput.value.error = '请先输入物流单号'
    return
  }
  await commitTrackingInput()
}
function removePreviewChip(chip: typeof expenseTrackingPreviewChips.value[number]) {
  if (chip.isDraft) changeExpenseTracking(expenseTrackingInput.value, '')
  else removeExpenseTracking(chip.fieldKey)
  void focusTrackingInput()
}
function clearAllPreviewChips() {
  clearExpenseTracking()
  void focusTrackingInput()
}

function selectPage(event: Event) {
  const checked = (event.target as HTMLInputElement).checked
  expenseCandidates.value.forEach(record => {
    if (selectedIdSet.value.has(record.id) !== checked) toggleExpensePurchase(record)
  })
}

function toggleAllOnPage() {
  if (!expenseCandidates.value.length) return
  const shouldSelect = !pageAllSelected.value
  expenseCandidates.value.forEach(record => {
    if (selectedIdSet.value.has(record.id) !== shouldSelect) toggleExpensePurchase(record)
  })
}

function unitPriceOf(record: PurchaseRecord) {
  if (record.price) return Math.abs(record.price)
  return record.qty ? Math.abs(record.subtotal / record.qty) : 0
}

function isOwnedRecord(record: PurchaseRecord) {
  return expenseEditing.value && expenseOwnedIds.value.includes(record.id) && selectedIdSet.value.has(record.id)
}

function amountDifference(item: ExpenseSelectedItem) {
  if (item.amount == null || item.amount <= 0) {
    return {
      text: '请填写大于 0 的实际金额',
      isError: true,
      hasDiff: true,
      diffCents: null as number | null,
      options: [] as PurchasePaymentDiffReason[],
      legacyExempt: false,
      reasonMissing: false,
      noteMissing: false,
    }
  }
  const diffCents = expenseItemDiffCents(item) ?? 0
  const isOrder = Boolean(item.record.purchaseOrderId)
  const isRefund = item.record.qty < 0
  if (!diffCents) {
    return {
      text: '',
      isError: false,
      hasDiff: false,
      diffCents: 0,
      options: [] as PurchasePaymentDiffReason[],
      legacyExempt: false,
      reasonMissing: false,
      noteMissing: false,
    }
  }
  const options = allowedPurchaseDiffReasons({ isOrder, diffCents })
  const legacyExempt = isExpenseItemLegacyExempt(item)
  const reasonMissing = expenseSubmitAttempted.value && !item.diffReason && !legacyExempt
  const noteMissing = item.diffReason === 'OTHER' && !item.diffNote.trim() && (item.noteTouched || expenseSubmitAttempted.value)
  const diffMoney = formatMoney(Math.abs(diffCents) / 100)
  const prefix = `比应${isRefund ? '退' : '付'}${diffCents > 0 ? '多' : '少'} ¥${diffMoney}`
  let outcome = ''
  if (item.diffReason === 'PARTIAL_PAYMENT') {
    outcome = `确认后保持未结清，下次可继续付余款 ¥${diffMoney}`
  } else if (item.diffReason === 'PRICE_ERROR' || item.diffReason === 'QTY_ERROR') {
    outcome = `确认后标为已${isOrder ? '结清' : isRefund ? '退款' : '付款'}（仅作结算留痕，不自动修改原单与库存）`
  } else if (item.diffReason) {
    outcome = `确认后标为已${isOrder ? '结清' : isRefund ? '退款' : '付款'}`
  } else if (legacyExempt) {
    outcome = '历史差额记录可保持原样，或补充选择差异原因'
  } else {
    outcome = '请选择下方差异原因'
  }
  return {
    text: `${prefix}，${outcome}`,
    isError: false,
    hasDiff: true,
    diffCents,
    options,
    legacyExempt,
    reasonMissing,
    noteMissing,
  }
}

function onItemAmountUpdate(item: ExpenseSelectedItem, value: number | null) {
  item.amount = value
  syncExpenseItemDiff(item)
  expenseError.value = ''
}

function onItemAmountInput(item: ExpenseSelectedItem, event: InputNumberInputEvent) {
  item.amount = typeof event.value === 'number' ? event.value : null
  syncExpenseItemDiff(item)
  expenseError.value = ''
}

function selectItemReason(item: ExpenseSelectedItem, reason: PurchasePaymentDiffReason) {
  setExpenseItemDiffReason(item, reason)
  if (reason === 'OTHER') {
    void nextTick(() => {
      document.querySelector<HTMLInputElement>(`#expense-diff-note-${item.record.id}`)?.focus()
    })
  }
}

function restoreFullAmount(item: ExpenseSelectedItem) {
  restoreExpenseItemFullAmount(item)
}

function isPartiallyPaidOrder(record: PurchaseRecord) {
  return Boolean(record.purchaseOrderId && record.payStatus === 0 && (record.payAmount ?? 0) > 0)
}

function orderPreviouslyPaid(record: PurchaseRecord) {
  if (!record.purchaseOrderId || record.orderPayableAmount == null) return 0
  const prev = Math.round((record.orderPayableAmount - Math.abs(record.subtotal)) * 100) / 100
  return prev > 0 ? prev : 0
}

function clearSupplierSearch() {
  expenseSupplierSearch.value = ''
  void nextTick().then(() => document.querySelector<HTMLInputElement>('#expense-supplier-search')?.focus())
}

function clearCandidateSearch() {
  expenseSearch.value = ''
  void nextTick().then(() => document.querySelector<HTMLInputElement>('#expense-candidate-search')?.focus())
}
</script>

<template>
  <Dialog
    :visible="expenseEditorVisible"
    modal
    class="account-expense-dialog"
    :class="expenseKind === 'LOGISTICS' ? 'account-expense-dialog--logistics' : 'account-expense-dialog--purchase'"
    :style="{ width: expenseKind === 'LOGISTICS' ? '620px' : '1120px', maxWidth: 'calc(100vw - 24px)' }"
    :draggable="false"
    :closable="!expenseFrozen"
    :close-on-escape="!expenseFrozen"
    @update:visible="!$event && closeExpenseEditor()"
  >
    <template #header>
      <div class="expense-dialog-title">
        <h2>{{ dialogHeader }}</h2>
        <p>{{ dialogSubtitle }}</p>
      </div>
    </template>

    <form id="account-expense-form" class="expense-editor-form" novalidate @submit.prevent="submit">
      <template v-if="expenseKind === 'LOGISTICS'">
        <fieldset class="expense-logistics-fields" :disabled="expenseFrozen">
          <legend class="sr-only">物流单号登记</legend>
          <div class="expense-pane-head expense-logistics-head">
            <div class="expense-pane-title-group">
              <h3>物流单号</h3>
            </div>
            <span class="expense-pane-sub">回车或点击添加可连续录入</span>
          </div>

          <div class="expense-tracking-entry">
            <div class="expense-tracking-bar" :class="{ 'is-invalid': Boolean(expenseTrackingInput.error) }">
              <span class="expense-tracking-lead" aria-hidden="true">
                <FluentIcon name="vehicle-truck" :size="15" />
              </span>
              <label for="expense-tracking-input" class="sr-only">物流单号</label>
              <InputText
                id="expense-tracking-input"
                class="expense-tracking-input"
                :model-value="expenseTrackingInput.value"
                name="tracking-input"
                placeholder="输入物流单号，如 SF202611150088（按回车继续添加多个）"
                autocomplete="off"
                autocorrect="off"
                autocapitalize="none"
                :spellcheck="false"
                enterkeyhint="done"
                :aria-invalid="Boolean(expenseTrackingInput.error)"
                aria-describedby="expense-tracking-status"
                @update:model-value="changeExpenseTracking(expenseTrackingInput, $event ?? '')"
                @blur="checkExpenseTracking(expenseTrackingInput)"
                @keydown.enter="trackingEnter($event)"
              />
              <button
                id="expense-tracking-add"
                type="button"
                class="expense-tracking-add"
                :disabled="expenseFrozen || expenseTrackingInput.checking || !expenseTrackingInput.value.trim()"
                @mousedown.prevent
                @click="commitTrackingInput"
              >
                <FluentIcon name="add" :size="14" />
                <span>添加</span>
              </button>
            </div>
            <div
              id="expense-tracking-status"
              aria-live="polite"
              class="expense-tracking-status"
              :class="{ 'is-error': Boolean(expenseTrackingInput.error), 'is-ok': !expenseTrackingInput.error && Boolean(expenseTrackingInput.note) }"
              :hidden="!(expenseTrackingInput.checking || expenseTrackingInput.error || expenseTrackingInput.note)"
            >
              <FluentIcon v-if="expenseTrackingInput.error || expenseTrackingInput.note" :name="expenseTrackingInput.error ? 'error-circle' : 'checkmark-circle'" :size="13" />
              <span>{{ expenseTrackingInput.checking ? '正在检查历史付款…' : expenseTrackingInput.error || expenseTrackingInput.note }}</span>
            </div>
          </div>

          <div class="expense-preview">
            <div class="expense-preview-head">
              <div class="expense-pane-title-group">
                <span class="expense-preview-label">单号预览</span>
                <span class="expense-count-badge" :class="{ 'is-active': expenseTrackingPreviewChips.length > 0 }">
                  {{ expenseTrackingPreviewChips.length }} 个
                </span>
              </div>
              <button
                v-if="expenseTrackingPreviewChips.length"
                type="button"
                class="expense-clear-btn"
                @mousedown.prevent
                @click="clearAllPreviewChips"
              >
                全部清空
              </button>
            </div>
            <div v-if="expenseTrackingPreviewChips.length" class="expense-tracking-chips" role="list" aria-label="已录入物流单号">
              <span
                v-for="chip in expenseTrackingPreviewChips"
                :key="chip.key"
                role="listitem"
                class="expense-tracking-chip"
                :class="{ 'is-draft': chip.isDraft, 'is-invalid': Boolean(chip.error), 'is-ok': !chip.error && Boolean(chip.note) }"
                :title="chip.error || chip.note || chip.value"
              >
                <i class="expense-tracking-chip-dot" aria-hidden="true" />
                <span class="expense-tracking-chip-text">{{ chip.value }}</span>
                <span v-if="chip.isDraft" class="expense-tracking-chip-tag">待添加</span>
                <button
                  type="button"
                  class="expense-tracking-chip-remove"
                  :aria-label="`删除单号 ${chip.value}`"
                  title="删除"
                  @mousedown.prevent
                  @click="removePreviewChip(chip)"
                >
                  <FluentIcon name="dismiss" :size="10" />
                </button>
              </span>
            </div>
            <div v-else class="expense-preview-empty">
              <FluentIcon name="receipt" :size="15" />
              <span>输入上方物流单号后将在此汇总展示，支持连续录入多条</span>
            </div>
          </div>
        </fieldset>
      </template>

      <template v-else>
        <div class="expense-step-bar" aria-label="登记步骤">
          <div class="expense-steps">
            <button
              type="button"
              class="expense-step-item"
              :class="expenseStep === 'supplier' ? 'is-active' : 'is-done'"
              :disabled="expenseStep === 'supplier' || expenseFrozen"
              @click="enterSupplierStep"
            >
              <span class="expense-step-badge">
                <FluentIcon v-if="expenseStep === 'records'" name="checkmark" :size="11" />
                <span v-else>1</span>
              </span>
              <span class="expense-step-text">选择供应商</span>
            </button>
            <FluentIcon name="chevron-right" :size="12" class="expense-step-sep" />
            <span class="expense-step-item" :class="{ 'is-active': expenseStep === 'records' }">
              <span class="expense-step-badge">2</span>
              <span class="expense-step-text">勾选未付款 / 待退款记录</span>
            </span>
          </div>
          <span class="expense-step-source">来源：进货管理 / 调货记录、采购单</span>
        </div>

        <fieldset class="expense-purchase-grid" :disabled="expenseFrozen || !expenseCanEditPurchase">
          <legend class="sr-only">调货货款登记</legend>

          <!-- ── 左侧：供应商选择 / 调货明细勾选 ── -->
          <section class="expense-candidate-pane">
            <template v-if="expenseStep === 'supplier'">
              <div class="expense-pane-head">
                <div class="expense-pane-title-group">
                  <h3>待结算供应商</h3>
                  <span class="expense-count-badge">{{ expenseSupplierSummaries.length }} 家</span>
                </div>
                <span class="expense-pane-sub">点击供应商进入明细勾选</span>
              </div>

              <search class="expense-candidate-filters">
                <div class="expense-search-box">
                  <FluentIcon name="search" :size="14" class="expense-search-icon" />
                  <InputText
                    id="expense-supplier-search"
                    v-model="expenseSupplierSearch"
                    class="expense-search-input"
                    type="search"
                    aria-label="搜索供应商名称"
                    placeholder="搜索供应商名称"
                  />
                  <button
                    v-if="expenseSupplierSearch"
                    type="button"
                    class="expense-search-clear"
                    aria-label="清空搜索"
                    @click="clearSupplierSearch"
                  >
                    <FluentIcon name="dismiss" :size="12" />
                  </button>
                </div>
              </search>

              <div v-if="expensePendingSwitchSupplier && expenseSelected.length && expenseSupplier" class="expense-switch-confirm">
                <FluentIcon name="warning" :size="15" class="expense-switch-icon" />
                <span class="expense-switch-confirm-text">
                  已勾选「{{ expenseSupplier }}」{{ expenseSelected.length }} 笔记录，切换到「{{ expensePendingSwitchSupplier }}」将清空原已选记录。
                </span>
                <div class="expense-switch-actions">
                  <button type="button" class="expense-btn expense-btn-sm" @click="cancelSwitchExpenseSupplier">保留原选择</button>
                  <button type="button" class="expense-btn expense-btn-sm expense-btn-primary" @click="confirmSwitchExpenseSupplier">确认切换</button>
                </div>
              </div>

              <p v-if="expenseCandidateError" class="expense-inline-error" role="alert">
                <span>{{ expenseCandidateError }}</span>
                <button type="button" class="expense-btn expense-btn-sm" @click="loadExpenseCandidates">重试</button>
              </p>

              <div class="expense-supplier-sheet" role="list">
                <div v-if="expenseLoading && !expenseSupplierSummaries.length" class="expense-supplier-empty">
                  正在加载供应商待结算汇总…
                </div>
                <div v-else-if="!filteredExpenseSuppliers.length" class="expense-supplier-empty">
                  {{ expenseSupplierSummaries.length ? '没有匹配的供应商，可清空搜索词重试。' : '暂无未付款采购单或未结算调货记录。' }}
                </div>
                <button
                  v-for="supplier in filteredExpenseSuppliers"
                  :key="supplier.name"
                  type="button"
                  class="expense-supplier-row"
                  :class="{ 'is-active': supplier.name === expenseSupplier }"
                  role="listitem"
                  @click="pickExpenseSupplier(supplier.name)"
                >
                  <div class="expense-supplier-main">
                    <div class="expense-supplier-title-row">
                      <strong class="expense-supplier-name">{{ supplier.name }}</strong>
                      <span v-if="supplier.name === expenseSupplier && expenseSelected.length" class="expense-pill is-brand">
                        已选 {{ expenseSelected.length }} 笔
                      </span>
                    </div>
                    <div class="expense-supplier-meta">
                      <span v-if="supplier.payCount" class="expense-meta-stat">
                        <i class="expense-dot is-warn" aria-hidden="true" />
                        未付款 {{ supplier.payCount }} 笔
                      </span>
                      <span v-if="supplier.refundCount" class="expense-meta-stat is-refund">
                        <i class="expense-dot is-brand" aria-hidden="true" />
                        待退款 {{ supplier.refundCount }} 笔
                      </span>
                      <span v-if="supplier.latestDate" class="expense-meta-date">
                        最近 <span class="expense-num">{{ supplier.latestDate }}</span>
                      </span>
                    </div>
                  </div>
                  <div class="expense-supplier-amounts">
                    <div v-if="supplier.payDue" class="expense-supplier-fig">
                      <span class="expense-fig-label">未付</span>
                      <strong class="expense-num">¥{{ formatMoney(supplier.payDue) }}</strong>
                    </div>
                    <div v-if="supplier.refundDue" class="expense-supplier-fig is-refund">
                      <span class="expense-fig-label">待退</span>
                      <strong class="expense-num expense-income">¥{{ formatMoney(supplier.refundDue) }}</strong>
                    </div>
                  </div>
                  <FluentIcon name="chevron-right" :size="15" class="expense-supplier-arrow" />
                </button>
              </div>

              <p class="expense-hint">
                <FluentIcon name="info" :size="13" />
                <span>列出仍有未付款采购单、未付款或待退款调货记录的供应商，点击任一行选择。</span>
              </p>
            </template>

            <template v-else>
              <div class="expense-supplier-context">
                <div class="expense-supplier-context-left">
                  <strong class="expense-context-name">{{ expenseSupplier }}</strong>
                  <div class="expense-context-stats">
                    <span>共 {{ expenseCandidateTotal }} 条可选</span>
                    <template v-if="activeSupplierSummary.payCount">
                      <i class="expense-sep-dot" aria-hidden="true">·</i>
                      <span class="expense-meta-stat">
                        <i class="expense-dot is-warn" aria-hidden="true" />
                        未付 {{ activeSupplierSummary.payCount }} 笔
                      </span>
                    </template>
                    <template v-if="activeSupplierSummary.refundCount">
                      <i class="expense-sep-dot" aria-hidden="true">·</i>
                      <span class="expense-meta-stat is-refund">
                        <i class="expense-dot is-brand" aria-hidden="true" />
                        待退 {{ activeSupplierSummary.refundCount }} 笔
                      </span>
                    </template>
                  </div>
                </div>
                <button type="button" class="expense-btn expense-btn-sm" @click="enterSupplierStep">
                  <FluentIcon name="arrow-swap" :size="13" />
                  <span>重选供应商</span>
                </button>
              </div>

              <search class="expense-candidate-filters">
                <div class="expense-search-box">
                  <FluentIcon name="search" :size="14" class="expense-search-icon" />
                  <InputText
                    id="expense-candidate-search"
                    v-model="expenseSearch"
                    class="expense-search-input"
                    type="search"
                    aria-label="搜索采购单号、商品编号、规格"
                    placeholder="搜索采购单号、商品编号、规格"
                  />
                  <button
                    v-if="expenseSearch"
                    type="button"
                    class="expense-search-clear"
                    aria-label="清空搜索"
                    @click="clearCandidateSearch"
                  >
                    <FluentIcon name="dismiss" :size="12" />
                  </button>
                </div>

                <div class="expense-seg" role="radiogroup" aria-label="付款状态筛选">
                  <button
                    v-for="opt in STATUS_FILTERS"
                    :key="opt.value"
                    type="button"
                    role="radio"
                    :aria-checked="expenseStatus === opt.value"
                    class="expense-seg-btn"
                    :class="{ 'is-active': expenseStatus === opt.value }"
                    @click="expenseStatus = opt.value"
                  >
                    {{ opt.label }}
                  </button>
                </div>

                <button
                  v-if="expenseCandidates.length"
                  type="button"
                  class="expense-btn expense-btn-sm expense-mobile-select-all"
                  @click="toggleAllOnPage"
                >
                  {{ pageAllSelected ? '取消本页' : '全选本页' }}
                </button>
              </search>

              <p v-if="expenseCandidateError" class="expense-inline-error" role="alert">
                <span>{{ expenseCandidateError }}</span>
                <button type="button" class="expense-btn expense-btn-sm" @click="loadExpenseCandidates">重试</button>
              </p>

              <div class="expense-candidate-table">
                <table>
                  <caption class="sr-only">当前供应商未付款采购单及未付款与待退款调货记录</caption>
                  <thead>
                    <tr>
                      <th class="expense-check">
                        <label class="expense-checkbox">
                          <input
                            type="checkbox"
                            class="expense-checkbox-input"
                            aria-label="选择本页全部记录"
                            :checked="pageAllSelected"
                            :indeterminate="pageIndeterminate"
                            :disabled="!expenseCandidates.length"
                            @change="selectPage"
                          >
                          <span
                            class="expense-checkbox-box"
                            :class="{ 'is-checked': pageAllSelected, 'is-indeterminate': pageIndeterminate }"
                            aria-hidden="true"
                          >
                            <FluentIcon v-if="pageAllSelected" name="checkmark" :size="11" />
                            <FluentIcon v-else-if="pageIndeterminate" name="subtract" :size="11" />
                          </span>
                        </label>
                      </th>
                      <th class="expense-col-date">日期</th>
                      <th class="expense-col-code">编号 / 单号</th>
                      <th class="expense-col-spec">规格</th>
                      <th class="expense-col-qty expense-num">数量</th>
                      <th class="expense-col-price expense-num">单价 (¥)</th>
                      <th class="expense-col-due expense-num">应付 / 应退</th>
                      <th class="expense-col-status">状态</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-if="expenseLoading" class="expense-state-row">
                      <td colspan="8" class="expense-empty">正在加载待结算记录…</td>
                    </tr>
                    <tr v-else-if="!expenseCandidates.length" class="expense-state-row">
                      <td colspan="8" class="expense-empty">该供应商下暂无匹配的未付款或待退款记录。</td>
                    </tr>
                    <tr
                      v-for="record in expenseLoading ? [] : expenseCandidates"
                      :key="record.id"
                      class="expense-candidate-row"
                      :class="{ 'is-selected': selectedIdSet.has(record.id), 'is-refund-row': record.qty < 0 }"
                      @click="toggleExpensePurchase(record)"
                    >
                      <td class="expense-check" @click.stop>
                        <label class="expense-checkbox">
                          <input
                            type="checkbox"
                            class="expense-checkbox-input"
                            :aria-label="`选择 ${record.code} ${record.spec}`"
                            :checked="selectedIdSet.has(record.id)"
                            @change="toggleExpensePurchase(record)"
                          >
                          <span
                            class="expense-checkbox-box"
                            :class="{ 'is-checked': selectedIdSet.has(record.id) }"
                            aria-hidden="true"
                          >
                            <FluentIcon v-if="selectedIdSet.has(record.id)" name="checkmark" :size="11" />
                          </span>
                        </label>
                      </td>
                      <td class="expense-col-date expense-num-left">{{ record.date }}</td>
                      <td class="expense-col-code expense-num-left">{{ record.code }}</td>
                      <td class="expense-col-spec" :title="record.spec">{{ record.spec }}</td>
                      <td class="expense-col-qty expense-num" data-label="数量">
                        <span v-if="record.qty < 0" class="expense-qty-return">退 </span>
                        <span>{{ Math.abs(record.qty) }}</span>
                        <span class="expense-unit">{{ record.unit || '片' }}</span>
                      </td>
                      <td class="expense-col-price expense-num" data-label="单价">{{ record.purchaseOrderId ? '—' : formatMoney(unitPriceOf(record)) }}</td>
                      <td class="expense-col-due expense-num" data-label="应付 / 应退">
                        <div class="expense-due-cell">
                          <span :class="{ 'expense-income': record.qty < 0 }">
                            {{ record.qty < 0 ? '+' : '' }}¥{{ formatMoney(Math.abs(record.subtotal)) }}
                          </span>
                          <span v-if="orderPreviouslyPaid(record) > 0" class="expense-due-sub">
                            已付 ¥{{ formatMoney(orderPreviouslyPaid(record)) }}
                          </span>
                        </div>
                      </td>
                      <td class="expense-col-status">
                        <span
                          class="expense-pill"
                          :class="isOwnedRecord(record) ? 'is-done' : record.qty < 0 ? 'is-brand' : isPartiallyPaidOrder(record) ? 'is-brand' : 'is-warn'"
                        >
                          <i class="expense-pill-dot" aria-hidden="true" />
                          {{ isOwnedRecord(record) ? '本笔已选' : record.qty < 0 ? '待退款' : isPartiallyPaidOrder(record) ? '部分付款' : '未付款' }}
                        </span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div class="expense-table-foot">
                <div class="expense-pagination">
                  <span class="expense-range">
                    {{ expenseCandidateTotal ? `${(expensePage - 1) * 8 + 1}–${Math.min(expensePage * 8, expenseCandidateTotal)} / ${expenseCandidateTotal} 条 · 跨页保留选择` : '0 条记录' }}
                  </span>
                  <div v-if="expensePages > 1" class="expense-page-controls">
                    <button type="button" class="expense-icon-btn" aria-label="上一页" :disabled="expensePage <= 1" @click="expensePage--">
                      <FluentIcon name="chevron-left" :size="14" />
                    </button>
                    <button
                      v-for="p in pageNumberList"
                      :key="p"
                      type="button"
                      class="expense-page-btn"
                      :class="{ 'is-active': p === expensePage }"
                      :aria-current="p === expensePage ? 'page' : undefined"
                      @click="expensePage = p"
                    >
                      {{ p }}
                    </button>
                    <button type="button" class="expense-icon-btn" aria-label="下一页" :disabled="expensePage >= expensePages" @click="expensePage++">
                      <FluentIcon name="chevron-right" :size="14" />
                    </button>
                  </div>
                </div>

                <p class="expense-hint expense-hint--tight">
                  <FluentIcon name="info" :size="13" />
                  <span>可同时勾选同一供应商的未付款与待退款记录，待退款按收回退款回填为收入。</span>
                </p>
              </div>
            </template>
          </section>

          <!-- ── 右侧：本次结算核对面板 ── -->
          <section class="expense-selected-pane">
            <div class="expense-selected-head">
              <div class="expense-pane-title-group">
                <h3>本次结算</h3>
                <span class="expense-count-badge" :class="{ 'is-active': expenseSelected.length > 0 }">
                  {{ expenseSelected.length }} 笔
                </span>
              </div>
              <button
                v-if="expenseSelected.length"
                type="button"
                class="expense-clear-btn"
                @click="expenseSelected = []"
              >
                清空选择
              </button>
            </div>

            <div class="expense-selected-list">
              <div v-if="!expenseSelected.length" class="expense-selection-empty">
                <span class="expense-empty-disc" aria-hidden="true">
                  <FluentIcon name="link" :size="18" />
                </span>
                <p class="expense-empty-title">
                  {{ expenseStep === 'supplier' ? '先在左侧选择供应商' : `从左侧勾选「${expenseSupplier}」记录` }}
                </p>
                <p class="expense-empty-desc">
                  {{ expenseStep === 'supplier'
                    ? '选择后将列出该供应商的待结算调货记录和采购单'
                    : '多选未付款与待退款，右侧逐笔核对实际金额' }}
                </p>
              </div>

              <article
                v-for="item in expenseSelected"
                :key="item.record.id"
                class="expense-selected-item"
                :class="{ 'is-refund-item': item.record.qty < 0 }"
              >
                <div class="expense-selected-item-top">
                  <div class="expense-selected-item-id">
                    <strong class="expense-num-left">{{ item.record.code }}</strong>
                    <span class="expense-pill" :class="item.record.qty < 0 ? 'is-brand' : 'is-neutral'">
                      {{ item.record.purchaseOrderId ? '采购单付款' : item.record.qty < 0 ? '收回退款' : '付款' }}
                    </span>
                  </div>
                  <button
                    type="button"
                    class="expense-remove-btn"
                    :aria-label="`移除 ${item.record.code}`"
                    title="移除该笔记录"
                    @click="toggleExpensePurchase(item.record)"
                  >
                    <FluentIcon name="dismiss" :size="13" />
                  </button>
                </div>

                <div class="expense-selected-item-meta">
                  <span class="expense-selected-spec" :title="item.record.spec">{{ item.record.spec }}</span>
                  <span
                    class="expense-selected-due expense-num"
                    :title="orderPreviouslyPaid(item.record) > 0 && item.record.orderPayableAmount != null
                      ? `原应付 ¥${formatMoney(item.record.orderPayableAmount)}，此前已付 ¥${formatMoney(orderPreviouslyPaid(item.record))}`
                      : undefined"
                  >
                    {{ orderPreviouslyPaid(item.record) > 0 ? '剩余应付' : `应${item.record.qty < 0 ? '退' : '付'}` }} ¥{{ formatMoney(Math.abs(item.record.subtotal)) }}
                  </span>
                </div>

                <div class="expense-amount-row">
                  <label class="expense-amount-text" :for="`expense-purchase-amount-${item.record.id}`">
                    本次{{ item.record.qty < 0 ? '收回' : '付款' }}
                  </label>
                  <div class="expense-amount-controls">
                    <button
                      v-if="amountDifference(item).hasDiff"
                      type="button"
                      class="expense-restore-btn"
                      title="恢复为应付 / 应退全额"
                      @click="restoreFullAmount(item)"
                    >
                      全额
                    </button>
                    <div class="expense-money-wrap" :class="{ 'is-invalid': amountDifference(item).isError }">
                      <span class="expense-money-prefix" aria-hidden="true">¥</span>
                      <InputNumber
                        :input-id="`expense-purchase-amount-${item.record.id}`"
                        :model-value="item.amount"
                        mode="decimal"
                        :min-fraction-digits="2"
                        :max-fraction-digits="2"
                        :min="0"
                        :invalid="amountDifference(item).isError"
                        inputmode="decimal"
                        @update:model-value="onItemAmountUpdate(item, $event)"
                        @input="onItemAmountInput(item, $event)"
                      />
                    </div>
                  </div>
                </div>

                <p
                  v-if="amountDifference(item).text"
                  class="expense-difference"
                  :class="{
                    'is-error': amountDifference(item).isError,
                    'is-partial': item.diffReason === 'PARTIAL_PAYMENT',
                  }"
                >
                  <FluentIcon :name="amountDifference(item).isError ? 'error-circle' : 'info'" :size="12" />
                  <span>{{ amountDifference(item).text }}</span>
                </p>

                <fieldset
                  v-if="!amountDifference(item).isError && amountDifference(item).options.length"
                  class="expense-diff-group"
                  :class="{ 'is-invalid': amountDifference(item).reasonMissing }"
                >
                  <legend class="expense-diff-legend">
                    <span>差异原因</span>
                    <span v-if="!amountDifference(item).legacyExempt" class="expense-diff-req" aria-hidden="true">*</span>
                    <span v-else class="expense-diff-opt">选填（历史记录）</span>
                  </legend>
                  <div class="expense-diff-chips" role="radiogroup" :aria-label="`${item.record.code} 差异原因`">
                    <label
                      v-for="reason in amountDifference(item).options"
                      :key="reason"
                      class="expense-diff-chip"
                      :class="{
                        'is-selected': item.diffReason === reason,
                        'is-partial': reason === 'PARTIAL_PAYMENT',
                      }"
                    >
                      <input
                        class="sr-only"
                        type="radio"
                        :name="`expense-diff-reason-${item.record.id}`"
                        :value="reason"
                        :checked="item.diffReason === reason"
                        :aria-invalid="amountDifference(item).reasonMissing ? 'true' : 'false'"
                        :aria-describedby="amountDifference(item).reasonMissing ? `expense-diff-reason-err-${item.record.id}` : undefined"
                        @change="selectItemReason(item, reason)"
                      >
                      <span>{{ purchaseDiffReasonLabel(reason) }}</span>
                    </label>
                  </div>
                  <p
                    v-if="amountDifference(item).reasonMissing"
                    :id="`expense-diff-reason-err-${item.record.id}`"
                    class="expense-diff-error"
                  >
                    <FluentIcon name="error-circle" :size="12" />
                    <span>请选择差异原因</span>
                  </p>
                  <div v-if="item.diffReason === 'OTHER'" class="expense-diff-note-field">
                    <label class="expense-diff-note-label" :for="`expense-diff-note-${item.record.id}`">
                      <span>差异说明</span>
                      <span class="expense-diff-req" aria-hidden="true">*</span>
                    </label>
                    <InputText
                      :id="`expense-diff-note-${item.record.id}`"
                      v-model="item.diffNote"
                      :name="`expense-diff-note-${item.record.id}`"
                      class="expense-diff-note-input"
                      :class="{ 'is-invalid': amountDifference(item).noteMissing }"
                      placeholder="请填写差异原因说明（必填）"
                      maxlength="200"
                      required
                      :aria-invalid="amountDifference(item).noteMissing ? 'true' : 'false'"
                      :aria-describedby="amountDifference(item).noteMissing ? `expense-diff-note-err-${item.record.id}` : undefined"
                      @blur="item.noteTouched = true"
                      @input="expenseError = ''"
                    />
                    <p
                      v-if="amountDifference(item).noteMissing"
                      :id="`expense-diff-note-err-${item.record.id}`"
                      class="expense-diff-error"
                    >
                      <FluentIcon name="error-circle" :size="12" />
                      <span>请填写差异原因说明</span>
                    </p>
                  </div>
                </fieldset>
              </article>
            </div>

            <div class="expense-methods-dock">
              <fieldset class="expense-methods">
                <legend>
                  <span>收付款方式</span>
                  <span class="expense-muted">应用于本次全部记录</span>
                </legend>
                <div class="expense-methods-grid" role="radiogroup" aria-label="收付款方式">
                  <label
                    v-for="method in paymentMethods"
                    :key="method"
                    class="expense-method-chip"
                    :class="{ 'is-selected': expenseMethod === method }"
                    :style="paymentMethodPillStyle(method)"
                  >
                    <input v-model="expenseMethod" class="sr-only" type="radio" name="expense-payment-method" :value="method">
                    <FluentIcon :name="paymentMethodIcon(method)" :size="13" class="expense-method-icon" />
                    <span class="expense-method-name">{{ method }}</span>
                    <FluentIcon v-if="expenseMethod === method" name="checkmark" :size="11" class="expense-method-check" />
                  </label>
                </div>
              </fieldset>
              <p class="expense-dock-hint">已选记录合并写入 1 条每日流水，净额 = 收回退款 − 付款；点击该流水可重编或撤销。</p>
            </div>
          </section>
        </fieldset>
      </template>

      <p v-if="expenseError" id="expense-submit-error" tabindex="-1" class="expense-error" role="alert">
        <FluentIcon name="error-circle" :size="14" />
        <span>{{ expenseError }}</span>
      </p>
    </form>

    <template #footer>
      <template v-if="expenseKind === 'PURCHASE'">
        <div class="expense-footer-left">
          <template v-if="expenseEditing">
            <button
              type="button"
              class="expense-danger-link"
              :disabled="expenseFrozen || !expenseCanEditPurchase"
              @click="confirmRevoke"
            >
              <FluentIcon name="arrow-undo" :size="14" />
              <span>{{ expenseTarget?.purchasePayment ? '移除草稿' : '撤销本笔货款' }}</span>
            </button>
            <span class="expense-footer-divider" aria-hidden="true" />
          </template>
          <div class="expense-footer-summary">
            <span class="expense-summary-item">
              <span class="expense-summary-label">付款</span>
              <strong class="expense-num">¥{{ formatMoney(expensePaymentTotal) }}</strong>
            </span>
            <span class="expense-summary-sep" aria-hidden="true" />
            <span class="expense-summary-item">
              <span class="expense-summary-label">收回退款</span>
              <strong class="expense-num expense-income">¥{{ formatMoney(expenseRefundTotal) }}</strong>
            </span>
            <span class="expense-summary-sep" aria-hidden="true" />
            <span class="expense-summary-item is-net">
              <span class="expense-summary-label">合并流水</span>
              <strong class="expense-num expense-net-val" :class="netDisplayClass">{{ netDisplayText }}</strong>
            </span>
          </div>
        </div>

        <div class="expense-footer-actions">
          <button type="button" class="expense-btn" :disabled="expenseFrozen" @click="closeExpenseEditor">取消</button>
          <button type="submit" form="account-expense-form" class="expense-btn expense-btn-primary" :disabled="expenseBusy || (expenseKind==='PURCHASE' && !expenseCanEditPurchase)">
            {{ submitLabel }}
          </button>
        </div>
      </template>
      <template v-else>
        <div class="expense-footer-left">
          <div v-if="expenseTarget?.amount" class="expense-footer-summary">
            <span class="expense-summary-item">
              <span class="expense-summary-label">当前流水{{ expenseTarget.amount < 0 ? '支出' : '收入' }}</span>
              <strong class="expense-num" :class="expenseTarget.amount < 0 ? 'expense-negative' : 'expense-income'">
                ¥{{ formatMoney(Math.abs(expenseTarget.amount)) }}
              </strong>
            </span>
            <span v-if="expenseTarget.paymentMethod" class="expense-muted">· {{ expenseTarget.paymentMethod }}</span>
          </div>
        </div>
        <div class="expense-footer-actions">
          <button type="button" class="expense-btn" :disabled="expenseFrozen" @click="closeExpenseEditor">取消</button>
          <button type="submit" form="account-expense-form" class="expense-btn expense-btn-primary" :disabled="expenseBusy">
            {{ submitLabel }}
          </button>
        </div>
      </template>
    </template>
  </Dialog>
</template>

<style src="../../styles/account-expenses.css"></style>
