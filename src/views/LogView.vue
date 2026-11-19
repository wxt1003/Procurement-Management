<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import Button from 'primevue/button'
import Column from 'primevue/column'
import DataTable from 'primevue/datatable'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Pagination from '../components/layout/Pagination.vue'
import SearchBox from '../components/common/SearchBox.vue'
import FilterBar from '../components/common/FilterBar.vue'
import FilterMenu, { type FilterMenuField } from '../components/common/FilterMenu.vue'
import FilterTag from '../components/common/FilterTag.vue'
import DateRangeFilter from '../components/common/DateRangeFilter.vue'
import { useAppToast } from '../composables/useAppToast'
import { usePagedList } from '../composables/usePagedList'
import { clearLogs, getLogs } from '../services/logService'
import { getAttendanceSalaryAccessStatus, setAttendanceSalaryPassword } from '../services/attendanceService'
import { errMsg } from '../utils/errors'
import { dateToIso } from '../utils/date'
import { isSystemAdmin } from '../services/authSession'
import { logHtmlToText, sanitizeLogHtml } from '../utils/logHtml'
import type { LogAction, LogCategory, LogEntry, LogFilters } from '../types'
import type { IconName } from '../components/common/icons'

type ActionType = LogAction
type ActionMeta = {
  label: string
  tone: 'green' | 'blue' | 'red' | 'amber' | 'gray'
  icon: IconName
}
type CatMeta = {
  label: string
  tone: 'blue' | 'green' | 'amber' | 'red' | 'gray'
}

type LogViewFilters = {
  /** 本地日期 YYYY-MM-DD，DateRangeFilter 给的 */
  dateFrom?: string
  dateTo?: string
  search: string
  category: '' | LogCategory
  action: '' | ActionType
}

/** 默认只看近 30 天（同 DateRangeFilter 的「近 30 天」） */
function last30Days() {
  const from = new Date()
  from.setDate(from.getDate() - 29)
  return { dateFrom: dateToIso(from), dateTo: dateToIso(new Date()) }
}

const appToast = useAppToast()
const {
  rows: logs,
  total,
  page,
  pageSize,
  loading,
  filters,
  hasFilters,
  resultFrom: showingFrom,
  resultTo: showingTo,
  reload: load,
  applyFilters,
  onPageChange,
  onPageSizeChange,
} = usePagedList<LogEntry, LogViewFilters>({
  defaultFilters: () => ({ ...last30Days(), search: '', category: '', action: '' }),
  defaultPageSize: 50,
  load: async params => {
    const clean: LogFilters = { page: params.page, pageSize: params.pageSize }
    if (params.dateFrom) clean.dateFrom = params.dateFrom
    if (params.dateTo) clean.dateTo = params.dateTo
    if (params.search.trim()) clean.search = params.search.trim()
    if (params.category) clean.category = params.category
    if (params.action) clean.action = params.action
    return getLogs(clean)
  },
})

function setDateRange(range: { from?: string; to?: string }) {
  filters.value.dateFrom = range.from
  filters.value.dateTo = range.to
  applyFilters()
}
/** 清除筛选连日期一起清掉，看全部日志 */
function clearFilters() {
  filters.value = { dateFrom: undefined, dateTo: undefined, search: '', category: '', action: '' }
  applyFilters()
}
function setCategory(value: '' | LogCategory) {
  filters.value.category = value
  applyFilters()
}
function setAction(value: '' | ActionType) {
  filters.value.action = value
  applyFilters()
}

const CATEGORY_OPTIONS: { label: string; value: LogCategory }[] = [
  { label: '进货记录', value: 'purchase' },
  { label: '商品管理', value: 'goods' },
  { label: '供货商管理', value: 'supplier' },
  { label: '系统', value: 'system' },
  { label: '其他', value: 'other' },
]

const ACTION_OPTIONS: { label: string; value: ActionType }[] = [
  { label: '新增', value: 'create' },
  { label: '修改', value: 'update' },
  { label: '删除', value: 'delete' },
  { label: '归档', value: 'archive' },
  { label: '系统', value: 'system' },
  { label: '其他', value: 'other' },
]

/* 「＋ 添加筛选」：业务模块 / 操作类型 */
const filterFields = computed<FilterMenuField[]>(() => [
  { key: 'category', label: '业务模块', options: CATEGORY_OPTIONS, value: filters.value.category || undefined },
  { key: 'action', label: '操作类型', options: ACTION_OPTIONS, value: filters.value.action || undefined },
])
function onPickFilter(key: string, value: string) {
  if (key === 'category') setCategory(value as LogCategory)
  else setAction(value as ActionType)
}
const categoryLabel = computed(() => CATEGORY_OPTIONS.find(o => o.value === filters.value.category)?.label ?? '')
const actionLabel = computed(() => ACTION_OPTIONS.find(o => o.value === filters.value.action)?.label ?? '')

const CAT_META: Record<LogCategory, CatMeta> = {
  purchase: { label: '进货记录', tone: 'green' },
  goods: { label: '商品管理', tone: 'blue' },
  supplier: { label: '供货商管理', tone: 'amber' },
  system: { label: '系统', tone: 'red' },
  other: { label: '其他', tone: 'gray' },
}

const ACTION_META: Record<ActionType, ActionMeta> = {
  create: { label: '新增', tone: 'green', icon: 'add' },
  update: { label: '修改', tone: 'blue', icon: 'edit' },
  delete: { label: '删除', tone: 'red', icon: 'delete' },
  archive: { label: '归档', tone: 'amber', icon: 'archive' },
  system: { label: '系统', tone: 'gray', icon: 'settings' },
  other: { label: '操作', tone: 'gray', icon: 'more-horizontal' },
}

function catMeta(cat: string): CatMeta {
  return CAT_META[(cat as LogCategory)] ?? CAT_META.other
}

/** 清空日志只给系统管理员 */
const isAdmin = isSystemAdmin()

/** 日志纯文本。不能用 innerHTML 解析：<img onerror> 这类内容在游离元素上也会执行 */
function stripHtml(content: string) {
  return logHtmlToText(content)
}

function detectAction(content: string, category: LogCategory): ActionType {
  const text = stripHtml(content)
  if (/删除|清空|移除|作废|重建/.test(text)) return 'delete'
  if (/新增|添加|创建|登记|录入|新建/.test(text)) return 'create'
  if (/修改|更新|编辑|调整|变更|保存/.test(text)) return 'update'
  if (/归档|恢复/.test(text)) return 'archive'
  if (category === 'system' || /系统|登录|启动|初始化/.test(text)) return 'system'
  return 'other'
}

function actionMeta(type: ActionType) {
  return ACTION_META[type]
}

function parseDateTime(dt: string) {
  const parsed = new Date(dt.replace(' ', 'T'))
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function formatTime(dt: string) {
  const parsed = parseDateTime(dt)
  if (!parsed) return dt
  return parsed.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

function relative(dt: string) {
  const parsed = parseDateTime(dt)
  if (!parsed) return ''
  const diff = Date.now() - parsed.getTime()
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return String(Math.floor(diff / 60_000)) + ' 分钟前'
  if (diff < 86_400_000) return String(Math.floor(diff / 3_600_000)) + ' 小时前'
  if (diff < 7 * 86_400_000) return String(Math.floor(diff / 86_400_000)) + ' 天前'
  return parsed.toLocaleDateString('zh-CN')
}

const auditRows = computed(() => logs.value.map(log => {
  const action = detectAction(log.content, log.category)
  const actor = log.operatorName || (log.category === 'system' ? '系统' : '本机用户')
  return {
    ...log,
    action,
    module: catMeta(log.category),
    actionInfo: actionMeta(action),
    actor,
    role: log.category === 'system' ? '系统任务' : '业务操作',
    client: '本地客户端',
    clientDetail: 'Electron / SQLite API',
    result: '成功',
  }
}))

const visibleRows = computed(() => auditRows.value)

type AuditRow = (typeof auditRows.value)[number]

function rowClass(row: AuditRow) {
  return `accent-${row.actionInfo.tone}`
}

/** 当前页日志按操作类型分组，供顶部「本页操作」悬浮明细使用 */
const pageActionBreakdown = computed(() => {
  const counts = new Map<ActionType, number>()
  for (const row of auditRows.value) counts.set(row.action, (counts.get(row.action) || 0) + 1)
  return (Object.keys(ACTION_META) as ActionType[])
    .filter(action => counts.has(action))
    .map(action => ({ label: ACTION_META[action].label, count: counts.get(action) as number }))
    .sort((a, b) => b.count - a.count)
})

const pageActorCount = computed(() => new Set(auditRows.value.map(row => row.actor)).size)

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch] as string))
}

const pageActionTooltip = computed(() => {
  const rows = pageActionBreakdown.value.length
    ? pageActionBreakdown.value
        .map(item => `<div class="stat-tt-row"><span class="stat-tt-label">${escapeHtml(item.label)}</span><span class="stat-tt-count">${item.count}</span></div>`)
        .join('')
    : '<div class="stat-tt-empty">本页暂无日志</div>'
  const actors = `<div class="stat-tt-row"><span class="stat-tt-label">涉及操作人</span><span class="stat-tt-count">${pageActorCount.value}</span></div>`
  return {
    value: `<div class="stat-tt-card"><div class="stat-tt-title">本页操作类型分布</div>${rows}${actors}</div>`,
    escape: false,
    class: 'stat-detail-tooltip',
    showDelay: 120,
  }
})

function exportCsv() {
  if (visibleRows.value.length === 0) {
    appToast.warn('没有可导出的日志', undefined, 2000)
    return
  }
  const header = ['时间', '用户', '模块', '操作', '内容', '客户端', '结果']
  const rows = visibleRows.value.map(row => [
    row.datetime,
    row.actor,
    row.module.label,
    row.actionInfo.label,
    stripHtml(row.content),
    row.client,
    row.result,
  ])
  const csv = [header, ...rows]
    .map(row => row.map(value => '"' + String(value).replace(/"/g, '""') + '"').join(','))
    .join('\r\n')
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `operation-logs-${new Date().toISOString().slice(0, 10)}.csv`
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
  appToast.success('导出成功', String(visibleRows.value.length) + ' 条', 2000)
}

const clearDialogVisible = ref(false)
const clearPasswordInput = ref('')
const clearPasswordConfirm = ref('')
const clearPasswordSet = ref(true)
const clearError = ref('')
const clearLoading = ref(false)

async function openClearDialog() {
  clearLoading.value = false
  clearError.value = ''
  clearPasswordInput.value = ''
  clearPasswordConfirm.value = ''
  try {
    const status = await getAttendanceSalaryAccessStatus()
    clearPasswordSet.value = status.passwordSet
  } catch {
    clearPasswordSet.value = true
  }
  clearDialogVisible.value = true
}

async function handleConfirmClear() {
  const pwd = clearPasswordInput.value.trim()
  if (!pwd) {
    clearError.value = '请输入管理密码'
    return
  }
  if (!clearPasswordSet.value) {
    if (pwd.length < 6) {
      clearError.value = '密码至少需要 6 位'
      return
    }
    if (pwd !== clearPasswordConfirm.value.trim()) {
      clearError.value = '两次输入的密码不一致'
      return
    }
  }

  clearLoading.value = true
  clearError.value = ''
  try {
    if (!clearPasswordSet.value) {
      await setAttendanceSalaryPassword(pwd)
      clearPasswordSet.value = true
    }
    const result = await clearLogs(pwd)
    clearDialogVisible.value = false
    page.value = 1
    await load()
    appToast.success('已清空', `成功清空 ${result.cleared} 条操作日志`, 2500)
  } catch (error) {
    clearError.value = errMsg(error, '清空失败，密码错误')
  } finally {
    clearLoading.value = false
  }
}

onMounted(load)
</script>

<template>
  <main class="fui-log-workspace" aria-label="操作日志工作台">
    <!-- ── 1. Page Header & Actions ── -->
    <header class="page-bar">
      <div class="page-heading">
        <h1>操作日志</h1>
        <p class="heading-desc">系统操作审计与业务变更追踪</p>
      </div>

      <div class="stat-chips">
        <div class="stat-chip" title="符合当前筛选条件的日志总数">
          <span class="stat-label">日志总数</span>
          <span class="stat-value tnum">{{ total }}</span>
          <span class="stat-label">条</span>
        </div>

        <div class="stat-divider"></div>

        <div class="stat-chip is-hoverable" v-tooltip.bottom="pageActionTooltip">
          <span class="stat-label">本页操作</span>
          <span class="stat-value tnum">{{ visibleRows.length }}</span>
          <span class="stat-label">条</span>
        </div>
      </div>

      <div class="fui-header-actions">
        <Button size="small" severity="secondary" outlined :disabled="loading" @click="load">
          <FluentIcon :name="loading ? 'sync' : 'arrow-clockwise'" :size="14" :class="{ spin: loading }" />
          <span>刷新</span>
        </Button>
        <Button size="small" severity="secondary" outlined @click="exportCsv">
          <FluentIcon name="arrow-upload" :size="14" />
          <span>导出 CSV</span>
        </Button>
        <!-- 清空日志只给系统管理员（后端同样拦截）；2026-10-16 从过滤栏挪到页头 -->
        <Button v-if="isAdmin" size="small" severity="danger" outlined @click="openClearDialog">
          <FluentIcon name="delete" :size="14" />
          <span>清空日志</span>
        </Button>
      </div>
    </header>

    <!-- ── 3. 过滤栏 ── -->
    <FilterBar aria-label="日志筛选" :clearable="hasFilters" @clear="clearFilters">
      <DateRangeFilter label="操作日期" :from="filters.dateFrom" :to="filters.dateTo" @change="setDateRange" />
      <FilterTag v-if="filters.category" label="模块" :value="categoryLabel" @clear="setCategory('')" />
      <FilterTag v-if="filters.action" label="操作" :value="actionLabel" @clear="setAction('')" />
      <FilterMenu :fields="filterFields" @pick="onPickFilter" />
      <template #search>
        <SearchBox
          v-model="filters.search"
          placeholder="搜索日志详情（操作人、内容关键词）"
          :debounce="300"
          @search="applyFilters"
        />
      </template>
    </FilterBar>

    <!-- ── 4. Main Audit DataGrid Table ── -->
    <section class="fui-audit-card" aria-label="操作日志表格">
      <div class="fui-table-wrap">
        <DataTable
          :value="visibleRows"
          :loading="loading"
          data-key="id"
          scrollable
          scroll-height="flex"
          table-style="min-width: 960px"
          :row-hover="true"
          :row-class="rowClass"
          class="fui-audit-table"
        >
          <template #empty>
            <div class="fui-table-empty">
              <FluentIcon name="history" :size="34" />
              <strong>暂无相关日志记录</strong>
              <span>您可以调整日期区间、模块筛选或关键词后重新查询</span>
            </div>
          </template>
          <template #loading>
            <div class="fui-table-empty">
              <FluentIcon name="sync" :size="28" class="spin" />
              <span>日志加载中...</span>
            </div>
          </template>

          <Column header="时间" style="width: 140px">
            <template #body="{ data }">
              <div class="time-cell">
                <span class="tnum">{{ formatTime(data.datetime) }}</span>
                <small>{{ relative(data.datetime) }}</small>
              </div>
            </template>
          </Column>

          <Column header="操作人" style="width: 150px">
            <template #body="{ data }">
              <div class="user-cell">
                <span class="user-avatar">{{ data.actor.slice(0, 1) }}</span>
                <div class="user-meta">
                  <strong>{{ data.actor }}</strong>
                  <small>{{ data.role }}</small>
                </div>
              </div>
            </template>
          </Column>

          <Column header="业务模块" style="width: 110px" header-class="col-center" body-class="col-center">
            <template #body="{ data }">
              <span class="module-tag" :class="`tone-${data.module.tone}`">
                {{ data.module.label }}
              </span>
            </template>
          </Column>

          <Column header="操作类型" style="width: 100px" header-class="col-center" body-class="col-center">
            <template #body="{ data }">
              <span class="action-tag" :class="`tone-${data.actionInfo.tone}`">
                <FluentIcon :name="data.actionInfo.icon" :size="12" />
                <span>{{ data.actionInfo.label }}</span>
              </span>
            </template>
          </Column>

          <Column header="详情记录" style="min-width: 320px" body-class="detail-col">
            <template #body="{ data }">
              <span class="detail-html" v-html="sanitizeLogHtml(data.content)"></span>
            </template>
          </Column>

          <Column header="客户端" style="width: 140px">
            <template #body="{ data }">
              <div class="client-cell">
                <span>{{ data.client }}</span>
                <small>{{ data.clientDetail }}</small>
              </div>
            </template>
          </Column>

          <Column header="结果" style="width: 90px" header-class="col-center" body-class="col-center">
            <template #body="{ data }">
              <span class="result-badge">
                <FluentIcon name="checkmark-circle" :size="14" filled />
                <span>{{ data.result }}</span>
              </span>
            </template>
          </Column>
        </DataTable>
      </div>

      <!-- Table Footer / Pagination -->
      <footer class="fui-audit-footer">
        <span class="fui-footer-count">
          显示 <strong>{{ showingFrom }} - {{ showingTo }}</strong>，共 <strong class="tnum">{{ total }}</strong> 条日志
        </span>
        <Pagination
          :total="total"
          :page="page"
          :page-size="pageSize"
          @change="onPageChange"
          @update:page-size="onPageSizeChange"
        />
      </footer>
    </section>

    <!-- ── 5. 清空日志安全验证弹窗 (Fluent 2 Dialog Specification) ── -->
    <Dialog
      v-model:visible="clearDialogVisible"
      modal
      class="fui-log-clear-dialog"
      :style="{ width: '420px', maxWidth: 'calc(100vw - 32px)' }"
      :draggable="false"
      :dismissable-mask="true"
    >
      <!-- ── Header ── -->
      <template #header>
        <div class="f-header">
          <div class="f-header-badge is-danger">
            <FluentIcon name="shield" :size="18" />
          </div>
          <div class="f-header-text">
            <div class="f-title">清空操作日志</div>
            <p class="f-desc">此操作将清空所有操作日志，请输入管理密码确认</p>
          </div>
        </div>
      </template>

      <!-- ── Body ── -->
      <div class="f-body">
        <div class="f-divider" role="separator"></div>

        <div class="f-section">
          <!-- 危险提示横条 -->
          <div class="f-warn-banner">
            <FluentIcon name="warning" :size="14" class="f-warn-icon" />
            <span class="f-warn-text">清空后所有历史操作记录将被永久删除，不可恢复。</span>
          </div>

          <!-- 密码输入框 -->
          <div class="f-field">
            <label class="f-label" for="log-clear-pwd">
              <span>{{ clearPasswordSet ? '管理密码' : '设置管理密码' }} <span class="f-req">*</span></span>
            </label>
            <InputText
              id="log-clear-pwd"
              v-model="clearPasswordInput"
              type="password"
              class="f-input"
              :class="{ 'is-invalid': clearError }"
              autofocus
              @input="clearError = ''"
              @keydown.enter="handleConfirmClear"
            />
          </div>

          <!-- 首次设置时的确认密码 -->
          <div v-if="!clearPasswordSet" class="f-field">
            <label class="f-label" for="log-clear-pwd-confirm">
              <span>确认新密码 <span class="f-req">*</span></span>
            </label>
            <InputText
              id="log-clear-pwd-confirm"
              v-model="clearPasswordConfirm"
              type="password"
              class="f-input"
              @input="clearError = ''"
              @keydown.enter="handleConfirmClear"
            />
          </div>

          <small v-if="clearError" class="f-err-text">{{ clearError }}</small>
        </div>
      </div>

      <!-- ── Footer ── -->
      <template #footer>
        <div class="f-footer-layout">
          <div class="f-footer-hint">
            <FluentIcon name="info" :size="13" />
            <span>输入安全密码</span>
          </div>

          <div class="f-footer-actions">
            <button
              type="button"
              class="f-btn f-btn-sec"
              @click="clearDialogVisible = false"
            >
              取消
            </button>
            <button
              type="button"
              class="f-btn f-btn-danger"
              :disabled="clearLoading || !clearPasswordInput.trim()"
              @click="handleConfirmClear"
            >
              <FluentIcon :name="clearLoading ? 'sync' : 'delete'" :size="14" :class="{ spin: clearLoading }" />
              <span>{{ clearLoading ? '正在清空…' : '确认清空' }}</span>
            </button>
          </div>
        </div>
      </template>
    </Dialog>
  </main>
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════
   Microsoft Fluent 2 Design System — Log Management Workspace
   ═══════════════════════════════════════════════════════════════ */

.fui-log-workspace {








  /* Clean feather-light elevation */



  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 0 20px 16px;
  overflow: hidden;
  background: var(--fui-page-bg);
  color: var(--fui-text-2);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}


/* ── 1. 顶部通栏标题栏 (对齐 CustomerView / SupplierView / GoodsView / AttendanceView) ── */
/* 通栏：抵消 workspace 的左右内边距，横贯整个右侧内容区，不做成卡片 */
.page-bar {
  min-height: 52px;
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

/* ── 2. 顶部极简统计条 ── */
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

/* 可悬浮查看明细的统计项 */
.stat-chip.is-hoverable {
  cursor: default;
  border-bottom: 1px dashed var(--fui-stroke-1);
  padding-bottom: 2px;
}

.stat-chip.is-hoverable:hover .stat-value,
.stat-chip.is-hoverable:hover .stat-label {
  color: var(--fui-brand);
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

.stat-divider {
  width: 1px;
  height: 14px;
  background: var(--fui-stroke-1);
  flex-shrink: 0;
}

/* ── 4. Audit DataGrid Table Card ── */
.fui-audit-card {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  box-shadow: var(--fui-shadow-card);
}

.fui-table-wrap {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}

.fui-audit-table {
  flex: 1;
  min-height: 0;
}

.fui-audit-table :deep(.p-datatable-tbody > tr > td:first-child) {
  box-shadow: inset 3px 0 0 transparent;
}

.fui-audit-table :deep(.p-datatable-tbody > tr.accent-green > td:first-child) {
  box-shadow: inset 3px 0 0 var(--fui-success-fg);
}

.fui-audit-table :deep(.p-datatable-tbody > tr.accent-blue > td:first-child) {
  box-shadow: inset 3px 0 0 var(--fui-brand);
}

.fui-audit-table :deep(.p-datatable-tbody > tr.accent-red > td:first-child) {
  box-shadow: inset 3px 0 0 var(--fui-danger-fg);
}

.fui-audit-table :deep(.p-datatable-tbody > tr.accent-amber > td:first-child) {
  box-shadow: inset 3px 0 0 var(--fui-warning-fg);
}

.fui-audit-table :deep(.p-datatable-tbody > tr.accent-gray > td:first-child) {
  box-shadow: inset 3px 0 0 var(--fui-stroke-1);
}

.fui-audit-table :deep(.col-center),
.fui-audit-table :deep(.col-center .p-datatable-column-header-content) {
  justify-content: center;
  text-align: center;
}

.fui-audit-table :deep(.p-datatable-tbody > tr > td.detail-col) {
  white-space: normal;
  overflow-wrap: anywhere;
  line-height: 1.5;
}

.time-cell span {
  display: block;
  color: var(--fui-text-1);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  font-family: var(--fui-font-number);
}

.time-cell small,
.client-cell small,
.user-meta small {
  display: block;
  margin-top: 2px;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
}

.user-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}

.user-avatar {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  flex-shrink: 0;
}

.user-meta strong {
  display: block;
  color: var(--fui-text-1);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
}

.module-tag,
.action-tag {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 22px;
  padding: 0 8px;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  white-space: nowrap;
  border-radius: var(--fui-radius-circular);
  border: 1px solid transparent;
  line-height: 1;
}

.module-tag.tone-blue,
.action-tag.tone-blue {
  background: var(--fui-info-bg);
  color: var(--fui-info-fg);
  border-color: var(--fui-info-stroke);
}

.module-tag.tone-green,
.action-tag.tone-green {
  background: var(--fui-success-bg);
  color: var(--fui-success-fg);
  border-color: var(--fui-success-stroke);
}

.module-tag.tone-amber,
.action-tag.tone-amber {
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
  border-color: var(--fui-warning-stroke);
}

.module-tag.tone-red,
.action-tag.tone-red {
  background: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
  border-color: var(--fui-danger-stroke);
}

.module-tag.tone-gray,
.action-tag.tone-gray {
  background: var(--fui-neutral-bg-4);
  color: var(--fui-text-3);
  border-color: var(--fui-stroke-1);
}

.detail-html {
  color: var(--fui-text-1);
}

.detail-html :deep(strong) {
  color: var(--fui-brand);
  font-weight: 600;
}

.client-cell span {
  display: block;
  color: var(--fui-text-1);
  font-size: var(--fui-fs-sm);
}

.result-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--fui-success-fg);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
}

.fui-table-empty {
  min-height: 220px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  color: var(--fui-text-3);
  text-align: center;
  padding: 24px;
}

.fui-table-empty strong {
  color: var(--fui-text-1);
  font-size: var(--fui-fs-md);
}

.fui-audit-footer {
  height: 42px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 12px;
  background: var(--fui-table-footer-bg);
  border-top: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
  flex-shrink: 0;
}

.fui-footer-count strong {
  color: var(--fui-text-1);
}

.fui-audit-footer :deep(.pg-bar) {
  border-top: 0;
  background: transparent;
  padding-right: 0;
}

.tnum {
  font-variant-numeric: tabular-nums;
}

/* ── Responsive ── */
@media (max-width: 1200px) {
  .stat-chips {
    display: none;
  }
}

@media (max-width: 760px) {
  .fui-log-workspace {
    padding: 0 10px 20px;
    overflow-y: auto;
  }
  .fui-audit-card {
    min-height: 360px;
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
  .fui-audit-footer {
    width: 100%;
    flex-direction: column;
    align-items: stretch;
    height: auto;
    padding: 10px 12px;
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
   Fluent 2 — Clear Logs Dialog (Cardless Flat + Edge-to-Edge Dividers)
   ═══════════════════════════════════════════════════════════════════════════ */

.f-header {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  width: 100%;
}

.f-header-badge {
  width: 36px;
  height: 36px;
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand, #0F6CBD);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.f-header-badge.is-danger {
  background: var(--fui-danger-bg);
  color: var(--fui-danger-fg, #BC1010);
  border: 1px solid var(--fui-danger-stroke);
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

.f-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 0;
}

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

.f-warn-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border: 1px solid var(--fui-danger-stroke);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-danger-bg);
  color: var(--fui-danger-fg, #BC1010);
  font-size: var(--fui-fs-sm);
  line-height: 17px;
}

.f-warn-icon {
  flex-shrink: 0;
  color: var(--fui-danger-fg, #BC1010);
}

.f-warn-text {
  flex: 1;
  min-width: 0;
}

.f-err-text {
  display: block;
  color: var(--fui-danger-fg, #BC1010);
  font-size: var(--fui-fs-sm);
}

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

.f-btn-danger {
  border: 1px solid transparent;
  background: var(--fui-danger-fg, #BC1010);
  color: var(--fui-on-brand);
}
.f-btn-danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--fui-danger-fg) 86%, var(--fui-text-1));
}

.f-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
