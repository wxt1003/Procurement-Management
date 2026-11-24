import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { computed, nextTick, ref, watch } from 'vue'
import type { Ref } from 'vue'
import type { DailyRepaymentDifference, DailyRepaymentReconciliation } from '../../types'

// 执行真实日报脚本；替换网络和生命周期，复现 KeepAlive 返回以及远端账本变更。
const { transformSync } = createRequire(path.resolve('package.json'))('esbuild') as typeof import('esbuild')
const source = fs.readFileSync('src/components/account/AccountReportPanel.vue', 'utf8')
  .match(/<script setup lang="ts">([\s\S]*?)<\/script>/)![1]
const code = transformSync(`${source}\nglobalThis.harness = { report, printing, exportingImage, reviewRepayment, outputDisabled, outputMenuItems, repaymentReviewCount, exportHtml, printReport, exportImage, sheetRef, mobileSheetRef, loading, loadError, canExportImage };`, {
  loader: 'ts', format: 'cjs',
}).code

async function main() {
  const reportDialogVisible = ref(true)
  const selectedDate = ref(new Date(2027, 1, 10))
  const activations: Array<() => void> = []
  const requests: string[] = []
  const stops: Array<() => void> = []
  const subscriptions: Array<{ topics: string[]; refresh: () => Promise<void>; canRefresh: () => boolean }> = []
  let ledgerRepayment = 0
  const openedAccounts: Array<[string, number | null]> = []
  const routes: Array<{ path: string; query: { focus: string } }> = []
  let missingReloads = 0
  let missingOpens = 0
  let imageSupported = true
  const outputs = { html: 0, image: 0, print: 0 }
  const emptyReconciliation = (): DailyRepaymentReconciliation => ({
    matchedAmount: 0, matchedCount: 0, pendingLedgerAmount: 0, pendingLedgerCount: 0,
    pendingAccountAmount: 0, pendingAccountCount: 0, mismatchAmount: 0, mismatchCount: 0,
    refundAmount: 0, depositOffsetAmount: 0, differences: [],
  })
  const context: Record<string, any> = {
    module: { exports: {} },
    document: { title: '测试日报', documentElement: { classList: { add: () => {}, remove: () => {} } } },
    require: (name: string) => {
      if (name === 'vue') return {
        computed, ref, nextTick,
        watch: (...args: Parameters<typeof watch>) => { const stop = watch(...args); stops.push(stop); return stop },
        onActivated: (callback: () => void) => activations.push(callback),
      }
      if (name === 'vue-router') return { useRouter: () => ({ push: async (route: typeof routes[number]) => { routes.push(route) } }) }
      if (name.endsWith('/useAccountWorkspace')) return { useAccountWorkspace: () => ({
        reportDialogVisible, selectedDate,
        openReportAccountEntry: async (date: string, id: number | null) => { reportDialogVisible.value = false; openedAccounts.push([date, id]); return true },
        loadMissingEntries: async () => { missingReloads += 1 }, openMissingPanel: () => { missingOpens += 1 },
      }) }
      if (name.endsWith('/useAppToast')) return { useAppToast: () => ({ success: () => {}, error: (message: string) => { throw new Error(message) } }) }
      if (name.endsWith('/useDataSyncRefresh')) return {
        useDataSyncRefresh: (topics: string[], refresh: () => Promise<void>, options: { canRefresh: () => boolean }) => {
          subscriptions.push({ topics, refresh, canRefresh: options.canRefresh })
        },
      }
      if (name.endsWith('/accountService')) return {
        getDailyReport: async (date: string) => { requests.push(date); return { date, repaymentToday: ledgerRepayment, repaymentReconciliation: emptyReconciliation() } },
      }
      if (name.endsWith('/dailyReportExport')) return {
        canExportDailyReportImage: () => imageSupported,
        downloadDailyReportHtml: () => { outputs.html += 1 },
        saveDailyReportImage: async () => { outputs.image += 1; return 'report.png' },
      }
      if (name.endsWith('/date')) return { dateToIso: () => '2027-02-10' }
      if (name.endsWith('/errors')) return { errMsg: (error: Error) => error.message }
      if (name.endsWith('/printPage')) return { printWithPageRule: () => { outputs.print += 1 } }
      throw new Error(`Unexpected import: ${name}`)
    },
  }
  vm.runInNewContext(code, context)
  const api = context.harness as {
    report: Ref<{ date: string; repaymentToday: number; repaymentReconciliation: DailyRepaymentReconciliation }>, printing: Ref<boolean>, exportingImage: Ref<boolean>,
    reviewRepayment: (target: 'account' | 'ledger', row: DailyRepaymentDifference) => Promise<void>,
    outputDisabled: Ref<boolean>, repaymentReviewCount: Ref<number>,
    outputMenuItems: Ref<Array<{ label: string; disabled: boolean; command: () => void }>>,
    exportHtml: () => void, printReport: () => Promise<void>, exportImage: () => Promise<void>,
    sheetRef: Ref<{ $el: object }>, mobileSheetRef: Ref<{ $el: object }>,
    loading: Ref<boolean>, loadError: Ref<string>, canExportImage: boolean,
  }
  const flush = () => new Promise<void>(resolve => setImmediate(resolve))
  try {
    await flush()
    assert.equal(requests.length, 1)
    assert.equal(api.report.value.repaymentToday, 0)
    activations.forEach(activate => activate())
    assert.equal(requests.length, 1, '首次激活不重复加载')

    ledgerRepayment = 123.45 // 在同一客户端地址账本记收款，不写每日流水、也没有回发同步事件。
    activations.forEach(activate => activate())
    await flush()
    assert.equal(requests.length, 2, '从账本返回日报必须重新请求，不能沿用缓存')
    assert.equal(api.report.value.repaymentToday, 123.45)

    const ledgerSubscription = subscriptions.find(item => item.topics.includes('debt-ledgers'))
    assert.ok(ledgerSubscription, '日报必须订阅账本变更')
    ledgerRepayment = 200
    assert.equal(ledgerSubscription.canRefresh(), true)
    await ledgerSubscription.refresh()
    assert.equal(api.report.value.repaymentToday, 200, '其他客户端账本记收款也要重新取数')

    reportDialogVisible.value = false
    await nextTick()
    assert.equal(ledgerSubscription.canRefresh(), false, '日报弹窗关闭时不触发后台取数')
    const before = requests.length
    activations.forEach(activate => activate())
    assert.equal(requests.length, before, '返回页面时不加载已关闭的日报弹窗')
    reportDialogVisible.value = true
    await flush()
    assert.equal(requests.length, before + 1, '重新打开日报弹窗时重新取数')
    api.printing.value = true
    assert.equal(ledgerSubscription.canRefresh(), false, '打印期间保留当前报表')
    api.printing.value = false
    api.exportingImage.value = true
    assert.equal(ledgerSubscription.canRefresh(), false, '导出期间保留当前报表')
    const accountRow = { accountId: 42, accountDate: '2027-02-09', ledgerId: 7 } as DailyRepaymentDifference
    await api.reviewRepayment('account', accountRow)
    assert.deepEqual(openedAccounts.at(-1), ['2027-02-09', 42], '核对入口定位原流水日期和记录')
    assert.equal(reportDialogVisible.value, false, '跳去每日流水核对时关闭日报弹窗')
    reportDialogVisible.value = true
    await flush()
    await api.reviewRepayment('ledger', accountRow)
    assert.equal(routes.at(-1)?.path, '/debt/ledger')
    assert.equal(routes.at(-1)?.query.focus, '7', '账本入口定位对应地址')
    await api.reviewRepayment('account', { ...accountRow, accountId: null, accountDate: '' })
    assert.deepEqual(openedAccounts.at(-1), ['2027-02-10', null])
    assert.equal(missingReloads, 1)
    assert.equal(missingOpens, 1, '缺流水时打开现有缺失提醒，核对入口不自动补写')
    reportDialogVisible.value = true
    await flush()

    api.exportingImage.value = false
    api.sheetRef.value = { $el: {} }
    api.mobileSheetRef.value = { $el: {} }
    for (const status of ['PENDING_LEDGER', 'PENDING_ACCOUNT', 'MISMATCH'] as const) {
      const summary = emptyReconciliation()
      summary.differences = [{ ...accountRow, status, ignored: true } as DailyRepaymentDifference]
      api.report.value.repaymentReconciliation = summary
      assert.equal(api.repaymentReviewCount.value, 1)
      assert.equal(api.outputDisabled.value, true, `${status} 未解决时禁用输出，忽略提醒也不能解除限制`)
      assert.ok(api.outputMenuItems.value.every(item => item.disabled))
      api.exportHtml()
      await api.printReport()
      await api.exportImage()
      api.outputMenuItems.value.forEach(item => item.command())
      await flush()
      assert.deepEqual(outputs, { html: 0, image: 0, print: 0 }, '所有入口均拦截，菜单即使已打开也不能绕过限制')
    }
    api.report.value.repaymentReconciliation = { ...emptyReconciliation(), pendingAccountCount: 1 }
    assert.equal(api.outputDisabled.value, true, '汇总仍有待核对记录时保持禁用')
    api.report.value.repaymentReconciliation = emptyReconciliation()
    assert.equal(api.outputDisabled.value, false, '核对完成后恢复输出')
    assert.deepEqual(Array.from(api.outputMenuItems.value, item => item.label), ['导出 HTML', '打印'])
    assert.ok(api.outputMenuItems.value.every(item => !item.disabled))
    api.exportHtml()
    await api.printReport()
    await api.exportImage()
    assert.deepEqual(outputs, { html: 1, image: 1, print: 1 })

    api.loading.value = true
    assert.equal(api.outputDisabled.value, true, '更新期间不允许导出旧数据')
    api.loading.value = false
    api.loadError.value = '加载失败'
    assert.equal(api.outputDisabled.value, true, '请求失败时不允许导出旧数据')
    api.loadError.value = ''
    api.report.value.date = '2027-02-09'
    assert.equal(api.outputDisabled.value, true, '旧日期报表不能输出')

    imageSupported = false
    const browserContext: Record<string, any> = { ...context, module: { exports: {} } }
    vm.runInNewContext(code, browserContext)
    await flush()
    const browserApi = browserContext.harness as typeof api
    browserApi.sheetRef.value = { $el: {} }
    assert.equal(browserApi.canExportImage, false)
    assert.equal(browserApi.outputDisabled.value, false, '浏览器不支持图片导出时仍保留 HTML 和打印菜单')
    await browserApi.exportImage()
    browserApi.exportHtml()
    assert.deepEqual(outputs, { html: 2, image: 1, print: 1 })
    console.log('日报刷新、核对入口与打印导出限制测试通过')
  } finally {
    stops.forEach(stop => stop())
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
