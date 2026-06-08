<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { useConfirm } from 'primevue/useconfirm'
import { useToast } from 'primevue/usetoast'
import Button from 'primevue/button'
import DatePicker from 'primevue/datepicker'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import Pagination from '../components/layout/Pagination.vue'
import { clearLogs, getLogs } from '../services/logService'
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

const logs = ref<LogEntry[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(50)
const loading = ref(false)

const filters = ref<{
  dateFrom: Date | null
  dateTo: Date | null
  search: string
  category: '' | LogCategory
  action: '' | ActionType
}>({ dateFrom: null, dateTo: null, search: '', category: '', action: '' })

const toast = useToast()
const confirm = useConfirm()

const topNavItems = [
  { label: '进货记录', to: '/purchase', icon: 'ti ti-clipboard-list' },
  { label: '地址账本', to: '/debt/ledger', icon: 'ti ti-address-book' },
  { label: '客户档案', to: '/debt/customer', icon: 'ti ti-users' },
  { label: '供货商管理', to: '/supplier', icon: 'ti ti-truck-delivery' },
  { label: '商品管理', to: '/goods', icon: 'ti ti-package' },
  { label: '系统设置', to: '/settings', icon: 'ti ti-settings' },
]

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
  create: { label: '新增', tone: 'green', icon: 'ti ti-circle-plus' },
  update: { label: '修改', tone: 'blue', icon: 'ti ti-edit' },
  delete: { label: '删除', tone: 'red', icon: 'ti ti-trash' },
  archive: { label: '归档', tone: 'amber', icon: 'ti ti-archive' },
  system: { label: '系统', tone: 'gray', icon: 'ti ti-settings' },
  other: { label: '操作', tone: 'gray', icon: 'ti ti-dots' },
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

function toIsoDate(d: Date | null) {
  if (!d) return undefined
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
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
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`
  return parsed.toLocaleDateString('zh-CN')
}

const auditRows = computed(() => logs.value.map(log => {
  const action = detectAction(log.content, log.category)
  return {
    ...log,
    action,
    module: catMeta(log.category),
    actionInfo: actionMeta(action),
    actor: log.category === 'system' ? '系统' : '本机用户',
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
    { label: '本月日志', value: monthly || total.value, icon: 'ti ti-chart-bar', tone: 'blue', note: `当前共 ${total.value} 条` },
    { label: '安全关注', value: systemAlerts, icon: 'ti ti-shield-exclamation', tone: 'red', note: '系统与高风险操作' },
    { label: '删除类操作', value: deletions, icon: 'ti ti-trash-x', tone: 'amber', note: '需要重点复核' },
    { label: '活跃用户', value: actors.size || 1, icon: 'ti ti-users', tone: 'green', note: '基于当前日志' },
  ]
})

const showingFrom = computed(() => total.value === 0 ? 0 : (page.value - 1) * pageSize.value + 1)
const showingTo = computed(() => Math.min(page.value * pageSize.value, total.value))

async function load() {
  loading.value = true
  try {
    const clean: LogFilters = { page: page.value, pageSize: pageSize.value }
    const df = toIsoDate(filters.value.dateFrom)
    const dt = toIsoDate(filters.value.dateTo)
    if (df) clean.dateFrom = df
    if (dt) clean.dateTo = dt
    if (filters.value.search.trim()) clean.search = filters.value.search.trim()
    if (filters.value.category) clean.category = filters.value.category
    if (filters.value.action) clean.action = filters.value.action
    const result = await getLogs(clean)
    logs.value = result.rows
    total.value = result.total
  } finally {
    loading.value = false
  }
}

function onPageChange(p: number) {
  page.value = p
  load()
}

function onPageSizeChange(size: number) {
  pageSize.value = size
  page.value = 1
  load()
}

function applyFilters() {
  page.value = 1
  load()
}

function resetFilters() {
  filters.value = { dateFrom: null, dateTo: null, search: '', category: '', action: '' }
  page.value = 1
  load()
}

function exportCsv() {
  if (visibleRows.value.length === 0) {
    toast.add({ severity: 'warn', summary: '没有可导出的日志', life: 2000 })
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
    .map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(','))
    .join('\r\n')
  const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `operation-logs-${new Date().toISOString().slice(0, 10)}.csv`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
  toast.add({ severity: 'success', summary: '导出成功', detail: `${visibleRows.value.length} 条`, life: 2000 })
}

function clearAll() {
  confirm.require({
    message: '确认清空所有操作日志？此操作不可恢复。',
    header: '清空确认',
    icon: 'pi pi-exclamation-triangle',
    rejectLabel: '取消',
    acceptLabel: '清空',
    acceptClass: 'p-button-danger',
    accept: async () => {
      const result = await clearLogs()
      page.value = 1
      await load()
      toast.add({ severity: 'info', summary: '已清空', detail: `${result.cleared} 条`, life: 2000 })
    },
  })
}

onMounted(load)
</script>

<template>
  <div class="log-page">
    <header class="log-topbar">
      <div class="brand">
        <span class="brand-mark"><i class="ti ti-history"></i></span>
        <div>
          <h1>操作日志</h1>
          <p>系统操作审计与业务变更追踪</p>
        </div>
      </div>

      <nav class="top-nav" aria-label="日志页顶部导航">
        <RouterLink v-for="item in topNavItems" :key="item.to" :to="item.to" class="top-nav-item">
          <i :class="item.icon"></i>
          <span>{{ item.label }}</span>
        </RouterLink>
      </nav>

      <div class="top-actions">
        <Button icon="ti ti-refresh" text rounded :disabled="loading" @click="load" />
        <Button icon="ti ti-file-export" text rounded @click="exportCsv" />
      </div>
    </header>

    <main class="log-workspace">
      <section class="kpi-grid">
        <article v-for="item in stats" :key="item.label" class="kpi-card" :class="`tone-${item.tone}`">
          <div class="kpi-head">
            <span>{{ item.label }}</span>
            <i :class="item.icon"></i>
          </div>
          <strong>{{ item.value }}</strong>
          <small>{{ item.note }}</small>
        </article>
      </section>

      <section class="filter-card">
        <div class="filter-group date-group">
          <div class="date-row">
            <DatePicker
              v-model="filters.dateFrom"
              date-format="yy-mm-dd"
              placeholder="开始日期"
              show-icon
              icon-display="input"
              size="small"
              @date-select="applyFilters"
              @clear="applyFilters"
            />
            <span>至</span>
            <DatePicker
              v-model="filters.dateTo"
              date-format="yy-mm-dd"
              placeholder="结束日期"
              show-icon
              icon-display="input"
              size="small"
              @date-select="applyFilters"
              @clear="applyFilters"
            />
          </div>
        </div>

        <div class="filter-group">
          <Select
            v-model="filters.category"
            :options="CATEGORY_OPTIONS"
            option-label="label"
            option-value="value"
			placeholder="全部模块"
            size="small"
            @change="applyFilters"
          />
        </div>

        <div class="filter-group">
          <Select
            v-model="filters.action"
            :options="ACTION_OPTIONS"
            option-label="label"
            option-value="value"
			placeholder="全部操作"
            size="small"
            @change="applyFilters"
          />
        </div>

        <div class="filter-group search-group">
          <span class="search-box">
            <i class="ti ti-search"></i>
            <InputText
              v-model="filters.search"
              placeholder="搜索日志内容"
              size="small"
              @keyup.enter="applyFilters"
            />
          </span>
        </div>

        <div class="filter-actions">
          <Button icon="ti ti-filter" label="应用筛选" size="small" @click="applyFilters" />
          <Button icon="ti ti-refresh" label="重置" size="small" severity="secondary" outlined @click="resetFilters" />
          <Button icon="ti ti-trash" label="清空日志" size="small" severity="danger" outlined @click="clearAll" />
        </div>
      </section>

      <section class="audit-card">
        <div class="table-wrap">
          <table class="audit-table">
            <thead>
              <tr>
                <th>时间</th>
                <th>用户</th>
                <th class="center">模块</th>
                <th class="center">操作</th>
                <th>详情</th>
                <th>客户端</th>
                <th class="center">结果</th>
              </tr>
            </thead>
            <tbody>
              <tr v-if="loading">
                <td colspan="7">
                  <div class="empty-state">日志加载中...</div>
                </td>
              </tr>
              <tr v-else-if="visibleRows.length === 0">
                <td colspan="7">
                  <div class="empty-state">
                    <i class="ti ti-history-off"></i>
                    <strong>没有找到日志</strong>
                    <span>调整日期、模块或关键词后再试。</span>
                  </div>
                </td>
              </tr>
              <tr
                v-for="row in visibleRows"
                v-else
                :key="row.id"
                class="audit-row"
                :class="`accent-${row.actionInfo.tone}`"
              >
                <td class="time-cell">
                  <span>{{ formatTime(row.datetime) }}</span>
                  <small>{{ relative(row.datetime) }}</small>
                </td>
                <td>
                  <div class="user-cell">
                    <span class="avatar">{{ row.actor.slice(0, 1) }}</span>
                    <div>
                      <strong>{{ row.actor }}</strong>
                      <small>{{ row.role }}</small>
                    </div>
                  </div>
                </td>
                <td class="center">
                  <span class="module-pill" :class="`tone-${row.module.tone}`">{{ row.module.label }}</span>
                </td>
                <td class="center">
                  <span class="action-pill" :class="`tone-${row.actionInfo.tone}`">
                    <i :class="row.actionInfo.icon"></i>
                    {{ row.actionInfo.label }}
                  </span>
                </td>
                <td class="detail-cell">
                  <span v-html="row.content"></span>
                </td>
                <td class="client-cell">
                  <span>{{ row.client }}</span>
                  <small>{{ row.clientDetail }}</small>
                </td>
                <td class="center">
                  <span class="result-ok">
                    <i class="ti ti-circle-check-filled"></i>
                    {{ row.result }}
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="audit-footer">
          <span>显示 <strong>{{ showingFrom }} - {{ showingTo }}</strong>，共 <strong>{{ total }}</strong> 条日志</span>
          <Pagination
            :total="total"
            :page="page"
            :page-size="pageSize"
            @change="onPageChange"
            @update:page-size="onPageSizeChange"
          />
        </div>
      </section>
    </main>
  </div>
</template>

<style scoped>
.log-page {
  min-height: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  background: #f6f8fb;
  color: #172033;
}

.log-topbar {
  height: 58px;
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 0 18px;
  background: #ffffff;
  border-bottom: 1px solid #dce3ee;
  flex-shrink: 0;
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 220px;
}

.brand-mark {
  width: 34px;
  height: 34px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: #123c69;
  color: #fff;
  font-size: 18px;
}

.brand h1 {
  margin: 0;
  font-size: 18px;
  line-height: 22px;
  font-weight: 700;
  color: #0f2541;
}

.brand p {
  margin: 1px 0 0;
  font-size: 11px;
  color: #6b778a;
}

.top-nav {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  overflow-x: auto;
}

.top-nav-item {
  height: 34px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  border-radius: 6px;
  color: #4f5f75;
  text-decoration: none;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
}

.top-nav-item:hover,
.top-nav-item.router-link-active {
  background: #e8f0fb;
  color: #123c69;
}

.top-actions {
  display: flex;
  align-items: center;
  gap: 2px;
}

.log-workspace {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px;
  overflow: auto;
}

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

.kpi-card {
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas:
    "label icon"
    "value icon"
    "sub icon";
  gap: 2px 12px;
  padding: 14px 16px;
  background: #ffffff;
  border: 1px solid #dfe6f0;
  border-left: 4px solid #757682;
  border-radius: 10px;
  box-shadow: 0 1px 3px rgba(15, 23, 42, .06);
  transition: box-shadow .18s ease, transform .18s ease;
}

.kpi-card:hover {
  transform: translateY(-1px);
  box-shadow: 0 8px 18px rgba(15, 23, 42, .1);
}

.kpi-head {
  display: contents;
}

.kpi-head span {
  grid-area: label;
  min-width: 0;
  color: #66758a;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: .04em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.kpi-head i {
  grid-area: icon;
  align-self: start;
  color: #64748b;
  font-size: 25px;
  opacity: .55;
}

.kpi-card strong {
  grid-area: value;
  min-width: 0;
  margin-top: 0;
  font-family: 'PingFangSC-Semibold', var(--font-sans);
  font-size: 20px;
  line-height: 1.2;
  font-weight: 900;
  color: #13243a;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  -webkit-text-stroke: .35px currentColor;
}

.kpi-card small {
  grid-area: sub;
  min-width: 0;
  margin-top: 0;
  color: #7c8798;
  font-size: 10.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tone-blue { border-left-color: #1261a6; }
.tone-blue .kpi-head i,
.tone-blue strong {
  color: #1261a6;
}

.tone-red { border-left-color: #b42318; }
.tone-red .kpi-head i,
.tone-red strong {
  color: #b42318;
}

.tone-amber { border-left-color: #b54708; }
.tone-amber .kpi-head i,
.tone-amber strong {
  color: #b54708;
}

.tone-green { border-left-color: #027a48; }
.tone-green .kpi-head i,
.tone-green strong {
  color: #027a48;
}

.filter-card {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding: 14px;
  background: #ffffff;
  border: 1px solid #dfe6f0;
  border-radius: 8px;
  box-shadow: 0 1px 2px rgba(16, 24, 40, 0.04);
}

.filter-group {
  display: flex;
  flex-direction: column;
  min-width: 138px;
}

.date-group {
  min-width: 318px;
}

.date-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.date-row span {
  color: #748196;
  font-size: 12px;
}

.search-group {
  flex: 1;
  min-width: 220px;
}

.search-box {
  position: relative;
  display: block;
}

.search-box i {
  position: absolute;
  left: 10px;
  top: 50%;
  z-index: 1;
  transform: translateY(-50%);
  color: #748196;
}

.search-box :deep(.p-inputtext) {
  width: 100%;
  padding-left: 32px;
}

.filter-card :deep(.p-select),
.filter-card :deep(.p-datepicker),
.filter-card :deep(.p-inputtext),
.filter-card :deep(.p-datepicker-input) {
  height: 32px;
}

.filter-card :deep(.p-select-label),
.filter-card :deep(.p-inputtext),
.filter-card :deep(.p-datepicker-input) {
  display: flex;
  align-items: center;
  font-size: 12px;
}

.filter-card :deep(.p-select-label) {
  padding-top: 0;
  padding-bottom: 0;
}

.filter-card :deep(.p-datepicker-input) {
  width: 100%;
}

.filter-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.audit-card {
  flex: 1;
  min-height: 420px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #ffffff;
  border: 1px solid #dfe6f0;
  border-radius: 8px;
  box-shadow: 0 1px 2px rgba(16, 24, 40, 0.04);
}

.table-wrap {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.audit-table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
  min-width: 980px;
}

.audit-table th {
  position: sticky;
  top: 0;
  z-index: 2;
  padding: 11px 12px;
  background: #f3f6fa;
  border-bottom: 1px solid #dfe6f0;
  color: #68768a;
  font-size: 11px;
  font-weight: 800;
}

.audit-table td {
  padding: 11px 12px;
  border-bottom: 1px solid #edf1f6;
  vertical-align: middle;
  font-size: 13px;
}

.audit-row {
  border-left: 4px solid transparent;
}

.audit-row:hover {
  background: #f8fbff;
}

.accent-green {
  border-left-color: #12b76a;
}

.accent-blue {
  border-left-color: #2e90fa;
}

.accent-red {
  border-left-color: #f04438;
}

.accent-amber {
  border-left-color: #f79009;
}

.accent-gray {
  border-left-color: #98a2b3;
}

.center {
  text-align: center;
}

.time-cell span,
.client-cell span {
  display: block;
  color: #25344b;
  font-family: Consolas, 'Courier New', monospace;
  font-size: 12px;
}

.time-cell small,
.client-cell small,
.user-cell small {
  display: block;
  margin-top: 3px;
  color: #8491a5;
  font-size: 11px;
}

.user-cell {
  display: flex;
  align-items: center;
  gap: 9px;
}

.avatar {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: #123c69;
  color: #fff;
  font-size: 12px;
  font-weight: 700;
}

.user-cell strong {
  display: block;
  color: #18283d;
  font-size: 13px;
}

.module-pill,
.action-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 24px;
  padding: 0 8px;
  border-radius: 5px;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
}

.module-pill {
  border-radius: 999px;
}

.module-pill.tone-blue,
.action-pill.tone-blue {
  background: #e8f3ff;
  color: #175cd3;
}

.module-pill.tone-green,
.action-pill.tone-green {
  background: #e7f8ef;
  color: #067647;
}

.module-pill.tone-amber,
.action-pill.tone-amber {
  background: #fff4e5;
  color: #b54708;
}

.module-pill.tone-red,
.action-pill.tone-red {
  background: #ffebe9;
  color: #b42318;
}

.module-pill.tone-gray,
.action-pill.tone-gray {
  background: #eef2f6;
  color: #475467;
}

.detail-cell {
  min-width: 330px;
  max-width: 560px;
  color: #26364d;
  line-height: 1.5;
}

.detail-cell :deep(strong) {
  color: #123c69;
  font-weight: 800;
}

.result-ok {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #067647;
  font-size: 12px;
  font-weight: 700;
}

.empty-state {
  min-height: 210px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  color: #8491a5;
  text-align: center;
}

.empty-state i {
  font-size: 34px;
  color: #a5b0c0;
}

.empty-state strong {
  color: #344054;
  font-size: 15px;
}

.audit-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 12px;
  background: #f3f6fa;
  border-top: 1px solid #dfe6f0;
  color: #66758a;
  font-size: 12px;
  flex-shrink: 0;
}

.audit-footer strong {
  color: #172033;
}

.audit-footer :deep(.pg-bar) {
  border-top: 0;
  background: transparent;
  padding-right: 0;
}

@media (max-width: 1200px) {
  .kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .log-topbar {
    height: auto;
    align-items: flex-start;
    flex-wrap: wrap;
    padding: 10px 14px;
  }

  .brand {
    min-width: 100%;
  }
}

@media (max-width: 760px) {
  .kpi-grid {
    grid-template-columns: 1fr;
  }

  .date-group,
  .search-group,
  .filter-group {
    min-width: 100%;
  }

  .date-row {
    align-items: stretch;
    flex-direction: column;
  }

  .filter-actions,
  .audit-footer {
    width: 100%;
    align-items: stretch;
    flex-direction: column;
  }
}
</style>
