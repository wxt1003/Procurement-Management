<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, watch } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import Select from 'primevue/select'
import { useAccountWorkspace } from '../../composables/useAccountWorkspace'
import { useCurrentWarehouse } from '../../composables/useCurrentWarehouse'
import { useConfirmDialog } from '../../composables/useConfirmDialog'
import { formatMoney, formatSignedMoney } from '../../composables/account/format'
import { paymentMethodIcon } from '../../domain/accountPresentation'
import type { PurchaseRecord } from '../../types'

const {
  expenseKind, expenseEditorVisible, expenseBusy, expenseLoading, expenseError, expenseTarget, expenseMethod, expenseTracking,
  expenseTrackingInput, expenseTrackingPreviewChips,
  expenseStep, expenseCandidates, expenseSelected, expenseSearch, expenseStatus, expenseSupplier, expenseSupplierSearch,
  expensePendingSwitchSupplier, expensePage, expenseCandidateTotal, expenseSupplierSummaries,
  filteredExpenseSuppliers, activeSupplierSummary, expenseOwnedIds, expenseCandidateError, expensePendingRequest,
  expenseEditing, expensePaymentTotal, expenseRefundTotal, expenseNetTotal, expensePages, expenseFrozen,
  paymentMethods, closeExpenseEditor, saveExpenseEditor, revokeExpensePayment, changeExpenseTracking,
  checkExpenseTracking, commitExpenseTrackingInput, removeExpenseTracking, clearExpenseTracking,
  loadExpenseCandidates, toggleExpensePurchase, enterSupplierStep, pickExpenseSupplier,
  confirmSwitchExpenseSupplier, cancelSwitchExpenseSupplier,
} = useAccountWorkspace()

const { currentWarehouseName } = useCurrentWarehouse(false)
const { askConfirm } = useConfirmDialog()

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
  if (expenseKind.value === 'LOGISTICS') return '在输入框填写单号后将在下方预览区以胶囊展示，回车或点击添加可继续录入。'
  return expenseEditing.value
    ? '可增减当前供应商记录、调整金额或收付款方式，也可撤销本笔合并流水。'
    : '先选择供应商，再勾选未付款或待退款记录，合并写入一笔每日流水。'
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
  if (!expenseEditing.value || !expenseTarget.value || expenseFrozen.value) return
  const count = expenseOwnedIds.value.length || expenseTarget.value.purchaseItems?.length || (expenseTarget.value.purchaseRecordId ? 1 : 0)
  const supplierLabel = expenseSupplier.value || expenseTarget.value.subject.split(' · ')[0] || '调货'
  const isDraft = Boolean(expenseTarget.value.purchasePayment)
  const ok = await askConfirm({
    header: isDraft ? '移除货款草稿' : '撤销货款登记',
    message: isDraft
      ? `将从对账助手草稿中移除「${supplierLabel}」的 ${count} 笔调货货款选择（尚未同步到每日流水）。`
      : `将撤销「${supplierLabel}」合并登记的 ${count} 笔调货货款（流水金额 ${formatSignedMoney(expenseTarget.value.amount || 0)}），删除对应的每日流水，并将所含调货记录恢复为未付款 / 待退款。`,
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

function unitPriceOf(record: PurchaseRecord) {
  if (record.price) return Math.abs(record.price)
  return record.qty ? Math.abs(record.subtotal / record.qty) : 0
}

function isOwnedRecord(record: PurchaseRecord) {
  return expenseEditing.value && expenseOwnedIds.value.includes(record.id) && selectedIdSet.value.has(record.id)
}

function amountDifference(item: typeof expenseSelected.value[number]) {
  if (item.amount == null || item.amount <= 0) return { text: '请填写大于 0 的实际金额', isError: true }
  const difference = Math.round(item.amount * 100) - Math.round(Math.abs(item.record.subtotal) * 100)
  return {
    text: difference ? `比应${item.record.qty < 0 ? '退' : '付'}${difference > 0 ? '多' : '少'} ¥${formatMoney(Math.abs(difference) / 100)}，确认后标为已${item.record.qty < 0 ? '退款' : '付款'}` : '',
    isError: false,
  }
}
</script>

<template>
  <Dialog
    :visible="expenseEditorVisible"
    modal
    class="account-expense-dialog"
    :class="{ 'account-expense-dialog--logistics': expenseKind === 'LOGISTICS' }"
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

    <form id="account-expense-form" class="expense-editor-form" @submit.prevent="submit">
      <div class="expense-meta">
        <span>记账日期 <strong>{{ expenseTarget?.date }}</strong></span>
        <template v-if="expenseKind === 'LOGISTICS'">
          <span>费用类型 <strong>物流费</strong></span>
        </template>
        <template v-else>
          <span v-if="currentWarehouseName">仓库 <strong>{{ currentWarehouseName }}</strong></span>
          <span>关联来源 <strong>进货管理 / 调货记录</strong></span>
          <div class="expense-steps" aria-label="登记步骤">
            <button
              type="button"
              class="expense-step-pill"
              :class="expenseStep === 'supplier' ? 'active' : 'done'"
              :disabled="expenseStep === 'supplier' || expenseFrozen"
              @click="enterSupplierStep"
            >
              <span class="expense-step-num">1</span>选择供应商
            </button>
            <span class="expense-step-sep" aria-hidden="true">›</span>
            <span class="expense-step-pill" :class="{ active: expenseStep === 'records' }">
              <span class="expense-step-num">2</span>选择未付款 / 待退款记录
            </span>
          </div>
        </template>
      </div>

      <fieldset v-if="expenseKind === 'LOGISTICS'" class="expense-logistics-fields" :disabled="expenseFrozen">
        <legend class="sr-only">物流单号登记</legend>
        <div class="expense-section-head">
          <h3>物流单号 <small>输入后将在下方预览区以胶囊展示</small></h3>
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
            <FluentIcon v-if="expenseTrackingInput.error || expenseTrackingInput.note" :name="expenseTrackingInput.error ? 'info' : 'checkmark-circle'" :size="13" />
            <span>{{ expenseTrackingInput.checking ? '正在检查历史付款…' : expenseTrackingInput.error || expenseTrackingInput.note }}</span>
          </div>
        </div>

        <div class="expense-preview">
          <div class="expense-preview-head">
            <span class="expense-preview-label">
              单号预览
              <small>{{ expenseTrackingPreviewChips.length }} 个</small>
            </span>
            <button
              v-if="expenseTrackingPreviewChips.length"
              type="button"
              class="expense-text-btn"
              @mousedown.prevent
              @click="clearAllPreviewChips"
            >
              清空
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
              <span class="expense-tracking-chip-text">{{ chip.value }}</span>
              <button
                type="button"
                class="expense-tracking-chip-remove"
                :aria-label="`删除单号 ${chip.value}`"
                @mousedown.prevent
                @click="removePreviewChip(chip)"
              >
                <FluentIcon name="dismiss" :size="10" />
              </button>
            </span>
          </div>
          <div v-else class="expense-preview-empty">请先输入物流单号</div>
        </div>
      </fieldset>

      <fieldset v-else class="expense-purchase-grid" :disabled="expenseFrozen">
        <legend class="sr-only">调货货款登记</legend>
        <section class="expense-candidate-pane">
          <template v-if="expenseStep === 'supplier'">
            <div class="expense-section-head">
              <h3>第 1 步：选择供应商 <small>{{ expenseSupplierSummaries.length }} 家供应商有待结算记录</small></h3>
            </div>
            <search class="expense-candidate-filters">
              <div class="expense-search-wrap">
                <FluentIcon name="search" :size="14" class="expense-search-icon" />
                <InputText
                  id="expense-supplier-search"
                  v-model="expenseSupplierSearch"
                  type="search"
                  aria-label="搜索供应商名称"
                  placeholder="搜索供应商名称"
                />
              </div>
            </search>
            <div v-if="expensePendingSwitchSupplier && expenseSelected.length && expenseSupplier" class="expense-switch-confirm">
              <span class="expense-switch-confirm-text">
                当前已勾选「{{ expenseSupplier }}」的 {{ expenseSelected.length }} 笔记录，切换到「{{ expensePendingSwitchSupplier }}」将清空原已选记录。
              </span>
              <button type="button" class="expense-btn expense-btn-primary" @click="confirmSwitchExpenseSupplier">确认切换</button>
              <button type="button" class="expense-btn" @click="cancelSwitchExpenseSupplier">保留原选择</button>
            </div>
            <p v-if="expenseCandidateError" class="expense-error" role="alert">
              {{ expenseCandidateError }}
              <button type="button" class="expense-btn" @click="loadExpenseCandidates">重试</button>
            </p>
            <div class="expense-supplier-list" role="list">
              <div v-if="expenseLoading && !expenseSupplierSummaries.length" class="expense-supplier-empty">正在加载供应商待结算汇总…</div>
              <div v-else-if="!filteredExpenseSuppliers.length" class="expense-supplier-empty">
                {{ expenseSupplierSummaries.length ? '没有匹配的供应商，可清空搜索词重试。' : '所有调货记录均已结清，暂无未付款或待退款记录。' }}
              </div>
              <button
                v-for="supplier in filteredExpenseSuppliers"
                :key="supplier.name"
                type="button"
                class="expense-supplier-card"
                :class="{ 'is-active': supplier.name === expenseSupplier }"
                role="listitem"
                @click="pickExpenseSupplier(supplier.name)"
              >
                <div class="expense-supplier-main">
                  <div class="expense-supplier-title-row">
                    <strong>{{ supplier.name }}</strong>
                    <span v-if="supplier.name === expenseSupplier && expenseSelected.length" class="expense-status is-refund">
                      已选 {{ expenseSelected.length }} 笔
                    </span>
                  </div>
                  <div class="expense-supplier-meta">
                    <span v-if="supplier.payCount" class="expense-status">未付款 {{ supplier.payCount }} 笔</span>
                    <span v-if="supplier.refundCount" class="expense-status is-refund">待退款 {{ supplier.refundCount }} 笔</span>
                    <span v-if="supplier.latestDate" class="expense-muted">最近 {{ supplier.latestDate }}</span>
                  </div>
                </div>
                <div class="expense-supplier-amounts">
                  <span v-if="supplier.payDue">未付 <strong class="expense-num">¥{{ formatMoney(supplier.payDue) }}</strong></span>
                  <span v-if="supplier.refundDue">待退 <strong class="expense-num expense-income">¥{{ formatMoney(supplier.refundDue) }}</strong></span>
                </div>
                <FluentIcon name="chevron-right" :size="15" class="expense-supplier-arrow" />
              </button>
            </div>
            <p class="expense-hint"><FluentIcon name="info" :size="14" /> 仅显示有未付款或待退款记录的供应商，点击后进入该供应商的明细勾选。</p>
          </template>

          <template v-else>
            <div class="expense-selected-supplier-bar">
              <div class="expense-selected-supplier-info">
                <span class="expense-selected-supplier-label">当前供应商</span>
                <strong class="expense-selected-supplier-name">{{ expenseSupplier }}</strong>
                <span v-if="activeSupplierSummary.payCount" class="expense-status">未付款 {{ activeSupplierSummary.payCount }} 笔</span>
                <span v-if="activeSupplierSummary.refundCount" class="expense-status is-refund">待退款 {{ activeSupplierSummary.refundCount }} 笔</span>
                <span v-if="!activeSupplierSummary.payCount && !activeSupplierSummary.refundCount" class="expense-status">暂无待结算</span>
              </div>
              <button type="button" class="expense-btn" @click="enterSupplierStep">
                <FluentIcon name="chevron-left" :size="14" />重选供应商
              </button>
            </div>

            <div class="expense-section-head">
              <h3>第 2 步：未付款 / 待退款记录 <small>{{ expenseCandidateTotal }} 条可选</small></h3>
            </div>
            <search class="expense-candidate-filters">
              <div class="expense-search-wrap">
                <FluentIcon name="search" :size="14" class="expense-search-icon" />
                <InputText
                  id="expense-candidate-search"
                  v-model="expenseSearch"
                  type="search"
                  aria-label="搜索商品编号、规格"
                  placeholder="搜索商品编号、规格"
                />
              </div>
              <Select
                v-model="expenseStatus"
                :options="[{ label: '全部（未付款/待退款）', value: 'all' }, { label: '仅看未付款', value: 'in' }, { label: '仅看待退款', value: 'out' }]"
                option-label="label"
                option-value="value"
                aria-label="付款状态"
              />
            </search>
            <p v-if="expenseCandidateError" class="expense-error" role="alert">
              {{ expenseCandidateError }}
              <button type="button" class="expense-btn" @click="loadExpenseCandidates">重试</button>
            </p>
            <div class="expense-candidate-table">
              <table>
                <caption class="sr-only">当前供应商未付款与待退款的调货记录</caption>
                <thead>
                  <tr>
                    <th class="expense-check">
                      <input
                        type="checkbox"
                        aria-label="选择本页全部记录"
                        :checked="expenseCandidates.length > 0 && selectedOnPageCount === expenseCandidates.length"
                        :indeterminate="selectedOnPageCount > 0 && selectedOnPageCount < expenseCandidates.length"
                        :disabled="!expenseCandidates.length"
                        @change="selectPage"
                      >
                    </th>
                    <th class="expense-col-date">日期</th>
                    <th class="expense-col-code">商品编号</th>
                    <th class="expense-col-spec">规格</th>
                    <th class="expense-col-qty expense-num">数量</th>
                    <th class="expense-col-price expense-num">单价</th>
                    <th class="expense-col-due expense-num">应付 / 应退</th>
                    <th class="expense-col-status">状态</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-if="expenseLoading">
                    <td colspan="8" class="expense-empty">正在加载调货记录…</td>
                  </tr>
                  <tr v-else-if="!expenseCandidates.length">
                    <td colspan="8" class="expense-empty">该供应商下暂无匹配的未付款或待退款记录。</td>
                  </tr>
                  <tr
                    v-for="record in expenseLoading ? [] : expenseCandidates"
                    :key="record.id"
                    :class="{ 'is-selected': selectedIdSet.has(record.id) }"
                  >
                    <td class="expense-check">
                      <input
                        type="checkbox"
                        :aria-label="`选择 ${record.code} ${record.spec}`"
                        :checked="selectedIdSet.has(record.id)"
                        @change="toggleExpensePurchase(record)"
                      >
                    </td>
                    <td class="expense-num-left">{{ record.date }}</td>
                    <td class="expense-col-code">{{ record.code }}</td>
                    <td class="expense-col-spec" :title="record.spec">{{ record.spec }}</td>
                    <td class="expense-num">{{ record.qty < 0 ? `退 ${Math.abs(record.qty)} ${record.unit || '片'}` : `${record.qty} ${record.unit || '片'}` }}</td>
                    <td class="expense-num">{{ formatMoney(unitPriceOf(record)) }}</td>
                    <td class="expense-num">{{ formatMoney(Math.abs(record.subtotal)) }}</td>
                    <td class="expense-col-status">
                      <span class="expense-status" :class="{ 'is-done': isOwnedRecord(record), 'is-refund': !isOwnedRecord(record) && record.qty < 0 }">
                        {{ isOwnedRecord(record) ? '本笔已选' : record.qty < 0 ? '待退款' : '未付款' }}
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div class="expense-pagination">
              <span class="expense-range">
                {{ expenseCandidateTotal ? `${(expensePage - 1) * 8 + 1}–${Math.min(expensePage * 8, expenseCandidateTotal)} / ${expenseCandidateTotal} 条 · 跨页保留选择` : '0 条记录' }}
              </span>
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
            <p class="expense-hint"><FluentIcon name="info" :size="14" /> 可同时勾选同一供应商的未付款与待退款记录，待退款按收回退款回填为收入。</p>
          </template>
        </section>

        <section class="expense-selected-pane">
          <div class="expense-section-head">
            <h3>本次结算 <small>{{ expenseSelected.length }} 笔</small></h3>
            <button v-if="expenseSelected.length" type="button" class="expense-text-btn" @click="expenseSelected = []">清空选择</button>
          </div>
          <div class="expense-selected-list">
            <div v-if="!expenseSelected.length" class="expense-selection-empty">
              <FluentIcon name="link" :size="24" />
              <p v-if="expenseStep === 'supplier'">
                第 1 步：先在左侧选择供应商<br>
                <small>选择后列出该供应商的未付款与待退款记录</small>
              </p>
              <p v-else>
                从左侧勾选「{{ expenseSupplier }}」的记录<br>
                <small>可多选未付款与待退款，逐笔填写实际金额</small>
              </p>
            </div>
            <article v-for="item in expenseSelected" :key="item.record.id" class="expense-selected-item">
              <div class="expense-section-head">
                <strong>{{ item.record.code }}</strong>
                <span class="expense-status" :class="{ 'is-refund': item.record.qty < 0 }">{{ item.record.qty < 0 ? '收回退款' : '付款' }}</span>
                <button
                  type="button"
                  class="expense-icon-btn"
                  :aria-label="`移除 ${item.record.code}`"
                  @click="toggleExpensePurchase(item.record)"
                >
                  <FluentIcon name="dismiss" :size="14" />
                </button>
              </div>
              <small>{{ item.record.spec }} · 应{{ item.record.qty < 0 ? '退' : '付' }} ¥{{ formatMoney(Math.abs(item.record.subtotal)) }}</small>
              <label class="expense-amount-label" :for="`expense-purchase-amount-${item.record.id}`">
                本次{{ item.record.qty < 0 ? '收回' : '付款' }}
                <InputNumber
                  :input-id="`expense-purchase-amount-${item.record.id}`"
                  v-model="item.amount"
                  mode="decimal"
                  :min-fraction-digits="2"
                  :max-fraction-digits="2"
                  :min="0"
                  :invalid="amountDifference(item).isError"
                  inputmode="decimal"
                />
              </label>
              <p
                v-if="amountDifference(item).text"
                class="expense-difference"
                :class="{ 'is-error': amountDifference(item).isError }"
              >
                {{ amountDifference(item).text }}
              </p>
            </article>
          </div>
          <fieldset class="expense-methods">
            <legend>收付款方式 <span class="expense-muted">（应用于本次全部记录）</span></legend>
            <div class="expense-methods-grid">
              <label v-for="method in paymentMethods" :key="method" :class="{ 'is-selected': expenseMethod === method }">
                <input v-model="expenseMethod" type="radio" name="expense-payment-method" :value="method">
                <FluentIcon :name="paymentMethodIcon(method)" :size="14" />{{ method }}
              </label>
            </div>
          </fieldset>
          <p class="expense-hint">已选记录将合并为 1 条每日流水写入，净额 = 收回退款 − 付款；点击该流水可重新编辑或撤销。</p>
        </section>
      </fieldset>

      <p v-if="expenseError" id="expense-submit-error" tabindex="-1" class="expense-error" role="alert">{{ expenseError }}</p>
    </form>

    <template #footer>
      <template v-if="expenseKind === 'PURCHASE'">
        <div class="expense-footer-summary">
          <span>付款 <strong>¥{{ formatMoney(expensePaymentTotal) }}</strong></span>
          <span>收回退款 <strong class="expense-income">¥{{ formatMoney(expenseRefundTotal) }}</strong></span>
          <span>合并流水 <strong :class="netDisplayClass">{{ netDisplayText }}</strong></span>
        </div>
        <div class="expense-footer-actions">
          <button
            v-if="expenseEditing"
            type="button"
            class="expense-danger-link"
            :disabled="expenseFrozen"
            @click="confirmRevoke"
          >
            {{ expenseTarget?.purchasePayment ? '移除草稿' : '撤销本笔货款' }}
          </button>
          <button type="button" class="expense-btn" :disabled="expenseFrozen" @click="closeExpenseEditor">取消</button>
          <button type="submit" form="account-expense-form" class="expense-btn expense-btn-primary" :disabled="expenseBusy">
            {{ submitLabel }}
          </button>
        </div>
      </template>
      <template v-else>
        <span class="expense-footer-summary">
          {{ expenseTarget?.amount ? `当前流水 ${expenseTarget.amount < 0 ? '支出' : '收入'} ¥${formatMoney(Math.abs(expenseTarget.amount))} · ${expenseTarget.paymentMethod}` : '' }}
        </span>
        <button type="button" class="expense-btn" :disabled="expenseFrozen" @click="closeExpenseEditor">取消</button>
        <button type="submit" form="account-expense-form" class="expense-btn expense-btn-primary" :disabled="expenseBusy">
          {{ submitLabel }}
        </button>
      </template>
    </template>
  </Dialog>
</template>

<style src="../../styles/account-expenses.css"></style>
