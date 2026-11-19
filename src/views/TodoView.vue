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
import FilterBar from '../components/common/FilterBar.vue'
import FilterMenu, { type FilterMenuField } from '../components/common/FilterMenu.vue'
import FilterTag from '../components/common/FilterTag.vue'
import DateRangeFilter from '../components/common/DateRangeFilter.vue'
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
import type { IconName } from '../components/common/icons'

type TodoColumn = {
  status: TodoStatus
  title: string
  icon: IconName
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
  /** 截止日期范围，本地日期 YYYY-MM-DD（DateRangeFilter 给的） */
  dueFrom: undefined as string | undefined,
  dueTo: undefined as string | undefined,
  /** 「＋ 添加筛选 › 截止情况 › 已逾期」：没完成、截止日期早于今天 */
  overdue: false,
})

const hasFilters = computed(() => Boolean(
  filters.search.trim() || filters.priority || filters.assignee || filters.dueFrom || filters.dueTo || filters.overdue,
))

function resetFilters() {
  filters.search = ''
  filters.priority = ''
  filters.assignee = ''
  filters.dueFrom = undefined
  filters.dueTo = undefined
  filters.overdue = false
}

function setDueRange(range: { from?: string; to?: string }) {
  filters.dueFrom = range.from
  filters.dueTo = range.to
}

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

const priorityOptions: Array<{ label: string; value: TodoPriority }> = [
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
  return names.map(name => ({ label: name, value: name }))
})

/* 「＋ 添加筛选」：优先级 / 负责人 / 截止情况，选中的显示成标签 */
const filterFields = computed<FilterMenuField[]>(() => [
  { key: 'priority', label: '优先级', options: priorityOptions, value: filters.priority || undefined },
  { key: 'assignee', label: '负责人', options: assigneeOptions.value, value: filters.assignee || undefined },
  { key: 'due', label: '截止情况', options: [{ label: '已逾期', value: 'overdue' }], value: filters.overdue ? 'overdue' : undefined },
])
function onPickFilter(key: string, value: string) {
  if (key === 'priority') filters.priority = value as TodoPriority
  else if (key === 'assignee') filters.assignee = value
  else filters.overdue = value === 'overdue'
}
const priorityFilterLabel = computed(() => priorityOptions.find(o => o.value === filters.priority)?.label ?? '')
const employeeOptions = computed(() =>
  employees.value.map(employee => ({ label: employee.name, value: employee.name })),
)

const filteredTasks = computed(() => {
  const keyword = filters.search.trim().toLowerCase()
  const dueFrom = filters.dueFrom
  const dueTo = filters.dueTo
  const today = todayIso()
  return tasks.value.filter(task => {
    if (keyword) {
      const text = `${task.title} ${task.description} ${task.assignee}`.toLowerCase()
      if (!text.includes(keyword)) return false
    }
    if (filters.priority && task.priority !== filters.priority) return false
    if (filters.assignee && task.assignee !== filters.assignee) return false
    if (dueFrom && (!task.dueDate || task.dueDate < dueFrom)) return false
    if (dueTo && (!task.dueDate || task.dueDate > dueTo)) return false
    if (filters.overdue && (task.status === 'DONE' || !task.dueDate || task.dueDate >= today)) return false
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
    <header class="page-bar">
      <div class="page-heading">
        <h1>待办事项</h1>
        <p class="heading-desc">管理日常工作任务、跟进状态和截止时间</p>
      </div>

      <div class="stat-chips" aria-label="任务概览">
        <div class="stat-chip" title="尚未完成的任务">
          <span class="stat-label">待跟进</span>
          <span class="stat-value tnum">{{ activeCount }}</span>
        </div>

        <div class="stat-divider"></div>

        <div class="stat-chip" title="已过截止日期且未完成的任务">
          <span class="stat-label">已逾期</span>
          <span class="stat-value tnum" :class="{ danger: overdueCount > 0 }">{{ overdueCount }}</span>
        </div>

        <div class="stat-divider"></div>

        <div class="stat-chip" title="已完成的任务">
          <span class="stat-label">已完成</span>
          <span class="stat-value tnum">{{ doneCount }}</span>
        </div>
      </div>

      <div class="page-actions">
        <Button size="small" class="todo-create-btn" @click="openCreate()">
          <FluentIcon name="add" :size="14" />
          <span>新增任务</span>
        </Button>
      </div>
    </header>

    <FilterBar class="todo-fbar" aria-label="任务筛选" :clearable="hasFilters" @clear="resetFilters">
      <DateRangeFilter
        label="截止日期" tag-label="截止" :presets="['today', 'next-7d', 'week']"
        :from="filters.dueFrom" :to="filters.dueTo" @change="setDueRange"
      />
      <FilterTag v-if="filters.priority" label="优先级" :value="priorityFilterLabel" @clear="filters.priority = ''" />
      <FilterTag v-if="filters.assignee" label="负责人" :value="filters.assignee" @clear="filters.assignee = ''" />
      <FilterTag v-if="filters.overdue" label="截止" value="已逾期" @clear="filters.overdue = false" />
      <FilterMenu :fields="filterFields" @pick="onPickFilter" />
      <template #search>
        <SearchBox v-model="filters.search" placeholder="搜索任务标题、描述、负责人" />
      </template>
    </FilterBar>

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

    <!-- ── Fluent 2 Task Modal (520px Standard Cardless Flat Layout) ── -->
    <Dialog
      v-model:visible="dialogVisible"
      modal
      class="fui-task-dialog"
      :style="{ width: '520px', maxWidth: 'calc(100vw - 32px)' }"
      :draggable="false"
      :closable="!saving"
      :close-on-escape="!saving"
    >
      <!-- ── Header ── -->
      <template #header>
        <div class="f-header">
          <div class="f-header-text">
            <div class="f-title">{{ editingTask ? '编辑任务' : '新增任务' }}</div>
            <p class="f-desc">{{ editingTask ? '调整任务内容、状态和截止日期' : '创建一条新的工作待办并安排跟进状态' }}</p>
          </div>
        </div>
      </template>

      <!-- ── Body ── -->
      <div class="f-body">
        <!-- 贯穿分割线 1: 标题与任务内容之间 -->
        <div class="f-divider" role="separator"></div>

        <!-- ── Section 1: 任务核心信息 (标题与描述) ── -->
        <div class="f-section">
          <!-- 任务标题 -->
          <div class="f-field">
            <label class="f-label" for="task-title">任务标题 <span class="f-req">*</span></label>
            <InputText
              id="task-title"
              v-model="form.title"
              autofocus
              class="f-input"
              @keyup.enter="saveTask"
            />
          </div>

          <!-- 任务描述 -->
          <div class="f-field">
            <label class="f-label" for="task-desc">任务详情与说明</label>
            <Textarea
              id="task-desc"
              v-model="form.description"
              rows="3"
              auto-resize
              placeholder="补充任务详情、跟进要点或备忘说明（可选）"
              class="f-textarea"
            />
          </div>
        </div>

        <!-- 贯穿分割线 2: 任务内容与属性排期之间 -->
        <div class="f-divider" role="separator"></div>

        <!-- ── Section 2: 状态、优先级与负责人排期 (严格双列栅格) ── -->
        <div class="f-section">
          <!-- Row 1: 状态 & 优先级 -->
          <div class="f-row-2col">
            <div class="f-field">
              <label class="f-label" for="task-status">当前状态 <span class="f-req">*</span></label>
              <Select
                inputId="task-status"
                v-model="form.status"
                :options="statusOptions"
                option-label="label"
                option-value="value"
                class="f-select"
              />
            </div>

            <div class="f-field">
              <label class="f-label" for="task-priority">优先级 <span class="f-req">*</span></label>
              <Select
                inputId="task-priority"
                v-model="form.priority"
                :options="priorityOptions.slice(1)"
                option-label="label"
                option-value="value"
                class="f-select"
              />
            </div>
          </div>

          <!-- Row 2: 负责人 & 截止日期 -->
          <div class="f-row-2col">
            <div class="f-field">
              <label class="f-label" for="task-assignee">负责人</label>
              <Select
                inputId="task-assignee"
                v-model="form.assignee"
                :options="employeeOptions"
                option-label="label"
                option-value="value"
                class="f-select"
                placeholder="未分配"
                show-clear
              />
            </div>

            <div class="f-field">
              <label class="f-label" for="task-due-date">截止日期</label>
              <DatePicker
                inputId="task-due-date"
                :model-value="isoToDate(form.dueDate)"
                date-format="yy-mm-dd"
                show-icon
                class="f-datepicker"
                @update:model-value="form.dueDate = dateToIso($event as Date | null) || null"
              />
            </div>
          </div>
        </div>
      </div>

      <!-- ── Footer ── -->
      <template #footer>
        <div class="f-footer-layout">
          <div>
            <button
              v-if="editingTask"
              type="button"
              class="f-btn f-btn-danger"
              :disabled="saving"
              @click="removeTask(editingTask); dialogVisible = false"
            >
              <FluentIcon name="delete" :size="13" />
              <span>删除任务</span>
            </button>
            <span v-else class="f-footer-hint">
              <FluentIcon name="info" :size="13" />
              <span>保存后将自动同步至看板</span>
            </span>
          </div>

          <div class="f-footer-actions">
            <button
              type="button"
              class="f-btn f-btn-sec"
              :disabled="saving"
              @click="dialogVisible = false"
            >
              取消
            </button>
            <button
              type="button"
              class="f-btn f-btn-pri"
              :disabled="saving || !form.title.trim()"
              @click="saveTask"
            >
              <FluentIcon v-if="saving" name="sync" :size="14" class="f-spin" />
              <FluentIcon v-else name="checkmark-circle" :size="14" />
              <span>{{ saving ? '保存中...' : '保存任务' }}</span>
            </button>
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

  /* ── Fluent 2 Neutral Backgrounds ── */

  /* ── Fluent 2 Neutral Text ── */

  /* ── Fluent 2 Neutral Strokes ── */

  /* ── Fluent 2 Semantic Status Colors ── */




  /* ── Fluent 2 Elevation & Shadows (参照 LogView.vue) ── */

  /* ── Fluent 2 Radii Ramp ── */

  /* ── Font Stacks ── */

  height: 100%;
  overflow: auto;
  padding: 0 20px 24px;
  background: var(--fui-page-bg);
  color: var(--fui-text-1);
  font-family: var(--fui-font-base);
  box-sizing: border-box;
  -webkit-font-smoothing: antialiased;
}


/* ── 顶部通栏标题栏与极简统计条 (对齐其余工作台页面) ── */
/* 通栏：抵消 .todo-page 的左右内边距，横贯整个右侧内容区，不做成卡片。
   本页内容区自身滚动，故标题栏吸顶。 */
.page-bar {
  min-height: 52px;
  position: sticky;
  top: 0;
  z-index: 5;
  margin: 0 -20px 12px;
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
  color: var(--fui-text-1);
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: -0.2px;
  white-space: nowrap;
}

.heading-desc {
  margin: 0;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
  line-height: 1.2;
  white-space: nowrap;
}

.page-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.stat-chips {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: 16px;
  padding-left: 20px;
  margin-left: 4px;
  border-left: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
  overflow: hidden;
  min-width: 0;
}

.stat-chip {
  display: flex;
  align-items: baseline;
  gap: 4px;
  white-space: nowrap;
}

.stat-label {
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-3);
  white-space: nowrap;
}

.stat-value {
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1);
  white-space: nowrap;
}

.stat-value.danger {
  color: var(--fui-danger-fg);
}

.stat-divider {
  width: 1px;
  height: 14px;
  background: var(--fui-stroke-1);
  flex-shrink: 0;
}

.tnum {
  font-variant-numeric: tabular-nums;
  font-feature-settings: "tnum";
}

/* 过滤栏和看板之间留一点距离 */
.todo-fbar {
  margin-bottom: 12px;
}

/* ── Board Container ── */
.todo-board-shell {
  min-width: 0;
  padding: 12px 16px;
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
  font-size: var(--fui-fs-md);
  font-weight: 600;
}

.board-heading p {
  margin: 2px 0 0;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
  font-weight: 400;
}

.board-heading > span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
  font-weight: 500;
}

.board-heading > span i {
  color: var(--fui-brand);
  font-size: var(--fui-fs-base);
}

.todo-board {
  display: grid;
  grid-template-columns: repeat(3, minmax(270px, 1fr));
  gap: 12px;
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
  background: var(--fui-neutral-bg-1);
}

.column-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-bottom: 1px solid var(--fui-stroke-2);
  background: var(--fui-card-head-bg);
}

.column-header > div {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--fui-text-1);
  font-size: var(--fui-fs-base);
  font-weight: 600;
}

.column-header i {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: var(--fui-radius-md);
  font-size: var(--fui-fs-base);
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
  background: var(--fui-success-bg);
  color: var(--fui-success-fg);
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
  font-size: var(--fui-fs-xs);
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
}

.is-progress .column-header b {
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.is-done .column-header b {
  background: var(--fui-success-bg);
  color: var(--fui-success-fg);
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
  background: var(--fui-neutral-bg-1);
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
/* 列底统一为纯白（--fui-neutral-bg-1），任务卡用纯中性浅底（--fui-segmented-bg，无蓝偏）
   搭配稍清晰的描边与轻投影，保证在白底列中层次分明、不融为一体；hover 时提亮为纯白浮起 */
.task-card {
  position: relative;
  padding: 10px 12px 10px 12px;
  border: 1px solid color-mix(in srgb, var(--fui-stroke-1) 50%, var(--fui-stroke-2));
  border-radius: var(--fui-radius-lg);
  background: var(--fui-segmented-bg);
  box-shadow: var(--fui-shadow-card);
  cursor: grab;
  transition: transform 120ms ease, box-shadow 120ms ease, border-color 120ms ease, background-color 120ms ease;
}

.dark .task-card {
  background: var(--fui-neutral-bg-5);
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
  background: var(--fui-danger-fg);
}

.task-card.priority-medium::before {
  background: var(--fui-warning-fg);
}

.task-card.priority-low::before {
  background: var(--fui-success-fg);
}

.task-card:hover {
  transform: translateY(-1px);
  border-color: var(--fui-stroke-1);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-flyout);
}

.dark .task-card:hover {
  background: var(--fui-neutral-bg-5);
}

.task-card.done {
  border-color: var(--fui-stroke-2);
  background: var(--fui-segmented-bg);
  box-shadow: none;
  opacity: .78;
}

.dark .task-card.done {
  background: var(--fui-neutral-bg-2);
}

.task-card.overdue {
  border-color: var(--fui-danger-stroke);
  background: var(--fui-danger-bg);
}

.task-card.overdue:hover {
  border-color: var(--fui-danger-fg);
  background: var(--fui-danger-bg);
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
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  border: 1px solid transparent;
  line-height: 18px;
}

.priority-high {
  background: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
  border-color: var(--fui-danger-stroke);
}

.priority-medium {
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
  border-color: var(--fui-warning-stroke);
}

.priority-low {
  background: var(--fui-success-bg);
  color: var(--fui-success-fg);
  border-color: var(--fui-success-stroke);
}

.task-card h3 {
  margin: 0;
  color: var(--fui-text-1);
  font-size: var(--fui-fs-base);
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
  font-size: var(--fui-fs-sm);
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
  font-size: var(--fui-fs-xs);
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
  color: var(--fui-danger-fg);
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
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
  font-size: var(--fui-fs-sm);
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
.task-card:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

/* ═══════════════════════════════════════════════════════════════════════════
   Fluent 2 — Task Dialog (Cardless Flat + Edge-to-Edge Dividers)
   ═══════════════════════════════════════════════════════════════════════════ */

/* ── Dialog Shell Overrides ── */
/* ── 1. Header ── */
.f-header {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  width: 100%;
}

.f-header-text {
  flex: 1;
  min-width: 0;
}

.f-title {
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1, #242424);
  line-height: 22px;
}

.f-desc {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3, #616161);
  margin: 2px 0 0;
  line-height: 17px;
}

/* ── 2. Body & Sections ── */
.f-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 0;
}

/* ── 贯穿分割线 (Edge-to-Edge) ── */
.f-divider {
  height: 1px;
  background-color: var(--fui-stroke-2, #E0E0E0);
  margin: 2px -20px;
  width: calc(100% + 40px);
  border: none;
  flex-shrink: 0;
}

.f-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.f-row-2col {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  align-items: start;
}

.f-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.f-label {
  display: flex;
  align-items: center;
  gap: 4px;
  color: var(--fui-text-2, #424242);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  line-height: 16px;
}

.f-req {
  color: var(--fui-danger-fg, #BC1010);
  font-weight: 600;
  margin-left: 2px;
}

/* ── 3. Filled Subtle Input Controls ── */
/* Hover States */
/* Focus States */
/* ── 4. Footer 布局 ── */
.f-footer-layout {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
}

.f-footer-hint {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-sm);
  font-weight: 500;
}

.f-footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

/* ── 5. Buttons ── */
.f-btn {
  height: 32px;
  padding: 0 16px;
  border-radius: var(--fui-radius-md, 4px);
  font: inherit;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: all 80ms ease;
  user-select: none;
  box-sizing: border-box;
}

.f-btn-sec {
  border: 1px solid var(--fui-stroke-1, #D1D1D1);
  background: var(--fui-neutral-bg-1, #FFFFFF);
  color: var(--fui-text-2, #424242);
}
.f-btn-sec:hover:not(:disabled) {
  background: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
  border-color: var(--fui-text-3, #616161);
}

.f-btn-pri {
  border: 1px solid transparent;
  background: var(--fui-brand, #0F6CBD);
  color: var(--fui-on-brand, #FFFFFF);
}
.f-btn-pri:hover:not(:disabled) {
  background: var(--fui-brand-hover, #115EA3);
}

.f-btn-danger {
  border: 1px solid transparent;
  background: transparent;
  color: var(--fui-danger-fg, #BC1010);
  padding: 0 10px;
}
.f-btn-danger:hover:not(:disabled) {
  background: var(--fui-danger-bg);
  border-color: var(--fui-danger-stroke);
}

.f-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.f-spin {
  animation: spin 1s linear infinite;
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
  .stat-chips {
    display: none;
  }
}

@media (max-width: 760px) {
  .todo-page {
    padding: 0 12px 16px;
  }
  .page-bar {
    margin: 0 -12px 12px;
    padding: 8px 12px;
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }
  .heading-desc {
    white-space: normal;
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
