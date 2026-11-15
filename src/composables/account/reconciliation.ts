import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { Ref } from 'vue'
import type { AccountEntry, AccountEntryDraft } from '../../types'
import { getAccountEntries, getPaymentBalancesBeforeDate, saveAccountEntries } from '../../services/accountService'
import type { AccountEntriesSnapshot } from '../../services/accountService'
import { ApiError } from '../../services/api'
import { getAuthUser } from '../../services/authSession'
import { storeScopedKey } from '../../services/storeSession'
import { errMsg } from '../../utils/errors'
import {
  mergeReconciliation, reconciliationChange, reconciliationFingerprint, reconciliationMetrics,
  refreshReconciliationRows, reconciliationEntryIssue, isBlankReconciliationEntry,
} from '../../domain/accountReconciliation'
import type { ReconciliationRow } from '../../domain/accountReconciliation'
import { createCommandId } from './entryRules'

interface SyncRequest {
  entries: AccountEntryDraft[]
  revision: number
  commandId: string
  generation: string
}
interface Progress {
  version: 1
  date: string
  generation: string
  baseline: AccountEntry[]
  rows: ReconciliationRow[]
  actuals: Record<string, number | null>
  method: string
  completed: Record<string, { signature: string, at: string }>
  request: SyncRequest | null
}
interface ReconciliationDeps {
  canInteract?: () => boolean
  activeDate: Ref<string>
  readOnly: Readonly<Ref<boolean>>
  paymentMethods: Ref<string[]>
  flush: () => Promise<void>
  applySnapshot: (snapshot: AccountEntriesSnapshot, opening: Record<string, number>) => void
  onClose: () => void
}

export function createReconciliation(deps: ReconciliationDeps) {
  const visible = ref(false)
  const opening = ref(false)
  const syncing = ref(false)
  const error = ref('')
  const notice = ref('')
  const baseline = ref<AccountEntry[]>([])
  const rows = ref<ReconciliationRow[]>([])
  const openingBalances = ref<Record<string, number>>({})
  const generation = ref('')
  const method = ref('')
  const actuals = ref<Record<string, number | null>>({})
  const completed = ref<Progress['completed']>({})
  const request = ref<SyncRequest | null>(null)
  const outdated = ref(false)
  const refreshRequired = ref(false)
  const date = ref('')
  const busy = computed(() => opening.value || syncing.value)
  const locked = computed(() => busy.value || Boolean(request.value) || outdated.value || refreshRequired.value)
  const storageKey = () => storeScopedKey(`account.reconciliation.v1.${getAuthUser()?.id ?? 0}.${date.value}`)
  // The settings list contains enabled accounts only; historical data may include disabled ones.
  const methods = computed(() => [...new Set(deps.paymentMethods.value)].filter(Boolean))
  const actual = computed({
    get: () => method.value ? actuals.value[method.value] ?? null : null,
    set: (value: number | null) => { if (method.value) actuals.value[method.value] = value },
  })
  const metrics = computed(() => reconciliationMetrics(rows.value, baseline.value, openingBalances.value, method.value, actual.value))
  const changes = computed(() => {
    const result = { new: 0, modified: 0, deleted: 0, total: 0 }
    for (const row of rows.value) {
      const change = reconciliationChange(row, baseline.value)
      if (change === 'new' && isBlankReconciliationEntry(row.entry)) continue
      if (change) { result[change]++; result.total++ }
    }
    return result
  })
  const incompleteRows = computed(() => rows.value.filter(row => !row.deleted
    && Boolean(reconciliationChange(row, baseline.value)) && !isBlankReconciliationEntry(row.entry) && reconciliationEntryIssue(row.entry)))
  const blockedAccounts = computed(() => {
    if (request.value) return []
    const enabled = new Set(methods.value)
    const originals = new Map(baseline.value.map(entry => [entry.syncKey, entry]))
    const blocked = new Set<string>()
    for (const row of rows.value) {
      if (!reconciliationChange(row, baseline.value)) continue
      if (!originals.has(row.entry.syncKey) && isBlankReconciliationEntry(row.entry)) continue
      const original = originals.get(row.entry.syncKey)
      for (const account of [row.entry.paymentMethod, ...(original ? [original.paymentMethod] : [])]) {
        if (!enabled.has(account)) blocked.add(account || '未选择账户')
      }
    }
    return [...blocked]
  })
  function scopeSignature() {
    return JSON.stringify([
      metrics.value.openingCents, actual.value,
      rows.value.filter(row => !row.deleted && method.value && row.entry.paymentMethod === method.value)
        .map(row => [row.entry.syncKey, reconciliationFingerprint(row.entry), row.checked]),
    ])
  }
  const completedAt = computed(() => {
    if (!method.value || refreshRequired.value) return ''
    const mark = completed.value[method.value]
    return mark?.signature === scopeSignature() && changes.value.total === 0 ? mark.at : ''
  })
  const canFinish = computed(() => methods.value.includes(method.value) && !deps.readOnly.value && !locked.value && !incompleteRows.value.length && changes.value.total === 0
    && metrics.value.differenceCents === 0 && metrics.value.pending === 0)

  function saveDraft() {
    if (!visible.value) return true
    try {
      const progress: Progress = {
        version: 1, date: date.value, generation: generation.value, baseline: baseline.value,
        rows: rows.value, actuals: actuals.value, method: method.value, completed: completed.value,
        request: request.value,
      }
      window.localStorage.setItem(storageKey(), JSON.stringify(progress))
      return true
    } catch {
      error.value = '本机草稿保存失败，请勿关闭窗口，先同步改动或释放本机存储空间。'
      return false
    }
  }

  function readDraft(): Progress | null {
    try {
      const raw = window.localStorage.getItem(storageKey())
      if (!raw) return null
      const value = JSON.parse(raw) as Progress
      const validEntry = (entry: AccountEntryDraft) => entry && typeof entry.syncKey === 'string'
        && entry.date === date.value && typeof entry.subject === 'string' && typeof entry.remark === 'string'
        && typeof entry.paymentMethod === 'string' && Number.isFinite(entry.amount)
      if (value.version !== 1 || value.date !== date.value || !Array.isArray(value.baseline)
        || !value.baseline.every(validEntry) || !Array.isArray(value.rows)
        || !value.rows.every(row => row && validEntry(row.entry) && typeof row.checked === 'boolean' && typeof row.deleted === 'boolean')
        || !value.actuals || typeof value.actuals !== 'object' || !value.completed || typeof value.completed !== 'object'
        || !Object.values(value.actuals).every(amount => amount === null || typeof amount === 'number' && Number.isFinite(amount))) {
        throw new Error('草稿格式错误')
      }
      return value
    } catch {
      notice.value = '本机核对草稿无法读取，本次显示服务端流水。原草稿未恢复。'
      return null
    }
  }

  async function open(restore = true) {
    if (busy.value) return
    opening.value = true
    error.value = ''
    notice.value = ''
    try {
      await deps.flush()
      date.value = deps.activeDate.value
      const [snapshot, balances] = await Promise.all([getAccountEntries(date.value), getPaymentBalancesBeforeDate(date.value)])
      generation.value = snapshot.databaseGeneration
      openingBalances.value = balances
      baseline.value = snapshot.rows
      rows.value = refreshReconciliationRows(snapshot.rows, [])
      actuals.value = {}
      completed.value = {}
      request.value = null
      outdated.value = false
      refreshRequired.value = false
      const draft = restore ? readDraft() : null
      if (draft) {
        actuals.value = draft.actuals
        completed.value = draft.completed
        const hasChanges = draft.rows.some(row => reconciliationChange(row, draft.baseline))
        if (hasChanges || draft.request) {
          baseline.value = draft.baseline
          rows.value = draft.rows
          request.value = draft.request
          outdated.value = draft.generation !== generation.value
          if (outdated.value) generation.value = draft.generation
          notice.value = outdated.value
            ? '服务端重启或数据库版本已变化，原草稿保留供核对，请重新载入流水后处理改动。'
            : '已恢复本机未同步草稿；同步时将检查服务端版本。'
        } else {
          rows.value = refreshReconciliationRows(snapshot.rows, draft.rows)
          notice.value = '已恢复本机核对进度；发生变化的流水已转为待核对。'
        }
      }
      method.value = typeof draft?.method === 'string' && methods.value.includes(draft.method)
        ? draft.method : methods.value[0] || ''
      deps.applySnapshot(snapshot, balances)
      visible.value = true
    } catch (cause) {
      error.value = errMsg(cause)
    } finally {
      opening.value = false
    }
  }

  function stage(entry: ReconciliationRow['entry']) {
    if (deps.readOnly.value || locked.value || !method.value) return
    const row = rows.value.find(row => row.entry.syncKey === entry.syncKey)
    if (row) { row.entry = entry; row.checked = false }
    else rows.value.push({ entry, checked: false, deleted: false })
  }
  function toggle(row: ReconciliationRow) {
    if (reconciliationChange(row, baseline.value) === 'new' && reconciliationEntryIssue(row.entry)) return
    if (!locked.value && !row.deleted && method.value && row.entry.paymentMethod === method.value) row.checked = !row.checked
  }
  function markDeleted(keys: string[]) {
    if (deps.readOnly.value || locked.value) return
    for (const key of keys) {
      const row = rows.value.find(row => row.entry.syncKey === key)
      if (!row) continue
      if (baseline.value.some(entry => entry.syncKey === key)) { row.deleted = true; row.checked = false }
      else rows.value = rows.value.filter(item => item !== row)
    }
  }

  async function sync() {
    if (deps.readOnly.value || busy.value || deps.canInteract?.() === false) return false
    // An already-sent command must be confirmed even when its account has since been disabled.
    if (!request.value && !refreshRequired.value) {
      if (incompleteRows.value.length) {
        const row = incompleteRows.value[0]
        error.value = `还有 ${incompleteRows.value.length} 笔补录流水未填完整（${row.entry.paymentMethod} · ${row.entry.subject || '未填科目'}）：${reconciliationEntryIssue(row.entry)}。请补全或删除后再同步，草稿已保留。`
        return false
      }
      if (blockedAccounts.value.length) {
        error.value = `草稿涉及未启用账户「${blockedAccounts.value.join('、')}」，请重新启用后检查，或重新载入流水以放弃未同步草稿。`
        return false
      }
      if (!methods.value.includes(method.value)) { error.value = '请选择具体账户后再对账。'; return false }
    }
    syncing.value = true
    error.value = ''
    try {
      if (outdated.value) throw new Error('草稿属于旧数据库版本，请重新载入流水后核对。')
      const latest = await getAccountEntries(date.value)
      if (latest.databaseGeneration !== generation.value) {
        outdated.value = true
        throw new Error('数据库版本已变化，请重新载入流水。当前助手草稿不会写入新数据库。')
      }
      if (!request.value) {
        if (changes.value.total === 0 || refreshRequired.value) {
          const balances = await getPaymentBalancesBeforeDate(date.value)
          rows.value = refreshReconciliationRows(latest.rows, rows.value)
          baseline.value = latest.rows
          openingBalances.value = balances
          deps.applySnapshot(latest, balances)
          refreshRequired.value = false
          notice.value = '已刷新最新流水和余额，请继续核对。'
          return true
        }
        request.value = {
          entries: mergeReconciliation(baseline.value, rows.value, latest.rows), revision: latest.revision,
          commandId: createCommandId(), generation: generation.value,
        }
        // Persist the exact command before sending: retry after a lost response is idempotent.
        if (!saveDraft()) { request.value = null; return false }
      }
      const command = request.value
      const snapshot = await saveAccountEntries(date.value, command.entries, command.revision, command.commandId, command.generation)
      if (snapshot.databaseGeneration !== generation.value) {
        outdated.value = true
        throw new Error('数据库版本已变化，请重新载入流水并核对最新结果。')
      }
      refreshRequired.value = true
      request.value = null
      rows.value = refreshReconciliationRows(snapshot.rows, rows.value)
      baseline.value = snapshot.rows
      generation.value = snapshot.databaseGeneration
      // A replay receipt describes the first write, not necessarily the current server data.
      const current = snapshot.idempotentReplay ? await getAccountEntries(date.value) : snapshot
      if (current.databaseGeneration !== generation.value) {
        outdated.value = true
        throw new Error('数据库版本已变化，请重新载入流水。')
      }
      const balances = await getPaymentBalancesBeforeDate(date.value)
      rows.value = refreshReconciliationRows(current.rows, rows.value)
      baseline.value = current.rows
      openingBalances.value = balances
      deps.applySnapshot(current, balances)
      refreshRequired.value = false
      if (methods.value.includes(method.value) && metrics.value.differenceCents === 0 && metrics.value.pending === 0) {
        completed.value[method.value] = { signature: scopeSignature(), at: new Date().toISOString() }
      }
      notice.value = '变更已同步到每日流水，余额已重新计算。'
      return true
    } catch (cause) {
      if (cause instanceof ApiError && cause.status >= 400 && cause.status < 500) request.value = null
      error.value = refreshRequired.value
        ? `流水写入已确认，最新数据刷新失败：${errMsg(cause)} 请重试刷新或重新载入流水后再平账。`
        : errMsg(cause) + (request.value ? ' 请求结果暂未确认，请点击重试同步；重试不会重复记账。' : '')
      return false
    } finally {
      syncing.value = false
      saveDraft()
    }
  }

  async function finish() {
    if (!canFinish.value || deps.canInteract?.() === false) return false
    // Re-read even for check-only sessions: another client may have changed this day or its opening balance.
    if (!await sync() || !canFinish.value) return false
    completed.value[method.value] = { signature: scopeSignature(), at: new Date().toISOString() }
    if (!saveDraft()) return false
    visible.value = false
    deps.onClose()
    return true
  }
  function close() {
    if (busy.value || deps.canInteract?.() === false || !saveDraft()) return false
    visible.value = false
    deps.onClose()
    return true
  }
  const stop = watch([rows, actuals, method, completed, request], () => { if (visible.value) saveDraft() }, { deep: true })
  const beforeUnload = (event: BeforeUnloadEvent) => {
    if (visible.value && (!saveDraft() || syncing.value)) { event.preventDefault(); event.returnValue = '' }
  }
  window.addEventListener('beforeunload', beforeUnload)
  onBeforeUnmount(() => { saveDraft(); stop(); window.removeEventListener('beforeunload', beforeUnload) })

  return {
    visible, opening, syncing, error, notice, baseline, rows, method, methods, actual, metrics, changes, incompleteRows, blockedAccounts,
    busy, locked, outdated, refreshRequired, date, completedAt, canFinish, request, open, close, saveDraft, stage, toggle, markDeleted, sync, finish,
  }
}
