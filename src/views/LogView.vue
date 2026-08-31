<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import Button from 'primevue/button'
import DatePicker from 'primevue/datepicker'
import Select from 'primevue/select'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Pagination from '../components/layout/Pagination.vue'
import KpiCard from '../components/common/KpiCard.vue'
import SearchBox from '../components/common/SearchBox.vue'
import { useAppToast } from '../composables/useAppToast'
import { usePagedList } from '../composables/usePagedList'
import { dateToIso } from '../utils/date'
import { clearLogs, getLogs } from '../services/logService'
import { getAttendanceSalaryAccessStatus, setAttendanceSalaryPassword } from '../services/attendanceService'
import { errMsg } from '../utils/errors'
import type { LogAction, LogCategory, LogEntry, LogFilters } from '../types'

type ActionType = LogAction
type ActionMeta = {
  label: string
  tone: 'green' | 'blue' | 'red' | 'amber' | 'gray'
  icon: string
}
type CatMeta = {
  label: string
  tone: 'blue' | 'green' | 'amber' | 'red' | 'gray'
}

type LogViewFilters = {
  dateFrom: Date | null
  dateTo: Date | null
  search: string
  category: '' | LogCategory
  action: '' | ActionType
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
  resetFilters,
  onPageChange,
  onPageSizeChange,
} = usePagedList<LogEntry, LogViewFilters>({
  defaultFilters: () => ({ dateFrom: null, dateTo: null, search: '', category: '', action: '' }),
  defaultPageSize: 50,
  load: async params => {
    const clean: LogFilters = { page: params.page, pageSize: params.pageSize }
    const df = params.dateFrom ? dateToIso(params.dateFrom) : undefined
    const dt = params.dateTo ? dateToIso(params.dateTo) : undefined
    if (df) clean.dateFrom = df
    if (dt) clean.dateTo = dt
    if (params.search.trim()) clean.search = params.search.trim()
    if (params.category) clean.category = params.category
    if (params.action) clean.action = params.action
    return getLogs(clean)
  },
})

function onDateFromChange() {
  if (filters.value.dateFrom && filters.value.dateTo) {
    if (filters.value.dateTo.getTime() < filters.value.dateFrom.getTime()) {
      filters.value.dateTo = new Date(filters.value.dateFrom.getTime())
    }
  }
  applyFilters()
}

function onDateToChange() {
  if (filters.value.dateFrom && filters.value.dateTo) {
    if (filters.value.dateTo.getTime() < filters.value.dateFrom.getTime()) {
      filters.value.dateTo = new Date(filters.value.dateFrom.getTime())
    }
  }
  applyFilters()
}

const CATEGORY_OPTIONS: { label: string; value: '' | LogCategory }[] = [
  { label: '全部模块', value: '' },
  { label: '进货记录', value: 'purchase' },
  { label: '商品管理', value: 'goods' },
  { label: '供货商管理', value: 'supplier' },
  { label: '系统', value: 'system' },
  { label: '其他', value: 'other' },
]

const ACTION_OPTIONS: { label: string; value: '' | ActionType }[] = [
  { label: '全部操作', value: '' },
  { label: '新增', value: 'create' },
  { label: '修改', value: 'update' },
  { label: '删除', value: 'delete' },
  { label: '归档', value: 'archive' },
  { label: '系统', value: 'system' },
  { label: '其他', value: 'other' },
]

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

function stripHtml(content: string) {
  const el = document.createElement('div')
  el.innerHTML = content
  return el.textContent || el.innerText || ''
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

const stats = computed(() => {
  const month = new Date().toISOString().slice(0, 7)
  const monthly = logs.value.filter(log => log.datetime.startsWith(month)).length
  const deletions = auditRows.value.filter(row => row.action === 'delete').length
  const systemAlerts = auditRows.value.filter(row => row.action === 'delete' || row.category === 'system').length
  const actors = new Set(auditRows.value.map(row => row.actor))
  return [
    { label: '本月日志', value: monthly || total.value, icon: 'grid', kpiTone: 'info' as const, note: '当前共 ' + total.value + ' 条' },
    { label: '安全关注', value: systemAlerts, icon: 'shield', kpiTone: 'danger' as const, note: '系统与高风险操作' },
    { label: '删除类操作', value: deletions, icon: 'delete', kpiTone: 'warning' as const, note: '需要重点复核' },
    { label: '活跃用户', value: actors.size || 1, icon: 'people', kpiTone: 'success' as const, note: '基于当前日志' },
  ]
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
    <header class="fui-log-header">
      <div class="fui-header-info">
        <h1 class="fui-header-title">操作日志</h1>
        <p class="fui-header-subtitle">系统操作审计与业务变更追踪</p>
      </div>

      <div class="fui-header-actions">
        <Button
          severity="secondary"
          outlined
          class="fui-btn-secondary"
          :disabled="loading"
          @click="load"
        >
          <FluentIcon :name="loading ? 'sync' : 'arrow-clockwise'" :size="14" :class="{ spin: loading }" />
          <span>刷新</span>
        </Button>
        <Button
          severity="secondary"
          outlined
          class="fui-btn-secondary"
          @click="exportCsv"
        >
          <FluentIcon name="arrow-upload" :size="14" />
          <span>导出 CSV</span>
        </Button>
      </div>
    </header>

    <!-- ── 2. 4-Column KPI Overview Grid ── -->
    <section class="fui-kpi-grid" aria-label="日志指标概览">
      <KpiCard
        v-for="item in stats"
        :key="item.label"
        :title="item.label"
        :value="item.value"
        :description="item.note"
        :icon="item.icon"
        :tone="item.kpiTone"
      />
    </section>

    <!-- ── 3. Filter & Action Toolbar ── -->
    <section class="fui-filter-card" aria-label="日志筛选与管理">
      <div class="filter-controls">
        <div class="filter-item date-range-box">
          <DatePicker
            v-model="filters.dateFrom"
            date-format="yy-mm-dd"
            placeholder="开始日期"
            show-icon
            icon-display="input"
            show-clear
            size="small"
            class="fui-datepicker"
            :max-date="filters.dateTo || undefined"
            @date-select="onDateFromChange"
            @clear="onDateFromChange"
          />
          <span class="range-separator">至</span>
          <DatePicker
            v-model="filters.dateTo"
            date-format="yy-mm-dd"
            placeholder="结束日期"
            show-icon
            icon-display="input"
            show-clear
            size="small"
            class="fui-datepicker"
            :min-date="filters.dateFrom || undefined"
            @date-select="onDateToChange"
            @clear="onDateToChange"
          />
        </div>

        <div class="filter-item module-select-item">
          <Select
            v-model="filters.category"
            :options="CATEGORY_OPTIONS"
            option-label="label"
            option-value="value"
            placeholder="全部模块"
            size="small"
            class="fui-select"
            @change="applyFilters"
          />
        </div>

        <div class="filter-item action-select-item">
          <Select
            v-model="filters.action"
            :options="ACTION_OPTIONS"
            option-label="label"
            option-value="value"
            placeholder="全部操作"
            size="small"
            class="fui-select"
            @change="applyFilters"
          />
        </div>

        <div class="filter-item search-item">
          <SearchBox
            v-model="filters.search"
            placeholder="搜索日志详情（支持操作人、内容关键词）"
            :debounce="300"
            @search="applyFilters"
          />
        </div>

        <Button
          v-if="hasFilters"
          size="small"
          severity="secondary"
          text
          class="fui-filter-reset-btn"
          title="重置所有筛选"
          @click="resetFilters"
        >
          <FluentIcon name="dismiss" :size="12" />
          <span>重置筛选</span>
        </Button>
      </div>

      <div class="filter-actions">
        <Button
          size="small"
          severity="danger"
          outlined
          class="fui-btn-danger-outline"
          @click="openClearDialog"
        >
          <FluentIcon name="delete" :size="14" />
          <span>清空日志</span>
        </Button>
      </div>
    </section>

    <!-- ── 4. Main Audit DataGrid Table ── -->
    <section class="fui-audit-card" aria-label="操作日志表格">
      <div class="fui-table-wrap">
        <table class="fui-audit-table">
          <thead>
            <tr>
              <th class="col-time">时间</th>
              <th class="col-user">操作人</th>
              <th class="col-module center">业务模块</th>
              <th class="col-action center">操作类型</th>
              <th class="col-detail">详情记录</th>
              <th class="col-client">客户端</th>
              <th class="col-result center">结果</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="loading">
              <td colspan="7">
                <div class="fui-table-empty">
                  <FluentIcon name="sync" :size="28" class="spin" />
                  <span>日志加载中...</span>
                </div>
              </td>
            </tr>
            <tr v-else-if="visibleRows.length === 0">
              <td colspan="7">
                <div class="fui-table-empty">
                  <FluentIcon name="history" :size="34" />
                  <strong>暂无相关日志记录</strong>
                  <span>您可以调整日期区间、模块筛选或关键词后重新查询</span>
                </div>
              </td>
            </tr>
            <tr
              v-for="row in visibleRows"
              v-else
              :key="row.id"
              class="fui-audit-row"
              :class="`accent-${row.actionInfo.tone}`"
            >
              <td class="col-time time-cell">
                <span class="tnum">{{ formatTime(row.datetime) }}</span>
                <small>{{ relative(row.datetime) }}</small>
              </td>
              <td class="col-user">
                <div class="user-cell">
                  <span class="user-avatar">{{ row.actor.slice(0, 1) }}</span>
                  <div class="user-meta">
                    <strong>{{ row.actor }}</strong>
                    <small>{{ row.role }}</small>
                  </div>
                </div>
              </td>
              <td class="col-module center">
                <span class="module-tag" :class="`tone-${row.module.tone}`">
                  {{ row.module.label }}
                </span>
              </td>
              <td class="col-action center">
                <span class="action-tag" :class="`tone-${row.actionInfo.tone}`">
                  <FluentIcon :name="row.actionInfo.icon" :size="12" />
                  <span>{{ row.actionInfo.label }}</span>
                </span>
              </td>
              <td class="col-detail detail-cell">
                <span class="detail-html" v-html="row.content"></span>
              </td>
              <td class="col-client client-cell">
                <span>{{ row.client }}</span>
                <small>{{ row.clientDetail }}</small>
              </td>
              <td class="col-result center">
                <span class="result-badge">
                  <FluentIcon name="checkmark-circle" :size="14" filled />
                  <span>{{ row.result }}</span>
                </span>
              </td>
            </tr>
          </tbody>
        </table>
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
  --fui-brand: #0F6CBD;
  --fui-brand-hover: #115EA3;
  --fui-brand-pressed: #0C3B5E;
  --fui-brand-subtle: #EBF3FC;
  --fui-brand-border: #B4D6FA;

  --fui-neutral-bg-1: #FFFFFF;
  --fui-neutral-bg-2: #FAFAFA;
  --fui-neutral-bg-3: #F5F5F5;
  --fui-neutral-bg-4: #F0F0F0;
  --fui-neutral-bg-5: #EBEBEB;
  --fui-neutral-hover: rgba(0, 0, 0, .035);
  --fui-neutral-pressed: rgba(0, 0, 0, .06);

  --fui-text-1: #242424;
  --fui-text-2: #424242;
  --fui-text-3: #616161;
  --fui-text-disabled: #A6A6A6;

  --fui-stroke-1: #D1D1D1;
  --fui-stroke-2: #E5E5E5;
  --fui-stroke-subtle: #F0F0F0;

  --fui-success-bg: #DFF6DD;
  --fui-success-fg: #0E700E;
  --fui-success-stroke: #B1E5AF;

  --fui-warning-bg: #FFF4CE;
  --fui-warning-fg: #835B00;
  --fui-warning-stroke: #FFE17B;

  --fui-danger-bg: #FDF3F4;
  --fui-danger-fg: #BC1010;
  --fui-danger-stroke: #F8B6BC;

  --fui-info-bg: #EFF6FC;
  --fui-info-fg: #0F6CBD;
  --fui-info-stroke: #B8D9F8;

  /* Clean feather-light elevation */
  --fui-shadow-subtle: 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04);
  --fui-shadow-card: 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04);
  --fui-shadow-flyout: 0 2px 6px rgba(0, 0, 0, 0.06), 0 0 1px rgba(0, 0, 0, 0.04);

  --fui-radius-sm: 2px;
  --fui-radius-md: 4px;
  --fui-radius-lg: 8px;
  --fui-radius-circular: 9999px;

  --fui-font-base: var(--font-ui, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  --fui-font-number: var(--font-ui, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif);

  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px 20px 28px;
  overflow-y: auto;
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-2);
  font-family: var(--fui-font-base);
  -webkit-font-smoothing: antialiased;
}

:global(.dark) .fui-log-workspace,
:global([data-theme="dark"]) .fui-log-workspace {
  --fui-brand: #479EF5;
  --fui-brand-hover: #62ABF5;
  --fui-brand-pressed: #2886DE;
  --fui-brand-subtle: #0E2942;
  --fui-brand-border: #1E4976;

  --fui-neutral-bg-1: #242424;
  --fui-neutral-bg-2: #1F1F1F;
  --fui-neutral-bg-3: #141414;
  --fui-neutral-bg-4: #0C0C0C;
  --fui-neutral-bg-5: #2E2E2E;
  --fui-neutral-hover: rgba(255, 255, 255, .05);
  --fui-neutral-pressed: rgba(255, 255, 255, .08);

  --fui-text-1: #FFFFFF;
  --fui-text-2: #D6D6D6;
  --fui-text-3: #ADADAD;
  --fui-text-disabled: #5C5C5C;

  --fui-stroke-1: #525252;
  --fui-stroke-2: #383838;
  --fui-stroke-subtle: #292929;

  --fui-shadow-subtle: 0 1px 3px rgba(0, 0, 0, 0.28), 0 0 1px rgba(0, 0, 0, 0.24);
  --fui-shadow-card: 0 1px 3px rgba(0, 0, 0, 0.28), 0 0 1px rgba(0, 0, 0, 0.24);
  --fui-shadow-flyout: 0 2px 6px rgba(0, 0, 0, 0.36), 0 0 1px rgba(0, 0, 0, 0.24);

  --fui-success-bg: #0B2912;
  --fui-success-fg: #54B054;
  --fui-success-stroke: #1B5E28;

  --fui-warning-bg: #2B2004;
  --fui-warning-fg: #FCE183;
  --fui-warning-stroke: #6B531D;

  --fui-danger-bg: #381316;
  --fui-danger-fg: #F8727E;
  --fui-danger-stroke: #782229;

  --fui-info-bg: #0A243D;
  --fui-info-fg: #6EB3F7;
  --fui-info-stroke: #164877;
}

/* ── 1. Page Header ── */
.fui-log-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-shrink: 0;
}

.fui-header-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.fui-header-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--fui-text-1);
}

.fui-header-subtitle {
  margin: 0;
  font-size: 12px;
  color: var(--fui-text-3);
}

.fui-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.fui-btn-secondary {
  height: 34px;
  padding: 0 12px;
  border-radius: var(--fui-radius-md);
  border-color: var(--fui-stroke-1) !important;
  background: var(--fui-neutral-bg-1) !important;
  color: var(--fui-text-1) !important;
  font-size: 13px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-shadow: none !important;
}

.fui-btn-secondary:hover {
  border-color: var(--fui-text-3) !important;
  background: var(--fui-neutral-hover) !important;
}

/* ── 2. KPI Overview Grid ── */
.fui-kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

/* ── 3. Filter Toolbar Card ── */
.fui-filter-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  box-shadow: var(--fui-shadow-card);
}

.filter-controls {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1;
  min-width: 0;
}

.filter-item {
  display: inline-flex;
  align-items: center;
}

.date-range-box {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.range-separator {
  color: var(--fui-text-3);
  font-size: 12px;
  font-weight: 500;
  user-select: none;
}

.fui-datepicker {
  width: 145px;
  flex-shrink: 0;
}

.fui-filter-card :deep(.p-datepicker) {
  width: 145px;
}

.fui-filter-card :deep(.p-datepicker-input) {
  width: 145px !important;
  height: 32px;
  border-color: var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  font-family: var(--fui-font-number);
  font-size: 12px;
  font-weight: 400 !important;
  padding-left: 8px;
  padding-right: 28px;
}

.fui-filter-card :deep(.p-datepicker-input::placeholder) {
  font-weight: 400 !important;
  color: var(--fui-text-3) !important;
}

.module-select-item {
  width: 156px;
  flex-shrink: 0;
}

.action-select-item {
  width: 148px;
  flex-shrink: 0;
}

.fui-select {
  width: 100%;
}

.fui-filter-card :deep(.p-select) {
  width: 100%;
  height: 32px;
  border-color: var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font-size: 12px;
  font-weight: 400 !important;
  box-shadow: none !important;
  outline: none !important;
}

.fui-filter-card :deep(.p-select .p-select-label) {
  display: flex;
  align-items: center;
  font-family: inherit;
  font-size: 12px !important;
  font-weight: 400 !important;
  color: var(--fui-text-1) !important;
}

.fui-filter-card :deep(.p-select .p-select-label.p-placeholder),
.fui-filter-card :deep(.p-select .p-placeholder) {
  font-weight: 400 !important;
  color: var(--fui-text-3) !important;
}

:deep(.p-select-option),
:global(.p-select-overlay .p-select-option) {
  font-family: var(--fui-font-base) !important;
  font-size: 12.5px !important;
  font-weight: 400 !important;
}

.fui-filter-card :deep(.p-select:hover),
.fui-filter-card :deep(.p-datepicker-input:hover) {
  border-color: var(--fui-text-3);
}

.fui-filter-card :deep(.p-select.p-focus),
.fui-filter-card :deep(.p-select:focus),
.fui-filter-card :deep(.p-select:focus-visible),
.fui-filter-card :deep(.p-select:focus-within),
.fui-filter-card :deep(.p-datepicker-input:focus),
.fui-filter-card :deep(.p-datepicker-input:focus-visible) {
  border-color: var(--fui-brand) !important;
  box-shadow: none !important;
  outline: none !important;
}

.search-item {
  flex: 1;
  min-width: 240px;
}

.fui-filter-card :deep(.pm-search-box) {
  width: 100%;
}

.fui-filter-card :deep(.pm-search-box .p-inputtext) {
  width: 100%;
  height: 32px;
  border-color: var(--fui-stroke-1) !important;
  border-radius: var(--fui-radius-md) !important;
  background: var(--fui-neutral-bg-1) !important;
  color: var(--fui-text-1);
  font-size: 12px;
  box-shadow: none !important;
  outline: none !important;
}

.fui-filter-card :deep(.pm-search-box .p-inputtext:hover) {
  border-color: var(--fui-text-3) !important;
}

.fui-filter-card :deep(.pm-search-box .p-inputtext:focus),
.fui-filter-card :deep(.pm-search-box .p-inputtext:focus-visible) {
  border-color: var(--fui-brand) !important;
  box-shadow: none !important;
  outline: none !important;
}

.fui-filter-reset-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 30px;
  padding: 0 8px;
  border-radius: var(--fui-radius-md);
  color: var(--fui-text-3);
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}

.fui-filter-reset-btn:hover {
  color: var(--fui-brand);
  background: var(--fui-neutral-hover);
}

.filter-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  margin-left: auto;
}

.fui-btn-danger-outline {
  height: 32px;
  padding: 0 10px;
  border-radius: var(--fui-radius-md);
  font-size: 12px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

/* ── 4. Audit DataGrid Table Card ── */
.fui-audit-card {
  flex: 1;
  min-height: 400px;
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
  overflow: auto;
}

.fui-audit-table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
  min-width: 960px;
  font-size: 13px;
}

.fui-audit-table th {
  position: sticky;
  top: 0;
  z-index: 2;
  height: 38px;
  padding: 0 12px;
  background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-2);
  font-size: 12px;
  font-weight: 600;
}

.fui-audit-table td {
  padding: 10px 12px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  vertical-align: middle;
  color: var(--fui-text-2);
}

.fui-audit-row {
  border-left: 3px solid transparent;
  transition: background-color 0.12s ease;
}

.fui-audit-row:hover {
  background: var(--fui-neutral-hover);
}

.accent-green { border-left-color: var(--fui-success-fg); }
.accent-blue { border-left-color: var(--fui-brand); }
.accent-red { border-left-color: var(--fui-danger-fg); }
.accent-amber { border-left-color: var(--fui-warning-fg); }
.accent-gray { border-left-color: var(--fui-stroke-1); }

.center {
  text-align: center;
}

.col-time { width: 140px; }
.col-user { width: 150px; }
.col-module { width: 110px; }
.col-action { width: 100px; }
.col-detail { min-width: 320px; }
.col-client { width: 140px; }
.col-result { width: 90px; }

.time-cell span {
  display: block;
  color: var(--fui-text-1);
  font-size: 12px;
  font-weight: 600;
  font-family: var(--fui-font-number);
}

.time-cell small,
.client-cell small,
.user-meta small {
  display: block;
  margin-top: 2px;
  color: var(--fui-text-3);
  font-size: 11px;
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
  font-size: 11px;
  font-weight: 600;
  flex-shrink: 0;
}

.user-meta strong {
  display: block;
  color: var(--fui-text-1);
  font-size: 12px;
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
  font-size: 11px;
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

.detail-cell {
  color: var(--fui-text-1);
  line-height: 1.5;
}

.detail-html :deep(strong) {
  color: var(--fui-brand);
  font-weight: 600;
}

.client-cell span {
  display: block;
  color: var(--fui-text-1);
  font-size: 12px;
}

.result-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--fui-success-fg);
  font-size: 12px;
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
  font-size: 14px;
}

.fui-audit-footer {
  height: 42px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 14px;
  background: var(--fui-neutral-bg-2);
  border-top: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3);
  font-size: 12px;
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
  .fui-kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 760px) {
  .fui-log-header {
    flex-direction: column;
    align-items: stretch;
  }
  .fui-header-actions {
    flex-wrap: wrap;
  }
  .fui-kpi-grid {
    grid-template-columns: 1fr;
  }
  .date-range-box,
  .search-item,
  .module-select-item,
  .action-select-item {
    min-width: 100%;
  }
  .filter-actions,
  .fui-audit-footer {
    width: 100%;
    flex-direction: column;
    align-items: stretch;
    height: auto;
    padding: 10px 14px;
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
   Fluent 2 — Clear Logs Dialog (Cardless Flat + Edge-to-Edge Dividers)
   ═══════════════════════════════════════════════════════════════════════════ */

:deep(.p-dialog.fui-log-clear-dialog),
:global(.fui-log-clear-dialog.p-dialog) {
  border-radius: var(--fui-radius-lg, 8px) !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  box-shadow: var(--fui-shadow-dialog, 0 8px 32px rgba(0, 0, 0, 0.16)) !important;
  border: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
  overflow: hidden !important;
}

:deep(.fui-log-clear-dialog .p-dialog-header),
:global(.fui-log-clear-dialog .p-dialog-header) {
  padding: 14px 20px 12px 20px !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  border-bottom: none !important;
}

:deep(.fui-log-clear-dialog .p-dialog-content),
:global(.fui-log-clear-dialog .p-dialog-content) {
  padding: 0 20px 14px 20px !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  overflow-x: hidden !important;
}

:deep(.fui-log-clear-dialog .p-dialog-footer),
:global(.fui-log-clear-dialog .p-dialog-footer) {
  padding: 12px 20px !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  border-top: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
}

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
  background: #FEF2F2;
  color: var(--fui-status-danger-fg, #BC1010);
  border: 1px solid #FECACA;
}

.f-header-text {
  flex: 1;
  min-width: 0;
}

.f-title {
  font-size: 15px;
  font-weight: 650;
  color: var(--fui-text-1, #242424);
  line-height: 22px;
}

.f-desc {
  font-size: 12px;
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
  gap: 3px;
  color: var(--fui-text-2, #424242);
  font-size: 12px;
  font-weight: 600;
  line-height: 16px;
}

.f-req {
  color: var(--fui-status-danger-fg, #BC1010);
  font-weight: 700;
  margin-left: 1px;
}

.f-warn-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border: 1px solid #FECACA;
  border-radius: var(--fui-radius-md, 4px);
  background: #FEF2F2;
  color: var(--fui-status-danger-fg, #BC1010);
  font-size: 12px;
  line-height: 17px;
}

.f-warn-icon {
  flex-shrink: 0;
  color: var(--fui-status-danger-fg, #BC1010);
}

.f-warn-text {
  flex: 1;
  min-width: 0;
}

:deep(.fui-log-clear-dialog .f-input.p-inputtext),
:global(.fui-log-clear-dialog .f-input.p-inputtext) {
  height: 32px !important;
  background: var(--fui-neutral-bg-2, #FAFAFA) !important;
  border: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
  border-radius: var(--fui-radius-md, 4px) !important;
  color: var(--fui-text-1, #242424) !important;
  font-size: 13px !important;
  font-weight: 400 !important;
  padding: 0 10px !important;
  transition: all 80ms ease !important;
  box-shadow: none !important;
  outline: none !important;
  width: 100% !important;
}

:deep(.fui-log-clear-dialog .f-input.p-inputtext::placeholder),
:global(.fui-log-clear-dialog .f-input.p-inputtext::placeholder) {
  font-weight: 400 !important;
  color: var(--fui-text-3, #616161) !important;
}

:deep(.fui-log-clear-dialog .f-input.p-inputtext:hover),
:global(.fui-log-clear-dialog .f-input.p-inputtext:hover) {
  background: var(--fui-neutral-bg-3, #F5F5F5) !important;
  border-color: var(--fui-stroke-1, #D1D1D1) !important;
}

:deep(.fui-log-clear-dialog .f-input.p-inputtext:focus),
:global(.fui-log-clear-dialog .f-input.p-inputtext:focus) {
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  border-color: var(--fui-brand, #0F6CBD) !important;
  outline: none !important;
  box-shadow: none !important;
}

:deep(.fui-log-clear-dialog .f-input.p-inputtext.is-invalid),
:global(.fui-log-clear-dialog .f-input.p-inputtext.is-invalid) {
  border-color: var(--fui-status-danger-fg, #BC1010) !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
}

.f-err-text {
  display: block;
  color: var(--fui-status-danger-fg, #BC1010);
  font-size: 11.5px;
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
  gap: 5px;
  color: var(--fui-text-3, #616161);
  font-size: 12px;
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
  font-size: 13px;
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
  background: var(--fui-status-danger-fg, #BC1010);
  color: #FFFFFF;
}
.f-btn-danger:hover:not(:disabled) {
  background: #A00C0C;
}

.f-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
</style>
