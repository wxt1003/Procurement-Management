<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Select from 'primevue/select'
import InputNumber from 'primevue/inputnumber'
import InputText from 'primevue/inputtext'
import AccountReconciliationEntryDialog from './AccountReconciliationEntryDialog.vue'
import AccountReconciliationEntryRow from './AccountReconciliationEntryRow.vue'
import { useAccountWorkspace } from '../../composables/useAccountWorkspace'
import { useConfirmDialog } from '../../composables/useConfirmDialog'
import { useAppToast } from '../../composables/useAppToast'
import { isBlankReconciliationEntry, reconciliationChange } from '../../domain/accountReconciliation'
import type { ReconciliationRow } from '../../domain/accountReconciliation'
import { accountTypeLabel, expenseSubtypeOf } from '../../domain/accountExpense'
import type { ExpenseSubtype } from '../../types'
import { usePermissions } from '../../composables/usePermissions'
import type { AccountEntryType } from '../../types'
import { entryTypeIcon, paymentMethodIcon } from '../../domain/accountPresentation'
import { formatMoney, formatSignedMoney } from '../../composables/account/format'
import { findDepositRecordForRow } from '../../composables/account/depositLink'
import { cloneValue, createAccountEntrySyncKey, salesPaymentOrderId, isPurchasePaymentRow } from '../../composables/account/entryRules'
import { errMsg } from '../../utils/errors'

const { canEditPurchase } = usePermissions()
const { expenseEditorVisible, openExpenseEditor, reconciliation, ledgerReadOnly, isPastDateLocked, openDepositDialog, openDebtOrderDialog, depositDialogVisible, debtOrderDialogVisible } = useAccountWorkspace()
const { visible, opening, syncing, error, notice, rows, baseline, method, methods, actual, metrics,
  changes, incompleteRows, blockedAccounts, locked, outdated, refreshRequired, date, completedAt, canFinish, request } = reconciliation
const { askConfirm } = useConfirmDialog()
const { toast } = useAppToast()
const filter = ref<'all' | 'pending' | 'checked'>('all')
const search = ref('')
const focusedKey = ref('')
const table = ref<HTMLElement | null>(null)
const editorVisible = ref(false)
const editEntry = ref<ReconciliationRow['entry'] | null>(null)
const inlineRows = new Map<string, InstanceType<typeof AccountReconciliationEntryRow>>()
const accountOptions = computed(() => methods.value.map(value => {
  const count = rows.value.filter(row => !row.deleted && row.entry.paymentMethod === value
    && (reconciliationChange(row, baseline.value) !== 'new' || !isBlankReconciliationEntry(row.entry))).length
  return { label: `${value} (${count}笔)`, value }
}))
const scoped = computed(() => rows.value.filter(row => method.value && row.entry.paymentMethod === method.value))
const filtered = computed(() => {
  const keyword = search.value.trim().toLowerCase()
  return scoped.value.filter(row => {
    if (filter.value !== 'all' && row.deleted) return false
    if (filter.value === 'pending' && row.checked) return false
    if (filter.value === 'checked' && !row.checked) return false
    return !keyword || [row.entry.subject, row.entry.remark, row.entry.entryType, row.entry.paymentMethod,
      accountTypeLabel(row.entry), String(row.entry.amount), formatMoney(row.entry.amount)].some(text => text.toLowerCase().includes(keyword))
  })
})
const selectable = computed(() => filtered.value.filter(row => !row.deleted && !incompleteRows.value.includes(row)
  && (reconciliationChange(row, baseline.value) !== 'new' || !isBlankReconciliationEntry(row.entry))))
const allChecked = computed(() => selectable.value.length > 0 && selectable.value.every(row => row.checked))
const finishHint = computed(() => {
  if (outdated.value) return '数据库版本已变化，请重新载入流水。'
  if (refreshRequired.value) return '最新流水或余额尚未刷新，请重试刷新后再平账。'
  if (request.value) return '请先重试同步，确认上次请求结果。'
  if (!method.value) return '暂无可用账户，请先配置收付款方式。'
  if (isPastDateLocked.value) return '往日流水当前为只读模式，可核对并暂存本机进度。'
  if (ledgerReadOnly.value) return '当前为只读模式，可核对并暂存本机进度。'
  if (blockedAccounts.value.length) return '草稿涉及未启用账户，请重新启用后检查，或重新载入以放弃草稿。'
  if (incompleteRows.value.length) return `还有 ${incompleteRows.value.length} 笔补录流水未填完整，请补全或删除后再同步。`
  if (changes.value.total) return '请先将助手改动同步到每日流水。'
  if (actual.value === null) return '请输入该日期结束时的渠道实际余额。'
  if (metrics.value.differenceCents !== 0) return '余额仍有差额，请继续核对。'
  if (metrics.value.pending) return `还有 ${metrics.value.pending} 笔待核对。`
  return '余额一致且已全部核对，可以完成平账。'
})
watch(visible, value => { if (value) { filter.value = 'all'; search.value = ''; focusedKey.value = '' } })

async function addEntry() {
  if (locked.value || ledgerReadOnly.value || !method.value) return
  filter.value = 'all'
  search.value = ''
  const empty = scoped.value.find(row => !row.deleted && reconciliationChange(row, baseline.value) === 'new' && isBlankReconciliationEntry(row.entry))
  const key = String(empty?.entry.syncKey || createAccountEntrySyncKey())
  if (!empty) {
    reconciliation.stage({ id: key, syncKey: key, date: date.value, entryType: '费用', direction: 'EXPENSE',
      subject: '', paymentMethod: method.value, amount: 0, remark: '' })
    rows.value.find(row => row.entry.syncKey === key)!.checked = false
  }
  focusedKey.value = key
  await nextTick()
  await inlineRows.get(key)?.focus('subject')
  table.value?.querySelector<HTMLElement>(`[data-entry-key="${key}"]`)?.scrollIntoView({ block: 'nearest' })
}
async function nextEntry(index: number) {
  const next = filtered.value.slice(index + 1).find(row => !row.deleted && reconciliationChange(row, baseline.value) === 'new')
  if (next) await inlineRows.get(String(next.entry.syncKey))?.focus('subject')
  else await addEntry()
}

function toggleAll() {
  if (locked.value) return
  const checked = !allChecked.value
  selectable.value.forEach(row => { row.checked = checked })
}
async function resetChecks() {
  if (locked.value || !method.value || !await askConfirm({ header: '重置当前账户核对', message: `清除「${method.value}」的已核对勾选？流水草稿改动会保留。`, acceptLabel: '重置核对' })) return
  scoped.value.forEach(row => { row.checked = false })
}
async function openEditor(row?: ReconciliationRow) {
  if (locked.value || ledgerReadOnly.value || !method.value) return
  if (row?.deleted) return
  if (row && (row.entry.entryType === '定金' || row.entry.entryType === '欠款入账')) {
    await openSpecialEditor(row.entry, row.entry.entryType)
    return
  }
  const subtype = row && expenseSubtypeOf(row.entry)
  if (row && (subtype === 'PURCHASE' || subtype === 'LOGISTICS')) { await openReconciliationExpense(row.entry, subtype); return }
  editEntry.value = row?.entry ?? null
  editorVisible.value = true
}
async function openSpecialEditor(entry: ReconciliationRow['entry'], type: AccountEntryType) {
  if (locked.value || ledgerReadOnly.value || depositDialogVisible.value || debtOrderDialogVisible.value) return
  if (entry.entryType === '定金' && type !== '定金'
    && !await askConfirm({ header: '更改定金类型', message: '同步时将删除这条流水对应的待抵扣定金，确认更改？', acceptLabel: '确认更改', danger: true })) return
  const draft = cloneValue(entry)
  if (type !== entry.entryType) {
    draft.subject = ''
    draft.debtLedgerId = null
    draft.depositId = null
    draft.linkedDeposit = undefined
    draft.expenseSubtype = null; draft.purchaseRecordId = null; draft.purchaseItems = []; draft.purchasePayment = undefined; draft.trackingNumbers = []
  }
  draft.entryType = type
  draft.direction = draft.amount < 0 ? 'EXPENSE' : 'INCOME'
  const options = { onSave: (value: ReconciliationRow['entry']) => {
    reconciliation.stage(value)
    if (methods.value.includes(value.paymentMethod)) method.value = value.paymentMethod
    focusedKey.value = String(value.syncKey)
  } }
  editorVisible.value = false
  if (type === '定金') await openDepositDialog(draft, options)
  else if (type === '欠款入账') await openDebtOrderDialog(draft, options)
}
async function openReconciliationExpense(entry: ReconciliationRow['entry'], subtype: ExpenseSubtype) {
  if (locked.value || ledgerReadOnly.value || expenseEditorVisible.value || depositDialogVisible.value || debtOrderDialogVisible.value) return
  if (entry.entryType === '定金' && !await askConfirm({header:'更改定金类型',message:'同步时将删除对应的待抵扣定金，确认更改？',acceptLabel:'确认更改',danger:true})) return
  editorVisible.value = false
  await openExpenseEditor(entry, subtype, {
    onSave: entries => {
      entries.forEach(value => reconciliation.stage(value))
      if (methods.value.includes(entries[0]?.paymentMethod)) method.value = entries[0].paymentMethod
      focusedKey.value = String(entries[0]?.syncKey || '')
    },
    onDelete: syncKey => {
      reconciliation.markDeleted([syncKey])
    },
    getRows: () => rows.value.filter(row => !row.deleted).map(row => row.entry),
    getBaselineRows: () => baseline.value,
    deletedSyncKeys: rows.value.filter(row => row.deleted).map(row => String(row.entry.syncKey)),
  })
}
function saveEntry(entry: ReconciliationRow['entry']) {
  reconciliation.stage(entry)
  editorVisible.value = false
}
async function deleteEntry(row: ReconciliationRow) {
  if (locked.value || ledgerReadOnly.value) return
  let message = `将「${row.entry.subject}」标记为待删除？点击一键同步后才会从每日流水删除。`
  let targets = [String(row.entry.syncKey)]
  const orderId = salesPaymentOrderId(row.entry)
  if (orderId) {
    targets = rows.value.filter(item => salesPaymentOrderId(item.entry) === orderId).map(item => String(item.entry.syncKey))
    message = `此流水由销售 / 退货单「${row.entry.subject}」付款后自动生成。同步删除后，该单将退回未付款 / 未退款，同单的其他收款流水也会一起删除。确认标记删除？`
  } else if (isPurchasePaymentRow(row.entry)) {
    if (!canEditPurchase.value) { error.value = '撤销货款需要编辑进货管理权限。'; return }
    const count = row.entry.purchaseItems?.length || (row.entry.purchaseRecordId ? 1 : 0)
    message += `对应 ${count || 1} 笔调货记录将恢复为未付款 / 待退款。`
  } else if (row.entry.entryType === '定金') {
    if (!baseline.value.some(entry => entry.syncKey === row.entry.syncKey)) {
      message = '移除这笔尚未同步的新定金草稿？'
    } else {
      try {
        const deposit = await findDepositRecordForRow(row.entry)
        if (!deposit || deposit.status !== 'PENDING_DEDUCTION') { error.value = '只有待抵扣定金可以删除，请在定金管理中核对状态。'; return }
      } catch (cause) { error.value = errMsg(cause); return }
      message += '对应的待抵扣定金管理记录也会一起删除。'
    }
  }
  if (await askConfirm({ header: '标记删除流水', message, acceptLabel: '标记删除', danger: true })) reconciliation.markDeleted(targets)
}
function restoreEntry(row: ReconciliationRow) {
  if (locked.value || ledgerReadOnly.value) return
  const orderId = salesPaymentOrderId(row.entry)
  rows.value.filter(item => orderId ? salesPaymentOrderId(item.entry) === orderId : item === row)
    .forEach(item => { item.deleted = false })
}
async function reload() {
  if (request.value && !outdated.value) return
  if ((changes.value.total || request.value) && !await askConfirm({ header: '重新载入流水', message: '重新载入会舍弃本次未同步改动和核对勾选，使用最新服务端数据。确认继续？', acceptLabel: '舍弃并重新载入', danger: true })) return
  await reconciliation.open(false)
}
function saveDraft() {
  if (reconciliation.saveDraft()) toast.add({ severity: 'success', summary: '核对草稿已暂存至本机', life: 2200 })
}
async function finish() {
  if (await reconciliation.finish()) toast.add({ severity: 'success', summary: '已完成平账', detail: `${date.value} · ${method.value}（本机记录）`, life: 3000 })
}
async function focusRow(index: number) {
  const list = filtered.value
  if (!list.length) return
  const row = list[Math.max(0, Math.min(index, list.length - 1))]
  focusedKey.value = String(row.entry.syncKey)
  await nextTick()
  const el = table.value?.querySelector<HTMLElement>('tr.is-focused')
  el?.focus({ preventScroll: true })
  el?.scrollIntoView({ block: 'nearest' })
}
function keydown(event: KeyboardEvent) {
  if (expenseEditorVisible.value || editorVisible.value || depositDialogVisible.value || debtOrderDialogVisible.value || opening.value || syncing.value) return
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault(); void reconciliation.sync(); return
  }
  const target = event.target as HTMLElement
  if (target.closest('input, textarea, select, button, [role="combobox"], [contenteditable="true"]')) return
  const index = filtered.value.findIndex(row => row.entry.syncKey === focusedKey.value)
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault(); void focusRow(index < 0 ? 0 : index + (event.key === 'ArrowDown' ? 1 : -1))
  } else if ((event.key === ' ' || event.key === 'Enter') && index >= 0) {
    event.preventDefault()
    const key = filtered.value[index].entry.syncKey
    reconciliation.toggle(filtered.value[index])
    void nextTick(() => focusRow(filtered.value.some(row => row.entry.syncKey === key) ? index + 1 : index))
  }
}
const changeLabels = { new: '+新增', modified: '已修改', deleted: '待删除' }
function typePillClass(type: string) {
  if (type === '销售单') return 'type-sale'
  if (type === '欠款入账') return 'type-debt'
  if (type === '定金') return 'type-deposit'
  if (type === '成本') return 'type-purchase'
  return 'type-expense'
}
</script>

<template>
  <Dialog :visible="visible" modal header="对账助手" aria-labelledby="reconciliation-title" class="reconciliation-dialog"
    :style="{ width: '1160px', maxWidth: '96vw' }" :draggable="false"
    :closable="false" :close-on-escape="false" @update:visible="!$event && reconciliation.close()">
    <template #header>
      <div class="reconciliation-heading">
        <div class="reconciliation-icon-badge" aria-hidden="true">
          <FluentIcon name="scales" :size="20" />
        </div>
        <div>
          <div class="reconciliation-title-row">
            <h2 id="reconciliation-title">对账助手</h2>
            <span class="reconciliation-feature-badge">{{ ledgerReadOnly ? '只读核对模式' : '支持修改/新增/删除/一键同步' }}</span>
            <span v-if="completedAt" class="reconciliation-complete"><FluentIcon name="checkmark-circle" :size="14" /> 已平账 · 本机记录</span>
          </div>
          <p>{{ date }} · {{ isPastDateLocked ? '往日流水只读核对，勾选进度自动暂存至本机' : ledgerReadOnly ? '只读核对，勾选进度自动暂存至本机' : '核对发现错账漏账可直接在助手内改动，一键无缝同步生效至每日流水明细' }}</p>
        </div>
      </div>
      <div class="reconciliation-header-actions">
        <label for="reconciliation-account">核对账户</label>
        <Select input-id="reconciliation-account" v-model="method" :options="accountOptions" option-label="label" option-value="value" :disabled="locked || !methods.length" :placeholder="methods.length ? '请选择账户' : '暂无可用账户'" />
        <button type="button" class="reconciliation-icon-button reconciliation-close-btn" title="关闭弹窗 (Esc)" aria-label="关闭对账助手并暂存草稿" :disabled="opening || syncing" @click="reconciliation.close()"><FluentIcon name="dismiss" :size="18" /></button>
      </div>
    </template>

    <section class="reconciliation-body" @keydown.esc.stop="!expenseEditorVisible && !editorVisible && !depositDialogVisible && !debtOrderDialogVisible && reconciliation.close()" @keydown="keydown">
      <div v-if="error" class="reconciliation-error" role="alert">{{ error }} <button type="button" class="reconciliation-text-button" :disabled="opening || syncing || Boolean(request && !outdated)" @click="reload">重新载入流水</button></div>
      <p v-if="notice" class="reconciliation-notice" role="status">{{ notice }}</p>
      <p v-if="blockedAccounts.length" class="reconciliation-notice" role="status">草稿涉及未启用账户「{{ blockedAccounts.join('、') }}」，暂不能同步。请重新启用账户后检查，或点击「重新载入流水」放弃未同步草稿。</p>

      <!-- 对账核销核心看板（5张动态指标卡片） -->
      <div class="reconciliation-metrics">
        <div class="reconciliation-metric">
          <div class="reconciliation-metric-label">
            <label for="reconciliation-actual"><FluentIcon name="building-bank" :size="13" /> 银行/渠道实际余额</label>
            <span class="reconciliation-metric-tag">可输入核对</span>
          </div>
          <div class="reconciliation-metric-value-wrap">
            <span class="reconciliation-metric-currency">￥</span>
            <InputNumber input-id="reconciliation-actual" v-model="actual" class="reconciliation-actual-input" :min-fraction-digits="2" :max-fraction-digits="2" :disabled="locked || !method" placeholder="输入实际余额" />
          </div>
          <small>{{ method ? `${method} 实际结余` : '请选择核对账户' }}</small>
        </div>

        <div class="reconciliation-metric">
          <span class="reconciliation-metric-label"><FluentIcon name="desktop" :size="13" /> 系统当前账面结余</span>
          <div class="reconciliation-metric-value-wrap">
            <span class="reconciliation-metric-currency">￥</span>
            <strong>{{ formatMoney(metrics.bookCents / 100) }}</strong>
          </div>
          <small>承接 ￥{{ formatMoney(metrics.openingCents / 100) }} ＋ 当日流水</small>
        </div>

        <div class="reconciliation-metric" :class="{ 'is-diff-active': metrics.initialDifferenceCents !== null && metrics.initialDifferenceCents !== 0, 'is-diff-balanced': metrics.initialDifferenceCents === 0 }">
          <span class="reconciliation-metric-label"><FluentIcon name="warning" :size="13" /> 初始未平差额</span>
          <div class="reconciliation-metric-value-wrap">
            <span v-if="metrics.initialDifferenceCents !== null" class="reconciliation-metric-currency">￥</span>
            <strong>{{ metrics.initialDifferenceCents === null ? '—' : formatSignedMoney(metrics.initialDifferenceCents / 100) }}</strong>
          </div>
          <small>银行真实 − 系统原账面</small>
        </div>

        <div class="reconciliation-metric">
          <span class="reconciliation-metric-label"><FluentIcon name="checkmark-circle" :size="13" /> 已核对进度</span>
          <div class="reconciliation-metric-value-wrap">
            <strong>{{ metrics.checked }} / {{ metrics.total }} 笔</strong>
          </div>
          <small>已核金额: ￥{{ formatSignedMoney(metrics.checkedCents / 100) }}</small>
        </div>

        <div class="reconciliation-metric reconciliation-difference" :class="{ 'is-diff-active': metrics.differenceCents === null || metrics.differenceCents !== 0 || metrics.pending > 0, 'is-diff-balanced': metrics.differenceCents === 0 && metrics.pending === 0 }">
          <span class="reconciliation-metric-label"><FluentIcon name="sparkle" :size="13" /> 剩余待核平差额</span>
          <div class="reconciliation-metric-value-wrap">
            <span v-if="metrics.differenceCents !== null" class="reconciliation-metric-currency">￥</span>
            <strong>{{ metrics.differenceCents === null ? '—' : formatSignedMoney(metrics.differenceCents / 100) }}</strong>
          </div>
          <small :class="{ 'is-balanced-hint': metrics.differenceCents === 0 && metrics.pending === 0 }">{{ finishHint }}</small>
        </div>
      </div>

      <!-- 变动状态通知条 -->
      <div v-if="changes.total" class="reconciliation-changes" role="status">
        <div class="reconciliation-changes-info">
          <span class="reconciliation-changes-badge"><FluentIcon name="flash" :size="13" /> 助手内有待同步改动</span>
          <span>待同步变更：新增 {{ changes.new }} 笔 · 修改 {{ changes.modified }} 笔 · 删除 {{ changes.deleted }} 笔</span>
          <span class="reconciliation-changes-hint">（核对完成后，点击「一键同步」即可一次性写入每日流水明细）</span>
        </div>
        <button v-if="!ledgerReadOnly" type="button" class="reconciliation-sync-inline" :disabled="opening || syncing || outdated" @click="reconciliation.sync()">
          <FluentIcon name="flash" :size="13" />
          <span>{{ syncing ? '同步中…' : '立即同步' }}</span>
        </button>
      </div>

      <!-- 快速过滤与工具栏 -->
      <div class="reconciliation-toolbar">
        <div class="reconciliation-tabs" role="group" aria-label="核对状态筛选">
          <button type="button" :class="{ active: filter === 'all' }" :aria-pressed="filter === 'all'" @click="filter = 'all'">
            全部流水 <span class="reconciliation-tab-badge reconciliation-tab-badge--all">{{ metrics.total }}</span>
          </button>
          <button type="button" :class="{ active: filter === 'pending' }" :aria-pressed="filter === 'pending'" @click="filter = 'pending'">
            待核对 <span class="reconciliation-tab-badge reconciliation-tab-badge--pending">{{ metrics.pending }}</span>
          </button>
          <button type="button" :class="{ active: filter === 'checked' }" :aria-pressed="filter === 'checked'" @click="filter = 'checked'">
            已核对 (高亮) <span class="reconciliation-tab-badge reconciliation-tab-badge--verified">{{ metrics.checked }}</span>
          </button>
        </div>
        <div class="reconciliation-tools">
          <div class="reconciliation-search-box">
            <span class="reconciliation-search-icon" aria-hidden="true"><FluentIcon name="search" :size="13" /></span>
            <InputText v-model="search" aria-label="搜索对账流水" placeholder="搜索单号、科目、金额..." />
          </div>
          <button v-if="!ledgerReadOnly" type="button" class="reconciliation-button reconciliation-primary reconciliation-btn-add" :disabled="locked || !method" @click="addEntry"><FluentIcon name="add" :size="14" /> 补录流水</button>
          <button type="button" class="reconciliation-button" :disabled="locked || !selectable.length" @click="toggleAll"><FluentIcon name="checkbox-checked" :size="14" /> 全选/全消</button>
          <button type="button" class="reconciliation-button" :disabled="locked || !scoped.length" @click="resetChecks"><FluentIcon name="arrow-undo" :size="14" /> 重置核对</button>
          <button type="button" class="reconciliation-button reconciliation-icon-only" title="重新载入流水" aria-label="重新载入流水" :disabled="opening || syncing || Boolean(request && !outdated)" @click="reload"><FluentIcon name="arrow-clockwise" :size="14" /></button>
        </div>
      </div>

      <!-- 表格主体 -->
      <div ref="table" class="reconciliation-table-wrap" tabindex="0" aria-label="对账流水列表，使用上下箭头选择，空格核对">
        <table class="reconciliation-table">
          <thead><tr>
            <th class="reconciliation-check">核对</th>
            <th>状态</th><th>时间</th><th>类型</th><th>科目 / 客户 / 凭证单号</th><th>付款方式</th><th class="reconciliation-money">发生金额</th><th>核对备注</th><th class="reconciliation-col-actions">操作</th>
          </tr></thead>
          <tbody>
            <template v-for="(row, index) in filtered" :key="row.entry.syncKey">
            <AccountReconciliationEntryRow v-if="!ledgerReadOnly && !row.deleted && reconciliationChange(row, baseline) === 'new'"
              :ref="value => { if (value) inlineRows.set(String(row.entry.syncKey), value as InstanceType<typeof AccountReconciliationEntryRow>); else inlineRows.delete(String(row.entry.syncKey)) }"
              :row="row" :index="index" :methods="methods" :disabled="locked" :focused="focusedKey === row.entry.syncKey"
              @save="reconciliation.stage($event)" @toggle="reconciliation.toggle(row)" @remove="deleteEntry(row)" @next="nextEntry(index)" @focus="focusedKey = String(row.entry.syncKey)" @special="openSpecialEditor(row.entry, $event)" @expense-special="openReconciliationExpense(row.entry, $event)" />
            <tr v-else tabindex="-1"
              :class="{
                'is-checked': row.checked && !row.deleted,
                'is-deleted': row.deleted,
                'is-new': !row.deleted && reconciliationChange(row, baseline) === 'new',
                'is-modified': !row.deleted && reconciliationChange(row, baseline) === 'modified',
                'is-focused': focusedKey === row.entry.syncKey,
              }"
              @focus="focusedKey = String(row.entry.syncKey)" @click="focusedKey = String(row.entry.syncKey); reconciliation.toggle(row)">
              <td class="reconciliation-check" @click.stop><input type="checkbox" :aria-label="`核对 ${row.entry.subject}`" :checked="row.checked" :disabled="locked || row.deleted" @change="reconciliation.toggle(row)" /></td>
              <td>
                <span class="reconciliation-status-pill" :class="{ verified: row.checked && !row.deleted }">{{ row.checked && !row.deleted ? '✓ 已核' : '待核' }}</span>
                <span v-if="reconciliationChange(row, baseline)" class="reconciliation-change-tag" :class="`tag-${reconciliationChange(row, baseline)}`">{{ changeLabels[reconciliationChange(row, baseline) as keyof typeof changeLabels] }}</span>
              </td>
              <td class="reconciliation-muted">{{ row.entry.createdAt ? row.entry.createdAt.slice(11, 16) : `#${index + 1}` }}</td>
              <td><span class="reconciliation-type-pill" :class="typePillClass(row.entry.entryType)"><FluentIcon :name="entryTypeIcon(row.entry.entryType)" :size="12" />{{ accountTypeLabel(row.entry) }}</span></td>
              <td class="reconciliation-subject" :title="row.entry.subject">
                <button v-if="expenseSubtypeOf(row.entry) === 'LOGISTICS' || expenseSubtypeOf(row.entry) === 'PURCHASE'" type="button" class="reconciliation-cell-view logistics-ledger-subject" :disabled="ledgerReadOnly || locked || row.deleted" @click.stop="openReconciliationExpense(row.entry, expenseSubtypeOf(row.entry) as 'LOGISTICS' | 'PURCHASE')"><span class="logistics-ledger-label">{{ row.entry.subject }}</span><span class="logistics-ledger-count">{{ expenseSubtypeOf(row.entry) === 'LOGISTICS' ? `${row.entry.trackingNumbers?.length || 0}个单号` : `${row.entry.purchaseItems?.length || (row.entry.purchaseRecordId ? 1 : 0)}笔调货` }}</span></button>
                <span v-else>{{ row.entry.subject || '待补科目' }}</span>
              </td>
              <td><span class="reconciliation-method-pill"><FluentIcon :name="paymentMethodIcon(row.entry.paymentMethod)" :size="12" />{{ row.entry.paymentMethod || '未选择' }}</span></td>
              <td class="reconciliation-money" :class="row.entry.amount >= 0 ? 'is-income' : 'is-expense'">{{ formatSignedMoney(row.entry.amount) }}</td>
              <td class="reconciliation-remark" :title="row.entry.remark">{{ row.entry.remark || '—' }}</td>
              <td class="reconciliation-row-actions" @click.stop>
                <template v-if="!ledgerReadOnly">
                  <button v-if="!row.deleted" type="button" class="reconciliation-row-btn" title="编辑这笔流水" :aria-label="`修改 ${row.entry.subject}`" :disabled="locked" @click="openEditor(row)"><FluentIcon name="edit" :size="14" /></button>
                  <button v-if="!row.deleted" type="button" class="reconciliation-row-btn reconciliation-row-btn--delete" title="删除这笔流水" :aria-label="`删除 ${row.entry.subject}`" :disabled="locked" @click="deleteEntry(row)"><FluentIcon name="delete" :size="14" /></button>
                  <button v-else type="button" class="reconciliation-row-btn reconciliation-row-btn--restore" title="恢复这笔流水" :disabled="locked" @click="restoreEntry(row)"><FluentIcon name="arrow-undo" :size="14" /> 恢复</button>
                </template><span v-else class="reconciliation-muted">只读</span>
              </td>
            </tr>
            </template>
            <tr v-if="!filtered.length">
              <td colspan="9" class="reconciliation-empty">
                <div class="reconciliation-empty-icon"><FluentIcon name="box-dismiss" :size="24" /></div>
                <div>{{ !method ? '暂无可用账户，请先配置收付款方式后再对账' : search || filter !== 'all' ? '当前筛选条件下暂无流水记录' : '当前账户当天暂无流水记录' }}</div>
              </td>
            </tr>
            <tr v-if="!ledgerReadOnly && method" class="reconciliation-add-row">
              <td colspan="9"><button type="button" class="reconciliation-add-strip" :disabled="locked" @click="addEntry"><FluentIcon name="add" :size="12" /><span>点击继续添加</span></button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
    <template #footer>
      <div class="reconciliation-footer">
        <div class="reconciliation-footer-summary">
          <div class="reconciliation-keyboard-tips">
            <span>快捷键:</span>
            <span><kbd class="reconciliation-kbd">↑</kbd> <kbd class="reconciliation-kbd">↓</kbd> 切换行</span>
            <span><kbd class="reconciliation-kbd">空格</kbd> 勾选</span>
            <span><kbd class="reconciliation-kbd">Ctrl+S</kbd> 一键同步</span>
          </div>
          <div class="reconciliation-footer-counts">
            共 <strong>{{ metrics.total }}</strong> 笔 ·
            已核 <strong class="is-checked-count">{{ metrics.checked }}</strong> 笔 ·
            待核 <strong class="is-pending-count">{{ metrics.pending }}</strong> 笔
          </div>
        </div>
        <div class="reconciliation-footer-actions">
          <button type="button" class="reconciliation-button" :disabled="opening || syncing" @click="saveDraft"><FluentIcon name="save" :size="14" /> 暂存核对草稿</button>
          <button v-if="!ledgerReadOnly" type="button" class="reconciliation-btn-sync-main" :class="{ 'has-changes': changes.total > 0 || Boolean(request) || refreshRequired }" :disabled="opening || syncing || outdated || (!changes.total && !request && !refreshRequired)" @click="reconciliation.sync()">
            <FluentIcon name="flash" :size="15" />
            <span>{{ syncing ? '正在同步…' : request ? '重试同步' : refreshRequired ? '重试刷新' : changes.total ? `一键同步到每日流水 (${changes.total}处改动)` : '一键同步到每日流水' }}</span>
          </button>
          <button type="button" class="reconciliation-button reconciliation-btn-finish" :disabled="!canFinish" :title="finishHint" @click="finish"><FluentIcon name="checkmark" :size="14" /> 完成平账并关闭</button>
        </div>
      </div>
    </template>
  </Dialog>
  <AccountReconciliationEntryDialog :visible="editorVisible" :entry="editEntry" :date="date" :method="method" :methods="methods" @close="editorVisible = false" @save="saveEntry" @special="openSpecialEditor" @expense-special="openReconciliationExpense" />
</template>

<style src="../../styles/account-reconciliation.css"></style>
