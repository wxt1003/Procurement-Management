<script setup lang="ts">
/**
 * 升级数据核对快照（参数设置 → 系统与连接 → 升级数据核对）。
 *
 * 替代升级前手工抄写欠款总额、今日销售额、各账户余额、库存金额并在升级后逐页核对的流程：
 * - 关闭软件（含静默升级）和手动备份前自动记录当前门店核心总账快照；
 * - 新版本首次启动完成数据库迁移后、在任何新业务写入发生之前自动重算并保存核对报告；
 * - 管理员也可随时手动拍快照，并任选历史快照与当前实时数据逐项比对。
 */
import { computed, onMounted, ref, useId } from 'vue'
import { useToast } from 'primevue/usetoast'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import {
  acknowledgeUpgradeReport,
  createUpgradeSnapshot,
  deleteUpgradeSnapshot,
  getUpgradeReconcileOverview,
  type UpgradeDiffGroup,
  type UpgradeDiffItem,
  type UpgradeReconcileOverview,
  type UpgradeReconcileSnapshot,
  type UpgradeSnapshotTrigger,
} from '../../services/settingsService'
import { canPickBackupDir, revealBackupDir } from '../../services/remoteConfigService'
import { useConfirmDialog } from '../../composables/useConfirmDialog'
import { errMsg } from '../../utils/errors'

const emit = defineEmits<{
  (e: 'status-change', payload: { hasUnackedDiff: boolean }): void
}>()

const toast = useToast()
const confirmDialog = useConfirmDialog()

const noteInputId = useId()
const baselineSelectId = useId()
const reportSelectId = useId()
const autoTableCaptionId = useId()
const liveTableCaptionId = useId()

const loading = ref(false)
const capturing = ref(false)
const deleting = ref(false)
const acknowledging = ref(false)
const overview = ref<UpgradeReconcileOverview | null>(null)
const noteInput = ref('')
const selectedBaselineId = ref('')
const selectedReportId = ref('')
const onlyLiveDiffs = ref(false)
const showAutoDetails = ref(false)
const onlyAutoDiffs = ref(false)
const canRevealDir = canPickBackupDir()

const TRIGGER_LABELS: Record<UpgradeSnapshotTrigger, string> = {
  manual: '手动快照',
  backup: '备份前自动',
  'auto-shutdown': '退出前自动',
}

const GROUP_ORDER: Array<{ key: string; label: string; groups: UpgradeDiffGroup[] }> = [
  { key: 'debt', label: '欠款与应收', groups: ['debt'] },
  { key: 'sales', label: '销售额（锚定基准日与累计）', groups: ['sales'] },
  { key: 'accounts', label: '每日流水与各账户余额', groups: ['accounts'] },
  { key: 'stock', label: '库存货值与结存', groups: ['stock'] },
  { key: 'other', label: '定金与核心单据量', groups: ['deposits', 'counts'] },
]

const activeReport = computed(() => {
  const reports = overview.value?.reports ?? []
  if (reports.length === 0) return null
  if (selectedReportId.value) {
    const found = reports.find(r => r.id === selectedReportId.value)
    if (found) return found
  }
  return reports[0]
})

const selectedSnapshot = computed<UpgradeReconcileSnapshot | null>(() => {
  const list = overview.value?.snapshots ?? []
  if (list.length === 0) return null
  if (selectedBaselineId.value) {
    const found = list.find(s => s.id === selectedBaselineId.value)
    if (found) return found
  }
  return list[0]
})

const autoReportSections = computed(() => buildGroupedItems(activeReport.value?.items ?? [], onlyAutoDiffs.value))
const liveCompareSections = computed(() => buildGroupedItems(overview.value?.liveComparison?.items ?? [], onlyLiveDiffs.value))

function buildGroupedItems(items: UpgradeDiffItem[], diffsOnly: boolean) {
  const filtered = diffsOnly ? items.filter(item => !item.matched) : items
  return GROUP_ORDER
    .map(sec => ({
      key: sec.key,
      label: sec.label,
      items: filtered.filter(item => sec.groups.includes(item.group)),
    }))
    .filter(sec => sec.items.length > 0)
}

function formatCents(cents: number | null, signed = false): string {
  if (cents === null || !Number.isFinite(cents)) return '—'
  const sign = signed ? (cents > 0 ? '+' : cents < 0 ? '-' : '') : (cents < 0 ? '-' : '')
  const yuan = Math.abs(cents) / 100
  return `${sign}¥${yuan.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function formatQty(value: number | null, signed = false): string {
  if (value === null || !Number.isFinite(value)) return '—'
  const sign = signed && value > 0 ? '+' : ''
  const text = Number.isInteger(value) ? value.toLocaleString('zh-CN') : value.toFixed(4).replace(/\.?0+$/, '')
  return `${sign}${text}`
}

function formatCount(value: number | null, signed = false): string {
  if (value === null || !Number.isFinite(value)) return '—'
  const sign = signed && value > 0 ? '+' : ''
  return `${sign}${value.toLocaleString('zh-CN')}`
}

function formatMetricValue(item: UpgradeDiffItem, value: number | null, signed = false): string {
  if (item.kind === 'money') return formatCents(value, signed)
  if (item.kind === 'qty') return formatQty(value, signed)
  return formatCount(value, signed)
}

function formatDiffValue(item: UpgradeDiffItem): string {
  if (item.matched) return '0（一致）'
  if (item.diff === null) return '口径/项缺失'
  return formatMetricValue(item, item.diff, true)
}

function snapshotOptionLabel(snap: UpgradeReconcileSnapshot): string {
  const tag = TRIGGER_LABELS[snap.trigger] ?? snap.trigger
  const notePart = snap.note ? ` · ${snap.note}` : ''
  return `${snap.createdAt} · v${snap.appVersion} · ${tag}${notePart}`
}

function backupDirOf(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/')
  const idx = normalized.lastIndexOf('/')
  return idx > 0 ? filePath.slice(0, idx) : filePath
}

function notifyStatus(data: UpgradeReconcileOverview | null) {
  const latest = data?.latestAutoReport
  emit('status-change', {
    hasUnackedDiff: Boolean(latest && latest.status === 'DIFF' && !latest.acknowledgedAt),
  })
}

async function loadOverview(baselineId?: string) {
  loading.value = true
  try {
    const data = await getUpgradeReconcileOverview(baselineId)
    overview.value = data
    selectedBaselineId.value = data.liveComparison?.baselineId ?? data.snapshots[0]?.id ?? ''
    if (!selectedReportId.value || !data.reports.some(r => r.id === selectedReportId.value)) {
      selectedReportId.value = data.reports[0]?.id ?? ''
    }
    if (data.latestAutoReport?.status === 'DIFF') {
      showAutoDetails.value = true
      onlyAutoDiffs.value = true
    }
    notifyStatus(data)
  } catch (error) {
    toast.add({ severity: 'error', summary: '加载核对数据失败', detail: errMsg(error), life: 3500 })
  } finally {
    loading.value = false
  }
}

async function handleCreateSnapshot() {
  if (capturing.value) return
  capturing.value = true
  try {
    const res = await createUpgradeSnapshot(noteInput.value.trim())
    overview.value = res.overview
    selectedBaselineId.value = res.snapshot.id
    noteInput.value = ''
    onlyLiveDiffs.value = false
    notifyStatus(res.overview)
    toast.add({
      severity: 'success',
      summary: '核对快照已记录',
      detail: `v${res.snapshot.appVersion} · ${res.snapshot.createdAt}`,
      life: 3000,
    })
  } catch (error) {
    toast.add({ severity: 'error', summary: '记录快照失败', detail: errMsg(error), life: 3500 })
  } finally {
    capturing.value = false
  }
}

async function handleBaselineChange() {
  if (!selectedBaselineId.value) return
  await loadOverview(selectedBaselineId.value)
}

async function handleDeleteSnapshot() {
  const snap = selectedSnapshot.value
  if (!snap || deleting.value) return
  const confirmed = await confirmDialog.askConfirm({
    header: '删除核对快照',
    message: `确定删除「${snap.createdAt} · v${snap.appVersion}${snap.note ? `（${snap.note}）` : ''}」这条快照吗？删除后无法再以它为基准做对比。`,
    acceptLabel: '确认删除',
    rejectLabel: '取消',
    danger: true,
    defaultFocus: 'reject',
  })
  if (!confirmed) return
  deleting.value = true
  try {
    const data = await deleteUpgradeSnapshot(snap.id)
    overview.value = data
    selectedBaselineId.value = data.liveComparison?.baselineId ?? data.snapshots[0]?.id ?? ''
    notifyStatus(data)
    toast.add({ severity: 'info', summary: '快照已删除', life: 2200 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '删除快照失败', detail: errMsg(error), life: 3500 })
  } finally {
    deleting.value = false
  }
}

async function handleAcknowledgeReport() {
  const report = activeReport.value
  if (!report || report.acknowledgedAt || acknowledging.value) return
  acknowledging.value = true
  try {
    const updated = await acknowledgeUpgradeReport(report.id)
    if (overview.value) {
      overview.value = {
        ...overview.value,
        latestAutoReport: overview.value.latestAutoReport?.id === updated.id ? updated : overview.value.latestAutoReport,
        reports: overview.value.reports.map(r => (r.id === updated.id ? updated : r)),
      }
      notifyStatus(overview.value)
    }
    toast.add({ severity: 'success', summary: '已标记为已知晓', life: 2000 })
  } catch (error) {
    toast.add({ severity: 'error', summary: '操作失败', detail: errMsg(error), life: 3500 })
  } finally {
    acknowledging.value = false
  }
}

function handleOpenMigrationBackupDir(filePath: string) {
  void revealBackupDir(backupDirOf(filePath))
}

onMounted(() => {
  void loadOverview()
})
</script>

<template>
  <div class="ur-stack">
    <!-- ── 面板 1：版本升级自动核对结果 ── -->
    <section class="erp-panel-box">
      <div class="erp-panel-box-head">
        <h2 class="erp-panel-box-title">
          <span>版本升级自动核对</span>
          <span class="erp-panel-box-sub">每次关闭软件或手动备份前自动拍快照，新版本首次启动完成迁移后立即自动比对</span>
        </h2>
        <div class="ur-head-badges">
          <span v-if="overview" class="status-dot-badge neutral tnum">
            当前 v{{ overview.currentAppVersion }} · 库结构 v{{ overview.currentSchemaVersion }}
          </span>
          <span
            v-if="activeReport"
            class="status-dot-badge tnum"
            :class="activeReport.status === 'MATCH' ? 'ok' : 'danger'"
          >
            {{ activeReport.status === 'MATCH' ? `全部一致（${activeReport.totalChecked} 项）` : `发现 ${activeReport.diffCount} 项差异` }}
          </span>
        </div>
      </div>

      <div v-if="!activeReport" class="setting-row">
        <div class="setting-row-info">
          <div class="setting-row-title">尚无跨版本升级核对记录</div>
          <div class="setting-row-desc">
            后续每次退出软件（或执行手动备份）时，系统都会自动记录当前门店的核心总账快照；当安装新版本首次打开软件并完成数据库迁移后，会自动在新业务写入前完成零差异核对并在此展示结果。
          </div>
        </div>
      </div>

      <template v-else>
        <div
          class="ur-report-banner"
          :class="activeReport.status === 'MATCH' ? 'is-ok' : 'is-danger'"
          :role="activeReport.status === 'DIFF' ? 'alert' : 'status'"
        >
          <FluentIcon
            :name="activeReport.status === 'MATCH' ? 'checkmark-circle' : 'warning'"
            :size="18"
            class="ur-banner-icon"
          />
          <div class="ur-banner-body">
            <div class="ur-banner-title tnum">
              <template v-if="activeReport.status === 'MATCH'">
                升级后核对一致：v{{ activeReport.baselineAppVersion }} → v{{ activeReport.currentAppVersion }}
                <template v-if="activeReport.baselineSchemaVersion !== activeReport.currentSchemaVersion">
                  （库结构 v{{ activeReport.baselineSchemaVersion }} → v{{ activeReport.currentSchemaVersion }}）
                </template>
              </template>
              <template v-else>
                升级后发现 {{ activeReport.diffCount }} 项核心数据差异：v{{ activeReport.baselineAppVersion }} → v{{ activeReport.currentAppVersion }}
              </template>
            </div>
            <div class="ur-banner-meta tnum">
              基准快照：{{ activeReport.baselineCreatedAt }}（{{ TRIGGER_LABELS[activeReport.baselineTrigger] }}）·
              核对时刻：{{ activeReport.comparedAt }} ·
              销售额锚定日：{{ activeReport.businessDate }}
            </div>
            <div v-if="activeReport.migrationBackupPath" class="ur-banner-backup tnum">
              <span>迁移前自动留底：{{ activeReport.migrationBackupPath }}</span>
              <button
                v-if="canRevealDir"
                type="button"
                class="ur-link-btn"
                @click="handleOpenMigrationBackupDir(activeReport.migrationBackupPath)"
              >
                打开所在目录
              </button>
            </div>
          </div>

          <div class="ur-banner-actions">
            <Button
              v-if="activeReport.status === 'DIFF' && !activeReport.acknowledgedAt"
              size="small"
              severity="danger"
              :loading="acknowledging"
              @click="handleAcknowledgeReport"
            >
              <FluentIcon name="checkmark" :size="14" />
              <span>确认已知晓</span>
            </Button>
            <Button
              size="small"
              severity="secondary"
              outlined
              @click="showAutoDetails = !showAutoDetails"
            >
              <FluentIcon :name="showAutoDetails ? 'chevron-up' : 'chevron-down'" :size="14" />
              <span>{{ showAutoDetails ? '收起明细' : '查看核对明细' }}</span>
            </Button>
          </div>
        </div>

        <div v-if="showAutoDetails" class="ur-report-detail">
          <div class="ur-toolbar">
            <div class="ur-toolbar-left">
              <label v-if="(overview?.reports.length ?? 0) > 1" :for="reportSelectId" class="ur-inline-label">历史升级记录</label>
              <select
                v-if="(overview?.reports.length ?? 0) > 1"
                :id="reportSelectId"
                v-model="selectedReportId"
                class="ur-select"
              >
                <option v-for="rep in overview?.reports ?? []" :key="rep.id" :value="rep.id">
                  {{ rep.comparedAt }} · v{{ rep.baselineAppVersion }} → v{{ rep.currentAppVersion }} · {{ rep.status === 'MATCH' ? '一致' : `${rep.diffCount} 项差异` }}
                </option>
              </select>
            </div>
            <label class="ur-check">
              <input v-model="onlyAutoDiffs" type="checkbox" class="ur-checkbox" />
              <span>仅看差异项</span>
            </label>
          </div>

          <div v-if="autoReportSections.length === 0" class="ur-empty">
            没有差异项，全部 {{ activeReport.totalChecked }} 项核心指标完全一致。
          </div>

          <div
            v-else
            tabindex="0"
            role="region"
            :aria-labelledby="autoTableCaptionId"
            class="ur-table-wrap"
          >
            <table class="ur-table">
              <caption :id="autoTableCaptionId" class="ur-sr-only">
                版本升级前后自动核对明细
              </caption>
              <thead>
                <tr>
                  <th scope="col">核对项目</th>
                  <th scope="col" class="num">升级前（v{{ activeReport.baselineAppVersion }}）</th>
                  <th scope="col" class="num">升级后（v{{ activeReport.currentAppVersion }}）</th>
                  <th scope="col" class="num">差额</th>
                  <th scope="col" class="status-col">结果</th>
                </tr>
              </thead>
              <tbody>
                <template v-for="sec in autoReportSections" :key="sec.key">
                  <tr class="ur-group-row">
                    <th scope="colgroup" colspan="5">{{ sec.label }}</th>
                  </tr>
                  <tr
                    v-for="item in sec.items"
                    :key="item.key"
                    :class="{ 'is-diff-row': !item.matched }"
                  >
                    <th scope="row">{{ item.label }}</th>
                    <td class="num tnum" data-label="升级前">{{ formatMetricValue(item, item.before) }}</td>
                    <td class="num tnum" data-label="升级后">{{ formatMetricValue(item, item.after) }}</td>
                    <td class="num tnum" :class="{ 'is-diff-val': !item.matched }" data-label="差额">
                      {{ formatDiffValue(item) }}
                    </td>
                    <td class="status-col" data-label="结果">
                      <span class="ur-pill" :class="item.matched ? 'is-ok' : 'is-diff'">
                        {{ item.matched ? '一致' : '有差异' }}
                      </span>
                    </td>
                  </tr>
                </template>
              </tbody>
            </table>
          </div>
        </div>
      </template>
    </section>

    <!-- ── 面板 2：当前实时核心账目 + 手动拍摄快照 ── -->
    <section class="erp-panel-box">
      <div class="erp-panel-box-head">
        <h2 class="erp-panel-box-title">
          <span>当前实时核心账目</span>
          <span class="erp-panel-box-sub">与欠款看板、数据分析、每日流水、库存管理采用同一套核算口径</span>
        </h2>
        <div class="ur-head-actions">
          <Button
            size="small"
            severity="secondary"
            outlined
            :loading="loading"
            :disabled="loading"
            @click="loadOverview(selectedBaselineId || undefined)"
          >
            <FluentIcon name="sync" :size="14" :class="{ spin: loading }" />
            <span>刷新实时数据</span>
          </Button>
        </div>
      </div>

      <!-- 4 张核心总账卡片 -->
      <div v-if="overview" class="ur-kpi-grid">
        <div class="ur-kpi-card">
          <div class="ur-kpi-label">欠款总额（未归档）</div>
          <div class="ur-kpi-value tnum">{{ formatCents(overview.live.debt.totalDebtCents) }}</div>
          <div class="ur-kpi-sub tnum">
            {{ overview.live.debt.debtorLedgerCount }} 个欠款账本 · {{ overview.live.debt.activeTxCount }} 条流水
            <template v-if="overview.live.debt.totalCreditCents > 0">
              · 结余 {{ formatCents(overview.live.debt.totalCreditCents) }}
            </template>
          </div>
        </div>

        <div class="ur-kpi-card">
          <div class="ur-kpi-label">今日销售额（{{ overview.live.businessDate }}）</div>
          <div class="ur-kpi-value tnum">{{ formatCents(overview.live.sales.dayNetCents) }}</div>
          <div class="ur-kpi-sub tnum">
            本月 {{ formatCents(overview.live.sales.monthNetCents) }} · 累计 {{ formatCents(overview.live.sales.allTimeNetCents) }}
          </div>
        </div>

        <div class="ur-kpi-card">
          <div class="ur-kpi-label">每日流水各账户合计</div>
          <div class="ur-kpi-value tnum">{{ formatCents(overview.live.accounts.totalBalanceCents) }}</div>
          <div class="ur-kpi-accounts tnum">
            <span
              v-for="acc in overview.live.accounts.items"
              :key="acc.name"
              class="ur-acc-chip"
              :class="{ 'is-inactive': !acc.active }"
            >
              {{ acc.name }} {{ formatCents(acc.balanceCents) }}
            </span>
          </div>
        </div>

        <div class="ur-kpi-card">
          <div class="ur-kpi-label">库存总金额（正库存货值）</div>
          <div class="ur-kpi-value tnum">
            {{ overview.live.stock.positiveValueCents === null ? '暂无成本' : formatCents(overview.live.stock.positiveValueCents) }}
          </div>
          <div class="ur-kpi-sub tnum">
            总量 {{ formatQty(overview.live.stock.totalQty) }} · {{ overview.live.stock.activeGoodsCount }} 编号 / {{ overview.live.stock.activeBalanceRows }} 色号 · 待抵扣定金 {{ formatCents(overview.live.deposits.pendingRemainingCents) }}
          </div>
        </div>
      </div>

      <!-- 手动记录当前快照 -->
      <form class="setting-row" @submit.prevent="handleCreateSnapshot">
        <div class="setting-row-info">
          <label :for="noteInputId" class="setting-row-title">手动记录一份核对快照</label>
          <div class="setting-row-desc">
            准备手动升级安装包或做敏感数据维护前，可先留一份带备注的快照，操作完成后在下方一键比对。
          </div>
        </div>
        <div class="setting-row-control">
          <InputText
            :id="noteInputId"
            v-model="noteInput"
            size="small"
            class="ur-note-input"
            maxlength="80"
            placeholder="备注（可选，如：升级前手动留档）"
          />
          <Button type="submit" size="small" :loading="capturing" :disabled="capturing || loading">
            <FluentIcon name="save" :size="14" />
            <span>记录当前快照</span>
          </Button>
        </div>
      </form>
    </section>

    <!-- ── 面板 3：历史快照与当前实时数据逐项核对 ── -->
    <section class="erp-panel-box">
      <div class="erp-panel-box-head">
        <h2 class="erp-panel-box-title">
          <span>快照与当前数据逐项核对</span>
          <span class="erp-panel-box-sub">支持任选历史快照作为基准，按基准快照所在日期对齐销售额，跨天升级也不误报</span>
        </h2>
        <span
          v-if="overview?.liveComparison"
          class="status-dot-badge tnum"
          :class="overview.liveComparison.status === 'MATCH' ? 'ok' : 'warn'"
        >
          {{
            overview.liveComparison.status === 'MATCH'
              ? `与当前完全一致（${overview.liveComparison.totalChecked} 项）`
              : `与当前有 ${overview.liveComparison.diffCount} 项变动`
          }}
        </span>
      </div>

      <div v-if="!overview?.snapshots.length" class="ur-empty">
        暂无核对快照。点击上方「记录当前快照」，或在下次关闭软件 / 手动备份时将自动生成。
      </div>

      <template v-else>
        <div class="ur-toolbar">
          <div class="ur-toolbar-left">
            <label :for="baselineSelectId" class="ur-inline-label">基准快照</label>
            <select
              :id="baselineSelectId"
              v-model="selectedBaselineId"
              class="ur-select ur-select--wide"
              @change="handleBaselineChange"
            >
              <option v-for="snap in overview.snapshots" :key="snap.id" :value="snap.id">
                {{ snapshotOptionLabel(snap) }}
              </option>
            </select>
            <Button
              size="small"
              severity="secondary"
              text
              :loading="deleting"
              :disabled="!selectedSnapshot || deleting"
              title="删除当前选中的快照"
              @click="handleDeleteSnapshot"
            >
              <FluentIcon name="delete" :size="14" />
              <span>删除此快照</span>
            </Button>
          </div>

          <label class="ur-check">
            <input v-model="onlyLiveDiffs" type="checkbox" class="ur-checkbox" />
            <span>只看有变动的项目</span>
          </label>
        </div>

        <div v-if="overview.liveComparison" class="ur-compare-meta tnum">
          <span>基准版本：v{{ overview.liveComparison.baselineAppVersion }}（库结构 v{{ overview.liveComparison.baselineSchemaVersion }}）</span>
          <span>·</span>
          <span>销售额对齐日期：{{ overview.liveComparison.businessDate }}</span>
          <template v-if="selectedSnapshot?.createdBy">
            <span>·</span>
            <span>记录人：{{ selectedSnapshot.createdBy }}</span>
          </template>
          <span v-if="overview.liveComparison.status === 'DIFF'" class="ur-compare-tip">
            · 提示：若快照后正常开单/记账会产生业务变动；刚升级完未做业务时应全部为 0 差异
          </span>
        </div>

        <div v-if="liveCompareSections.length === 0" class="ur-empty">
          全部 {{ overview.liveComparison?.totalChecked ?? 0 }} 项核心数据与所选快照完全一致，无任何差异。
        </div>

        <div
          v-else
          tabindex="0"
          role="region"
          :aria-labelledby="liveTableCaptionId"
          class="ur-table-wrap"
        >
          <table class="ur-table">
            <caption :id="liveTableCaptionId" class="ur-sr-only">
              基准快照与当前实时数据逐项核对表
            </caption>
            <thead>
              <tr>
                <th scope="col">核对项目</th>
                <th scope="col" class="num">基准快照值</th>
                <th scope="col" class="num">当前实时值</th>
                <th scope="col" class="num">差额</th>
                <th scope="col" class="status-col">状态</th>
              </tr>
            </thead>
            <tbody>
              <template v-for="sec in liveCompareSections" :key="sec.key">
                <tr class="ur-group-row">
                  <th scope="colgroup" colspan="5">{{ sec.label }}</th>
                </tr>
                <tr
                  v-for="item in sec.items"
                  :key="item.key"
                  :class="{ 'is-diff-row': !item.matched }"
                >
                  <th scope="row">{{ item.label }}</th>
                  <td class="num tnum" data-label="基准快照值">{{ formatMetricValue(item, item.before) }}</td>
                  <td class="num tnum" data-label="当前实时值">{{ formatMetricValue(item, item.after) }}</td>
                  <td class="num tnum" :class="{ 'is-diff-val': !item.matched }" data-label="差额">
                    {{ formatDiffValue(item) }}
                  </td>
                  <td class="status-col" data-label="状态">
                    <span class="ur-pill" :class="item.matched ? 'is-ok' : 'is-diff'">
                      {{ item.matched ? '一致' : '有变动' }}
                    </span>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
      </template>
    </section>
  </div>
</template>

<style scoped src="./settings-section.css"></style>
<style scoped>
.ur-stack {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.ur-head-badges,
.ur-head-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.status-dot-badge.danger {
  background: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
}

.status-dot-badge.danger::before {
  background: var(--fui-danger-fg);
}

.status-dot-badge.warn {
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
}

.status-dot-badge.warn::before {
  background: var(--fui-warning-fg);
}

/* ── 升级自动核对结果条 ── */
.ur-report-banner {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
}

.ur-report-banner:last-child {
  border-bottom: none;
}

.ur-report-banner.is-ok {
  background: var(--fui-success-bg);
}

.ur-report-banner.is-danger {
  background: var(--fui-danger-bg);
}

.ur-banner-icon {
  flex-shrink: 0;
  margin-top: 2px;
}

.ur-report-banner.is-ok .ur-banner-icon {
  color: var(--fui-success-fg);
}

.ur-report-banner.is-danger .ur-banner-icon {
  color: var(--fui-danger-fg);
}

.ur-banner-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ur-banner-title {
  font-size: var(--fui-fs-base);
  font-weight: 600;
  color: var(--fui-text-1);
}

.ur-report-banner.is-danger .ur-banner-title {
  color: var(--fui-danger-fg);
}

.ur-banner-meta {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
}

.ur-banner-backup {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.ur-link-btn {
  padding: 0;
  border: none;
  background: transparent;
  color: var(--fui-brand);
  font: inherit;
  font-weight: 500;
  cursor: pointer;
  text-decoration: underline;
}

.ur-banner-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.ur-report-detail {
  display: flex;
  flex-direction: column;
}

/* ── 4 张核心总账 KPI 卡片 ── */
.ur-kpi-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  padding: 16px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
}

@media (max-width: 820px) {
  .ur-kpi-grid {
    grid-template-columns: 1fr;
  }
}

.ur-kpi-card {
  padding: 12px 16px;
  border-radius: var(--fui-radius-md);
  border: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.ur-kpi-label {
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-3);
}

.ur-kpi-value {
  font-size: var(--fui-fs-xl);
  font-weight: 600;
  color: var(--fui-text-1);
  line-height: 1.3;
}

.ur-kpi-sub {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  line-height: 1.5;
}

.ur-kpi-accounts {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.ur-acc-chip {
  padding: 2px 6px;
  border-radius: var(--fui-radius-sm);
  border: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-xs);
  white-space: nowrap;
}

.ur-acc-chip.is-inactive {
  color: var(--fui-text-3);
}

.ur-note-input {
  width: 240px;
}

/* ── 工具条与元信息 ── */
.ur-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 16px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
}

.ur-toolbar-left {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  min-width: 0;
}

.ur-inline-label {
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-text-2);
  white-space: nowrap;
}

.ur-select {
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  max-width: 100%;
}

.ur-select--wide {
  min-width: 300px;
}

.ur-select:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: 1px;
}

.ur-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
  cursor: pointer;
  user-select: none;
}

.ur-checkbox {
  margin: 0;
  accent-color: var(--fui-brand);
  cursor: pointer;
}

.ur-compare-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  padding: 8px 16px;
  background: var(--fui-neutral-bg-2);
  border-bottom: 1px solid var(--fui-stroke-subtle);
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.ur-compare-tip {
  color: var(--fui-warning-fg);
  font-weight: 500;
}

.ur-empty {
  padding: 24px 16px;
  text-align: center;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

/* ── 核对明细表（遵循 responsive-table：语义表格 + 吸顶表头 + 容器查询窄屏堆叠） ── */
.ur-sr-only {
  position: absolute;
  clip-path: inset(50%);
  overflow: hidden;
  width: 1px;
  height: 1px;
  margin: 0;
  padding: 0;
  border: 0;
  white-space: nowrap;
}

.ur-table-wrap {
  overflow: auto;
  max-inline-size: 100%;
  max-block-size: 480px;
  container-type: inline-size;
}

.ur-table-wrap:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

.ur-table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  font-size: var(--fui-fs-sm);
}

.ur-table thead {
  position: sticky;
  inset-block-start: 0;
  z-index: 1;
}

.ur-table thead th {
  padding: 8px 12px;
  text-align: left;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  color: var(--fui-text-3);
  background: var(--fui-table-header-bg);
  border-bottom: 1px solid var(--fui-stroke-2);
  white-space: nowrap;
}

.ur-table thead th.num,
.ur-table tbody td.num {
  text-align: right;
  white-space: nowrap;
}

.ur-table thead th.status-col,
.ur-table tbody td.status-col {
  text-align: center;
  white-space: nowrap;
  width: 84px;
}

.ur-table tbody th,
.ur-table tbody td {
  padding: 8px 12px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  color: var(--fui-text-1);
  background: var(--fui-neutral-bg-1);
}

.ur-table tbody tr:last-child th,
.ur-table tbody tr:last-child td {
  border-bottom: none;
}

.ur-table tbody th[scope="row"] {
  position: sticky;
  inset-inline-start: 0;
  text-align: left;
  font-weight: 500;
  color: var(--fui-text-2);
}

.ur-table tbody tr.ur-group-row th {
  position: static;
  padding: 6px 12px;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  color: var(--fui-text-3);
  background: var(--fui-neutral-bg-2);
  text-align: left;
}

.ur-table tbody tr.is-diff-row th,
.ur-table tbody tr.is-diff-row td {
  background: var(--fui-danger-bg);
}

.is-diff-val {
  color: var(--fui-danger-fg);
  font-weight: 600;
}

.ur-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px 8px;
  border-radius: var(--fui-radius-full);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
}

.ur-pill.is-ok {
  background: var(--fui-success-bg);
  color: var(--fui-success-fg);
}

.ur-pill.is-diff {
  background: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
  border: 1px solid var(--fui-danger-stroke);
}

@container (width < 600px) {
  .ur-table,
  .ur-table thead,
  .ur-table tbody,
  .ur-table tr,
  .ur-table th,
  .ur-table td {
    display: block;
  }

  .ur-table thead {
    display: none;
  }

  .ur-table tbody tr:not(.ur-group-row) {
    margin-block-end: 8px;
    border-bottom: 1px solid var(--fui-stroke-2);
  }

  .ur-table tbody th[scope="row"] {
    position: sticky;
    inset-block-start: 0;
    z-index: 2;
    font-weight: 600;
    background: var(--fui-neutral-bg-2);
  }

  .ur-table tbody td {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    text-align: right;
  }

  .ur-table tbody td::before {
    content: attr(data-label);
    color: var(--fui-text-3);
    font-weight: 500;
    text-align: left;
  }

  .ur-table tbody td.status-col {
    width: auto;
    text-align: right;
  }
}

.spin {
  animation: ur-spin 0.9s linear infinite;
}

@keyframes ur-spin {
  to { transform: rotate(360deg); }
}
</style>
