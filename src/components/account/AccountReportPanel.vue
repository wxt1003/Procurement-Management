<script setup lang="ts">
/**
 * 每日流水「日报」预览弹窗：按当前选中的日期现算销售日报（后端 /api/account-entries/daily-report），只读。
 * 日期和「流水记录明细」共用 selectedDate，点开看的就是正在录的那天。
 * 打印走单据打印的现成隔离（components/print/doc-print.css）：纸面复制一份挂到 body 下当 doc-print-root，
 * <html> 加 is-doc-printing 时只输出它——应用外框与弹窗遮罩定高、溢出隐藏，直接打印会被裁掉；
 * 报价单、账本的打印样式又会把 body 下所有元素设成不可见，那边已经压回来了。
 * 导出图片（桌面版）：临时在屏幕外渲染一份手机版式（DailyReportMobileSheet），拷出来交给桌面端截成 PNG 长图。
 */
import { computed, nextTick, onActivated, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import Dialog from 'primevue/dialog'
import DatePicker from 'primevue/datepicker'
import Popover from 'primevue/popover'
import Button from 'primevue/button'
import SplitButton from 'primevue/splitbutton'
import DailyReportSheet from './DailyReportSheet.vue'
import DailyReportMobileSheet from './DailyReportMobileSheet.vue'
import { canExportDailyReportImage, downloadDailyReportHtml, saveDailyReportImage } from './dailyReportExport'
import { useAppToast } from '../../composables/useAppToast'
import { useAccountWorkspace } from '../../composables/useAccountWorkspace'
import { useDataSyncRefresh } from '../../composables/useDataSyncRefresh'
import { getDailyReport } from '../../services/accountService'
import { dateToIso } from '../../utils/date'
import { errMsg } from '../../utils/errors'
import { printWithPageRule } from '../../utils/printPage'
import type { DailyReport, DailyRepaymentDifference } from '../../types'

const { reportDialogVisible, selectedDate, openReportAccountEntry, loadMissingEntries, openMissingPanel } = useAccountWorkspace()
const router = useRouter()

const report = ref<DailyReport | null>(null)
const loading = ref(false)
const loadError = ref('')
const generatedAt = ref('')
const printing = ref(false)
const sheetRef = ref<InstanceType<typeof DailyReportSheet> | null>(null)
const mobileSheetRef = ref<InstanceType<typeof DailyReportMobileSheet> | null>(null)
const datePopover = ref<InstanceType<typeof Popover> | null>(null)
const exportingImage = ref(false)
const canExportImage = canExportDailyReportImage()
const appToast = useAppToast()
const reportDate = computed(() => dateToIso(selectedDate.value))
const repaymentReviewCount = computed(() => {
  const summary = report.value?.repaymentReconciliation
  if (!summary) return 0
  return Math.max(summary.differences.length, summary.pendingLedgerCount + summary.pendingAccountCount + summary.mismatchCount)
})
const outputDisabled = computed(() => !report.value || loading.value || Boolean(loadError.value)
  || printing.value || exportingImage.value || report.value.date !== reportDate.value
  || !report.value.repaymentReconciliation || repaymentReviewCount.value > 0)
const outputDisabledReason = computed(() => {
  if (repaymentReviewCount.value > 0) return '请先完成欠款回款核对，再打印或导出'
  if (loadError.value) return '日报加载失败，请刷新后重试'
  if (!report.value || loading.value || report.value.date !== reportDate.value) return '日报正在更新，请稍候'
  if (!report.value.repaymentReconciliation) return '回款核对信息尚未加载，请刷新日报'
  if (printing.value || exportingImage.value) return '正在打印或导出，请稍候'
  return ''
})
const outputMenuItems = computed(() => [
  { label: '导出 HTML', disabled: outputDisabled.value, command: () => exportHtml() },
  { label: '打印', disabled: outputDisabled.value, command: () => { void printReport() } },
])
let requestSeq = 0

function nowText() {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${dateToIso(now)} ${pad(now.getHours())}:${pad(now.getMinutes())}`
}

async function loadReport() {
  const seq = ++requestSeq
  loading.value = true
  loadError.value = ''
  try {
    const data = await getDailyReport(reportDate.value)
    if (seq !== requestSeq) return
    report.value = data
    generatedAt.value = nowText()
  } catch (error) {
    if (seq !== requestSeq) return
    loadError.value = errMsg(error)
  } finally {
    if (seq === requestSeq) loading.value = false
  }
}

async function reviewRepayment(target: 'account' | 'ledger', row: DailyRepaymentDifference) {
  try {
    if (target === 'ledger') {
      if (row.ledgerId) await router.push({ path: '/debt/ledger', query: { focus: String(row.ledgerId) } })
    } else {
      const date = row.accountDate || report.value?.date || reportDate.value
      if (!await openReportAccountEntry(date, row.accountId)) return
      if (row.accountId === null) {
        await loadMissingEntries()
        await nextTick()
        openMissingPanel()
      }
    }
  } catch (error) {
    appToast.error('打开回款核对失败', error)
  }
}

async function printReport() {
  if (outputDisabled.value || !report.value) return
  printing.value = true
  await nextTick()
  const html = document.documentElement
  html.classList.add('is-doc-printing')
  const previousTitle = document.title
  document.title = `销售日报-${report.value.date}`
  try {
    printWithPageRule('size: A4 portrait; margin: 12mm')
  } finally {
    document.title = previousTitle
    html.classList.remove('is-doc-printing')
    printing.value = false
  }
}

/** 导出成单个 HTML 文件，拷的就是屏幕上这份纸面 */
function exportHtml() {
  if (outputDisabled.value) return
  const paper = sheetRef.value?.$el as HTMLElement | undefined
  if (!report.value || !paper) return
  downloadDailyReportHtml(paper, report.value.date)
}

/** 手机长图：屏幕外渲染一份手机版式，等它挂上再拷 */
async function exportImage() {
  if (outputDisabled.value || !report.value || !canExportImage) return
  exportingImage.value = true
  try {
    await nextTick()
    const paper = mobileSheetRef.value?.$el as HTMLElement | undefined
    if (!paper) throw new Error('图片没有生成出来')
    const saved = await saveDailyReportImage(paper, report.value.date)
    if (saved) appToast.success('图片已保存', saved, 4000)
  } catch (error) {
    appToast.error('导出图片失败', error)
  } finally {
    exportingImage.value = false
  }
}

function toggleDatePopover(event: MouseEvent) {
  datePopover.value?.toggle(event)
}

function onPickDate(value: Date | Date[] | (Date | null)[] | null | undefined) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    selectedDate.value = value
    datePopover.value?.hide()
  }
}

watch([reportDialogVisible, reportDate], ([visible]) => {
  if (visible) void loadReport()
  else datePopover.value?.hide()
}, { immediate: true })

// 账本收款、销售单、流水等在其他客户端修改后，日报也要重新现算。
useDataSyncRefresh(['account', 'debt-ledgers', 'deposits', 'settings', 'stock'], loadReport, {
  canRefresh: () => reportDialogVisible.value && !printing.value && !exportingImage.value,
})

// 同一客户端的修改不会回发同步事件；从地址账本返回缓存页面时主动取数。
let activatedOnce = false
onActivated(() => {
  if (activatedOnce && reportDialogVisible.value) void loadReport()
  activatedOnce = true
})
</script>

<template>
  <Dialog
    v-model:visible="reportDialogVisible"
    modal
    :draggable="false"
    :closable="!printing && !exportingImage"
    :close-on-escape="!printing && !exportingImage"
    :style="{ width: '1140px', maxWidth: '94vw' }"
    :header-style="{ padding: '12px 16px', borderBottom: '1px solid var(--fui-stroke-2)' }"
    :content-style="{ padding: '0', display: 'flex', flexDirection: 'column', overflow: 'hidden', maxHeight: '82vh' }"
    aria-label="销售日报预览"
  >
    <template #header>
      <div class="dr-dialog-header">
        <div class="dr-dialog-title-group">
          <FluentIcon name="document-text" :size="16" class="dr-dialog-icon" />
          <span class="dr-dialog-title">销售日报</span>
          <button
            type="button"
            class="dr-date-trigger"
            title="点击切换日报日期"
            aria-label="切换日报日期"
            aria-haspopup="dialog"
            @click="toggleDatePopover"
          >
            <span class="dr-date-text">{{ reportDate }}</span>
            <FluentIcon name="calendar" :size="13" class="dr-date-ic" />
          </button>
          <Popover ref="datePopover" :pt="{ content: { style: 'padding: 0' } }">
            <DatePicker
              :model-value="selectedDate"
              inline
              :pt="{ panel: { style: 'border: 0; background: transparent' } }"
              @update:model-value="onPickDate"
            />
          </Popover>
        </div>
        <div class="dr-dialog-actions">
          <Button type="button" class="dr-refresh-btn" size="small" severity="secondary" outlined :disabled="loading" @click="loadReport">
            <FluentIcon name="arrow-clockwise" :size="14" />
            <span>刷新</span>
          </Button>
          <div :title="outputDisabledReason">
            <SplitButton
              class="dr-export-split" size="small" severity="secondary" outlined
              :model="outputMenuItems" :disabled="outputDisabled"
              :button-props="{
                disabled: outputDisabled || !canExportImage,
                title: outputDisabledReason || (canExportImage ? '导出日报图片' : '图片导出仅桌面版可用，可从菜单导出 HTML 或打印'),
                'aria-describedby': repaymentReviewCount ? 'daily-report-export-note' : undefined,
              }"
              :menu-button-props="{
                'aria-label': '更多日报导出方式',
                title: outputDisabledReason || '导出 HTML 或打印',
                'aria-describedby': repaymentReviewCount ? 'daily-report-export-note' : undefined,
              }"
              @click="exportImage"
            >
              <FluentIcon name="image" :size="14" />
              <span>{{ exportingImage ? '正在导出…' : '导出图片' }}</span>
            </SplitButton>
          </div>
        </div>
      </div>
    </template>

    <p v-if="repaymentReviewCount" id="daily-report-export-note" class="dr-export-note" role="status">
      还有 {{ repaymentReviewCount }} 项欠款回款待核对，完成核对后可打印或导出。
    </p>

    <div class="dr-body">
      <div v-if="loadError" class="dr-state">
        <p>日报没有加载出来：{{ loadError }}</p>
        <button type="button" class="action-btn" @click="loadReport">重新加载</button>
      </div>
      <div v-else-if="!report" class="dr-state">正在生成日报…</div>
      <DailyReportSheet v-else ref="sheetRef" :report="report" :generated-at="generatedAt" :class="{ 'is-stale': loading }" interactive @review="reviewRepayment" />
    </div>
  </Dialog>

  <Teleport to="body">
    <div v-if="printing && report" class="doc-print-root">
      <DailyReportSheet class="dsr-paper--fixed-ink" :report="report" :generated-at="generatedAt" />
    </div>
  </Teleport>
  <Teleport to="body">
    <div v-if="exportingImage && report" class="dr-offscreen" aria-hidden="true">
      <DailyReportMobileSheet ref="mobileSheetRef" :report="report" :generated-at="generatedAt" />
    </div>
  </Teleport>
</template>

<style scoped>
.dr-dialog-header {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding-right: 12px;
}

.dr-dialog-title-group {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.dr-dialog-icon {
  color: var(--fui-brand);
  flex-shrink: 0;
}

.dr-dialog-title {
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
  white-space: nowrap;
}

.dr-date-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 8px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-size: var(--fui-fs-base);
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.dr-date-trigger:hover {
  background-color: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}

.dr-date-trigger:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

.dr-date-ic {
  opacity: 0.45;
  transition: opacity 0.12s ease, color 0.12s ease;
}

.dr-date-trigger:hover .dr-date-ic,
.dr-date-trigger:focus-visible .dr-date-ic {
  opacity: 1;
  color: var(--fui-brand);
}

.dr-dialog-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.dr-refresh-btn,
.dr-export-split :deep(.p-splitbutton-button) {
  gap: 6px;
}

.dr-export-note {
  margin: 0;
  padding: 8px 16px;
  border-bottom: 1px solid var(--fui-stroke-2);
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
  font-size: var(--fui-fs-sm);
  line-height: 1.5;
  flex-shrink: 0;
}

.dr-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 20px 24px 24px;
  background: var(--fui-neutral-bg-1);
}

.dr-body .is-stale {
  opacity: .6;
  transition: opacity .15s;
}

.dr-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 48px;
  font-size: var(--fui-fs-base);
  color: var(--fui-text-3);
}

.dr-offscreen {
  position: fixed;
  top: 0;
  left: -10000px;
  pointer-events: none;
}

.dr-state p {
  margin: 0;
}

@media (prefers-reduced-motion: reduce) {
  .dr-body .is-stale,
  .dr-date-trigger,
  .dr-date-ic { transition: none; }
}
</style>

<style src="../print/doc-print.css"></style>
<style src="./daily-report-ink.css"></style>
