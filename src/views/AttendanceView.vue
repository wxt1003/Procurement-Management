<script setup lang="ts">
/**
 * 员工考勤：员工名单、按月的考勤格子（点一下在 全勤 → 半天 → 休息 间切换）、考勤表导出。
 * 工资计算是独立的一块，见 components/attendance/AttendanceSalaryPanel.vue。
 */
import { computed, onMounted, reactive, ref } from 'vue'
import { useToast } from 'primevue/usetoast'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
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

const statusOrder: AttendanceStatus[] = ['FULL', 'HALF', 'REST']
const statusMeta: Record<AttendanceStatus, { label: string; className: string }> = {
  FULL: { label: '全勤', className: 'full' },
  HALF: { label: '半天', className: 'half' },
  REST: { label: '休息', className: 'rest' },
}

const days = computed(() => {
  const [year, monthIndex] = month.value.split('-').map(Number)
  const count = new Date(year, monthIndex, 0).getDate()
  return Array.from({ length: count }, (_, index) => {
    const day = index + 1
    const date = `${month.value}-${String(day).padStart(2, '0')}`
    const weekday = new Date(`${date}T00:00:00`).getDay()
    return { day, date, weekend: weekday === 0 || weekday === 6 }
  })
})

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
</script>

<template>
  <main class="fui-attendance-workspace" aria-label="员工考勤管理工作台">
    <!-- ── 1. Page Header & Toolbar ── -->
    <header class="page-bar">
      <div class="page-heading">
        <h1>考勤管理</h1>
        <p class="heading-desc">按月维护员工每日考勤，点击日期方块快速切换全勤、半天、休息</p>
      </div>

      <div class="fui-header-actions">
        <div class="fui-month-picker-wrap">
          <FluentIcon name="calendar" :size="14" class="fui-month-icon" />
          <input
            v-model="month"
            type="month"
            class="fui-month-input"
            aria-label="选择考勤月份"
            @change="handleMonthChange"
          />
        </div>
        <Button
          severity="secondary"
          outlined
          class="fui-btn-secondary"
          @click="exportExcel"
        >
          <FluentIcon name="arrow-download" :size="14" />
          <span>导出考勤</span>
        </Button>
        <Button
          class="fui-btn-primary"
          @click="openCreateEmployee"
        >
          <FluentIcon name="person-add" :size="14" />
          <span>新增员工</span>
        </Button>
      </div>
    </header>

    <!-- ── 2. Attendance Status Legend ── -->
    <section class="fui-attendance-legend" aria-label="考勤状态图例">
      <div class="legend-items">
        <span class="legend-pill full">
          <span class="legend-dot"></span>
          <span class="legend-text">全勤</span>
        </span>
        <span class="legend-pill half">
          <span class="legend-dot"></span>
          <span class="legend-text">半天</span>
        </span>
        <span class="legend-pill rest">
          <span class="legend-dot"></span>
          <span class="legend-text">休息</span>
        </span>
        <span class="legend-pill payday">
          <span class="legend-dot"></span>
          <span class="legend-text">发薪日</span>
        </span>
      </div>
      <div class="legend-stats">
        <span class="legend-count tnum">{{ employees.length }} 名员工 · {{ days.length }} 天</span>
      </div>
    </section>

    <!-- ── 3. Main Attendance Sheet Grid ── -->
    <section class="fui-attendance-sheet-card" :class="{ loading }" aria-label="员工考勤表">
      <div class="fui-sheet-scroll-wrap">
        <table class="fui-attendance-table">
          <thead>
            <tr>
              <th class="employee-col">姓名</th>
              <th
                v-for="day in days"
                :key="day.date"
                class="day-head"
                :class="{ weekend: day.weekend, payday: day.day === 15 }"
              >
                <span class="day-num tnum">{{ day.day }}</span>
              </th>
              <th class="sum-col">全勤</th>
              <th class="sum-col">半天</th>
              <th class="sum-col">休息</th>
              <th class="action-col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="employees.length === 0">
              <td class="empty-cell" :colspan="days.length + 5">
                <div class="empty-wrap">
                  <FluentIcon name="person-add" :size="28" />
                  <span>暂无员工，请先点击右上角“新增员工”开始登记考勤</span>
                </div>
              </td>
            </tr>
            <tr v-for="employee in employees" :key="employee.id">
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
                :class="{ weekend: day.weekend, payday: day.day === 15 }"
              >
                <button
                  type="button"
                  class="status-cell"
                  :class="[
                    isFutureDate(day.date) ? 'future' : statusMeta[getCellStatus(employee.id, day.date)].className,
                    { saving: savingCell === recordKey(employee.id, day.date) }
                  ]"
                  :title="isFutureDate(day.date) ? `${employee.name} ${day.date} 未到日期` : `${employee.name} ${day.date} ${statusMeta[getCellStatus(employee.id, day.date)].label}`"
                  :aria-label="isFutureDate(day.date) ? `${employee.name} ${day.date} 未到日期` : `${employee.name} ${day.date} ${statusMeta[getCellStatus(employee.id, day.date)].label}`"
                  :disabled="isFutureDate(day.date)"
                  @click="toggleCell(employee, day.date)"
                >
                  <FluentIcon
                    v-if="!isFutureDate(day.date) && getCellStatus(employee.id, day.date) === 'FULL'"
                    name="checkmark"
                    :size="10"
                    class="status-icon"
                  />
                  <span v-else-if="!isFutureDate(day.date) && getCellStatus(employee.id, day.date) === 'HALF'" class="status-half-symbol">½</span>
                </button>
              </td>
              <td class="sum-col tnum sum-full">{{ summary[employee.id]?.full ?? 0 }}</td>
              <td class="sum-col tnum sum-half">{{ summary[employee.id]?.half ?? 0 }}</td>
              <td class="sum-col tnum sum-rest">{{ summary[employee.id]?.rest ?? 0 }}</td>
              <td class="action-col">
                <div class="row-actions">
                  <button
                    type="button"
                    class="row-action-btn"
                    title="编辑员工"
                    @click="openEditEmployee(employee)"
                  >
                    <FluentIcon name="edit" :size="13" />
                  </button>
                  <button
                    type="button"
                    class="row-action-btn danger"
                    title="删除员工"
                    @click="removeEmployee(employee)"
                  >
                    <FluentIcon name="delete" :size="13" />
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>


    <!-- ── 4. 工资计算（含访问密码、工资汇总两个弹窗） ── -->
    <AttendanceSalaryPanel
      ref="salaryPanel"
      :employees="employees"
      :month="month"
      :summary="summary"
      :loading="loading"
    />

    <!-- ── 5. Modals & Teleported Dialogs ── -->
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
        <Button label="取消" severity="secondary" text class="fui-btn-text" @click="employeeDialogVisible = false" />
        <Button class="fui-btn-primary" @click="saveEmployee">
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
        <p class="export-guide-p">请选择您需要导出的文件格式：</p>
        <div class="export-format-list">
          <div class="format-card" @click="doExport('xls')">
            <FluentIcon name="document-table" :size="20" class="format-icon" />
            <div>
              <strong>Excel 工作表 (.xls)</strong>
              <small>内嵌考勤色彩与汇总，支持 Excel / WPS 打开</small>
            </div>
          </div>
          <div class="format-card" @click="doExport('html')">
            <FluentIcon name="code" :size="20" class="format-icon" />
            <div>
              <strong>独立网页格式 (.html)</strong>
              <small>双击即开，无兼容性警告，支持一键浏览器打印</small>
            </div>
          </div>
        </div>
      </div>
      <template #footer>
        <Button label="取消" severity="secondary" text class="fui-btn-text" @click="exportDialogVisible = false" />
      </template>
    </Dialog>
  </main>
</template>

<style scoped src="../components/attendance/attendance-shared.css"></style>
<style scoped>
/* ═══════════════════════════════════════════════════════════════
   Microsoft Fluent 2 Design System — Attendance Workspace
   ═══════════════════════════════════════════════════════════════ */

.fui-attendance-workspace {








  /* Clean feather-light elevation */



  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 0 20px 28px;
  overflow-y: auto;
  background: var(--fui-page-bg);
  color: var(--fui-text-2);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}


/* ── 1. 顶部通栏标题栏 (对齐 CustomerView / SupplierView / GoodsView 的 .page-bar) ── */
/* 通栏：抵消 workspace 的左右内边距，横贯整个右侧内容区，不做成卡片。
   本页内容区自身滚动，故标题栏吸顶。 */
.page-bar {
  min-height: 52px;
  position: sticky;
  top: 0;
  z-index: 5;
  margin: 0 -20px;
  padding: 0 20px;
  background: var(--fui-neutral-bg-1);
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex: 0 0 auto;
}

.page-heading {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  min-width: 0;
}

.page-heading h1 {
  margin: 0;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
  line-height: 1.25;
  letter-spacing: -0.2px;
  white-space: nowrap;
}

.heading-desc {
  margin: 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  line-height: 1.2;
  white-space: nowrap;
}

.fui-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.fui-month-picker-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.fui-month-icon {
  position: absolute;
  left: 10px;
  color: var(--fui-text-3);
  pointer-events: none;
}

.fui-month-input {
  height: 34px;
  padding: 0 10px 0 30px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font-family: var(--fui-font-base);
  font-size: var(--fui-fs-base);
  font-weight: 600;
  outline: none;
  transition: border-color 0.12s ease;
}

.fui-month-input:hover {
  border-color: var(--fui-text-3);
}

.fui-month-input:focus {
  border-color: var(--fui-brand);
  box-shadow: 0 0 0 1px var(--fui-brand);
}

/* ── 2. Legend ── */
.fui-attendance-legend {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-shrink: 0;
  flex-wrap: nowrap;
  padding: 8px 14px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
  overflow-x: auto;
}

.legend-items {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 10px;
  flex-shrink: 0;
}

.legend-pill {
  width: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 24px;
  padding: 0 10px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-circular);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  flex-shrink: 0;
  box-sizing: border-box;
}

.legend-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
  display: inline-block;
}

.legend-text {
  display: inline-block;
  line-height: 1;
  white-space: nowrap;
}

.legend-pill.full {
  width: auto;
  border-color: var(--fui-success-stroke);
  background: var(--fui-success-bg);
  color: var(--fui-success-fg);
}
.legend-pill.full .legend-dot {
  background: var(--fui-success-fg);
}

.legend-pill.half {
  border-color: var(--fui-warning-stroke);
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
}
.legend-pill.half .legend-dot {
  background: var(--fui-warning-fg);
}

.legend-pill.rest {
  border-color: var(--fui-stroke-1);
  background: var(--fui-neutral-bg-4);
  color: var(--fui-text-3);
}
.legend-pill.rest .legend-dot {
  background: var(--fui-text-3);
}

.legend-pill.payday {
  border-color: var(--fui-brand-border);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
}
.legend-pill.payday .legend-dot {
  background: var(--fui-brand);
}

.legend-stats {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  margin-left: auto;
}

.legend-count {
  color: var(--fui-text-3);
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  white-space: nowrap;
}

/* ── 3. Attendance Sheet Table ── */
.fui-attendance-sheet-card {
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
}

.fui-attendance-sheet-card.loading {
  opacity: 0.65;
}

.fui-sheet-scroll-wrap {
  overflow-x: auto;
  max-width: 100%;
}

.fui-attendance-table {
  width: max-content;
  min-width: 100%;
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

.fui-attendance-table thead th {
  position: sticky;
  top: 0;
  z-index: 3;
  height: 38px;
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
}

.employee-col {
  position: sticky;
  left: 0;
  z-index: 4;
  width: 140px;
  min-width: 140px;
  max-width: 140px;
  background: var(--fui-neutral-bg-1);
  text-align: left !important;
  box-shadow: 2px 0 4px rgba(0, 0, 0, 0.04);
}

thead .employee-col {
  z-index: 5;
  background: var(--fui-neutral-bg-2);
  padding-left: 12px;
}

.employee-name-btn {
  width: 100%;
  height: 42px;
  display: flex;
  align-items: center;
  gap: 8px;
  border: 0;
  padding: 0 10px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  font-family: inherit;
  transition: background-color 0.12s ease;
  box-sizing: border-box;
}

.employee-name-btn:hover {
  background: var(--fui-neutral-hover);
}

.employee-name {
  overflow: hidden;
  color: var(--fui-text-1);
  font-size: var(--fui-fs-base);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.day-head {
  width: 32px;
  min-width: 32px;
  max-width: 32px;
  height: 38px;
  padding: 0;
}

.day-num {
  display: inline-flex;
  justify-content: center;
  align-items: center;
  width: 22px;
  height: 22px;
  border-radius: var(--fui-radius-sm);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  margin: 0 auto;
}

.day-head.weekend {
  background: var(--fui-neutral-bg-3);
}

.day-head.payday .day-num {
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-weight: 700;
}

.day-cell {
  width: 32px;
  min-width: 32px;
  max-width: 32px;
  height: 40px;
  padding: 0;
  text-align: center;
  vertical-align: middle;
}

.day-cell.weekend {
  background: var(--fui-neutral-bg-2);
}

.day-cell.payday {
  background: rgba(15, 108, 189, 0.04);
}

.status-cell {
  width: 22px;
  height: 22px;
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
  box-sizing: border-box;
  transition: all 0.12s ease;
}

.status-cell:hover:not(:disabled) {
  transform: scale(1.08);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
}

.status-cell.saving {
  outline: 2px solid var(--fui-brand);
}

.status-cell.future {
  background: var(--fui-neutral-bg-2);
  border-color: var(--fui-stroke-subtle);
  cursor: default;
}

.status-cell.full {
  background: var(--fui-success-bg);
  border-color: var(--fui-success-stroke);
  color: var(--fui-success-fg);
}

.status-cell.half {
  background: var(--fui-warning-bg);
  border-color: var(--fui-warning-stroke);
  color: var(--fui-warning-fg);
}

.status-cell.rest {
  background: var(--fui-neutral-bg-4);
  border-color: var(--fui-stroke-1);
  color: var(--fui-text-3);
}

.status-icon {
  stroke-width: 2.5;
}

.status-half-symbol {
  font-size: var(--fui-fs-xs);
  font-weight: 700;
  line-height: 1;
  display: inline-block;
}

.sum-col {
  width: 44px;
  min-width: 44px;
  max-width: 44px;
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
}

.sum-full { color: var(--fui-success-fg); }
.sum-half { color: var(--fui-warning-fg); }
.sum-rest { color: var(--fui-text-3); }

.action-col {
  width: 72px;
  min-width: 72px;
  max-width: 72px;
  background: var(--fui-neutral-bg-1);
}

.row-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
}

.row-action-btn {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  cursor: pointer;
  transition: all 0.12s ease;
}

.row-action-btn:hover {
  border-color: var(--fui-brand);
  color: var(--fui-brand);
  background: var(--fui-brand-subtle);
}

.row-action-btn.danger:hover {
  border-color: var(--fui-danger-fg);
  color: var(--fui-danger-fg);
  background: var(--fui-danger-bg);
}

.empty-cell {
  height: 140px;
  padding: 20px;
}

.empty-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-base);
}

.export-dialog-content {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 4px 0 10px;
}

.export-guide-p {
  margin: 0;
  font-size: var(--fui-fs-base);
  color: var(--fui-text-2);
}

.export-format-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.format-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  cursor: pointer;
  transition: all 0.12s ease;
}

.format-card:hover {
  border-color: var(--fui-brand);
  background: var(--fui-brand-subtle);
}

.format-icon {
  color: var(--fui-brand);
  flex-shrink: 0;
}

.format-card strong {
  display: block;
  font-size: var(--fui-fs-base);
  color: var(--fui-text-1);
}

.format-card small {
  display: block;
  margin-top: 2px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

/* ── Responsive ── */
@media (max-width: 820px) {
  .fui-attendance-workspace {
    padding: 0 10px 20px;
  }
  .page-bar {
    margin: 0 -10px;
    padding: 8px 10px;
    flex-direction: column;
    align-items: stretch;
  }
  .heading-desc {
    white-space: normal;
  }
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
  padding: 14px 18px 10px;
  border-bottom: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-1);
}

.fui-attendance-dialog .p-dialog-content {
  padding: 16px 18px;
  background: var(--fui-neutral-bg-1);
}

.fui-attendance-dialog .p-dialog-footer {
  padding: 10px 18px 14px;
  border-top: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-1);
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

</style>
