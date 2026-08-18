<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useToast } from 'primevue/usetoast'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import DatePicker from 'primevue/datepicker'
import Dialog from 'primevue/dialog'
import Textarea from 'primevue/textarea'
import SearchBox from '../components/common/SearchBox.vue'
import draggable from 'vuedraggable'
import {
  createTodoTask,
  deleteTodoTask,
  getTodoTasks,
  reorderTodoTasks,
  updateTodoTask,
} from '../services/todoService'
import { getAttendanceEmployees } from '../services/attendanceService'
import { dateToIso, todayIso } from '../utils/date'
import { errMsg } from '../utils/errors'
import type { AttendanceEmployee, TodoPriority, TodoStatus, TodoTask, TodoTaskDraft } from '../types'

type TodoColumn = {
  status: TodoStatus
  title: string
  icon: string
  tone: string
}

const toast = useToast()
const loading = ref(false)
const saving = ref(false)
const tasks = ref<TodoTask[]>([])
const employees = ref<AttendanceEmployee[]>([])
const dialogVisible = ref(false)
const editingTask = ref<TodoTask | null>(null)
const boardState = reactive<Record<TodoStatus, TodoTask[]>>({
  TODO: [],
  IN_PROGRESS: [],
  DONE: [],
})

const filters = reactive({
  search: '',
  priority: '' as TodoPriority | '',
  assignee: '',
  dueFrom: null as Date | null,
  dueTo: null as Date | null,
})

const form = reactive<TodoTaskDraft>({
  title: '',
  description: '',
  status: 'TODO',
  priority: 'MEDIUM',
  assignee: '',
  dueDate: null,
  sortOrder: 0,
})

const columns: TodoColumn[] = [
  { status: 'TODO', title: '待处理', icon: 'ti ti-circle', tone: 'todo' },
  { status: 'IN_PROGRESS', title: '进行中', icon: 'ti ti-progress', tone: 'progress' },
  { status: 'DONE', title: '已完成', icon: 'ti ti-circle-check', tone: 'done' },
]

const priorityOptions = [
  { label: '全部优先级', value: '' },
  { label: '高', value: 'HIGH' },
  { label: '中', value: 'MEDIUM' },
  { label: '低', value: 'LOW' },
]

const statusOptions = [
  { label: '待处理', value: 'TODO' },
  { label: '进行中', value: 'IN_PROGRESS' },
  { label: '已完成', value: 'DONE' },
]

const priorityMeta: Record<TodoPriority, { label: string; className: string }> = {
  HIGH: { label: '高优先级', className: 'priority-high' },
  MEDIUM: { label: '中优先级', className: 'priority-medium' },
  LOW: { label: '低优先级', className: 'priority-low' },
}

const assigneeOptions = computed(() => {
  const names = Array.from(new Set(tasks.value.map(task => task.assignee).filter(Boolean)))
  return [{ label: '全部负责人', value: '' }, ...names.map(name => ({ label: name, value: name }))]
})
const employeeOptions = computed(() =>
  employees.value.map(employee => ({ label: employee.name, value: employee.name })),
)

const filteredTasks = computed(() => {
  const keyword = filters.search.trim().toLowerCase()
  const dueFrom = dateToIso(filters.dueFrom)
  const dueTo = dateToIso(filters.dueTo)
  return tasks.value.filter(task => {
    if (keyword) {
      const text = `${task.title} ${task.description} ${task.assignee}`.toLowerCase()
      if (!text.includes(keyword)) return false
    }
    if (filters.priority && task.priority !== filters.priority) return false
    if (filters.assignee && task.assignee !== filters.assignee) return false
    if (dueFrom && (!task.dueDate || task.dueDate < dueFrom)) return false
    if (dueTo && (!task.dueDate || task.dueDate > dueTo)) return false
    return true
  })
})

const activeCount = computed(() => tasks.value.filter(task => task.status !== 'DONE').length)
const doneCount = computed(() => tasks.value.filter(task => task.status === 'DONE').length)
const overdueCount = computed(() => {
  const today = todayIso()
  return tasks.value.filter(task => task.status !== 'DONE' && task.dueDate && task.dueDate < today).length
})

function sortTask(a: TodoTask, b: TodoTask) {
  return a.sortOrder - b.sortOrder || a.id - b.id
}

async function loadTasks() {
  loading.value = true
  try {
    tasks.value = await getTodoTasks()
    syncBoardState()
  } catch (error) {
    toast.add({ severity: 'error', summary: '待办加载失败', detail: errMsg(error), life: 3500 })
  } finally {
    loading.value = false
  }
}

async function loadEmployees() {
  try {
    employees.value = await getAttendanceEmployees()
  } catch (error) {
    toast.add({ severity: 'error', summary: '员工加载失败', detail: errMsg(error), life: 3500 })
  }
}

function openCreate(status: TodoStatus = 'TODO') {
  editingTask.value = null
  Object.assign(form, {
    title: '',
    description: '',
    status,
    priority: 'MEDIUM',
    assignee: '',
    dueDate: null,
    sortOrder: 0,
  })
  dialogVisible.value = true
}

function openEdit(task: TodoTask) {
  editingTask.value = task
  Object.assign(form, {
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    assignee: task.assignee,
    dueDate: task.dueDate,
    sortOrder: task.sortOrder,
  })
  dialogVisible.value = true
}

async function saveTask() {
  const title = form.title.trim()
  if (!title) {
    toast.add({ severity: 'warn', summary: '请输入任务标题', life: 1800 })
    return
  }
  saving.value = true
  try {
    const payload: TodoTaskDraft = {
      title,
      description: form.description.trim(),
      status: form.status,
      priority: form.priority,
      assignee: form.assignee.trim(),
      dueDate: form.dueDate || null,
      sortOrder: form.sortOrder,
    }
    const saved = editingTask.value
      ? await updateTodoTask(editingTask.value.id, payload)
      : await createTodoTask(payload)
    upsertTask(saved)
    dialogVisible.value = false
    toast.add({ severity: 'success', summary: editingTask.value ? '任务已更新' : '任务已创建', detail: saved.title, life: 2200 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '保存失败', detail: errMsg(error), life: 3500 })
  } finally {
    saving.value = false
  }
}

async function removeTask(task: TodoTask) {
  try {
    await deleteTodoTask(task.id)
    tasks.value = tasks.value.filter(item => item.id !== task.id)
    toast.add({ severity: 'info', summary: '任务已删除', detail: task.title, life: 2200 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '删除失败', detail: errMsg(error), life: 3500 })
  }
}

async function onDragChange(status: TodoStatus, nextRows: TodoTask[]) {
  boardState[status] = nextRows.map((task, index) => ({ ...task, status, sortOrder: (index + 1) * 1000 }))
  const visibleById = new Map(columns.flatMap(column => boardState[column.status]).map(task => [task.id, task]))
  tasks.value = tasks.value.map(task => visibleById.get(task.id) ?? task)
  const payload = columns.flatMap(column =>
    boardState[column.status]
      .map((task, index) => ({ id: task.id, status: task.status, sortOrder: (index + 1) * 1000 })),
  )
  try {
    tasks.value = await reorderTodoTasks(payload)
  } catch (error) {
    toast.add({ severity: 'error', summary: '排序保存失败', detail: errMsg(error), life: 3500 })
    await loadTasks()
  }
}

function upsertTask(task: TodoTask) {
  const index = tasks.value.findIndex(item => item.id === task.id)
  if (index >= 0) tasks.value.splice(index, 1, task)
  else tasks.value.push(task)
  syncBoardState()
}

function syncBoardState() {
  boardState.TODO = filteredTasks.value.filter(task => task.status === 'TODO').sort(sortTask)
  boardState.IN_PROGRESS = filteredTasks.value.filter(task => task.status === 'IN_PROGRESS').sort(sortTask)
  boardState.DONE = filteredTasks.value.filter(task => task.status === 'DONE').sort(sortTask)
}
function dueLabel(task: TodoTask) {
  if (!task.dueDate) return '未设置'
  if (task.status !== 'DONE' && task.dueDate < todayIso()) return `${task.dueDate} 已逾期`
  if (task.dueDate === todayIso()) return '今天'
  return task.dueDate
}

function isOverdue(task: TodoTask) {
  return task.status !== 'DONE' && !!task.dueDate && task.dueDate < todayIso()
}

function priorityLabel(priority: TodoPriority) {
  return priorityMeta[priority]?.label ?? priorityMeta.MEDIUM.label
}

function priorityClass(priority: TodoPriority) {
  return priorityMeta[priority]?.className ?? priorityMeta.MEDIUM.className
}

function isoToDate(value: string | null) {
  if (!value) return null
  const date = new Date(`${value}T00:00:00`)
  return Number.isNaN(date.getTime()) ? null : date
}

watch(filteredTasks, syncBoardState)

onMounted(() => {
  loadTasks()
  loadEmployees()
})
</script>

<template>
  <div class="todo-page">
    <header class="todo-workspace-header">
      <div class="todo-title-block">
        <span class="page-eyebrow"><i class="ti ti-layout-kanban"></i> 工作安排</span>
        <h1>待办事项</h1>
        <p>管理日常工作任务、跟进状态和截止时间</p>
      </div>

      <section class="todo-summary" aria-label="任务概览">
        <div class="summary-item summary-active">
          <i class="ti ti-list-check"></i>
          <div>
            <span>待跟进</span>
            <strong>{{ activeCount }}</strong>
          </div>
        </div>
        <div class="summary-item summary-overdue">
          <i class="ti ti-alert-triangle"></i>
          <div>
            <span>已逾期</span>
            <strong>{{ overdueCount }}</strong>
          </div>
        </div>
        <div class="summary-item summary-done">
          <i class="ti ti-circle-check"></i>
          <div>
            <span>已完成</span>
            <strong>{{ doneCount }}</strong>
          </div>
        </div>
      </section>

      <Button icon="ti ti-plus" label="新增任务" @click="openCreate()" />
    </header>

    <section class="todo-toolbar" aria-label="任务筛选">
      <div class="toolbar-search">
        <SearchBox v-model="filters.search" placeholder="搜索任务标题、描述、负责人" />
      </div>
      <div class="toolbar-filters">
        <Select v-model="filters.priority" :options="priorityOptions" placeholder="所有优先级" option-label="label" option-value="value" class="filter-select" />
        <Select v-model="filters.assignee" :options="assigneeOptions" placeholder="所有负责人" option-label="label" option-value="value" class="filter-select" />
        <DatePicker v-model="filters.dueFrom" placeholder="开始日期" date-format="yy-mm-dd" show-icon class="date-filter" />
        <DatePicker v-model="filters.dueTo" placeholder="结束日期" date-format="yy-mm-dd" show-icon class="date-filter" />
      </div>
    </section>

    <section class="todo-board-shell">
      <div class="board-heading">
        <div>
          <h2>任务看板</h2>
          <p>按状态安排工作，直接拖拽任务即可更新进度</p>
        </div>
        <span><i class="ti ti-arrows-move"></i> 支持跨列拖拽</span>
      </div>

      <section class="todo-board" :class="{ 'is-loading': loading }">
        <article v-for="column in columns" :key="column.status" class="todo-column" :class="`is-${column.tone}`">
          <header class="column-header">
            <div>
              <i :class="column.icon"></i>
              <span>{{ column.title }}</span>
              <b>{{ boardState[column.status].length }}</b>
            </div>
            <button type="button" class="column-add" @click="openCreate(column.status)">
              <i class="ti ti-plus"></i>
            </button>
          </header>

          <draggable
            v-model="boardState[column.status]"
            item-key="id"
            group="todo"
            class="task-list"
            ghost-class="task-ghost"
            drag-class="task-drag"
            @change="onDragChange(column.status, boardState[column.status])"
          >
            <template #item="{ element: task }">
              <div class="task-card" :class="[priorityClass(task.priority), { done: task.status === 'DONE', overdue: isOverdue(task) }]">
                <div class="task-card-top">
                  <span class="priority-pill" :class="priorityClass(task.priority)">
                    {{ priorityLabel(task.priority) }}
                  </span>
                  <button type="button" class="icon-btn" @click="openEdit(task)">
                    <i class="ti ti-edit"></i>
                  </button>
                </div>
                <h3>{{ task.title }}</h3>
                <p v-if="task.description">{{ task.description }}</p>
                <div class="task-meta">
                  <span :class="{ danger: isOverdue(task) }"><i class="ti ti-calendar"></i>{{ dueLabel(task) }}</span>
                  <span><i class="ti ti-user"></i>{{ task.assignee || '未分配' }}</span>
                </div>
              </div>
            </template>
            <template #footer>
              <button v-if="boardState[column.status].length === 0" type="button" class="empty-column" @click="openCreate(column.status)">
                <i class="ti ti-plus"></i>
                添加任务
              </button>
            </template>
          </draggable>
        </article>
      </section>
    </section>

    <Dialog v-model:visible="dialogVisible" modal :draggable="false" :closable="false" :style="{ width: '560px', maxWidth: 'calc(100vw - 32px)' }"
            class="todo-task-dialog" :pt="{ header: { class: 'todo-dialog-header-wrap' }, content: { class: 'todo-dialog-content' }, footer: { class: 'todo-dialog-footer' } }">
      <template #header>
        <div class="todo-dialog-header">
          <div class="todo-dialog-icon" :class="editingTask ? 'edit' : 'create'">
            <i :class="editingTask ? 'ti ti-edit' : 'ti ti-plus'"></i>
          </div>
          <div>
            <h2>{{ editingTask ? '编辑任务' : '新增任务' }}</h2>
            <p>{{ editingTask ? '调整任务内容、状态和截止日期' : '创建一条新的工作待办并安排跟进状态' }}</p>
          </div>
        </div>
      </template>

      <div class="task-form">
        <label class="task-field task-field-title">
          <span>标题 <b>*</b></span>
          <InputText v-model="form.title" autofocus class="full" @keyup.enter="saveTask" />
        </label>
        <label class="task-field">
          <span>描述</span>
          <Textarea v-model="form.description" rows="3" auto-resize class="full" />
        </label>
        <div class="form-grid">
          <label class="task-field">
            <span>状态</span>
            <Select v-model="form.status" :options="statusOptions" option-label="label" option-value="value" class="full" />
          </label>
          <label class="task-field">
            <span>优先级</span>
            <Select v-model="form.priority" :options="priorityOptions.slice(1)" option-label="label" option-value="value" class="full" />
          </label>
        </div>
        <div class="form-grid">
          <label class="task-field">
            <span>负责人</span>
            <Select v-model="form.assignee" :options="employeeOptions" option-label="label" option-value="value" class="full" placeholder="请选择" show-clear />
          </label>
          <label class="task-field">
            <span>截止日期</span>
            <DatePicker
              :model-value="isoToDate(form.dueDate)"
              date-format="yy-mm-dd"
              show-icon
              class="full"
              @update:model-value="form.dueDate = dateToIso($event as Date | null) || null"
            />
          </label>
        </div>
      </div>
      <template #footer>
        <div class="todo-dialog-footer-inner">
          <Button v-if="editingTask" label="删除" icon="ti ti-trash" severity="danger" outlined class="task-delete-btn" @click="removeTask(editingTask); dialogVisible = false" />
          <span v-else class="task-footer-hint"><i class="ti ti-info-circle"></i>保存后会显示在对应状态列</span>
          <div class="task-footer-actions">
            <Button label="取消" severity="secondary" outlined class="task-cancel-btn" @click="dialogVisible = false" />
            <Button label="保存任务" icon="ti ti-device-floppy" :loading="saving" class="task-save-btn" @click="saveTask" />
          </div>
        </div>
      </template>
    </Dialog>
  </div>
</template>

<style scoped>
.todo-page {
  height: 100%;
  overflow: auto;
  padding: 18px 20px 24px;
  background: var(--color-canvas, #f8f6f0);
  color: var(--color-ink, #201515);
}
.todo-workspace-header {
  display: grid;
  grid-template-columns: minmax(230px, 1fr) auto auto;
  align-items: center;
  gap: 20px;
  margin-bottom: 12px;
  padding: 14px 16px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-lg, 10px);
  background: #fff;
  box-shadow: var(--shadow-card, 0 1px 3px rgba(32, 21, 21, .06));
}
.todo-title-block {
  min-width: 0;
}
.page-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--text-tertiary, #868C98);
  font-size: 11px;
  font-weight: 500;
}
.page-eyebrow i {
  color: var(--color-primary, #ff4f00);
  font-size: 14px;
}
.todo-title-block h1 {
  margin: 0;
  margin-top: 2px;
  color: var(--text-primary, #272835);
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 0;
}
.todo-title-block p {
  margin: 3px 0 0;
  color: var(--text-secondary, #525866);
  font-size: 12px;
  font-weight: 400;
}
.todo-workspace-header :deep(.p-button) {
  height: 34px;
  border-color: var(--color-primary, #ff4f00);
  background: var(--color-primary, #ff4f00);
  box-shadow: none;
  font-size: 13px;
  font-weight: 500;
}
.todo-summary {
  display: flex;
  align-items: center;
  gap: 0;
  margin: 0;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 8px);
  overflow: hidden;
}
.summary-item {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 98px;
  padding: 7px 10px;
  border-right: 1px solid var(--color-mute, #d8d3c5);
  background: #fff;
}
.summary-item:last-child {
  border-right: 0;
}
.summary-item > i {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 6px;
  background: var(--color-primary-soft, #fff3ec);
  color: var(--color-primary, #ff4f00);
  font-size: 14px;
}
.summary-item span {
  display: block;
  color: var(--color-body-mid, #525252);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.1;
}
.summary-item strong {
  display: block;
  margin-top: 2px;
  color: var(--color-ink, #201515);
  font-family: var(--font-mono);
  font-size: 18px;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
.summary-overdue > i { background: var(--status-warning-bg); color: var(--status-warning-solid); }
.summary-overdue strong { color: var(--status-warning-solid); }
.summary-done > i { background: var(--status-success-bg); color: var(--status-success-solid); }
.summary-done strong { color: var(--status-success-solid); }
.todo-toolbar {
  display: grid;
  grid-template-columns: minmax(240px, 1fr) auto;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
  padding: 9px 10px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 8px);
  background: #fff;
  box-shadow: var(--shadow-card, 0 1px 3px rgba(32, 21, 21, .06));
}
.toolbar-search :deep(.pm-search-box) {
  display: flex;
  width: 100%;
  max-width: none;
}
.toolbar-filters {
  display: grid;
  grid-template-columns: repeat(4, 138px);
  gap: 8px;
}
.todo-toolbar :deep(.p-inputtext),
.todo-toolbar :deep(.p-select),
.todo-toolbar :deep(.p-datepicker) {
  height: 32px;
  border-color: var(--color-mute, #d8d3c5);
}
.todo-toolbar :deep(.p-inputtext),
.todo-toolbar :deep(.p-select-label) {
  font-size: 12px;
  font-weight: 600;
}
.filter-select,
.date-filter {
  width: 100%;
}
.todo-board-shell {
  min-width: 0;
  padding: 12px;
  overflow-x: auto;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-lg, 10px);
  background: #fff;
  box-shadow: var(--shadow-card, 0 1px 3px rgba(32, 21, 21, .06));
}
.board-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 2px 11px;
}
.board-heading h2 {
  margin: 0;
  color: var(--color-ink, #201515);
  font-size: 14px;
  font-weight: 600;
}
.board-heading p,
.board-heading > span {
  margin: 3px 0 0;
  color: var(--color-body-mid, #525252);
  font-size: 12px;
  font-weight: 400;
}
.board-heading > span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
  margin: 0;
}
.board-heading > span i { color: var(--color-primary, #ff4f00); font-size: 13px; }
.todo-board {
  display: grid;
  grid-template-columns: repeat(3, minmax(270px, 1fr));
  gap: 12px;
  min-width: 834px;
  align-items: stretch;
}
.todo-board.is-loading {
  opacity: .65;
  pointer-events: none;
}
.todo-column {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 8px);
  background: var(--color-canvas-soft, #f4efe9);
}
.column-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 9px 10px;
  border-bottom: 1px solid var(--color-mute, #d8d3c5);
  background: #fff;
}
.column-header > div {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: var(--color-ink, #201515);
  font-size: 12px;
  font-weight: 600;
}
.column-header i {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border-radius: 6px;
  background: var(--color-canvas-soft, #f4efe9);
  color: var(--color-body, #383838);
  font-size: 14px;
}
.column-header b {
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: var(--radius-pill, 9999px);
  background: var(--color-canvas-soft, #f4efe9);
  color: var(--color-ink, #201515);
  line-height: 18px;
  text-align: center;
  font-size: 12px;
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.is-todo .column-header i { background: var(--color-canvas-soft, #f4efe9); color: var(--color-body, #383838); }
.is-progress .column-header i { background: var(--color-primary-soft, #fff3ec); color: var(--color-primary, #ff4f00); }
.is-done .column-header i { background: var(--status-success-bg); color: var(--status-success-solid); }
.is-progress .column-header b { background: var(--color-primary-soft, #fff3ec); color: var(--color-primary, #ff4f00); }
.is-done .column-header b { background: var(--status-success-bg); color: var(--status-success-solid); }
.column-add,
.icon-btn {
  width: 26px;
  height: 26px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--color-body-mid, #525252);
  cursor: pointer;
  transition: all .15s ease;
}
.column-add:hover,
.icon-btn:hover {
  background: var(--color-primary-soft, #fff3ec);
  color: var(--color-primary, #ff4f00);
}
.task-list {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: max(360px, calc(100vh - 335px));
  max-height: calc(100vh - 245px);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 10px;
  background: var(--color-canvas, #f8f6f0);
}
.task-list::-webkit-scrollbar {
  width: 7px;
}
.task-list::-webkit-scrollbar-track {
  background: transparent;
  border-radius: 999px;
}
.task-list::-webkit-scrollbar-thumb {
  background: var(--color-mute, #d8d3c5);
  border-radius: 999px;
  border: 2px solid var(--color-canvas, #f8f6f0);
}
.task-list::-webkit-scrollbar-thumb:hover {
  background: var(--color-body-mid, #525252);
}
.task-card {
  position: relative;
  padding: 11px 11px 11px 14px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 6px);
  background: #fff;
  cursor: grab;
  transition: transform .15s ease, box-shadow .15s ease, border-color .15s ease;
}
.task-card::before {
  content: '';
  position: absolute;
  left: 0;
  top: 10px;
  bottom: 10px;
  width: 3px;
  border-radius: 0 4px 4px 0;
  background: var(--color-mute, #d8d3c5);
}
.task-card.priority-high::before { background: var(--status-danger-solid, #dc2626); }
.task-card.priority-medium::before { background: var(--color-primary, #ff4f00); }
.task-card.priority-low::before { background: var(--status-success-solid, #16a34a); }
.task-card:hover {
  transform: translateY(-1px);
  border-color: var(--color-primary, #ff4f00);
  box-shadow: var(--shadow-card, 0 1px 3px rgba(32, 21, 21, .06));
}
.task-card.done {
  background: var(--color-canvas-soft, #f4efe9);
  opacity: .82;
}
.task-card.overdue {
  border-color: var(--status-danger-border);
  background: var(--status-danger-bg);
}
.task-card-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}
.priority-pill {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 7px;
  border-radius: var(--radius-pill, 9999px);
  font-size: 11px;
  font-weight: 500;
  border: 1px solid transparent;
}
.priority-high {
  background: var(--status-danger-bg);
  color: var(--status-danger-text);
  border-color: var(--status-danger-border);
}
.priority-medium {
  background: var(--color-primary-soft, #fff3ec);
  color: var(--color-primary, #ff4f00);
  border-color: var(--color-primary-soft);
}
.priority-low {
  background: var(--status-success-bg);
  color: var(--status-success-text);
  border-color: var(--status-success-border);
}
.task-card h3 {
  margin: 0;
  color: var(--text-primary, #272835);
  font-size: 13px;
  line-height: 1.35;
  font-weight: 600;
}
.task-card.done h3 {
  color: var(--text-secondary, #525866);
  text-decoration: line-through;
}
.task-card p {
  display: -webkit-box;
  margin: 6px 0 0;
  overflow: hidden;
  color: var(--text-secondary, #525866);
  font-size: 12px;
  line-height: 1.4;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.task-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 10px;
  color: var(--text-secondary, #525866);
  font-size: 12px;
}
.task-meta span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  max-width: 50%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.task-meta .danger {
  color: var(--status-danger-solid, #dc2626);
  font-weight: 600;
}
.empty-column {
  min-height: 64px;
  border: 1px dashed var(--color-mute, #d8d3c5);
  border-radius: 6px;
  background: rgba(255,255,255,.72);
  color: var(--color-body-mid, #525252);
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
  transition: all .15s ease;
}
.empty-column:hover {
  border-color: var(--color-primary, #ff4f00);
  background: var(--color-primary-soft, #fff3ec);
  color: var(--color-primary, #ff4f00);
}
.task-ghost {
  opacity: .45;
}
.task-drag {
  cursor: grabbing;
}
:deep(.todo-task-dialog) {
  border-radius: 12px;
  overflow: hidden;
  box-shadow: 0 22px 55px rgba(32, 21, 21, .22);
}
:deep(.todo-dialog-header-wrap) {
  padding: 0 !important;
  border-bottom: 0;
  background: transparent;
}
:deep(.todo-dialog-content) {
  padding: 18px 22px 4px !important;
  background: var(--color-canvas, #f8f6f0);
}
:deep(.todo-dialog-footer) {
  padding: 14px 22px 20px !important;
  border-top: 0;
  background: var(--color-canvas, #f8f6f0);
}
.todo-dialog-header {
  display: flex;
  align-items: center;
  gap: 13px;
  width: 100%;
  padding: 20px 22px 18px;
  background: var(--color-canvas-soft, #f4efe9);
  border-bottom: 1px solid var(--color-mute, #d8d3c5);
}
.todo-dialog-icon {
  width: 42px;
  height: 42px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 10px;
  color: #fff;
  box-shadow: 0 10px 20px rgba(255, 79, 0, .18);
}
.todo-dialog-icon.create {
  background: linear-gradient(135deg, #ff7536, #ff4f00);
}
.todo-dialog-icon.edit {
  background: linear-gradient(135deg, #ff8952, #ff4f00);
}
.todo-dialog-icon i {
  font-size: 20px;
}
.todo-dialog-header h2 {
  margin: 0;
  color: var(--color-ink, #201515);
  font-size: 18px;
  font-weight: 600;
}
.todo-dialog-header p {
  margin: 4px 0 0;
  color: var(--color-body-mid, #525252);
  font-size: 12px;
  font-weight: 600;
}
.task-form {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.task-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 11px 12px;
  border: 1px solid var(--color-mute, #d8d3c5);
  border-radius: var(--radius-md, 8px);
  background: #fff;
  box-shadow: 0 1px 0 rgba(32, 21, 21, .03);
}
.task-field-title {
  border-color: var(--color-primary, #ff4f00);
  background: #fff;
}
.task-field > span {
  color: var(--text-secondary, #525866);
  font-size: 12px;
  line-height: 18px;
  font-weight: 500;
}
.task-field > span b {
  color: var(--status-danger-solid, #dc2626);
  font-weight: 500;
}
.task-field :deep(.p-inputtext),
.task-field :deep(.p-select),
.task-field :deep(.p-datepicker) {
  width: 100%;
}
.task-field-title :deep(.p-inputtext) {
  height: 38px;
  font-size: 13px;
  line-height: 20px;
  font-weight: 500;
}
.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
.todo-dialog-footer-inner {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.task-footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.task-footer-hint {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--color-body-mid, #525252);
  font-size: 12px;
  font-weight: 600;
}
.task-footer-hint i {
  color: var(--color-primary, #ff4f00);
}
:deep(.todo-dialog-footer .p-button) {
  min-width: 98px;
  height: 38px;
  border-radius: 7px;
  font-size: 13px;
  font-weight: 500;
}
:deep(.todo-dialog-footer .task-cancel-btn:not(:disabled)) {
  border-color: var(--color-mute, #d8d3c5);
  background: var(--color-canvas-soft, #f4efe9);
  color: var(--color-body, #383838);
}
:deep(.todo-dialog-footer .task-cancel-btn:not(:disabled):hover) {
  border-color: var(--color-body-mid, #525252);
  background: #eae5d9;
  color: var(--color-ink, #201515);
}
:deep(.todo-dialog-footer .task-save-btn:not(:disabled)) {
  border-color: var(--color-primary, #ff4f00);
  background: var(--color-primary, #ff4f00);
  color: #fff;
  box-shadow: 0 4px 14px rgba(255, 79, 0, .25);
}
:deep(.todo-dialog-footer .task-save-btn:not(:disabled):hover) {
  border-color: var(--color-primary-hover, #e04500);
  background: var(--color-primary-hover, #e04500);
}
:deep(.todo-dialog-footer .task-delete-btn:not(:disabled)) {
  background: #fff;
}
.full {
  width: 100%;
}
@media (max-width: 1180px) {
  .todo-workspace-header {
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .todo-summary {
    grid-column: 1 / -1;
    width: 100%;
  }
  .summary-item {
    flex: 1;
  }
  .todo-toolbar {
    grid-template-columns: minmax(220px, 1fr) auto;
  }
  .toolbar-filters {
    grid-template-columns: repeat(2, 138px);
  }
}
@media (max-width: 760px) {
  .todo-page {
    padding: 14px 12px 18px;
  }
  .todo-workspace-header {
    grid-template-columns: 1fr;
    gap: 12px;
    padding: 13px;
  }
  .todo-summary {
    grid-column: auto;
  }
  .todo-workspace-header :deep(.p-button) {
    justify-self: start;
  }
  .todo-toolbar {
    grid-template-columns: 1fr;
    gap: 9px;
  }
  .toolbar-filters {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .board-heading > span {
    display: none;
  }
}
@media (max-width: 640px) {
  .todo-board {
    grid-template-columns: 1fr;
    min-width: 0;
  }
  .task-list {
    min-height: 320px;
    max-height: none;
  }
  .form-grid {
    grid-template-columns: 1fr;
  }
  .todo-dialog-footer-inner {
    align-items: flex-start;
    flex-direction: column;
  }
  .task-footer-actions {
    width: 100%;
  }
  .task-footer-actions :deep(.p-button) {
    flex: 1;
  }
}
</style>
