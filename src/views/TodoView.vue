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
  { status: 'TODO', title: '待处理', icon: 'clock', tone: 'todo' },
  { status: 'IN_PROGRESS', title: '进行中', icon: 'arrow-clockwise', tone: 'progress' },
  { status: 'DONE', title: '已完成', icon: 'checkmark-circle', tone: 'done' },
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
  <div class="todo-page" role="main" aria-label="待办事项看板">
    <header class="todo-workspace-header">
      <div class="todo-title-block">
        <span class="page-eyebrow"><FluentIcon name="checklist" :size="14" /> 工作安排</span>
        <h1>待办事项</h1>
        <p>管理日常工作任务、跟进状态和截止时间</p>
      </div>

      <section class="todo-summary" aria-label="任务概览">
        <div class="summary-item summary-active">
          <FluentIcon name="checklist" :size="18" />
          <div>
            <span>待跟进</span>
            <strong>{{ activeCount }}</strong>
          </div>
        </div>
        <div class="summary-item summary-overdue">
          <FluentIcon name="warning" :size="18" />
          <div>
            <span>已逾期</span>
            <strong>{{ overdueCount }}</strong>
          </div>
        </div>
        <div class="summary-item summary-done">
          <FluentIcon name="checkmark-circle" :size="18" />
          <div>
            <span>已完成</span>
            <strong>{{ doneCount }}</strong>
          </div>
        </div>
      </section>

      <Button class="todo-create-btn" @click="openCreate()">
        <FluentIcon name="add" :size="14" />
        <span>新增任务</span>
      </Button>
    </header>

    <section class="todo-toolbar" aria-label="任务筛选">
      <div class="toolbar-search">
        <SearchBox v-model="filters.search" placeholder="搜索任务标题、描述、负责人" />
      </div>
      <div class="toolbar-filters">
        <Select v-model="filters.priority" :options="priorityOptions" placeholder="所有优先级" option-label="label" option-value="value" aria-label="按优先级筛选" class="filter-select" />
        <Select v-model="filters.assignee" :options="assigneeOptions" placeholder="所有负责人" option-label="label" option-value="value" aria-label="按负责人筛选" class="filter-select" />
        <DatePicker v-model="filters.dueFrom" placeholder="开始日期" date-format="yy-mm-dd" show-icon aria-label="截止开始日期" class="date-filter" />
        <DatePicker v-model="filters.dueTo" placeholder="结束日期" date-format="yy-mm-dd" show-icon aria-label="截止结束日期" class="date-filter" />
      </div>
    </section>

    <section class="todo-board-shell">
      <div class="board-heading">
        <div>
          <h2>任务看板</h2>
          <p>按状态安排工作，直接拖拽任务即可更新进度</p>
        </div>
        <span><FluentIcon name="arrow-swap" :size="14" /> 支持跨列拖拽</span>
      </div>

      <section class="todo-board" :class="{ 'is-loading': loading }">
        <article
          v-for="column in columns"
          :key="column.status"
          class="todo-column"
          :class="`is-${column.tone}`"
          :aria-labelledby="`col-head-${column.status}`"
        >
          <header class="column-header" :id="`col-head-${column.status}`">
            <div>
              <FluentIcon :name="column.icon" :size="16" />
              <span>{{ column.title }}</span>
              <b>{{ boardState[column.status].length }}</b>
            </div>
            <button
              type="button"
              class="column-add"
              :title="`在「${column.title}」添加任务`"
              :aria-label="`在「${column.title}」添加任务`"
              @click="openCreate(column.status)"
            >
              <FluentIcon name="add" :size="14" />
            </button>
          </header>

          <draggable
            v-model="boardState[column.status]"
            item-key="id"
            group="todo"
            role="list"
            :aria-label="`${column.title}任务列表`"
            class="task-list"
            ghost-class="task-ghost"
            drag-class="task-drag"
            @change="onDragChange(column.status, boardState[column.status])"
          >
            <template #item="{ element: task }">
              <div
                class="task-card"
                role="listitem"
                tabindex="0"
                :class="[priorityClass(task.priority), { done: task.status === 'DONE', overdue: isOverdue(task) }]"
              >
                <div class="task-card-top">
                  <span class="priority-pill" :class="priorityClass(task.priority)">
                    {{ priorityLabel(task.priority) }}
                  </span>
                  <button
                    type="button"
                    class="icon-btn"
                    :title="`编辑任务: ${task.title}`"
                    :aria-label="`编辑任务 ${task.title}`"
                    @click="openEdit(task)"
                  >
                    <FluentIcon name="edit" :size="14" />
                  </button>
                </div>
                <h3>{{ task.title }}</h3>
                <p v-if="task.description">{{ task.description }}</p>
                <div class="task-meta">
                  <span :class="{ danger: isOverdue(task) }"><FluentIcon name="calendar" :size="12" />{{ dueLabel(task) }}</span>
                  <span><FluentIcon name="person" :size="12" />{{ task.assignee || '未分配' }}</span>
                </div>
              </div>
            </template>
            <template #footer>
              <button
                v-if="boardState[column.status].length === 0"
                type="button"
                class="empty-column"
                :aria-label="`在「${column.title}」添加任务`"
                @click="openCreate(column.status)"
              >
                <FluentIcon name="add" :size="14" />
                添加任务
              </button>
            </template>
          </draggable>
        </article>
      </section>
    </section>

    <Dialog
      v-model:visible="dialogVisible"
      modal
      :draggable="false"
      :closable="false"
      :style="{ width: '540px', maxWidth: 'calc(100vw - 32px)' }"
      class="todo-task-dialog"
      :pt="{
        header: { class: 'todo-dialog-header-wrap' },
        content: { class: 'todo-dialog-content' },
        footer: { class: 'todo-dialog-footer' }
      }"
    >
      <template #header>
        <div class="todo-dialog-header">
          <div class="todo-dialog-icon" :class="editingTask ? 'edit' : 'create'">
            <FluentIcon :name="editingTask ? 'edit' : 'add'" :size="18" />
          </div>
          <div class="todo-dialog-title-group">
            <h2>{{ editingTask ? '编辑任务' : '新增任务' }}</h2>
            <p>{{ editingTask ? '调整任务内容、状态和截止日期' : '创建一条新的工作待办并安排跟进状态' }}</p>
          </div>
        </div>
      </template>

      <div class="task-form">
        <div class="form-item">
          <label class="form-label" for="task-title">标题 <b class="req">*</b></label>
          <InputText id="task-title" v-model="form.title" autofocus placeholder="输入任务标题" class="full" @keyup.enter="saveTask" />
        </div>
        <div class="form-item">
          <label class="form-label" for="task-desc">描述</label>
          <Textarea id="task-desc" v-model="form.description" rows="3" auto-resize placeholder="补充任务详情或跟进说明（可选）" class="full" />
        </div>
        <div class="form-grid">
          <div class="form-item">
            <label class="form-label" for="task-status">状态</label>
            <Select inputId="task-status" v-model="form.status" :options="statusOptions" option-label="label" option-value="value" class="full" />
          </div>
          <div class="form-item">
            <label class="form-label" for="task-priority">优先级</label>
            <Select inputId="task-priority" v-model="form.priority" :options="priorityOptions.slice(1)" option-label="label" option-value="value" class="full" />
          </div>
        </div>
        <div class="form-grid">
          <div class="form-item">
            <label class="form-label" for="task-assignee">负责人</label>
            <Select inputId="task-assignee" v-model="form.assignee" :options="employeeOptions" option-label="label" option-value="value" class="full" placeholder="请选择负责人" show-clear />
          </div>
          <div class="form-item">
            <label class="form-label" for="task-due-date">截止日期</label>
            <DatePicker
              inputId="task-due-date"
              :model-value="isoToDate(form.dueDate)"
              date-format="yy-mm-dd"
              show-icon
              placeholder="选择截止日期"
              class="full"
              @update:model-value="form.dueDate = dateToIso($event as Date | null) || null"
            />
          </div>
        </div>
      </div>
      <template #footer>
        <div class="todo-dialog-footer-inner">
          <Button
            v-if="editingTask"
            severity="danger"
            outlined
            class="task-delete-btn"
            @click="removeTask(editingTask); dialogVisible = false"
          >
            <FluentIcon name="delete" :size="14" />
            <span>删除任务</span>
          </Button>
          <span v-else class="task-footer-hint"><FluentIcon name="info" :size="14" />保存后将同步至看板</span>
          <div class="task-footer-actions">
            <Button label="取消" severity="secondary" outlined class="task-cancel-btn" @click="dialogVisible = false" />
            <Button :loading="saving" class="task-save-btn" @click="saveTask">
              <FluentIcon :name="saving ? 'sync' : 'save'" :size="14" :class="{ spin: saving }" />
              <span>保存任务</span>
            </Button>
          </div>
        </div>
      </template>
    </Dialog>
  </div>
</template>

<style scoped>
/* ==========================================================================
   MICROSOFT FLUENT 2 DESIGN SYSTEM TOKENS
   Workspace: Todo Board (待办看板)
   ========================================================================== */
.todo-page {
  /* ── Fluent 2 Brand Tokens ── */
  --fui-brand: #0F6CBD;
  --fui-brand-hover: #115EA3;
  --fui-brand-pressed: #0C3B5E;
  --fui-brand-subtle: #EBF3FC;
  --fui-brand-subtle-hover: #CFE4FA;
  --fui-brand-border: #B4D6FA;
  --fui-brand-foreground: #0F6CBD;
  --fui-on-brand: #FFFFFF;

  /* ── Fluent 2 Neutral Backgrounds ── */
  --fui-neutral-bg-1: #FFFFFF;
  --fui-neutral-bg-2: #FAFAFA;
  --fui-neutral-bg-3: #F5F5F5;
  --fui-neutral-bg-4: #F0F0F0;
  --fui-neutral-bg-5: #EBEBEB;
  --fui-neutral-hover: rgba(0, 0, 0, 0.035);
  --fui-neutral-pressed: rgba(0, 0, 0, 0.06);
  --fui-neutral-selected: #EBF3FC;

  /* ── Fluent 2 Neutral Text ── */
  --fui-text-1: #242424;
  --fui-text-2: #424242;
  --fui-text-3: #616161;
  --fui-text-disabled: #A6A6A6;

  /* ── Fluent 2 Neutral Strokes ── */
  --fui-stroke-1: #D1D1D1;
  --fui-stroke-2: #E5E5E5;
  --fui-stroke-subtle: #F0F0F0;
  --fui-stroke-focus-1: #000000;
  --fui-stroke-focus-2: #FFFFFF;

  /* ── Fluent 2 Semantic Status Colors ── */
  --fui-status-success-bg: #DFF6DD;
  --fui-status-success-fg: #0E700E;
  --fui-status-success-stroke: #B1E5AF;

  --fui-status-warning-bg: #FFF4CE;
  --fui-status-warning-fg: #835B00;
  --fui-status-warning-stroke: #FFE17B;

  --fui-status-danger-bg: #FDF3F4;
  --fui-status-danger-fg: #BC1010;
  --fui-status-danger-stroke: #F8B6BC;

  --fui-status-info-bg: #EFF6FC;
  --fui-status-info-fg: #0F6CBD;
  --fui-status-info-stroke: #B8D9F8;

  /* ── Fluent 2 Elevation & Shadows (参照 LogView.vue) ── */
  --fui-shadow-subtle: 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04);
  --fui-shadow-card: 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04);
  --fui-shadow-flyout: 0 2px 6px rgba(0, 0, 0, 0.06), 0 0 1px rgba(0, 0, 0, 0.04);
  --fui-shadow-dialog: 0 0 8px rgba(0, 0, 0, 0.06), 0 16px 32px rgba(0, 0, 0, 0.08);

  /* ── Fluent 2 Radii Ramp ── */
  --fui-radius-none: 0;
  --fui-radius-sm: 2px;
  --fui-radius-md: 4px;
  --fui-radius-lg: 8px;
  --fui-radius-xl: 12px;
  --fui-radius-full: 9999px;

  /* ── Font Stacks ── */
  --fui-font-base: var(--font-ui, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  --fui-font-number: var(--font-ui, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif);

  height: 100%;
  overflow: auto;
  padding: 16px 20px 24px;
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-1);
  font-family: var(--fui-font-base);
  box-sizing: border-box;
  -webkit-font-smoothing: antialiased;
}

:global(.dark) .todo-page,
:global([data-theme="dark"]) .todo-page {
  --fui-brand: #479EF5;
  --fui-brand-hover: #62ABF5;
  --fui-brand-pressed: #2886DE;
  --fui-brand-subtle: #0E2942;
  --fui-brand-subtle-hover: #12385C;
  --fui-brand-border: #1E4976;
  --fui-brand-foreground: #479EF5;
  --fui-on-brand: #FFFFFF;

  --fui-neutral-bg-1: #242424;
  --fui-neutral-bg-2: #1F1F1F;
  --fui-neutral-bg-3: #141414;
  --fui-neutral-bg-4: #0C0C0C;
  --fui-neutral-bg-5: #2E2E2E;
  --fui-neutral-hover: rgba(255, 255, 255, 0.05);
  --fui-neutral-pressed: rgba(255, 255, 255, 0.08);
  --fui-neutral-selected: #0E2942;

  --fui-text-1: #FFFFFF;
  --fui-text-2: #D6D6D6;
  --fui-text-3: #ADADAD;
  --fui-text-disabled: #5C5C5C;

  --fui-stroke-1: #525252;
  --fui-stroke-2: #383838;
  --fui-stroke-subtle: #292929;
  --fui-stroke-focus-1: #FFFFFF;
  --fui-stroke-focus-2: #000000;

  --fui-status-success-bg: #0B2912;
  --fui-status-success-fg: #54B054;
  --fui-status-success-stroke: #1B5E28;

  --fui-status-warning-bg: #2B2004;
  --fui-status-warning-fg: #FCE183;
  --fui-status-warning-stroke: #6B531D;

  --fui-status-danger-bg: #381316;
  --fui-status-danger-fg: #F8727E;
  --fui-status-danger-stroke: #782229;

  --fui-status-info-bg: #0A243D;
  --fui-status-info-fg: #6EB3F7;
  --fui-status-info-stroke: #164877;

  --fui-shadow-subtle: 0 1px 3px rgba(0, 0, 0, 0.28), 0 0 1px rgba(0, 0, 0, 0.24);
  --fui-shadow-card: 0 1px 3px rgba(0, 0, 0, 0.28), 0 0 1px rgba(0, 0, 0, 0.24);
  --fui-shadow-flyout: 0 2px 6px rgba(0, 0, 0, 0.36), 0 0 1px rgba(0, 0, 0, 0.24);
  --fui-shadow-dialog: 0 0 8px rgba(0, 0, 0, 0.28), 0 16px 32px rgba(0, 0, 0, 0.36);
}

/* ── Workspace Header ── */
.todo-workspace-header {
  display: grid;
  grid-template-columns: minmax(230px, 1fr) auto auto;
  align-items: center;
  gap: 16px;
  margin-bottom: 12px;
  padding: 12px 16px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
}

.todo-title-block {
  min-width: 0;
}

.page-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--fui-text-3);
  font-size: 11px;
  font-weight: 500;
}

.page-eyebrow i {
  color: var(--fui-brand);
  font-size: 14px;
}

.todo-title-block h1 {
  margin: 2px 0 0;
  color: var(--fui-text-1);
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 0;
}

.todo-title-block p {
  margin: 2px 0 0;
  color: var(--fui-text-3);
  font-size: 12px;
  font-weight: 400;
}

:deep(.todo-create-btn.p-button) {
  height: 32px;
  padding: 0 14px;
  border-color: var(--fui-brand) !important;
  background: var(--fui-brand) !important;
  color: var(--fui-on-brand) !important;
  border-radius: var(--fui-radius-md) !important;
  box-shadow: none !important;
  font-size: 12px;
  font-weight: 600;
  gap: 6px;
  transition: background-color 120ms ease, border-color 120ms ease;
}

:deep(.todo-create-btn.p-button:hover) {
  border-color: var(--fui-brand-hover) !important;
  background: var(--fui-brand-hover) !important;
}

/* ── KPI Summary Cards ── */
.todo-summary {
  display: flex;
  align-items: center;
  gap: 0;
  margin: 0;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  overflow: hidden;
  box-shadow: var(--fui-shadow-card);
}

.summary-item {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 96px;
  padding: 6px 12px;
  border-right: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-1);
}

.summary-item:last-child {
  border-right: 0;
}

.summary-item > i {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: var(--fui-radius-md);
  font-size: 14px;
}

.summary-active > i {
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.summary-overdue > i {
  background: var(--fui-status-danger-bg);
  color: var(--fui-status-danger-fg);
}

.summary-done > i {
  background: var(--fui-status-success-bg);
  color: var(--fui-status-success-fg);
}

.summary-item span {
  display: block;
  color: var(--fui-text-3);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.1;
}

.summary-item strong {
  display: block;
  margin-top: 2px;
  color: var(--fui-text-1);
  font-family: var(--fui-font-number);
  font-size: 16px;
  font-weight: 600;
  line-height: 1;
  letter-spacing: -0.3px;
  font-variant-numeric: tabular-nums;
}

.summary-overdue strong {
  color: var(--fui-status-danger-fg);
}

.summary-done strong {
  color: var(--fui-status-success-fg);
}

/* ── Toolbar & Filter Controls ── */
.todo-toolbar {
  display: grid;
  grid-template-columns: minmax(240px, 1fr) auto;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
  padding: 8px 12px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
}

.toolbar-search :deep(.pm-search-box) {
  display: flex;
  width: 100%;
  max-width: none;
}

.toolbar-filters {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.filter-select,
.date-filter {
  width: 136px;
}

:deep(.filter-select.p-select),
:deep(.date-filter.p-datepicker) {
  height: 32px !important;
  border: 1px solid var(--fui-stroke-1) !important;
  border-radius: var(--fui-radius-md) !important;
  background: var(--fui-neutral-bg-1) !important;
  box-shadow: none !important;
  outline: none !important;
  box-sizing: border-box !important;
  transition: border-color 120ms ease;
}

:deep(.date-filter.p-datepicker) {
  display: inline-flex !important;
  align-items: center !important;
  overflow: hidden !important;
}

:deep(.date-filter.p-datepicker .p-inputtext) {
  height: 100% !important;
  border: none !important;
  background: transparent !important;
  color: var(--fui-text-1) !important;
  font-size: 12px !important;
  font-weight: 600 !important;
  padding: 0 8px !important;
  box-shadow: none !important;
  outline: none !important;
}

:deep(.date-filter .p-datepicker-dropdown) {
  border: none !important;
  background: transparent !important;
  color: var(--fui-text-3) !important;
}

:deep(.filter-select.p-select:hover),
:deep(.date-filter.p-datepicker:hover) {
  border-color: var(--fui-text-3) !important;
}

:deep(.filter-select.p-select.p-focus),
:deep(.filter-select.p-select:focus-within),
:deep(.date-filter.p-datepicker:focus-within) {
  border-color: var(--fui-brand) !important;
  box-shadow: none !important;
  outline: none !important;
}

:deep(.filter-select .p-select-label) {
  padding: 0 8px !important;
  display: flex;
  align-items: center;
  font-size: 12px !important;
  font-weight: 600 !important;
  color: var(--fui-text-1) !important;
}

:deep(.filter-select .p-select-dropdown) {
  color: var(--fui-text-3) !important;
}

/* ── Board Container ── */
.todo-board-shell {
  min-width: 0;
  padding: 14px 16px;
  overflow-x: auto;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
}

.board-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 2px 12px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  margin-bottom: 12px;
}

.board-heading h2 {
  margin: 0;
  color: var(--fui-text-1);
  font-size: 14px;
  font-weight: 600;
}

.board-heading p {
  margin: 2px 0 0;
  color: var(--fui-text-3);
  font-size: 12px;
  font-weight: 400;
}

.board-heading > span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--fui-text-3);
  font-size: 12px;
  font-weight: 500;
}

.board-heading > span i {
  color: var(--fui-brand);
  font-size: 13px;
}

.todo-board {
  display: grid;
  grid-template-columns: repeat(3, minmax(270px, 1fr));
  gap: 14px;
  min-width: 840px;
  align-items: stretch;
}

.todo-board.is-loading {
  opacity: .65;
  pointer-events: none;
}

/* ── Column ── */
.todo-column {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-2);
}

.column-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-bottom: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-1);
}

.column-header > div {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--fui-text-1);
  font-size: 13px;
  font-weight: 600;
}

.column-header i {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: var(--fui-radius-md);
  font-size: 13px;
}

.is-todo .column-header i {
  background: var(--fui-neutral-bg-4);
  color: var(--fui-text-2);
}

.is-progress .column-header i {
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.is-done .column-header i {
  background: var(--fui-status-success-bg);
  color: var(--fui-status-success-fg);
}

.column-header b {
  min-width: 20px;
  height: 18px;
  padding: 0 6px;
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-4);
  color: var(--fui-text-2);
  line-height: 18px;
  text-align: center;
  font-size: 11px;
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
}

.is-progress .column-header b {
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.is-done .column-header b {
  background: var(--fui-status-success-bg);
  color: var(--fui-status-success-fg);
}

.column-add,
.icon-btn {
  width: 26px;
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
  transition: all 120ms ease;
}

.column-add:hover,
.icon-btn:hover {
  background: var(--fui-neutral-hover);
  color: var(--fui-text-1);
  border-color: var(--fui-stroke-2);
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
  background: var(--fui-neutral-bg-2);
}

.task-list::-webkit-scrollbar {
  width: 6px;
}

.task-list::-webkit-scrollbar-track {
  background: transparent;
}

.task-list::-webkit-scrollbar-thumb {
  background: var(--fui-stroke-1);
  border-radius: var(--fui-radius-full);
}

.task-list::-webkit-scrollbar-thumb:hover {
  background: var(--fui-text-3);
}

/* ── Task Card ── */
.task-card {
  position: relative;
  padding: 10px 12px 10px 14px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-card);
  cursor: grab;
  transition: transform 120ms ease, box-shadow 120ms ease, border-color 120ms ease;
}

.task-card::before {
  content: '';
  position: absolute;
  left: 0;
  top: 8px;
  bottom: 8px;
  width: 3px;
  border-radius: 0 var(--fui-radius-sm) var(--fui-radius-sm) 0;
  background: var(--fui-stroke-1);
}

.task-card.priority-high::before {
  background: var(--fui-status-danger-fg);
}

.task-card.priority-medium::before {
  background: var(--fui-status-warning-fg);
}

.task-card.priority-low::before {
  background: var(--fui-status-success-fg);
}

.task-card:hover {
  transform: translateY(-1px);
  border-color: var(--fui-stroke-1);
  box-shadow: var(--fui-shadow-flyout);
}

.task-card.done {
  background: var(--fui-neutral-bg-2);
  opacity: .85;
}

.task-card.overdue {
  border-color: var(--fui-status-danger-stroke);
  background: var(--fui-status-danger-bg);
}

.task-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}

.priority-pill {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 6px;
  border-radius: var(--fui-radius-full);
  font-size: 11px;
  font-weight: 600;
  border: 1px solid transparent;
  line-height: 18px;
}

.priority-high {
  background: var(--fui-status-danger-bg);
  color: var(--fui-status-danger-fg);
  border-color: var(--fui-status-danger-stroke);
}

.priority-medium {
  background: var(--fui-status-warning-bg);
  color: var(--fui-status-warning-fg);
  border-color: var(--fui-status-warning-stroke);
}

.priority-low {
  background: var(--fui-status-success-bg);
  color: var(--fui-status-success-fg);
  border-color: var(--fui-status-success-stroke);
}

.task-card h3 {
  margin: 0;
  color: var(--fui-text-1);
  font-size: 13px;
  line-height: 1.4;
  font-weight: 600;
}

.task-card.done h3 {
  color: var(--fui-text-3);
  text-decoration: line-through;
}

.task-card p {
  display: -webkit-box;
  margin: 4px 0 0;
  overflow: hidden;
  color: var(--fui-text-2);
  font-size: 12px;
  line-height: 1.45;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.task-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 8px;
  color: var(--fui-text-3);
  font-size: 11px;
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
  color: var(--fui-status-danger-fg);
  font-weight: 600;
}

.empty-column {
  min-height: 60px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px dashed var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-3);
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
  transition: all 120ms ease;
}

.empty-column:hover {
  border-color: var(--fui-brand);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.task-ghost {
  opacity: .85;
  border: 1px dashed var(--fui-brand) !important;
  background: var(--fui-brand-subtle) !important;
  border-radius: var(--fui-radius-lg);
}

.task-drag {
  cursor: grabbing;
}

/* ── Focus-visible Ring (Fluent 2 Standard) ── */
.icon-btn:focus-visible,
.column-add:focus-visible,
.empty-column:focus-visible,
.task-card:focus-visible,
:deep(.p-button:focus-visible) {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: 1px;
  box-shadow: 0 0 0 3px var(--fui-stroke-focus-2) !important;
}

/* ── Fluent 2 Task Dialog (Global Overrides for Teleported Dialog) ── */
:global(.todo-task-dialog.p-dialog) {
  border: 1px solid var(--fui-stroke-2) !important;
  border-radius: var(--fui-radius-lg) !important;
  overflow: hidden !important;
  background: var(--fui-neutral-bg-1) !important;
  box-shadow: var(--fui-shadow-dialog) !important;
  font-family: var(--fui-font-base) !important;
}

:global(.todo-task-dialog .p-dialog-header),
:global(.todo-dialog-header-wrap) {
  padding: 0 !important;
  border-bottom: 1px solid var(--fui-stroke-2) !important;
  background: var(--fui-neutral-bg-1) !important;
}

:global(.todo-task-dialog .p-dialog-content),
:global(.todo-dialog-content) {
  padding: 16px 20px !important;
  background: var(--fui-neutral-bg-1) !important;
}

:global(.todo-task-dialog .p-dialog-footer),
:global(.todo-dialog-footer) {
  padding: 12px 20px !important;
  border-top: 1px solid var(--fui-stroke-2) !important;
  background: var(--fui-neutral-bg-2) !important;
}

:global(.todo-dialog-header) {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 14px 20px;
}

:global(.todo-dialog-icon) {
  width: 36px;
  height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--fui-radius-md) !important;
  background: var(--fui-brand-subtle) !important;
  color: var(--fui-brand) !important;
  font-size: 18px;
}

:global(.todo-dialog-title-group h2) {
  margin: 0;
  color: var(--fui-text-1);
  font-size: 15px;
  font-weight: 600;
  line-height: 22px;
}

:global(.todo-dialog-title-group p) {
  margin: 2px 0 0;
  color: var(--fui-text-3);
  font-size: 12px;
  font-weight: 400;
}

:global(.todo-task-dialog .task-form) {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

:global(.todo-task-dialog .form-item) {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

:global(.todo-task-dialog .form-label) {
  font-size: 12px;
  font-weight: 600;
  color: var(--fui-text-2);
}

:global(.todo-task-dialog .form-label .req) {
  color: var(--fui-status-danger-fg);
}

:global(.todo-task-dialog .form-grid) {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

/* ── Fluent 2 Form Controls within Dialog: Standard Inputs ── */
:global(.todo-task-dialog .task-form > .form-item > .p-inputtext),
:global(.todo-task-dialog .p-select),
:global(.todo-task-dialog .p-textarea),
:global(.todo-task-dialog .p-datepicker) {
  border: 1px solid var(--fui-stroke-1) !important;
  border-radius: var(--fui-radius-md) !important;
  background: var(--fui-neutral-bg-1) !important;
  color: var(--fui-text-1) !important;
  font-size: 13px !important;
  box-shadow: none !important;
  outline: none !important;
  box-sizing: border-box !important;
  transition: border-color 120ms ease;
}

:global(.todo-task-dialog .task-form > .form-item > .p-inputtext),
:global(.todo-task-dialog .p-select),
:global(.todo-task-dialog .p-datepicker) {
  height: 32px !important;
}

:global(.todo-task-dialog .p-textarea) {
  padding: 8px 10px !important;
  line-height: 1.45 !important;
}

:global(.todo-task-dialog .p-select .p-select-label) {
  height: 100% !important;
  padding: 0 8px !important;
  display: flex;
  align-items: center;
  font-size: 13px !important;
  font-weight: 500 !important;
  color: var(--fui-text-1) !important;
}

:global(.todo-task-dialog .p-select .p-select-dropdown) {
  color: var(--fui-text-3) !important;
}

/* ── DatePicker in Dialog (Composed with inner input & dropdown button) ── */
:global(.todo-task-dialog .p-datepicker) {
  display: flex !important;
  align-items: center !important;
  overflow: hidden !important;
  padding: 0 !important;
}

:global(.todo-task-dialog .p-datepicker .p-inputtext) {
  flex: 1 1 auto !important;
  min-width: 0 !important;
  height: 100% !important;
  border: none !important;
  border-radius: 0 !important;
  background: transparent !important;
  padding: 0 8px !important;
  font-size: 13px !important;
  color: var(--fui-text-1) !important;
  box-shadow: none !important;
  outline: none !important;
  box-sizing: border-box !important;
}

:global(.todo-task-dialog .p-datepicker .p-datepicker-dropdown) {
  width: 32px !important;
  height: 100% !important;
  border: none !important;
  background: transparent !important;
  color: var(--fui-text-3) !important;
  border-radius: 0 !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  padding: 0 !important;
  box-shadow: none !important;
  outline: none !important;
}

/* Hover States */
:global(.todo-task-dialog .task-form > .form-item > .p-inputtext:hover),
:global(.todo-task-dialog .p-select:hover),
:global(.todo-task-dialog .p-datepicker:hover),
:global(.todo-task-dialog .p-textarea:hover) {
  border-color: var(--fui-text-3) !important;
}

/* Focus States (Crisp 1px Fluent 2 Brand Border) */
:global(.todo-task-dialog .task-form > .form-item > .p-inputtext:focus),
:global(.todo-task-dialog .p-select.p-focus),
:global(.todo-task-dialog .p-select:focus-within),
:global(.todo-task-dialog .p-datepicker:focus-within),
:global(.todo-task-dialog .p-textarea:focus) {
  border-color: var(--fui-brand) !important;
  box-shadow: none !important;
  outline: none !important;
}

/* Footer Actions */
:global(.todo-dialog-footer-inner) {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

:global(.task-footer-actions) {
  display: flex;
  align-items: center;
  gap: 8px;
}

:global(.task-footer-hint) {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--fui-text-3);
  font-size: 12px;
  font-weight: 500;
}

:global(.task-footer-hint i) {
  color: var(--fui-brand);
}

:global(.todo-task-dialog .task-delete-btn.p-button) {
  height: 32px !important;
  border: 1px solid var(--fui-status-danger-fg) !important;
  color: var(--fui-status-danger-fg) !important;
  background: transparent !important;
  font-size: 12px !important;
  font-weight: 600 !important;
  border-radius: var(--fui-radius-md) !important;
  padding: 0 12px !important;
  box-shadow: none !important;
}

:global(.todo-task-dialog .task-delete-btn.p-button:hover) {
  background: var(--fui-status-danger-bg) !important;
}

:global(.todo-task-dialog .task-cancel-btn.p-button) {
  height: 32px !important;
  border: 1px solid var(--fui-stroke-1) !important;
  background: var(--fui-neutral-bg-1) !important;
  color: var(--fui-text-1) !important;
  font-size: 12px !important;
  font-weight: 600 !important;
  border-radius: var(--fui-radius-md) !important;
  padding: 0 14px !important;
  box-shadow: none !important;
}

:global(.todo-task-dialog .task-cancel-btn.p-button:hover) {
  background: var(--fui-neutral-hover) !important;
  border-color: var(--fui-text-3) !important;
}

:global(.todo-task-dialog .task-save-btn.p-button) {
  height: 32px !important;
  border: 1px solid var(--fui-brand) !important;
  background: var(--fui-brand) !important;
  color: var(--fui-on-brand) !important;
  font-size: 12px !important;
  font-weight: 600 !important;
  border-radius: var(--fui-radius-md) !important;
  padding: 0 16px !important;
  box-shadow: none !important;
}

:global(.todo-task-dialog .task-save-btn.p-button:hover) {
  border-color: var(--fui-brand-hover) !important;
  background: var(--fui-brand-hover) !important;
}

:global(.todo-task-dialog .full) {
  width: 100%;
}

@media (prefers-reduced-motion: reduce) {
  .todo-page *,
  :global(.todo-task-dialog *) {
    animation-duration: .01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: .01ms !important;
  }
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
    padding: 12px;
  }
  .todo-summary {
    grid-column: auto;
  }
  :deep(.todo-create-btn.p-button) {
    justify-self: start;
  }
  .todo-toolbar {
    grid-template-columns: 1fr;
    gap: 9px;
  }
  .toolbar-filters {
    width: 100%;
  }
  .filter-select,
  .date-filter {
    flex: 1 1 calc(50% - 4px);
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
  :global(.todo-task-dialog .form-grid) {
    grid-template-columns: 1fr;
  }
  :global(.todo-dialog-footer-inner) {
    align-items: flex-start;
    flex-direction: column;
  }
  :global(.task-footer-actions) {
    width: 100%;
  }
  :global(.task-footer-actions .p-button) {
    flex: 1;
  }
}
</style>
