<script setup lang="ts">
/**
 * 员工考勤：员工名单、按月的考勤格子（点一下在 全勤 → 半天 → 休息 间切换）、考勤表导出。
 * 工资计算是独立的一块，见 components/attendance/AttendanceSalaryPanel.vue。
 */
import { computed, onBeforeUnmount, onDeactivated, onMounted, reactive, ref } from 'vue'
import { useToast } from 'primevue/usetoast'
import Button from 'primevue/button'
import DatePicker from 'primevue/datepicker'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Popover from 'primevue/popover'
import AttendanceSalaryPanel from '../components/attendance/AttendanceSalaryPanel.vue'
import {
  buildAttendanceSheetHtml,
  downloadAttendanceSheet,
  type AttendanceCounts,
} from '../components/attendance/attendanceExport'
import {
  createAttendanceEmployee,
  deleteAttendanceEmployee,
  getAttendanceEmployees,
  getAttendanceRecords,
  saveAttendanceRecord,
  updateAttendanceEmployee,
} from '../services/attendanceService'
import { useConfirmDialog } from '../composables/useConfirmDialog'
import { todayIso } from '../utils/date'
import { errMsg } from '../utils/errors'
import type { AttendanceEmployee, AttendanceRecord, AttendanceStatus } from '../types'

const toast = useToast()
const { askConfirm } = useConfirmDialog()
const loading = ref(false)
const savingCell = ref('')
const employees = ref<AttendanceEmployee[]>([])
const records = ref<AttendanceRecord[]>([])
const month = ref(currentMonth())
/** 已成功加载数据的月份，用于在放弃切换时把选择器回滚 */
const loadedMonth = ref(month.value)
const employeeDialogVisible = ref(false)
const exportDialogVisible = ref(false)
const editingEmployee = ref<AttendanceEmployee | null>(null)
const employeeForm = reactive({ name: '' })
const salaryPanel = ref<InstanceType<typeof AttendanceSalaryPanel> | null>(null)
const monthPopover = ref<InstanceType<typeof Popover> | null>(null)

const monthDisplay = computed(() => {
  const [year, monthIndex] = month.value.split('-').map(Number)
  return `${year} 年 ${monthIndex} 月`
})

const selectedMonthDate = computed(() => {
  const [year, monthIndex] = month.value.split('-').map(Number)
  return new Date(year, monthIndex - 1, 1)
})

const statusOrder: AttendanceStatus[] = ['FULL', 'HALF', 'REST']
const statusMeta: Record<AttendanceStatus, { label: string; className: string }> = {
  FULL: { label: '全勤', className: 'full' },
  HALF: { label: '半天', className: 'half' },
  REST: { label: '休息', className: 'rest' },
}

const WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六']

const days = computed(() => {
  const today = todayIso()
  const [year, monthIndex] = month.value.split('-').map(Number)
  const count = new Date(year, monthIndex, 0).getDate()
  return Array.from({ length: count }, (_, index) => {
    const day = index + 1
    const date = `${month.value}-${String(day).padStart(2, '0')}`
    const weekday = new Date(`${date}T00:00:00`).getDay()
    return {
      day,
      date,
      weekLabel: WEEKDAY_LABELS[weekday],
      weekend: weekday === 0 || weekday === 6,
      isToday: date === today,
    }
  })
})

const isCurrentMonth = computed(() => month.value === currentMonth())

const recordsByKey = computed(() => {
  const map = new Map<string, AttendanceStatus>()
  for (const row of records.value) map.set(recordKey(row.employeeId, row.date), row.status)
  return map
})

const summary = computed<AttendanceCounts>(() => {
  const today = todayIso()
  const result: Record<number, { full: number; half: number; rest: number }> = {}
  for (const employee of employees.value) {
    const counts = { full: 0, half: 0, rest: 0 }
    for (const day of days.value) {
      if (day.date > today) continue
      const status = getCellStatus(employee.id, day.date)
      if (status === 'FULL') counts.full += 1
      else if (status === 'HALF') counts.half += 1
      else counts.rest += 1
    }
    result[employee.id] = counts
  }
  return result
})

async function loadAll() {
  loading.value = true
  try {
    const [employeeRows, recordRows] = await Promise.all([
      getAttendanceEmployees(),
      getAttendanceRecords(month.value),
    ])
    employees.value = employeeRows
    records.value = recordRows
  } catch (error) {
    toast.add({ severity: 'error', summary: '考勤加载失败', detail: errMsg(error), life: 3500 })
  } finally {
    loading.value = false
  }
}

async function loadRecords() {
  loading.value = true
  try {
    records.value = await getAttendanceRecords(month.value)
  } catch (error) {
    toast.add({ severity: 'error', summary: '考勤记录加载失败', detail: errMsg(error), life: 3500 })
  } finally {
    loading.value = false
  }
}


async function handleMonthChange() {
  // 切换月份会重新拉取该月的工资配置，未保存的工资改动会丢失
  if (salaryPanel.value && !(await salaryPanel.value.confirmDiscardForMonthChange())) {
    month.value = loadedMonth.value
    return
  }
  await loadRecords()
  await salaryPanel.value?.reloadForMonth()
  loadedMonth.value = month.value
}

async function stepMonth(delta: number) {
  monthPopover.value?.hide()
  const [year, monthIndex] = month.value.split('-').map(Number)
  const next = new Date(year, monthIndex - 1 + delta, 1)
  month.value = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`
  await handleMonthChange()
}

async function jumpCurrentMonth() {
  monthPopover.value?.hide()
  const cur = currentMonth()
  if (month.value === cur) return
  month.value = cur
  await handleMonthChange()
}

function toggleMonthPopover(event: MouseEvent) {
  monthPopover.value?.toggle(event)
}

async function onPickMonth(value: Date | Date[] | (Date | null)[] | null | undefined) {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) return
  const next = `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}`
  monthPopover.value?.hide()
  if (next === month.value) return
  month.value = next
  await handleMonthChange()
}

function nextStatusLabel(employeeId: number, date: string) {
  const current = getCellStatus(employeeId, date)
  const next = statusOrder[(statusOrder.indexOf(current) + 1) % statusOrder.length]
  return statusMeta[next].label
}

function openCreateEmployee() {
  editingEmployee.value = null
  employeeForm.name = ''
  employeeDialogVisible.value = true
}

function openEditEmployee(employee: AttendanceEmployee) {
  editingEmployee.value = employee
  employeeForm.name = employee.name
  employeeDialogVisible.value = true
}

async function saveEmployee() {
  const payload = { name: employeeForm.name.trim() }
  if (!payload.name) {
    toast.add({ severity: 'warn', summary: '请输入姓名', life: 1800 })
    return
  }
  try {
    const saved = editingEmployee.value
      ? await updateAttendanceEmployee(editingEmployee.value.id, payload)
      : await createAttendanceEmployee(payload)
    const index = employees.value.findIndex(row => row.id === saved.id)
    if (index >= 0) employees.value.splice(index, 1, saved)
    else employees.value.push(saved)
    employeeDialogVisible.value = false
    toast.add({ severity: 'success', summary: editingEmployee.value ? '员工已更新' : '员工已新增', detail: saved.name, life: 2200 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '员工保存失败', detail: errMsg(error), life: 3500 })
  }
}

async function removeEmployee(employee: AttendanceEmployee) {
  if (!(await askConfirm({
    header: '删除员工',
    message: `确认删除员工「${employee.name}」？`,
    acceptLabel: '删除',
    danger: true,
  }))) return
  try {
    await deleteAttendanceEmployee(employee.id)
    employees.value = employees.value.filter(row => row.id !== employee.id)
    records.value = records.value.filter(row => row.employeeId !== employee.id)
    toast.add({ severity: 'info', summary: '员工已删除', detail: employee.name, life: 2200 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '员工删除失败', detail: errMsg(error), life: 3500 })
  }
}

function getCellStatus(employeeId: number, date: string): AttendanceStatus {
  return recordsByKey.value.get(recordKey(employeeId, date)) ?? 'FULL'
}

function isFutureDate(date: string) {
  return date > todayIso()
}

async function toggleCell(employee: AttendanceEmployee, date: string) {
  if (isFutureDate(date)) return
  const key = recordKey(employee.id, date)
  const current = getCellStatus(employee.id, date)
  const next = statusOrder[(statusOrder.indexOf(current) + 1) % statusOrder.length]
  savingCell.value = key
  try {
    const saved = await saveAttendanceRecord({ employeeId: employee.id, date, status: next })
    const index = records.value.findIndex(row => row.employeeId === employee.id && row.date === date)
    if (index >= 0) records.value.splice(index, 1, saved)
    else records.value.push(saved)
  } catch (error) {
    toast.add({ severity: 'error', summary: '考勤保存失败', detail: errMsg(error), life: 3500 })
  } finally {
    savingCell.value = ''
  }
}

function exportExcel() {
  exportDialogVisible.value = true
}

function doExport(format: 'xls' | 'html') {
  exportDialogVisible.value = false
  const html = buildAttendanceSheetHtml({
    days: days.value,
    employees: employees.value,
    summary: summary.value,
    statusOf: getCellStatus,
  })
  downloadAttendanceSheet(format, month.value, html)
}

function recordKey(employeeId: number, date: string) {
  return `${employeeId}:${date}`
}

function currentMonth() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
}

onMounted(() => {
  void loadAll()
})

onDeactivated(() => {
  monthPopover.value?.hide()
})

onBeforeUnmount(() => {
  monthPopover.value?.hide()
})
</script>

<template>
  <main class="fui-attendance-workspace" aria-label="员工考勤管理工作台">
    <!-- ── 1. 顶部操作栏（月份一体切换 + 导出 / 新增员工） ── -->
    <header class="page-bar">
      <div class="page-bar-left">
        <div class="month-switcher" role="group" aria-label="切换考勤月份">
          <button
            type="button"
            class="month-step-btn"
            title="上个月"
            aria-label="上个月"
            @click="stepMonth(-1)"
          >
            <FluentIcon name="chevron-left" :size="13" />
          </button>
          <button
            type="button"
            class="month-trigger"
            title="点击选择考勤月份"
            aria-label="选择考勤月份"
            aria-haspopup="dialog"
            @click="toggleMonthPopover"
          >
            <span class="month-trigger-text tnum">{{ monthDisplay }}</span>
            <FluentIcon name="calendar" :size="13" class="month-trigger-ic" />
          </button>
          <Popover ref="monthPopover" :pt="{ content: { style: 'padding: 0' } }">
            <DatePicker
              :model-value="selectedMonthDate"
              view="month"
              inline
              :pt="{ panel: { style: 'border: 0; background: transparent' } }"
              @update:model-value="onPickMonth"
            />
          </Popover>
          <button
            type="button"
            class="month-step-btn"
            title="下个月"
            aria-label="下个月"
            @click="stepMonth(1)"
          >
            <FluentIcon name="chevron-right" :size="13" />
          </button>
        </div>

        <button
          v-if="!isCurrentMonth"
          type="button"
          class="month-today-btn"
          @click="jumpCurrentMonth"
        >
          回到本月
        </button>
      </div>

      <div class="fui-header-actions">
        <Button size="small" severity="secondary" outlined @click="exportExcel">
          <FluentIcon name="arrow-download" :size="14" />
          <span>导出考勤</span>
        </Button>
        <Button size="small" @click="openCreateEmployee">
          <FluentIcon name="person-add" :size="14" />
          <span>新增员工</span>
        </Button>
      </div>
    </header>

    <!-- ── 2. 考勤表主卡片（同形图例内嵌于卡片头） ── -->
    <section class="fui-attendance-sheet-card" :class="{ loading }" aria-label="员工考勤表">
      <header class="sheet-card-head">
        <div class="legend-items" aria-label="考勤状态图例">
          <span class="legend-item">
            <span class="legend-swatch is-status full" aria-hidden="true">
              <svg viewBox="0 0 16 16" class="glyph-svg"><path d="M3.6 8.3 L6.7 11.4 L12.6 4.9" /></svg>
            </span>
            <span>全勤</span>
          </span>
          <span class="legend-item">
            <span class="legend-swatch is-status half" aria-hidden="true">
              <svg viewBox="0 0 16 16" class="glyph-svg is-half">
                <circle cx="8" cy="8" r="4.6" />
                <path d="M8 3.4 A4.6 4.6 0 0 0 8 12.6 Z" class="glyph-fill" />
              </svg>
            </span>
            <span>半天</span>
          </span>
          <span class="legend-item">
            <span class="legend-swatch is-status rest" aria-hidden="true">
              <svg viewBox="0 0 16 16" class="glyph-svg"><line x1="4.4" y1="8" x2="11.6" y2="8" /></svg>
            </span>
            <span>休息</span>
          </span>
          <span class="legend-sep" aria-hidden="true"></span>
          <span class="legend-item">
            <span class="legend-swatch is-marker payday" aria-hidden="true">
              <svg viewBox="0 0 16 16" class="glyph-svg is-thin">
                <path d="M4.6 3.5 L8 7.8 L11.4 3.5 M8 7.8 V12.8 M5.1 9.2 H10.9 M5.1 11.2 H10.9" />
              </svg>
            </span>
            <span>发薪日</span>
          </span>
          <span class="legend-item">
            <span class="legend-swatch is-marker today" aria-hidden="true">
              <svg viewBox="0 0 16 16" class="glyph-svg">
                <circle cx="8" cy="8" r="2.6" class="glyph-fill" />
              </svg>
            </span>
            <span>今天</span>
          </span>
        </div>

        <span class="legend-count tnum">
          <strong>{{ employees.length }}</strong> 名员工 · {{ days.length }} 天
        </span>
      </header>

      <div class="fui-sheet-scroll-wrap">
        <table class="fui-attendance-table">
          <thead>
            <tr>
              <th class="employee-col">姓名</th>
              <th
                v-for="day in days"
                :key="day.date"
                class="day-head"
                :class="{
                  weekend: day.weekend,
                  payday: day.day === 15,
                  today: day.isToday,
                }"
                :title="day.day === 15 && day.isToday ? '今天 · 每月 15 日发薪日' : day.day === 15 ? '每月 15 日发薪日' : day.isToday ? '今天' : undefined"
              >
                <span class="day-week">{{ day.weekLabel }}</span>
                <span class="day-num tnum">{{ day.day }}</span>
              </th>
              <th class="sum-col is-first-sum">全勤</th>
              <th class="sum-col">半天</th>
              <th class="sum-col">休息</th>
              <th class="action-col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="employees.length === 0">
              <td class="empty-cell" :colspan="days.length + 5">
                <div class="empty-wrap">
                  <FluentIcon name="person-add" :size="28" class="empty-icon" />
                  <strong>暂无员工</strong>
                  <Button size="small" @click="openCreateEmployee">
                    <FluentIcon name="person-add" :size="14" />
                    <span>新增员工</span>
                  </Button>
                </div>
              </td>
            </tr>
            <tr v-for="employee in employees" :key="employee.id" class="attendance-row">
              <th class="employee-col">
                <button
                  type="button"
                  class="employee-name-btn"
                  title="点击编辑员工"
                  @click="openEditEmployee(employee)"
                >
                  <strong class="employee-name">{{ employee.name }}</strong>
                </button>
              </th>
              <td
                v-for="day in days"
                :key="`${employee.id}-${day.date}`"
                class="day-cell"
                :class="{
                  weekend: day.weekend,
                  payday: day.day === 15,
                  today: day.isToday,
                }"
              >
                <button
                  type="button"
                  class="status-cell"
                  :class="[
                    isFutureDate(day.date) ? 'future' : statusMeta[getCellStatus(employee.id, day.date)].className,
                    { saving: savingCell === recordKey(employee.id, day.date) },
                  ]"
                  :title="isFutureDate(day.date)
                    ? `${employee.name} ${day.date}（未到日期）`
                    : `${employee.name} ${day.date} · ${statusMeta[getCellStatus(employee.id, day.date)].label}（点击切换为${nextStatusLabel(employee.id, day.date)}）`"
                  :aria-label="isFutureDate(day.date)
                    ? `${employee.name} ${day.date} 未到日期`
                    : `${employee.name} ${day.date} ${statusMeta[getCellStatus(employee.id, day.date)].label}`"
                  :disabled="isFutureDate(day.date)"
                  @click="toggleCell(employee, day.date)"
                >
                  <svg
                    v-if="!isFutureDate(day.date) && getCellStatus(employee.id, day.date) === 'FULL'"
                    viewBox="0 0 16 16"
                    class="glyph-svg cell-glyph"
                    aria-hidden="true"
                  >
                    <path d="M3.6 8.3 L6.7 11.4 L12.6 4.9" />
                  </svg>
                  <svg
                    v-else-if="!isFutureDate(day.date) && getCellStatus(employee.id, day.date) === 'HALF'"
                    viewBox="0 0 16 16"
                    class="glyph-svg cell-glyph is-half"
                    aria-hidden="true"
                  >
                    <circle cx="8" cy="8" r="4.6" />
                    <path d="M8 3.4 A4.6 4.6 0 0 0 8 12.6 Z" class="glyph-fill" />
                  </svg>
                  <svg
                    v-else-if="!isFutureDate(day.date) && getCellStatus(employee.id, day.date) === 'REST'"
                    viewBox="0 0 16 16"
                    class="glyph-svg cell-glyph"
                    aria-hidden="true"
                  >
                    <line x1="4.4" y1="8" x2="11.6" y2="8" />
                  </svg>
                  <span v-else class="future-dot" aria-hidden="true"></span>
                </button>
              </td>
              <td class="sum-col is-first-sum tnum sum-full" :class="{ 'is-zero': !(summary[employee.id]?.full) }">{{ summary[employee.id]?.full ?? 0 }}</td>
              <td class="sum-col tnum sum-half" :class="{ 'is-zero': !(summary[employee.id]?.half) }">{{ summary[employee.id]?.half ?? 0 }}</td>
              <td class="sum-col tnum sum-rest" :class="{ 'is-zero': !(summary[employee.id]?.rest) }">{{ summary[employee.id]?.rest ?? 0 }}</td>
              <td class="action-col">
                <div class="row-actions">
                  <button
                    v-tooltip.top="'编辑员工'"
                    type="button"
                    class="row-action-btn"
                    aria-label="编辑员工"
                    @click="openEditEmployee(employee)"
                  >
                    <FluentIcon name="edit" :size="14" />
                  </button>
                  <button
                    v-tooltip.top="'删除员工'"
                    type="button"
                    class="row-action-btn danger"
                    aria-label="删除员工"
                    @click="removeEmployee(employee)"
                  >
                    <FluentIcon name="delete" :size="14" />
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- ── 3. 工资计算（含访问密码、工资汇总两个弹窗） ── -->
    <AttendanceSalaryPanel
      ref="salaryPanel"
      :employees="employees"
      :month="month"
      :summary="summary"
      :loading="loading"
    />

    <!-- ── 4. 弹窗 ── -->
    <Dialog
      v-model:visible="employeeDialogVisible"
      modal
      :draggable="false"
      :style="{ width: '400px', maxWidth: 'calc(100vw - 28px)' }"
      class="fui-attendance-dialog"
    >
      <template #header>
        <div class="fui-dialog-title-row">
          <FluentIcon :name="editingEmployee ? 'edit' : 'person-add'" :size="16" class="fui-dialog-icon" />
          <span>{{ editingEmployee ? '编辑员工' : '新增员工' }}</span>
        </div>
      </template>
      <div class="fui-dialog-form">
        <label class="fui-form-label">
          <span>员工姓名 <b class="req">*</b></span>
          <InputText
            v-model="employeeForm.name"
            autofocus
            placeholder="请输入员工姓名"
            class="fui-input-full"
            @keyup.enter="saveEmployee"
          />
        </label>
      </div>
      <template #footer>
        <Button size="small" label="取消" severity="secondary" text @click="employeeDialogVisible = false" />
        <Button size="small" @click="saveEmployee">
          <FluentIcon name="save" :size="14" />
          <span>保存</span>
        </Button>
      </template>
    </Dialog>

    <Dialog
      v-model:visible="exportDialogVisible"
      modal
      :draggable="false"
      :style="{ width: '400px', maxWidth: 'calc(100vw - 28px)' }"
      class="fui-attendance-dialog"
    >
      <template #header>
        <div class="fui-dialog-title-row">
          <FluentIcon name="arrow-download" :size="16" class="fui-dialog-icon" />
          <span>选择考勤导出格式</span>
        </div>
      </template>
      <div class="export-dialog-content">
        <div class="export-format-list">
          <button type="button" class="format-card" @click="doExport('xls')">
            <FluentIcon name="document-table" :size="20" class="format-icon" />
            <span class="format-copy">
              <strong>Excel 工作表 (.xls)</strong>
              <small>内嵌考勤色彩与汇总，支持 Excel / WPS 打开</small>
            </span>
          </button>
          <button type="button" class="format-card" @click="doExport('html')">
            <FluentIcon name="code" :size="20" class="format-icon" />
            <span class="format-copy">
              <strong>独立网页格式 (.html)</strong>
              <small>双击即开，无兼容性警告，支持浏览器打印</small>
            </span>
          </button>
        </div>
      </div>
      <template #footer>
        <Button size="small" label="取消" severity="secondary" text @click="exportDialogVisible = false" />
      </template>
    </Dialog>
  </main>
</template>

<style scoped src="../components/attendance/attendance-shared.css"></style>
<style scoped>
/* ═══════════════════════════════════════════════════════════════
   考勤管理工作台
   遵循 DESIGN/DESIGN.md（Frappe Books 白底细边框、无阴影、--fui-* 语义层）
   ═══════════════════════════════════════════════════════════════ */

.fui-attendance-workspace {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 0 20px 32px;
  overflow-y: auto;
  background: var(--fui-page-bg);
  color: var(--fui-text-2);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}

/* ── 1. 顶部操作栏（吸顶，无底部分隔线，与画布自然衔接） ── */
.page-bar {
  min-height: 44px;
  position: sticky;
  top: 0;
  z-index: 6;
  margin: 0 -20px -4px;
  padding: 12px 20px 4px;
  background: var(--fui-page-bg);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex: 0 0 auto;
}

.page-bar-left {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

/* 轻量隐形月份切换器：无外框无白底，常态如静默月份标题，悬停时浮现柔和反馈 */
.month-switcher {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.month-step-btn {
  width: 26px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  opacity: 0.45;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease, opacity 0.12s ease;
}

.month-switcher:hover .month-step-btn,
.month-switcher:focus-within .month-step-btn {
  opacity: 1;
}

.month-step-btn:hover {
  background: var(--fui-neutral-hover);
  color: var(--fui-brand);
}

.month-step-btn:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

.month-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 8px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-2);
  font-family: inherit;
  font-size: var(--fui-fs-md);
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.month-trigger:hover {
  background: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}

.month-trigger:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

.month-trigger-ic {
  color: var(--fui-text-3);
  opacity: 0.4;
  transition: opacity 0.12s ease, color 0.12s ease;
}

.month-trigger:hover .month-trigger-ic,
.month-trigger:focus-visible .month-trigger-ic {
  opacity: 1;
  color: var(--fui-brand);
}

@media (prefers-reduced-motion: reduce) {
  .month-step-btn,
  .month-trigger,
  .month-trigger-ic,
  .status-cell {
    transition: none;
  }
}

.month-today-btn {
  height: 28px;
  padding: 0 8px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-brand);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.12s ease;
}

.month-today-btn:hover {
  background: var(--fui-brand-subtle);
}

.fui-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

/* ── 2. 考勤表主卡片（无阴影，内嵌同形图例头） ── */
.fui-attendance-sheet-card {
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
}

.fui-attendance-sheet-card.loading {
  opacity: 0.65;
}

.sheet-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--fui-stroke-2);
  background: var(--fui-card-head-bg);
  flex-wrap: wrap;
}

.legend-items {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
  font-weight: 500;
  white-space: nowrap;
}

/* 统一几何 SVG 字形：图例与表格单元格共享同一套 16×16 网格与圆头笔触 */
.glyph-svg {
  width: 12px;
  height: 12px;
  display: block;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.glyph-svg.is-half {
  stroke-width: 1.6;
}

.glyph-svg.is-thin {
  stroke-width: 1.6;
}

.glyph-fill {
  fill: currentColor;
  stroke: none;
}

.cell-glyph {
  width: 14px;
  height: 14px;
}

/* 图例色块：考勤状态用圆角方块（与表格单元格同形），日期标记用正圆（与表头日期章同形） */
.legend-swatch {
  width: 20px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid transparent;
  flex: none;
}

.legend-swatch.is-status {
  border-radius: var(--fui-radius-md);
}

.legend-swatch.is-marker {
  border-radius: var(--fui-radius-full);
}

.legend-swatch.full {
  background: var(--fui-success-bg);
  border-color: var(--fui-success-stroke);
  color: var(--fui-success-fg);
}

.legend-swatch.half {
  background: var(--fui-warning-bg);
  border-color: var(--fui-warning-stroke);
  color: var(--fui-warning-fg);
}

.legend-swatch.rest {
  background: var(--fui-neutral-bg-3);
  border-color: var(--fui-stroke-2);
  color: var(--fui-text-3);
}

.legend-swatch.payday {
  background: color-mix(in srgb, var(--fui-chart-2) 12%, transparent);
  border-color: color-mix(in srgb, var(--fui-chart-2) 40%, transparent);
  color: var(--fui-chart-2);
}

.legend-swatch.today {
  background: var(--fui-brand);
  border-color: var(--fui-brand);
  color: var(--fui-on-brand);
}

.legend-sep {
  width: 1px;
  height: 12px;
  background: var(--fui-stroke-2);
}

.legend-count {
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
  white-space: nowrap;
}

.legend-count strong {
  color: var(--fui-text-1);
  font-weight: 600;
}

.fui-sheet-scroll-wrap {
  overflow-x: auto;
  max-width: 100%;
}

.fui-attendance-table {
  width: 100%;
  min-width: 1220px;
  border-collapse: separate;
  border-spacing: 0;
  font-size: var(--fui-fs-base);
  table-layout: fixed;
}

.fui-attendance-table th,
.fui-attendance-table td {
  border-right: 1px solid var(--fui-stroke-subtle);
  border-bottom: 1px solid var(--fui-stroke-subtle);
  text-align: center;
  vertical-align: middle;
  padding: 0;
  box-sizing: border-box;
}

.fui-attendance-table th:last-child,
.fui-attendance-table td:last-child {
  border-right: none;
}

.fui-attendance-table tbody tr:last-child th,
.fui-attendance-table tbody tr:last-child td {
  border-bottom: none;
}

.fui-attendance-table thead th {
  position: sticky;
  top: 0;
  z-index: 3;
  height: 44px;
  background: var(--fui-table-header-bg);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  border-bottom-color: var(--fui-stroke-2);
}

.fui-attendance-table .employee-col {
  position: sticky;
  left: 0;
  z-index: 4;
  width: 136px;
  min-width: 136px;
  background: var(--fui-neutral-bg-1);
  text-align: left;
  border-right-color: var(--fui-stroke-2);
}

.fui-attendance-table thead .employee-col {
  z-index: 5;
  background: var(--fui-table-header-bg);
  padding-left: 16px;
}

.attendance-row:hover td {
  background-color: var(--fui-neutral-hover);
}

/* 左侧吸顶姓名列必须保持不透明底色，防止横向滚动时下方日期格透出来 */
.attendance-row:hover .employee-col {
  background-color: var(--fui-neutral-bg-2);
}

.employee-name-btn {
  width: 100%;
  height: 42px;
  display: flex;
  align-items: center;
  border: 0;
  padding: 0 12px 0 16px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  font-family: inherit;
  transition: color 0.12s ease;
}

.employee-name-btn:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: -1px;
}

.employee-name {
  overflow: hidden;
  color: var(--fui-text-1);
  font-size: var(--fui-fs-base);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.employee-name-btn:hover .employee-name {
  color: var(--fui-brand);
}

/* 日期列头：上行星期 + 下行日期 */
.day-head {
  min-width: 30px;
  padding: 4px 0;
}

.day-week {
  display: block;
  font-size: var(--fui-fs-xs);
  font-weight: 400;
  line-height: 1.1;
  color: var(--fui-text-disabled);
  margin-bottom: 2px;
}

.day-num {
  display: inline-flex;
  justify-content: center;
  align-items: center;
  width: 20px;
  height: 20px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-full);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  color: var(--fui-text-2);
  box-sizing: border-box;
}

.day-head.weekend {
  background: var(--fui-neutral-bg-2);
}

.day-head.weekend .day-week {
  color: var(--fui-text-3);
}

.day-head.payday {
  background: color-mix(in srgb, var(--fui-chart-2) 6%, var(--fui-table-header-bg));
  box-shadow: inset 0 2px 0 var(--fui-chart-2);
}

.day-head.payday .day-week {
  color: var(--fui-chart-2);
  font-weight: 600;
}

.day-head.payday .day-num {
  background: color-mix(in srgb, var(--fui-chart-2) 12%, transparent);
  border-color: color-mix(in srgb, var(--fui-chart-2) 40%, transparent);
  color: var(--fui-chart-2);
}

.day-head.today {
  background: color-mix(in srgb, var(--fui-brand) 6%, var(--fui-table-header-bg));
  box-shadow: inset 0 2px 0 var(--fui-brand);
}

.day-head.today .day-week {
  color: var(--fui-brand);
  font-weight: 600;
}

.day-head.today .day-num {
  background: var(--fui-brand);
  border-color: var(--fui-brand);
  color: var(--fui-on-brand);
}

/* 今天恰好是 15 日发薪日时，蓝底实心圆外再保留暖橘细环，两个标记互不遮挡 */
.day-head.payday.today .day-num {
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--fui-chart-2) 60%, transparent);
}

.day-cell {
  height: 42px;
}

.day-cell.weekend {
  background: var(--fui-neutral-bg-2);
}

.day-cell.payday {
  background: color-mix(in srgb, var(--fui-chart-2) 4%, transparent);
}

.day-cell.today {
  background: color-mix(in srgb, var(--fui-brand) 5%, transparent);
}

.status-cell {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin: 0 auto;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md);
  padding: 0;
  cursor: pointer;
  line-height: 1;
  vertical-align: middle;
  transition: transform 0.1s ease, border-color 0.12s ease, background-color 0.12s ease;
}

.status-cell:hover:not(:disabled) {
  transform: scale(1.08);
}

.status-cell:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

.status-cell.saving {
  outline: 2px solid var(--fui-brand);
}

.status-cell.future {
  background: transparent;
  border-color: transparent;
  cursor: default;
}

.future-dot {
  width: 4px;
  height: 4px;
  border-radius: var(--fui-radius-full);
  background: var(--fui-stroke-1);
  opacity: 0.65;
}

.status-cell.full {
  background: var(--fui-success-bg);
  border-color: var(--fui-success-stroke);
  color: var(--fui-success-fg);
}

.status-cell.full:hover:not(:disabled) {
  border-color: var(--fui-success-fg);
}

.status-cell.half {
  background: var(--fui-warning-bg);
  border-color: var(--fui-warning-stroke);
  color: var(--fui-warning-fg);
}

.status-cell.half:hover:not(:disabled) {
  border-color: var(--fui-warning-fg);
}

.status-cell.rest {
  background: var(--fui-neutral-bg-3);
  border-color: var(--fui-stroke-2);
  color: var(--fui-text-3);
}

.status-cell.rest:hover:not(:disabled) {
  border-color: var(--fui-text-3);
}

/* 月度汇总三列：左侧加强分隔线，区分日历区与汇总区 */
.sum-col {
  width: 44px;
  min-width: 44px;
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
}

.sum-col.is-first-sum {
  border-left: 1px solid var(--fui-stroke-2);
}

.sum-full { color: var(--fui-success-fg); }
.sum-half { color: var(--fui-warning-fg); }
.sum-rest { color: var(--fui-text-3); }

.sum-col.is-zero {
  color: var(--fui-text-disabled);
  font-weight: 400;
}

/* 操作列：纯图标无边框按钮，与全站列表统一 */
.action-col {
  width: 68px;
  min-width: 68px;
  background: var(--fui-neutral-bg-1);
}

.row-actions {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
}

.row-action-btn {
  width: 26px;
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.row-action-btn:hover {
  color: var(--fui-brand);
  background: var(--fui-neutral-bg-3);
}

.row-action-btn.danger:hover {
  color: var(--fui-danger-fg);
  background: var(--fui-danger-bg);
}

.row-action-btn:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: -1px;
}

.empty-cell {
  height: 180px;
  padding: 20px;
}

.empty-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-base);
}

.empty-wrap strong {
  color: var(--fui-text-1);
  font-size: var(--fui-fs-md);
  font-weight: 600;
}

.empty-icon {
  opacity: 0.4;
}

/* 导出格式弹窗 */
.export-dialog-content {
  padding: 4px 0 8px;
}

.export-format-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.format-card {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  text-align: left;
  font-family: inherit;
  cursor: pointer;
  transition: border-color 0.12s ease, background-color 0.12s ease;
}

.format-card:hover {
  border-color: var(--fui-brand);
  background: var(--fui-brand-subtle);
}

.format-card:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: -1px;
}

.format-icon {
  color: var(--fui-brand);
  flex-shrink: 0;
}

.format-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.format-copy strong {
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1);
}

.format-copy small {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

/* ── 响应式 ── */
@media (max-width: 820px) {
  .fui-attendance-workspace {
    padding: 0 12px 20px;
  }
  .page-bar {
    margin: 0 -12px;
    padding: 8px 12px;
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }
  .page-bar-left,
  .fui-header-actions {
    flex-wrap: wrap;
  }
}
</style>

<style>
/* 弹窗 / 菜单被 Teleport 到 body，不在本页作用域里，这些规则不能 scoped */
.fui-attendance-dialog.p-dialog {
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-dialog);
}

.fui-attendance-dialog .p-dialog-header {
  padding: 12px 16px 10px;
  border-bottom: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-1);
}

.fui-attendance-dialog .p-dialog-content {
  padding: 16px 16px;
  background: var(--fui-neutral-bg-1);
}

.fui-attendance-dialog .p-dialog-footer {
  padding: 10px 16px 12px;
  border-top: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-1);
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

</style>
