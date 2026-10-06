/**
 * 各付款方式的余额：期初余额（设置后锁定）、承接前一天的余额、当天流水后的结余，以及顶部显示哪几个方式。
 */
import { computed, ref } from 'vue'
import type { ComputedRef, Ref } from 'vue'
import { sumMoney } from '../../utils/money'
import { storeScopedKey } from '../../services/storeSession'
import { safeParseStringArray } from './entryRules'
import { isSystemAdmin } from '../../services/authSession'
import { setPaymentInitialBalances } from '../../services/settingsService'
import { getPaymentBalancesBeforeDate } from '../../services/accountService'
import { errMsg } from '../../utils/errors'

import type { EntryRow } from './types'
import type { ToastServiceMethods } from 'primevue/toastservice'

export interface BalancesDeps {
  activeDate: Ref<string, string>
  paymentMethods: Ref<string[], string[]>
  toast: ToastServiceMethods
  validRows: ComputedRef<EntryRow[]>
}

export function createBalances(deps: BalancesDeps) {
  const { activeDate, paymentMethods, toast, validRows } = deps
  const initialBalances = ref<Record<string, number>>({})
  const inheritedBalances = ref<Record<string, number>>({})
  const balanceDraft = ref<Record<string, number>>({})
  const balanceDialogVisible = ref(false)
  const balanceDisplayDialogVisible = ref(false)
  const balanceActionsExpanded = ref(false)
  const balanceSaving = ref(false)
  const initialBalanceLocked = ref(false)
  const visibleBalanceMethods = ref<string[]>([])
  const methodBalances = computed(() => {
    const appeared = new Set([
      ...paymentMethods.value,
      ...Object.keys(inheritedBalances.value),
      ...validRows.value.map(row => row.paymentMethod).filter(Boolean),
    ])
    return Array.from(appeared).filter(Boolean).map(method => {
      const flow = sumMoney(validRows.value
        .filter(row => row.paymentMethod === method)
        .map(row => row.amount))
      return {
        method,
        balance: sumMoney([inheritedBalances.value[method] ?? 0, flow]),
      }
    })
  })
  const displayedMethodBalances = computed(() => {
    const visible = new Set(visibleBalanceMethods.value)
    return methodBalances.value.filter(item => visible.has(item.method))
  })
  function loadVisibleBalanceMethods(methods: string[]) {
    const saved = window.localStorage.getItem(storeScopedKey('account.visibleBalanceMethods'))
    const parsed = saved ? safeParseStringArray(saved) : []
    const allowed = new Set(methods)
    const next = parsed.filter(method => allowed.has(method))
    visibleBalanceMethods.value = next.length ? next : [...methods]
  }
  function saveVisibleBalanceMethods() {
    window.localStorage.setItem(storeScopedKey('account.visibleBalanceMethods'), JSON.stringify(visibleBalanceMethods.value))
  }
  function toggleVisibleBalanceMethod(method: string) {
    if (visibleBalanceMethods.value.includes(method)) {
      visibleBalanceMethods.value = visibleBalanceMethods.value.filter(item => item !== method)
    } else {
      visibleBalanceMethods.value = [...visibleBalanceMethods.value, method]
    }
    saveVisibleBalanceMethods()
  }
  function openBalanceDialog() {
    // 期初余额是开账时一次性设置的财务基数，只给系统管理员（后端同样拦截）
    if (!isSystemAdmin()) {
      toast.add({ severity: 'warn', summary: '没有权限', detail: '初始金额只能由系统管理员设置', life: 2600 })
      return
    }
    if (initialBalanceLocked.value) {
      toast.add({ severity: 'warn', summary: '初始金额已设置', detail: '开账后不能再次修改初始金额', life: 2600 })
      return
    }
    balanceDraft.value = Object.fromEntries(paymentMethods.value.map(method => [method, Number(initialBalances.value[method] ?? 0)]))
    balanceDialogVisible.value = true
  }
  async function saveInitialBalances() {
    balanceSaving.value = true
    try {
      initialBalances.value = await setPaymentInitialBalances(balanceDraft.value)
      initialBalanceLocked.value = true
      inheritedBalances.value = await getPaymentBalancesBeforeDate(activeDate.value)
      balanceDialogVisible.value = false
      toast.add({ severity: 'success', summary: '初始金额已保存', life: 1800 })
    } catch (error) {
      toast.add({ severity: 'error', summary: '保存失败', detail: errMsg(error), life: 4000 })
    } finally {
      balanceSaving.value = false
    }
  }

  return {
    initialBalances,
    inheritedBalances,
    balanceDraft,
    balanceDialogVisible,
    balanceDisplayDialogVisible,
    balanceActionsExpanded,
    balanceSaving,
    initialBalanceLocked,
    visibleBalanceMethods,
    displayedMethodBalances,
    loadVisibleBalanceMethods,
    toggleVisibleBalanceMethod,
    openBalanceDialog,
    saveInitialBalances,
  }
}
