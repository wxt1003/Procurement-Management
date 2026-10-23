<script setup lang="ts">
/**
 * 每日流水「日报」页签：按当前选中的日期现算销售日报（后端 /api/account-entries/daily-report），只读。
 * 日期和「流水记录明细」共用 selectedDate，切过来看的就是正在录的那天。
 * 打印走单据打印的现成隔离（components/print/doc-print.css）：纸面复制一份挂到 body 下当 doc-print-root，
 * <html> 加 is-doc-printing 时只输出它——应用外框定高、溢出隐藏，直接打印会被裁掉；
 * 报价单、账本的打印样式又会把 body 下所有元素设成不可见，那边已经压回来了。
 * 导出图片（桌面版）：临时在屏幕外渲染一份手机版式（DailyReportMobileSheet），拷出来交给桌面端截成 PNG 长图。
 */
import { computed, nextTick, ref, watch } from 'vue'
import DatePicker from 'primevue/datepicker'
import AccountSubnav from './AccountSubnav.vue'
import DailyReportSheet from './DailyReportSheet.vue'
import DailyReportMobileSheet from './DailyReportMobileSheet.vue'
import { canExportDailyReportImage, downloadDailyReportHtml, saveDailyReportImage } from './dailyReportExport'
import { useAppToast } from '../../composables/useAppToast'
import { useAccountWorkspace } from '../../composables/useAccountWorkspace'
import { getDailyReport } from '../../services/accountService'
import { dateToIso } from '../../utils/date'
import { errMsg } from '../../utils/errors'
import { printWithPageRule } from '../../utils/printPage'
import type { DailyReport } from '../../types'

const { accountSubView, selectedDate } = useAccountWorkspace()

const report = ref<DailyReport | null>(null)
const loading = ref(false)
const loadError = ref('')
const generatedAt = ref('')
const printing = ref(false)
const sheetRef = ref<InstanceType<typeof DailyReportSheet> | null>(null)
const mobileSheetRef = ref<InstanceType<typeof DailyReportMobileSheet> | null>(null)
const exportingImage = ref(false)
const canExportImage = canExportDailyReportImage()
const appToast = useAppToast()
const reportDate = computed(() => dateToIso(selectedDate.value))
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

function shiftDay(days: number) {
  const next = new Date(selectedDate.value)
  next.setDate(next.getDate() + days)
  selectedDate.value = next
}

async function printReport() {
  if (!report.value) return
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
  const paper = sheetRef.value?.$el as HTMLElement | undefined
  if (!report.value || !paper) return
  downloadDailyReportHtml(paper, report.value.date)
}

/** 手机长图：屏幕外渲染一份手机版式，等它挂上再拷 */
async function exportImage() {
  if (!report.value || exportingImage.value) return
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

watch([accountSubView, reportDate], ([view]) => {
  if (view === 'report') void loadReport()
}, { immediate: true })
</script>

<template>
  <section v-show="accountSubView === 'report'" class="table-card daily-report-card">
    <AccountSubnav v-model="accountSubView" />

    <div class="dr-actionbar">
      <DatePicker
        v-model="selectedDate"
        date-format="yy-mm-dd"
        show-icon
        icon-display="input"
        class="grid-date-picker fui-datepicker"
        aria-label="选择日报日期"
      />
      <button type="button" class="action-btn dr-icon-btn" aria-label="前一天" title="前一天" @click="shiftDay(-1)">
        <FluentIcon name="chevron-left" :size="14" />
      </button>
      <button type="button" class="action-btn dr-icon-btn" aria-label="后一天" title="后一天" @click="shiftDay(1)">
        <FluentIcon name="chevron-right" :size="14" />
      </button>
      <span class="dr-note">和「流水记录明细」的日期同步</span>
      <span class="dr-spacer" />
      <button type="button" class="action-btn" :disabled="loading" @click="loadReport">
        <FluentIcon name="arrow-clockwise" :size="14" />
        <span>刷新</span>
      </button>
      <button v-if="canExportImage" type="button" class="action-btn" :disabled="!report || loading || exportingImage" @click="exportImage">
        <FluentIcon name="image" :size="14" />
        <span>{{ exportingImage ? '正在导出…' : '导出图片' }}</span>
      </button>
      <button type="button" class="action-btn" :disabled="!report || loading" @click="exportHtml">
        <FluentIcon name="arrow-download" :size="14" />
        <span>导出 HTML</span>
      </button>
      <button type="button" class="action-btn" :disabled="!report || loading" @click="printReport">
        <FluentIcon name="print" :size="14" />
        <span>打印</span>
      </button>
    </div>

    <div class="dr-body">
      <div v-if="loadError" class="dr-state">
        <p>日报没有加载出来：{{ loadError }}</p>
        <button type="button" class="action-btn" @click="loadReport">重新加载</button>
      </div>
      <div v-else-if="!report" class="dr-state">正在生成日报…</div>
      <DailyReportSheet v-else ref="sheetRef" :report="report" :generated-at="generatedAt" :class="{ 'is-stale': loading }" />
    </div>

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
  </section>
</template>

<style scoped>
.dr-actionbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--fui-stroke-2);
}

.dr-icon-btn {
  width: 32px;
  justify-content: center;
  padding: 0;
}

.dr-note {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.dr-spacer {
  flex: 1;
}

.dr-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 24px;
  background: var(--fui-neutral-bg-2);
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
  .dr-body .is-stale { transition: none; }
}
</style>

<style src="../print/doc-print.css"></style>
<style src="./daily-report-ink.css"></style>
