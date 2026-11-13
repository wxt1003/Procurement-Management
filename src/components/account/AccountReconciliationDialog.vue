<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Select from 'primevue/select'
import InputNumber from 'primevue/inputnumber'
import InputText from 'primevue/inputtext'
import AccountReconciliationEntryDialog from './AccountReconciliationEntryDialog.vue'
import { useAccountWorkspace } from '../../composables/useAccountWorkspace'
import { useConfirmDialog } from '../../composables/useConfirmDialog'
import { useAppToast } from '../../composables/useAppToast'
import { reconciliationChange } from '../../domain/accountReconciliation'
import type { ReconciliationRow } from '../../domain/accountReconciliation'
import { entryTypeIcon } from '../../domain/accountPresentation'
import { formatMoney, formatSignedMoney } from '../../composables/account/format'
import { findDepositRecordForRow } from '../../composables/account/depositLink'
import { salesPaymentOrderId } from '../../composables/account/entryRules'
import { errMsg } from '../../utils/errors'

const { reconciliation, readOnly } = useAccountWorkspace()
const { visible, opening, syncing, error, notice, rows, baseline, method, methods, actual, metrics,
  changes, locked, outdated, date, completedAt, canFinish, request } = reconciliation
const { askConfirm } = useConfirmDialog()
const { toast } = useAppToast()
const filter = ref<'all' | 'pending' | 'checked'>('all')
const search = ref('')
const focusedKey = ref('')
const table = ref<HTMLElement | null>(null)
const editorVisible = ref(false)
const editEntry = ref<ReconciliationRow['entry'] | null>(null)
const accountOptions = computed(() => [{ label: '全部账户', value: '' }, ...methods.value.map(value => ({ label: value, value }))])
const scoped = computed(() => rows.value.filter(row => !method.value || row.entry.paymentMethod === method.value))
const filtered = computed(() => {
  const keyword = search.value.trim().toLowerCase()
  return scoped.value.filter(row => {
    if (filter.value !== 'all' && row.deleted) return false
    if (filter.value === 'pending' && row.checked) return false
    if (filter.value === 'checked' && !row.checked) return false
    return !keyword || [row.entry.subject, row.entry.remark, row.entry.entryType, row.entry.paymentMethod,
      String(row.entry.amount), formatMoney(row.entry.amount)].some(text => text.toLowerCase().includes(keyword))
  })
})
const selectable = computed(() => filtered.value.filter(row => !row.deleted))
const allChecked = computed(() => selectable.value.length > 0 && selectable.value.every(row => row.checked))
const someChecked = computed(() => selectable.value.some(row => row.checked))
const finishHint = computed(() => {
  if (outdated.value) return '数据库版本已变化，请重新载入流水。'
  if (readOnly.value) return '当前为只读权限，可核对并暂存本机进度。'
  if (request.value) return '请先重试同步，确认上次请求结果。'
  if (changes.value.total) return '请先将助手改动同步到每日流水。'
  if (actual.value === null) return '请输入该日期结束时的渠道实际余额。'
  if (metrics.value.differenceCents !== 0) return '余额仍有差额，请继续核对。'
  if (metrics.value.pending) return `还有 ${metrics.value.pending} 笔待核对。`
  return '余额一致且已全部核对，可以完成平账。'
})
watch(visible, value => { if (value) { filter.value = 'all'; search.value = ''; focusedKey.value = '' } })

function toggleAll() {
  if (locked.value) return
  const checked = !allChecked.value
  selectable.value.forEach(row => { row.checked = checked })
}
async function resetChecks() {
  if (locked.value || !await askConfirm({ header: '重置当前账户核对', message: `清除「${method.value || '全部账户'}」的已核对勾选？流水草稿改动会保留。`, acceptLabel: '重置核对' })) return
  scoped.value.forEach(row => { row.checked = false })
}
async function openEditor(row?: ReconciliationRow) {
  if (locked.value || readOnly.value) return
  if (row?.deleted) return
  if (row?.entry.entryType === '定金' && !row.entry.linkedDeposit) {
    try {
      const deposit = await findDepositRecordForRow(row.entry)
      if (!deposit || deposit.status !== 'PENDING_DEDUCTION') {
        error.value = '只有对应记录仍为「待抵扣」的定金可以在助手内修改。'; return
      }
    } catch (cause) { error.value = errMsg(cause); return }
  }
  editEntry.value = row?.entry ?? null
  editorVisible.value = true
}
function saveEntry(entry: ReconciliationRow['entry']) {
  reconciliation.stage(entry)
  editorVisible.value = false
}
async function deleteEntry(row: ReconciliationRow) {
  if (locked.value || readOnly.value) return
  let message = `将「${row.entry.subject}」标记为待删除？点击一键同步后才会从每日流水删除。`
  let targets = [String(row.entry.syncKey)]
  const orderId = salesPaymentOrderId(row.entry)
  if (orderId) {
    targets = rows.value.filter(item => salesPaymentOrderId(item.entry) === orderId).map(item => String(item.entry.syncKey))
    message = `此流水由销售 / 退货单「${row.entry.subject}」付款后自动生成。同步删除后，该单将退回未付款 / 未退款，同单的其他收款流水也会一起删除。确认标记删除？`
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
  if (locked.value || readOnly.value) return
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
  if (await reconciliation.finish()) toast.add({ severity: 'success', summary: '已完成平账', detail: `${date.value} · ${method.value || '全部账户'}（本机记录）`, life: 3000 })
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
  if (editorVisible.value || opening.value || syncing.value) return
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
const changeLabels = { new: '新增', modified: '已修改', deleted: '待删除' }
</script>

<template>
  <Dialog :visible="visible" modal header="对账助手" aria-labelledby="reconciliation-title" class="reconciliation-dialog"
    :style="{ width: '1360px', maxWidth: 'calc(100vw - 32px)' }" :draggable="false"
    :closable="false" :close-on-escape="false" @update:visible="!$event && reconciliation.close()">
    <template #header>
      <div class="reconciliation-heading">
        <div><h2 id="reconciliation-title">对账助手</h2><p>{{ date }} · {{ readOnly ? '只读核对' : '流水改动在一键同步后生效' }}</p></div>
        <span v-if="completedAt" class="reconciliation-complete"><FluentIcon name="checkmark-circle" :size="14" /> 已平账 · 本机记录</span>
      </div>
      <div class="reconciliation-header-actions">
        <label for="reconciliation-account">核对账户</label>
        <Select input-id="reconciliation-account" v-model="method" :options="accountOptions" option-label="label" option-value="value" :disabled="locked" />
        <button type="button" class="reconciliation-icon-button" aria-label="关闭对账助手并暂存草稿" :disabled="opening || syncing" @click="reconciliation.close()"><FluentIcon name="dismiss" :size="18" /></button>
      </div>
    </template>

    <section class="reconciliation-body" @keydown.esc.stop="!editorVisible && reconciliation.close()" @keydown="keydown">
      <div v-if="error" class="reconciliation-error" role="alert">{{ error }} <button type="button" class="reconciliation-text-button" :disabled="opening || syncing || Boolean(request && !outdated)" @click="reload">重新载入流水</button></div>
      <p v-if="notice" class="reconciliation-notice" role="status">{{ notice }}</p>
      <!-- Five equal columns: the modal width minus 40px padding is divided into five shares. -->
      <div class="reconciliation-metrics">
        <div class="reconciliation-metric">
          <label for="reconciliation-actual">渠道实际余额{{ method ? '' : '合计' }}</label>
          <InputNumber input-id="reconciliation-actual" v-model="actual" :min-fraction-digits="2" :max-fraction-digits="2" :disabled="locked" placeholder="输入实际余额" />
          <small>{{ date }} 日结束时的余额</small>
        </div>
        <div class="reconciliation-metric"><span>系统账面结余（含草稿）</span><strong>￥{{ formatMoney(metrics.bookCents / 100) }}</strong><small>承接余额 ￥{{ formatMoney(metrics.openingCents / 100) }} ＋ 当日流水</small></div>
        <div class="reconciliation-metric"><span>改动前差额</span><strong>{{ metrics.initialDifferenceCents === null ? '—' : formatSignedMoney(metrics.initialDifferenceCents / 100) }}</strong><small>实际余额 − 改动前账面结余</small></div>
        <div class="reconciliation-metric"><span>已核对进度</span><strong>{{ metrics.checked }} <em>/ {{ metrics.total }} 笔</em></strong><small>已核净额 {{ formatSignedMoney(metrics.checkedCents / 100) }}</small><progress :value="metrics.checked" :max="metrics.total || 1" aria-label="已核对进度" /></div>
        <div class="reconciliation-metric reconciliation-difference" :class="{ 'is-balanced': metrics.differenceCents === 0 }"><span>剩余待平差额</span><strong>{{ metrics.differenceCents === null ? '—' : formatSignedMoney(metrics.differenceCents / 100) }}</strong><small>{{ finishHint }}</small></div>
      </div>

      <div v-if="changes.total" class="reconciliation-changes" role="status">
        <strong>待同步改动</strong><span>新增 {{ changes.new }} 笔 · 修改 {{ changes.modified }} 笔 · 删除 {{ changes.deleted }} 笔</span>
        <span>包含所有账户的草稿改动</span>
      </div>
      <div class="reconciliation-toolbar">
        <div class="reconciliation-tabs" role="group" aria-label="核对状态筛选">
          <button type="button" :class="{ active: filter === 'all' }" :aria-pressed="filter === 'all'" @click="filter = 'all'">全部流水 {{ metrics.total }}</button>
          <button type="button" :class="{ active: filter === 'pending' }" :aria-pressed="filter === 'pending'" @click="filter = 'pending'">待核对 {{ metrics.pending }}</button>
          <button type="button" :class="{ active: filter === 'checked' }" :aria-pressed="filter === 'checked'" @click="filter = 'checked'">已核对 {{ metrics.checked }}</button>
        </div>
        <div class="reconciliation-tools">
          <InputText v-model="search" aria-label="搜索对账流水" placeholder="搜索单号、科目、金额、备注" />
          <button v-if="!readOnly" type="button" class="reconciliation-button" :disabled="locked" @click="openEditor()"><FluentIcon name="add" :size="14" /> 补录流水</button>
          <button type="button" class="reconciliation-button" :disabled="locked || !scoped.length" @click="resetChecks">重置核对</button>
          <button type="button" class="reconciliation-icon-button" title="重新载入流水" aria-label="重新载入流水" :disabled="opening || syncing || Boolean(request && !outdated)" @click="reload"><FluentIcon name="arrow-clockwise" :size="15" /></button>
        </div>
      </div>
      <div ref="table" class="reconciliation-table-wrap" tabindex="0" aria-label="对账流水列表，使用上下箭头选择，空格核对">
        <table class="reconciliation-table">
          <thead><tr>
            <th class="reconciliation-check"><input type="checkbox" aria-label="核对或取消核对当前筛选的全部流水" :checked="allChecked" :indeterminate="someChecked && !allChecked" :disabled="locked || !selectable.length" @change="toggleAll" /></th>
            <th>状态</th><th>序号 / 时间</th><th>类型</th><th>科目 / 客户 / 凭证单号</th><th>收付款方式</th><th class="reconciliation-money">发生金额（元）</th><th>备注</th><th>操作</th>
          </tr></thead>
          <tbody>
            <tr v-for="(row, index) in filtered" :key="row.entry.syncKey" tabindex="-1"
              :class="{ 'is-checked': row.checked, 'is-deleted': row.deleted, 'is-focused': focusedKey === row.entry.syncKey }"
              @focus="focusedKey = String(row.entry.syncKey)" @click="focusedKey = String(row.entry.syncKey); reconciliation.toggle(row)">
              <td class="reconciliation-check" @click.stop><input type="checkbox" :aria-label="`核对 ${row.entry.subject}`" :checked="row.checked" :disabled="locked || row.deleted" @change="reconciliation.toggle(row)" /></td>
              <td><span class="reconciliation-status" :class="{ verified: row.checked }">{{ row.deleted ? '待删除' : row.checked ? '已核对' : '待核对' }}</span><small v-if="reconciliationChange(row, baseline) && !row.deleted" class="reconciliation-change-tag">{{ changeLabels[reconciliationChange(row, baseline) as keyof typeof changeLabels] }}</small></td>
              <td class="reconciliation-muted">{{ index + 1 }}<small>{{ row.entry.createdAt ? row.entry.createdAt.slice(11, 16) : '—' }}</small></td>
              <td><span class="reconciliation-type"><FluentIcon :name="entryTypeIcon(row.entry.entryType)" :size="13" />{{ row.entry.entryType }}</span></td>
              <td class="reconciliation-subject" :title="row.entry.subject">{{ row.entry.subject || '待补科目' }}</td>
              <td>{{ row.entry.paymentMethod || '未选择' }}</td>
              <td class="reconciliation-money" :class="row.entry.amount > 0 ? 'is-income' : 'is-expense'">{{ formatSignedMoney(row.entry.amount) }}</td>
              <td class="reconciliation-remark" :title="row.entry.remark">{{ row.entry.remark || '—' }}</td>
              <td class="reconciliation-row-actions" @click.stop>
                <template v-if="!readOnly">
                  <button v-if="!row.deleted" type="button" class="reconciliation-icon-button" title="修改流水" :aria-label="`修改 ${row.entry.subject}`" :disabled="locked" @click="openEditor(row)"><FluentIcon name="edit" :size="15" /></button>
                  <button v-if="!row.deleted" type="button" class="reconciliation-icon-button reconciliation-danger" title="标记删除" :aria-label="`删除 ${row.entry.subject}`" :disabled="locked" @click="deleteEntry(row)"><FluentIcon name="delete" :size="15" /></button>
                  <button v-else type="button" class="reconciliation-text-button" :disabled="locked" @click="restoreEntry(row)">恢复</button>
                </template><span v-else class="reconciliation-muted">只读</span>
              </td>
            </tr>
            <tr v-if="!filtered.length"><td colspan="9" class="reconciliation-empty">{{ search || filter !== 'all' ? '当前筛选下没有流水记录' : '该账户当天暂无流水，可补录漏记账目' }}</td></tr>
          </tbody>
        </table>
      </div>
    </section>
    <template #footer>
      <div class="reconciliation-footer">
        <div class="reconciliation-footer-summary"><span>共 {{ metrics.total }} 笔 · 已核 {{ metrics.checked }} 笔 · 待核 {{ metrics.pending }} 笔</span><small>↑ ↓ 切换行 · 空格核对 · Ctrl+S 同步 · 关闭自动暂存至本机</small></div>
        <div class="reconciliation-footer-actions">
          <button type="button" class="reconciliation-button" :disabled="opening || syncing" @click="saveDraft">暂存核对草稿</button>
          <button v-if="!readOnly" type="button" class="reconciliation-button reconciliation-primary" :disabled="opening || syncing || outdated || (!changes.total && !request)" @click="reconciliation.sync()"><FluentIcon name="sync" :size="14" />{{ syncing ? '正在同步…' : request ? '重试同步' : `一键同步${changes.total ? ` (${changes.total})` : ''}` }}</button>
          <button type="button" class="reconciliation-button" :disabled="!canFinish" :title="finishHint" @click="finish">完成平账并关闭</button>
        </div>
      </div>
    </template>
  </Dialog>
  <AccountReconciliationEntryDialog :visible="editorVisible" :entry="editEntry" :date="date" :method="method" :methods="methods" @close="editorVisible = false" @save="saveEntry" />
</template>

<style src="../../styles/account-reconciliation.css"></style>
