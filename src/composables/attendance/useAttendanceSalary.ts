/**
 * 考勤页的工资计算：访问密码、每人工资草稿、统一保存、工资汇总导出。
 * 员工列表和考勤统计由页面传进来；员工增删时草稿自动跟着补齐 / 删除。
 */
import { computed, nextTick, reactive, ref, watch, type Ref } from 'vue'
import { useToast } from 'primevue/usetoast'
import {
  accessAttendanceSalaryConfigs,
  getAttendanceSalaryAccessStatus,
  saveAttendanceSalaryConfig,
  setAttendanceSalaryPassword,
} from '../../services/attendanceService'
import { isSystemAdmin } from '../../services/authSession'
import { useConfirmDialog } from '../useConfirmDialog'
import { errMsg } from '../../utils/errors'
import { printWithPageRule } from '../../utils/printPage'
import {
  downloadBlob,
  renderSalarySummaryImage,
  renderSalarySummaryMobileImage,
  roundMoney,
  type AttendanceCounts,
  type SalaryExportRow,
} from '../../components/attendance/attendanceExport'
import type { AttendanceEmployee } from '../../types'

export type SalaryImageLayout = 'desktop' | 'mobile'

export type SalaryDraft = {
  monthlySalary: number | null
  entitledRestDays: number | null
}

export function useAttendanceSalary({ employees, month, summary }: {
  employees: Ref<AttendanceEmployee[]>
  month: Ref<string>
  summary: Ref<AttendanceCounts>
}) {
  const toast = useToast()
  const { askConfirm } = useConfirmDialog()
  const salaryPasswordSet = ref(false)
  const salaryUnlocked = ref(false)
  const salaryAccessDialogVisible = ref(false)
  const salaryPasswordInput = ref('')
  const salaryPasswordConfirm = ref('')
  const salaryAccessError = ref('')
  const salaryAccessBusy = ref(false)
  const salaryStatusLoading = ref(false)
  const salarySessionPassword = ref('')
  const salarySaving = ref(false)
  const salaryDrafts = reactive<Record<number, SalaryDraft>>({})
  /** 最近一次从后端读到 / 保存成功的值，用于判断哪些卡片有未保存修改 */
  const salaryBaseline = reactive<Record<number, SalaryDraft>>({})
  const salaryExportDialogVisible = ref(false)
  /** 正在导出哪种图片，空串表示没在导出 */
  const salaryExportingImage = ref<'' | SalaryImageLayout>('')
  const salaryExportGeneratedAt = ref('')

  const salaryRows = computed(() => employees.value.map(employee => {
    const draft = salaryDrafts[employee.id] ?? { monthlySalary: null, entitledRestDays: null }
    const monthlySalary = Number(draft.monthlySalary || 0)
    const entitledRestDays = Number(draft.entitledRestDays || 0)
    const attendance = summary.value[employee.id] ?? { full: 0, half: 0, rest: 0 }
    const actualRestDays = attendance.rest + attendance.half * 0.5
    const dailySalary = Math.round(monthlySalary / 30)
    const restDayBalance = entitledRestDays - actualRestDays
    const adjustment = roundMoney(dailySalary * restDayBalance)
    const payableSalary = roundMoney(monthlySalary + adjustment)
    return {
      employee,
      draft,
      monthlySalary,
      entitledRestDays,
      actualRestDays,
      dailySalary,
      restDayBalance,
      adjustment,
      payableSalary,
    }
  }))

  function draftValue(value: number | null | undefined) {
    return Number(value || 0)
  }

  function isDraftDirty(employeeId: number) {
    const draft = salaryDrafts[employeeId]
    const baseline = salaryBaseline[employeeId]
    if (!draft || !baseline) return false
    return draftValue(draft.monthlySalary) !== draftValue(baseline.monthlySalary)
      || draftValue(draft.entitledRestDays) !== draftValue(baseline.entitledRestDays)
  }

  /** 有未保存修改的员工，统一保存按钮据此启用 */
  const dirtyRows = computed(() => salaryRows.value.filter(row => isDraftDirty(row.employee.id)))

  const salaryTotals = computed(() => salaryRows.value.reduce((result, row) => {
    if (row.monthlySalary > 0) result.configured += 1
    result.monthlySalary += row.monthlySalary
    result.payable += row.payableSalary
    if (row.adjustment > 0) result.supplement += row.adjustment
    else result.deduction += Math.abs(row.adjustment)
    return result
  }, { configured: 0, monthlySalary: 0, payable: 0, supplement: 0, deduction: 0 }))

  const salaryExportRows = computed<SalaryExportRow[]>(() => salaryRows.value.map(row => ({
    employeeId: row.employee.id,
    name: row.employee.name,
    monthlySalary: row.monthlySalary,
    fullDays: summary.value[row.employee.id]?.full ?? 0,
    halfDays: summary.value[row.employee.id]?.half ?? 0,
    restDays: summary.value[row.employee.id]?.rest ?? 0,
    entitledRestDays: row.entitledRestDays,
    actualRestDays: row.actualRestDays,
    dailySalary: row.dailySalary,
    restDayBalance: row.restDayBalance,
    adjustment: row.adjustment,
    payableSalary: row.payableSalary,
  })))

  async function confirmLockSalary() {
    if (dirtyRows.value.length > 0 && !(await askConfirm({
      header: '锁定工资',
      message: `有 ${dirtyRows.value.length} 名员工的工资修改尚未保存，锁定后将丢失这些改动，确认继续？`,
      acceptLabel: '放弃修改并锁定',
      danger: true,
    }))) return
    lockSalaryAccess()
  }

  async function loadSalaryAccessStatus() {
    salaryStatusLoading.value = true
    try {
      const status = await getAttendanceSalaryAccessStatus()
      salaryPasswordSet.value = status.passwordSet
    } catch (error) {
      toast.add({ severity: 'error', summary: '工资访问状态加载失败', detail: errMsg(error), life: 3500 })
    } finally {
      salaryStatusLoading.value = false
    }
  }

  function openSalaryAccessDialog() {
    salaryPasswordInput.value = ''
    salaryPasswordConfirm.value = ''
    salaryAccessError.value = ''
    salaryAccessDialogVisible.value = true
  }

  function resetSalaryDrafts(configs: Array<{
    employeeId: number
    monthlySalary: number
    entitledRestDays: number
  }>) {
    for (const key of Object.keys(salaryDrafts)) delete salaryDrafts[Number(key)]
    for (const key of Object.keys(salaryBaseline)) delete salaryBaseline[Number(key)]
    const configByEmployee = new Map(configs.map(config => [config.employeeId, config]))
    for (const employee of employees.value) {
      const config = configByEmployee.get(employee.id)
      const values = {
        monthlySalary: config?.monthlySalary ?? null,
        entitledRestDays: config?.entitledRestDays ?? null,
      }
      salaryDrafts[employee.id] = { ...values }
      salaryBaseline[employee.id] = { ...values }
    }
  }

  /** 放弃所有未保存的修改，回到最近一次已保存的值 */
  function discardSalaryChanges() {
    for (const [key, baseline] of Object.entries(salaryBaseline)) {
      salaryDrafts[Number(key)] = { ...baseline }
    }
  }

  async function unlockSalaryWithPassword(password: string) {
    const configs = await accessAttendanceSalaryConfigs(month.value, password)
    salarySessionPassword.value = password
    salaryUnlocked.value = true
    resetSalaryDrafts(configs)
  }

  async function submitSalaryAccess() {
    salaryAccessError.value = ''
    const password = salaryPasswordInput.value
    if (password.length < 6) {
      salaryAccessError.value = '密码至少需要 6 位'
      return
    }
    if (!salaryPasswordSet.value && password !== salaryPasswordConfirm.value) {
      salaryAccessError.value = '两次输入的密码不一致'
      return
    }

    if (!salaryPasswordSet.value && !isSystemAdmin()) {
      salaryAccessError.value = '还没有设置系统安全码，请让系统管理员在「系统设置 › 系统安全码管理」里设置'
      return
    }

    salaryAccessBusy.value = true
    try {
      if (!salaryPasswordSet.value) {
        await setAttendanceSalaryPassword(password)
        salaryPasswordSet.value = true
      }
      await unlockSalaryWithPassword(password)
      salaryAccessDialogVisible.value = false
      salaryPasswordInput.value = ''
      salaryPasswordConfirm.value = ''
      toast.add({ severity: 'success', summary: '工资计算已解锁', detail: month.value, life: 1800 })
    } catch (error) {
      salaryAccessError.value = errMsg(error)
    } finally {
      salaryAccessBusy.value = false
    }
  }

  async function loadSalaryConfigs() {
    if (!salarySessionPassword.value) return
    try {
      const configs = await accessAttendanceSalaryConfigs(month.value, salarySessionPassword.value)
      resetSalaryDrafts(configs)
    } catch (error) {
      lockSalaryAccess()
      toast.add({ severity: 'error', summary: '工资配置加载失败', detail: errMsg(error), life: 3500 })
    }
  }

  function lockSalaryAccess() {
    salaryUnlocked.value = false
    salaryExportDialogVisible.value = false
    salarySessionPassword.value = ''
    for (const key of Object.keys(salaryDrafts)) delete salaryDrafts[Number(key)]
    for (const key of Object.keys(salaryBaseline)) delete salaryBaseline[Number(key)]
  }

  /** 统一保存：一次性提交所有有改动的员工工资配置 */
  async function saveAllSalaries() {
    if (salarySaving.value || !salarySessionPassword.value) return
    const pending = dirtyRows.value
    if (pending.length === 0) return

    for (const row of pending) {
      if (row.monthlySalary < 0) {
        toast.add({ severity: 'warn', summary: '月工资不能小于 0', detail: row.employee.name, life: 2400 })
        return
      }
      if (row.entitledRestDays < 0 || row.entitledRestDays > 31) {
        toast.add({ severity: 'warn', summary: '应休天数必须在 0 到 31 天之间', detail: row.employee.name, life: 2600 })
        return
      }
    }

    salarySaving.value = true
    const failed: string[] = []
    let succeeded = 0
    try {
      for (const row of pending) {
        try {
          const saved = await saveAttendanceSalaryConfig({
            employeeId: row.employee.id,
            month: month.value,
            monthlySalary: row.monthlySalary,
            entitledRestDays: row.entitledRestDays,
          }, salarySessionPassword.value)
          const values = {
            monthlySalary: saved.monthlySalary,
            entitledRestDays: saved.entitledRestDays,
          }
          salaryDrafts[row.employee.id] = { ...values }
          salaryBaseline[row.employee.id] = { ...values }
          succeeded += 1
        } catch (error) {
          failed.push(`${row.employee.name}：${errMsg(error)}`)
        }
      }
    } finally {
      salarySaving.value = false
    }

    if (failed.length === 0) {
      toast.add({ severity: 'success', summary: '工资配置已保存', detail: `${succeeded} 名员工 · ${month.value}`, life: 2000 })
    } else if (succeeded > 0) {
      toast.add({ severity: 'warn', summary: `已保存 ${succeeded} 人，${failed.length} 人失败`, detail: failed.join('；'), life: 4500 })
    } else {
      toast.add({ severity: 'error', summary: '工资配置保存失败', detail: failed.join('；'), life: 4500 })
    }
  }

  function formatSalaryExportGeneratedAt() {
    return new Date().toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })
  }

  function openSalarySummaryExport() {
    if (!salaryUnlocked.value) {
      toast.add({ severity: 'warn', summary: '请先解锁工资数据', life: 2200 })
      return
    }
    if (!salaryExportRows.value.length) {
      toast.add({ severity: 'warn', summary: '暂无员工工资可汇总', life: 2200 })
      return
    }
    salaryExportGeneratedAt.value = formatSalaryExportGeneratedAt()
    salaryExportDialogVisible.value = true
  }

  async function printSalarySummaryPdf() {
    if (!salaryUnlocked.value || !salaryExportRows.value.length) return
    salaryExportGeneratedAt.value = formatSalaryExportGeneratedAt()
    await nextTick()
    const previousTitle = document.title
    const cleanup = () => {
      document.body.classList.remove('salary-summary-printing')
      document.title = previousTitle
    }
    document.body.classList.add('salary-summary-printing')
    document.title = `工资汇总-${month.value}`
    window.addEventListener('afterprint', cleanup, { once: true })
    printWithPageRule('size: A4 landscape; margin: 9mm;')
    window.setTimeout(cleanup, 1200)
  }

  /** desktop：电脑横版宽图；mobile：手机竖版长图 */
  async function exportSalarySummaryImage(layout: SalaryImageLayout = 'desktop') {
    if (!salaryUnlocked.value || !salaryExportRows.value.length || salaryExportingImage.value) return
    salaryExportingImage.value = layout
    salaryExportGeneratedAt.value = formatSalaryExportGeneratedAt()
    try {
      await document.fonts?.ready
      const render = layout === 'mobile' ? renderSalarySummaryMobileImage : renderSalarySummaryImage
      const blob = await render({
        month: month.value,
        rows: salaryExportRows.value,
        totals: salaryTotals.value,
        generatedAt: salaryExportGeneratedAt.value,
      })
      downloadBlob(blob, `工资汇总-${month.value}${layout === 'mobile' ? '-手机版' : ''}.png`)
      toast.add({
        severity: 'success',
        summary: layout === 'mobile' ? '工资汇总手机长图已生成' : '工资汇总图片已生成',
        detail: `${salaryExportRows.value.length} 名员工`,
        life: 2200,
      })
    } catch (error) {
      toast.add({ severity: 'error', summary: '工资汇总图片生成失败', detail: errMsg(error), life: 3500 })
    } finally {
      salaryExportingImage.value = ''
    }
  }

  /** 新增的员工在已解锁时补一条空草稿（卡片上的输入框要绑定它），删掉的员工清掉草稿 */
  watch(() => employees.value.map(employee => employee.id), ids => {
    const alive = new Set(ids)
    for (const key of Object.keys(salaryDrafts)) {
      if (!alive.has(Number(key))) {
        delete salaryDrafts[Number(key)]
        delete salaryBaseline[Number(key)]
      }
    }
    if (!salaryUnlocked.value) return
    for (const id of ids) {
      if (salaryDrafts[id]) continue
      salaryDrafts[id] = { monthlySalary: null, entitledRestDays: null }
      salaryBaseline[id] = { monthlySalary: null, entitledRestDays: null }
    }
  })

  /** 切换月份前问一句：有未保存的工资修改时，确认放弃才返回 true */
  async function confirmDiscardForMonthChange() {
    if (dirtyRows.value.length === 0) return true
    return askConfirm({
      header: '切换月份',
      message: `有 ${dirtyRows.value.length} 名员工的工资修改尚未保存，切换月份将丢失这些改动，确认继续？`,
      acceptLabel: '放弃修改并切换',
      danger: true,
    })
  }

  /** 月份切换后重新拉取该月的工资配置（未解锁时什么都不做） */
  async function reloadForMonth() {
    if (salaryUnlocked.value) await loadSalaryConfigs()
  }

  return {
    salaryPasswordSet, salaryUnlocked, salaryAccessDialogVisible, salaryPasswordInput, salaryPasswordConfirm,
    salaryAccessError, salaryAccessBusy, salaryStatusLoading, salarySaving, salaryDrafts,
    salaryExportDialogVisible, salaryExportingImage, salaryExportGeneratedAt,
    salaryRows, dirtyRows, salaryTotals, salaryExportRows, isDraftDirty,
    loadSalaryAccessStatus, openSalaryAccessDialog, submitSalaryAccess, discardSalaryChanges, saveAllSalaries,
    confirmLockSalary, openSalarySummaryExport, printSalarySummaryPdf, exportSalarySummaryImage,
    confirmDiscardForMonthChange, reloadForMonth,
  }
}
