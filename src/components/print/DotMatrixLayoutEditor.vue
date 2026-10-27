<script setup lang="ts">
/**
 * 「设置 → 单据打印」页签里的「四联针式排版」：针式打印四联（241 × 93 mm 连续纸）的字段排版，
 * 销售出库单、销售退货单各一套。原型 prototypes/print-dotmatrix.html 第 ① 屏（demo v2）。
 *
 * · 画布画的是「最后一页」的样子（只有一页时就是它），字段直接拖动改位置（1 mm 吸附），
 *   选中后在右侧改位置、大小、字号、加粗、对齐、标签；明细表可以开关列、改列宽和行高。
 * · 续页抬头可选简化（默认）/ 完整：简化时标「末页」的字段只在最后一页打，完整时每页什么都打；
 *   明细表下面可以限定每页行数；画布下方写每页能放几行。
 * · 打印偏移：每台打印机进纸位置差一点，整体挪；「打测试页」出一张刻度纸量偏差。
 * · 打印机和「打印前询问方式」记在本机（和单据页的打印弹窗同一份）。
 * · 画布用一张内置的示例单，不依赖库里有没有单据。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Button from 'primevue/button'
import InputNumber from 'primevue/inputnumber'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import Textarea from 'primevue/textarea'
import ToggleSwitch from 'primevue/toggleswitch'
import DotMatrixSheet from './DotMatrixSheet.vue'
import DocPrintSettingsPanel from './DocPrintSettingsPanel.vue'
import DotMatrixPresetDialog from './DotMatrixPresetDialog.vue'
import {
  DOT_MATRIX_FONTS,
  DOT_MATRIX_LAST_ONLY,
  defaultDotMatrixLayout,
  dotMatrixColumnsWidth,
  dotMatrixFieldLabel,
  dotMatrixFieldName,
  dotMatrixKindName,
  dotMatrixPageGeometry,
  dotMatrixTable,
  paginateDotMatrix,
  type DotMatrixAlign,
  type DotMatrixElement,
  type DotMatrixFieldId,
  type DotMatrixKind,
  type DotMatrixLayout,
} from '../../domain/dotMatrixLayout'
import { getDotMatrixLayout, setDotMatrixLayout } from '../../services/settingsService'
import {
  canPrintSilently,
  invalidateDotMatrixLayouts,
  listPrinters,
  loadPrintChoice,
  savePrintChoice,
  useDotMatrixPrint,
} from '../../composables/useDotMatrixPrint'
import { useDocPrint } from '../../composables/useDocPrint'
import { useAppToast } from '../../composables/useAppToast'
import type { SalesOrder } from '../../types'
import type { DesktopPrinter } from '../../../electron/remoteConfigContract'

const appToast = useAppToast()
const { companyInfo } = useDocPrint()
const { printTestPage } = useDotMatrixPrint()

const KINDS: Array<{ label: string; value: DotMatrixKind }> = [
  { label: '销售出库单', value: 'sales' },
  { label: '销售退货单', value: 'return' },
]
const ALIGNS: Array<{ label: string; value: DotMatrixAlign }> = [
  { label: '左', value: 'left' },
  { label: '中', value: 'center' },
  { label: '右', value: 'right' },
]
/** CSS 的 1 mm 在屏幕上是多少 px */
const PX_PER_MM = 96 / 25.4

const loading = ref(true)
const saving = ref(false)
const kind = ref<DotMatrixKind>('sales')
const drafts = ref<Record<DotMatrixKind, DotMatrixLayout>>({ sales: defaultDotMatrixLayout('sales'), return: defaultDotMatrixLayout('return') })
const snapshots = ref<Record<DotMatrixKind, string>>({ sales: '', return: '' })
const selected = ref<DotMatrixFieldId>('table')
/** 画布上放不下内容的字段（DotMatrixSheet 量出来的） */
const overflowIds = ref<DotMatrixFieldId[]>([])
/** 右侧设置卡片的页签：字段开关 / 选中字段的属性 / 单据打印（A4、A5） */
type SideTab = 'fields' | 'props' | 'doc'
const sideTab = ref<SideTab>('props')

const layout = computed(() => drafts.value[kind.value])
const dirtyOf = (k: DotMatrixKind) => !loading.value && JSON.stringify(drafts.value[k]) !== snapshots.value[k]
const dirty = computed(() => dirtyOf(kind.value))
const element = computed(() => layout.value.elements.find(item => item.id === selected.value) ?? null)
const isTable = computed(() => selected.value === 'table')
/** 「属性」页签名跟着选中的字段走：默认明细表 */
const sideTabs = computed<Array<{ value: SideTab; label: string; title: string }>>(() => [
  { value: 'fields', label: '字段', title: '勾选哪些字段打印' },
  { value: 'props', label: element.value ? fieldName(element.value.id) : '属性', title: '选中字段的位置、大小、字号；明细表的列' },
  { value: 'doc', label: '单据打印', title: 'A4 / A5 打印、导出 PDF 的设置和抬头' },
])
const kindLabel = computed(() => KINDS.find(item => item.value === kind.value)!.label)
/** 在字段列表里点名字：选中并切到属性页签 */
function selectField(id: DotMatrixFieldId) {
  selected.value = id
  sideTab.value = 'props'
}
const columnsWidth = computed(() => dotMatrixColumnsWidth(layout.value))
const tableWidth = computed(() => dotMatrixTable(layout.value).w)
const columnsOk = computed(() => Math.abs(columnsWidth.value - tableWidth.value) < 0.05)

/* 分页提示：最后一页 / 前面的页 / 续页各能放几行，26 行的单打几页 */
const isFull = computed(() => layout.value.continuation === 'full')
const capacity = computed(() => ({
  last: dotMatrixPageGeometry(layout.value, 0, true).capacity,
  first: dotMatrixPageGeometry(layout.value, 0, false).capacity,
  cont: dotMatrixPageGeometry(layout.value, 1, false).capacity,
}))
/*
 * 「每页行数」不受明细表框限制（10-10 用户定：自己调行高）。这里只提示：框按当前行高放得下几行，
 * 填的行数画到哪、超出框多少毫米（会压住下面的字段）、出没出纸
 */
const lastGeometry = computed(() => dotMatrixPageGeometry(layout.value, 0, true))
const rowsOverflow = computed(() => {
  if (layout.value.rowsPerPage <= 0) return 0
  const table = dotMatrixTable(layout.value)
  return Math.round((lastGeometry.value.bottom - (table.y + table.h)) * 10) / 10
})
const rowsBottom = computed(() => Math.round(lastGeometry.value.bottom * 10) / 10)
const rowsOffPaper = computed(() => rowsBottom.value > layout.value.pageHeight)
/** 完整模式每页都打页尾，没有「只在末页」的字段 */
const lastOnly = (id: DotMatrixFieldId) => !isFull.value && DOT_MATRIX_LAST_ONLY.includes(id)
const example = computed(() => {
  const pages = paginateDotMatrix(layout.value, 26)
  return `${pages.length} 页（${pages.map(page => page.end - page.start).join(' + ')}）`
})

/* 本机打印设置：打印机、打印前询问方式 */
const silent = canPrintSilently()
const printers = ref<DesktopPrinter[]>([])
const choice = ref(loadPrintChoice())
const printerOptions = computed(() => printers.value.map(p => ({ label: p.isDefault ? `${p.displayName}（默认）` : p.displayName, value: p.name })))
const askEveryTime = computed({
  get: () => !choice.value.skipDialog,
  set: value => { choice.value = { ...choice.value, skipDialog: !value }; savePrintChoice(choice.value) },
})
watch(() => choice.value.printer, () => savePrintChoice(choice.value))

onMounted(async () => {
  const [sales, ret, list] = await Promise.all([getDotMatrixLayout('sales'), getDotMatrixLayout('return'), listPrinters()])
  drafts.value = { sales, return: ret }
  snapshots.value = { sales: JSON.stringify(sales), return: JSON.stringify(ret) }
  printers.value = list
  if (silent && !list.some(p => p.name === choice.value.printer)) {
    choice.value = { ...choice.value, printer: list.find(p => p.isDefault)?.name ?? list[0]?.name ?? '' }
  }
  loading.value = false
})

/* ── 画布：按容器宽度缩放；拖动时把屏幕位移换算成 mm，1 mm 吸附 ── */
const stage = ref<HTMLElement | null>(null)
const zoom = ref(1)
const observer = new ResizeObserver(entries => {
  const width = entries[0]?.contentRect.width ?? 0
  zoom.value = Math.max(0.6, Math.min(1.6, (width - 32) / (layout.value.pageWidth * PX_PER_MM)))
})
// 画布在排版加载完才出现，出现了再量宽度
watch(stage, (el, old) => {
  if (old) observer.unobserve(old)
  if (el) observer.observe(el)
})
onBeforeUnmount(() => { observer.disconnect(); stopDrag() })

let drag: { el: DotMatrixElement; startX: number; startY: number; x: number; y: number } | null = null
function onPick(id: DotMatrixFieldId, event: PointerEvent) {
  selected.value = id
  sideTab.value = 'props'
  const target = layout.value.elements.find(item => item.id === id)
  if (!target) return
  drag = { el: target, startX: event.clientX, startY: event.clientY, x: target.x, y: target.y }
  window.addEventListener('pointermove', onDrag)
  window.addEventListener('pointerup', stopDrag)
  event.preventDefault()
}
function onDrag(event: PointerEvent) {
  if (!drag) return
  const scale = PX_PER_MM * zoom.value
  const { el } = drag
  el.x = Math.max(0, Math.min(layout.value.pageWidth - el.w, Math.round(drag.x + (event.clientX - drag.startX) / scale)))
  el.y = Math.max(0, Math.min(layout.value.pageHeight - el.h, Math.round(drag.y + (event.clientY - drag.startY) / scale)))
}
function stopDrag() {
  drag = null
  window.removeEventListener('pointermove', onDrag)
  window.removeEventListener('pointerup', stopDrag)
}

/* ── 格式库：套用 / 导入只换编辑中的排版，点「保存」才用来打印 ── */
const presetOpen = ref(false)
/** 编辑中的排版最近一次套用 / 另存的格式名 */
const presetNames = ref<Record<DotMatrixKind, string>>({ sales: '', return: '' })
function applyPreset(payload: { kind: DotMatrixKind; layout: DotMatrixLayout; name: string; from: string }) {
  const switched = payload.kind !== kind.value
  kind.value = payload.kind
  drafts.value = { ...drafts.value, [payload.kind]: JSON.parse(JSON.stringify(payload.layout)) as DotMatrixLayout }
  presetNames.value = { ...presetNames.value, [payload.kind]: payload.name }
  selected.value = 'table'
  appToast.info(`已套用${payload.from}`, `${switched ? `这是${dotMatrixKindName(payload.kind)}的排版，已切过去。` : ''}点「保存」后打印才用它`, 4000)
}

async function save() {
  if (!columnsOk.value) {
    appToast.warn('明细表列宽对不上', `可见列宽合计 ${columnsWidth.value} mm，表宽 ${tableWidth.value} mm，调成一样再保存`, 4000)
    return
  }
  saving.value = true
  try {
    const saved = await setDotMatrixLayout(kind.value, layout.value)
    drafts.value = { ...drafts.value, [kind.value]: saved }
    snapshots.value = { ...snapshots.value, [kind.value]: JSON.stringify(saved) }
    invalidateDotMatrixLayouts()
    appToast.success('已保存', `${KINDS.find(k => k.value === kind.value)!.label}四联排版，下次打印生效`, 2500)
  } catch (err) {
    appToast.error('保存失败', err)
  } finally {
    saving.value = false
  }
}

async function testPage() {
  try {
    await printTestPage(layout.value, choice.value.printer)
    if (silent) appToast.success('测试页已发送', '量一下十字中心偏了多少，填到「打印偏移」', 4000)
  } catch (err) {
    appToast.error('测试页打印失败', err)
  }
}

/* ── 画布用的示例单（只为看排版，不是真实单据）。规格栏照实际单据写「规格 品牌」（backend salesItemSpec） ── */
const SAMPLE_ITEMS = [
  ['126M05', '600*1200 陶壹馬', 'DF', 71, 5800, 'TMP', '客厅'],
  ['18563', '800*800 君悦', 'A2', 50, 4500, 'A3', '厨墙'],
  ['48006', '400*800 路易多拉', 'A2', 100, 1050, '', '卫墙'],
  ['48006', '400*800 路易多拉', '1', 28, 1050, '', '卫地'],
] as const
const sample = computed(() => {
  const ret = kind.value === 'return'
  const items = SAMPLE_ITEMS.map(([code, spec, colorCode, qty, priceCents, location, remark], index) => {
    const q = ret ? Math.max(1, Math.round(qty / 25)) : qty
    return { id: index + 1, code, spec, colorCode, unit: '片', qty: q, priceCents, amountCents: q * priceCents, location, remark: ret ? '' : remark }
  })
  // 带一笔费用，画布上能看到费用印成明细行的样子
  const fees = [ret ? { name: '搬运费', amountCents: -3000 } : { name: '优惠', amountCents: -5000 }]
  const feeCents = fees.reduce((sum, fee) => sum + fee.amountCents, 0)
  const totalCents = items.reduce((sum, item) => sum + item.amountCents, 0) + feeCents
  return {
    id: 0, docType: ret ? 'RETURN' : 'OUT', orderNo: ret ? 'XSTHD-20261010-0001' : 'XSCKD-20261010-0001', date: '2026-10-10',
    customerName: '段老师', isWalkIn: false, recipient: '段老师', recipientPhone: '15750388059', address: '华侨城天澜美墅北区39栋-1',
    reason: ret ? '完工退货' : '', returnSourceNos: ret ? ['XSCKD-20260929-0001'] : [], items, itemCount: items.length,
    totalCents, feeCents, fees, paymentMethod: '农业银行', paymentMethods: ['农业银行'], remark: ret ? '整件退回，包装完好' : '下午 3 点后送货，到了先打电话', createdByName: '系统管理员',
  } as unknown as SalesOrder
})

function fieldName(id: DotMatrixFieldId) {
  return dotMatrixFieldName(id, kind.value)
}
const hasText = (id: DotMatrixFieldId) => id === 'notes' || id === 'copies' || id === 'slogan'
</script>

<template>
  <!-- 左：排版画布（工具栏 + 画布 + 分页说明） -->
  <section class="settings-section dme">
    <div class="section-header">
      <div class="section-icon"><FluentIcon name="print" :size="20" /></div>
      <div class="section-info">
        <h2 class="section-title">四联针式排版</h2>
        <p class="section-desc">针式打印机 241 × 93 mm 四联连续纸；销售出库单、退货单各一套。单据页点「打印」选「四联」时按这里打</p>
      </div>
    </div>

    <div v-if="loading" class="dme-loading">
      <FluentIcon name="sync" :size="16" class="spin" />
      <span>正在加载...</span>
    </div>

    <template v-else>
      <div class="dme-bar">
        <div class="dme-seg" role="radiogroup" aria-label="单据类型">
          <button
            v-for="item in KINDS" :key="item.value" type="button" role="radio" :aria-checked="kind === item.value"
            :class="{ on: kind === item.value }" @click="kind = item.value; selected = 'table'"
          >
            {{ item.label }}<span v-if="dirtyOf(item.value)" class="dme-dot" title="有没保存的修改" />
          </button>
        </div>
        <label class="dme-inline">
          <span class="dme-k">续页抬头</span>
          <span class="dme-seg" role="radiogroup" aria-label="续页抬头">
            <button type="button" role="radio" :aria-checked="layout.continuation === 'simple'" :class="{ on: layout.continuation === 'simple' }" title="续页只打一行「标题（续）单号 客户 地址」，能多放几行明细" @click="layout.continuation = 'simple'">简化</button>
            <button type="button" role="radio" :aria-checked="layout.continuation === 'full'" :class="{ on: layout.continuation === 'full' }" title="每页都重打抬头和单据信息" @click="layout.continuation = 'full'">完整</button>
          </span>
        </label>
        <label class="dme-inline">
          <span class="dme-k">打印字体</span>
          <span class="dme-seg" role="radiogroup" aria-label="打印字体">
            <button
              v-for="font in DOT_MATRIX_FONTS" :key="font.value" type="button" role="radio"
              :aria-checked="layout.fontFamily === font.value" :class="{ on: layout.fontFamily === font.value }"
              :title="font.hint" @click="layout.fontFamily = font.value"
            >{{ font.label }}</button>
          </span>
        </label>
        <label class="dme-inline" title="每台打印机进纸位置差一点：整体往右 / 往下挪几毫米，可以是负数">
          <span class="dme-k">打印偏移</span>
          <span>→</span><InputNumber v-model="layout.offsetX" size="small" :min="-20" :max="20" :max-fraction-digits="1" class="dme-num" />
          <span>↓</span><InputNumber v-model="layout.offsetY" size="small" :min="-20" :max="20" :max-fraction-digits="1" class="dme-num" />
          <span class="dme-k">mm</span>
        </label>
        <!-- 三个按钮一组：放不下时整组换到下一行，靠右 -->
        <span class="dme-actions">
          <Button size="small" severity="secondary" outlined @click="testPage">打测试页</Button>
          <Button size="small" severity="secondary" outlined title="另存、套用多套排版（含系统默认）；导出成文件或从文件导入" @click="presetOpen = true">格式库</Button>
          <Button size="small" :disabled="!dirty" :loading="saving" @click="save">保存</Button>
        </span>
      </div>

      <div ref="stage" class="dme-stage">
        <div class="dme-paper" :style="{ zoom }">
          <DotMatrixSheet
            :layout="layout" :kind="kind" :order="sample" :company="companyInfo"
            mode="design" :selected="selected" @pick="onPick" @overflow="overflowIds = $event"
          />
        </div>
      </div>
      <p v-if="overflowIds.length" class="dme-warn">
        <FluentIcon name="warning" :size="14" />
        <span>放不下，打出来会被截掉：
          <template v-for="(id, i) in overflowIds" :key="id"><template v-if="i">、</template><button type="button" class="dme-link" @click="selectField(id)">{{ fieldName(id) }}</button></template>
          。拉宽 / 拉高它的框，或者调小字号（示例数据，真实单据的内容可能更长）</span>
      </p>
      <p class="dme-pages">
        <template v-if="isFull">
          画布就是<strong>每一页</strong>的样子，示例数据。完整模式每页都打抬头和页尾（合计是整张单的），
          每页能放 <strong>{{ capacity.last }}</strong> 行；26 行的单打 {{ example }}。
        </template>
        <template v-else>
          画布是<strong>最后一页</strong>的样子（只有一页时就是它），示例数据。标「末页」的字段只在最后一页打，前面的页明细一直排到页码上方。
          每页能放：最后一页 <strong>{{ capacity.last }}</strong> 行 · 第一页 <strong>{{ capacity.first }}</strong> 行 ·
          续页 <strong>{{ capacity.cont }}</strong> 行；26 行的单打 {{ example }}。
        </template>
      </p>
      <DotMatrixPresetDialog
        v-model:visible="presetOpen" :kind="kind" :layout="layout" :dirty="dirty" :current-name="presetNames[kind]"
        @apply="applyPreset" @named="presetNames = { ...presetNames, [kind]: $event }"
      />
    </template>
  </section>

  <!-- 右：设置（字段 / 选中字段的属性 / 单据打印） -->
  <section class="settings-section dme-side">
    <div class="dme-tabs" role="tablist" aria-label="打印设置">
      <button
        v-for="tab in sideTabs" :key="tab.value" type="button" role="tab" :aria-selected="sideTab === tab.value"
        :class="{ on: sideTab === tab.value }" :title="tab.title" @click="sideTab = tab.value"
      >{{ tab.label }}</button>
    </div>

    <div v-if="loading && sideTab !== 'doc'" class="dme-loading">
      <FluentIcon name="sync" :size="16" class="spin" />
      <span>正在加载...</span>
    </div>

    <!-- 字段开关 + 本机设置 -->
    <div v-else-if="sideTab === 'fields'" class="dme-pane">
      <p class="dme-hint">勾选 = 打印；点名字选中它，到属性页签里改位置和字号。当前排版：{{ kindLabel }}</p>
      <div class="dme-fields">
        <label
          v-for="item in layout.elements" :key="item.id" class="dme-field" :class="{ on: selected === item.id }"
          @click="selectField(item.id)"
        >
          <input v-model="item.visible" type="checkbox" @click.stop>
          <span>{{ fieldName(item.id) }}</span>
          <span v-if="lastOnly(item.id)" class="dme-tag">末页</span>
        </label>
      </div>
      <div class="dme-local">
        <h3 class="dme-h">这台电脑 <span>不随排版保存</span></h3>
        <label v-if="silent" class="dme-stack">
          <span class="dme-k">打印机</span>
          <Select v-model="choice.printer" :options="printerOptions" option-label="label" option-value="value" size="small" placeholder="选择打印机" />
        </label>
        <label class="dme-inline">
          <ToggleSwitch v-model="askEveryTime" />
          <span>打印前询问方式（四联 / PDF / JPG）</span>
        </label>
      </div>
    </div>

    <!-- 选中字段的属性 -->
    <div v-else-if="sideTab === 'props' && element" class="dme-pane">
      <p class="dme-hint">{{ isTable ? '明细表' : lastOnly(element.id) ? '只在最后一页打' : '每页都打' }} · 在画布上点别的字段切换</p>
      <p v-if="overflowIds.includes(element.id)" class="dme-warn">
        <FluentIcon name="warning" :size="14" />
        <span>{{ isTable ? '有的单元格放不下：调宽那一列、调小字号或加大行高' : '框放不下内容，打出来会被截掉：调宽 / 调高，或者调小字号' }}</span>
      </p>
      <div class="dme-props">
        <span class="dme-k">位置 mm</span>
        <span class="dme-inline">X <InputNumber v-model="element.x" size="small" :min="0" :max="layout.pageWidth" :max-fraction-digits="1" class="dme-num" />
          Y <InputNumber v-model="element.y" size="small" :min="0" :max="layout.pageHeight" :max-fraction-digits="1" class="dme-num" /></span>
        <span class="dme-k">大小 mm</span>
        <span class="dme-inline">宽 <InputNumber v-model="element.w" size="small" :min="1" :max="layout.pageWidth" :max-fraction-digits="1" class="dme-num" />
          高 <InputNumber v-model="element.h" size="small" :min="1" :max="layout.pageHeight" :max-fraction-digits="1" class="dme-num" /></span>
        <span class="dme-k">字号 pt</span>
        <span class="dme-inline"><InputNumber v-model="element.fontSize" size="small" :min="5" :max="24" :max-fraction-digits="1" class="dme-num" />
          <label class="dme-inline"><input v-model="element.bold" type="checkbox"> 加粗</label></span>
        <template v-if="!isTable">
          <span class="dme-k">对齐</span>
          <span class="dme-seg">
            <button v-for="item in ALIGNS" :key="item.value" type="button" :class="{ on: element.align === item.value }" @click="element.align = item.value">{{ item.label }}</button>
          </span>
          <span class="dme-k">标签</span>
          <span class="dme-inline">
            <label class="dme-inline"><input v-model="element.label" type="checkbox"> 显示名</label>
            <InputText
              v-model="element.labelText" size="small" maxlength="10" class="dme-label-input"
              :placeholder="dotMatrixFieldLabel(element.id, kind)" :disabled="!element.label"
              :aria-label="`「${dotMatrixFieldName(element.id, kind)}」印的标签文字`"
            />：
          </span>
        </template>
        <template v-if="hasText(element.id)">
          <span class="dme-k">文字</span>
          <Textarea v-model="element.text" rows="2" maxlength="300" auto-resize class="dme-text" />
        </template>
      </div>

      <template v-if="isTable">
        <h3 class="dme-h">列 <span>名称 · 宽度 mm</span></h3>
        <div class="dme-cols">
          <div v-for="column in layout.columns" :key="column.key" class="dme-col">
            <input v-model="column.visible" type="checkbox" :aria-label="`打印「${column.label}」列`">
            <InputText v-model="column.label" size="small" maxlength="10" :disabled="!column.visible" />
            <InputNumber v-model="column.width" size="small" :min="1" :max="layout.pageWidth" :max-fraction-digits="1" :disabled="!column.visible" class="dme-num" />
          </div>
        </div>
        <p class="dme-sum" :class="{ 'is-err': !columnsOk }">
          可见列宽合计 {{ columnsWidth }} mm / 表宽 {{ tableWidth }} mm{{ columnsOk ? ' ✓' : ' · 对不上，保存前要调平' }}
        </p>
        <div class="dme-props">
          <span class="dme-k">行高 mm</span>
          <InputNumber v-model="layout.rowHeight" size="small" :min="3" :max="15" :max-fraction-digits="1" class="dme-num" />
          <span class="dme-k">每页行数</span>
          <span class="dme-inline">
            <InputNumber v-model="layout.rowsPerPage" size="small" :min="0" :max="50" class="dme-num" />
            <span class="dme-k">{{ layout.rowsPerPage ? `明细表框按当前行高放得下 ${lastGeometry.fit} 行` : `0 = 按明细表框自动（${lastGeometry.fit} 行）` }}</span>
          </span>
          <p v-if="rowsOverflow > 0" class="dme-warn dme-span">
            <FluentIcon name="warning" :size="14" />
            <span v-if="rowsOffPaper">{{ layout.rowsPerPage }} 行画到 {{ rowsBottom }} mm，超出纸张（{{ layout.pageHeight }} mm），下面几行打不出来：调小行高</span>
            <span v-else>{{ layout.rowsPerPage }} 行画到 {{ rowsBottom }} mm，比明细表框长 {{ rowsOverflow }} mm，会压住下面的字段：调小行高，或者把下面的字段往下挪</span>
          </p>
          <span class="dme-k">补空行</span>
          <span class="dme-inline">末页不足 <InputNumber v-model="layout.padRows" size="small" :min="0" :max="20" class="dme-num" /> 行补满</span>
        </div>
        <p class="dme-hint">不想露价格：关掉「单价」「金额」列，再到「字段」里把「金额合计」「货款合计」「金额大写」的勾去掉。</p>
      </template>
      <p class="dme-hint">改完点左边「保存」。</p>
    </div>

    <!-- 单据打印（A4 / A5、PDF、抬头） -->
    <DocPrintSettingsPanel v-else-if="sideTab === 'doc'" embedded @saved="companyInfo = $event" />
  </section>
</template>

<style scoped>
/* 卡片外壳同 DocPrintSettingsPanel（scoped 样式拿不到父组件的类），按规范不加阴影。
   左边排版卡片、右边设置卡片，两列由「设置 → 单据打印」页签的网格排（SettingsView 的 settings-content--print） */
.settings-section {
  min-width: 0;
  background: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.section-header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--fui-stroke-2);
}
.section-icon {
  width: 32px;
  height: 32px;
  background: var(--fui-brand-subtle);
  border-radius: var(--fui-radius-md);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  color: var(--fui-brand);
}
.section-info { display: flex; flex-direction: column; gap: 2px; }
.section-title { font-size: var(--fui-fs-md); font-weight: 600; color: var(--fui-text-1); margin: 0; }
.section-desc { font-size: var(--fui-fs-sm); color: var(--fui-text-3); margin: 0; }

.dme-loading { display: flex; align-items: center; gap: 8px; padding: 12px 0; color: var(--fui-text-3); font-size: var(--fui-fs-sm); }

.dme-bar { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; font-size: var(--fui-fs-sm); color: var(--fui-text-2); }
.dme-actions { display: inline-flex; gap: 8px; margin-left: auto; }
.dme-inline { display: inline-flex; align-items: center; gap: 6px; font-size: var(--fui-fs-sm); color: var(--fui-text-2); }
.dme-k { color: var(--fui-text-3); }
.dme-num { width: 72px; }
.dme-label-input { width: 96px; }
.dme-num :deep(input) { width: 100%; text-align: right; }

.dme-seg {
  display: inline-flex;
  padding: 2px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2);
}
.dme-seg button {
  position: relative;
  height: 24px;
  padding: 0 12px;
  border: none;
  border-radius: var(--fui-radius-sm);
  background: transparent;
  color: var(--fui-text-2);
  font: inherit;
  font-size: var(--fui-fs-sm);
  cursor: pointer;
  white-space: nowrap;
}
.dme-seg button:hover { color: var(--fui-text-1); }
.dme-seg button.on { background: var(--fui-neutral-bg-1); color: var(--fui-brand); font-weight: 600; }
.dme-dot { display: inline-block; width: 6px; height: 6px; margin-left: 6px; border-radius: var(--fui-radius-full); background: var(--fui-warning-fg); vertical-align: middle; }

/* 画布：纸放在浅灰台面上；纸面跟随明暗模式，只为看位置 */
.dme-stage {
  overflow: auto;
  padding: 16px;
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-3);
  display: flex;
  justify-content: center;
}
.dme-paper {
  flex: none;
  border: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  user-select: none;
}
.dme-pages { margin: 0; font-size: var(--fui-fs-sm); line-height: 1.6; color: var(--fui-text-3); }
.dme-pages strong { color: var(--fui-text-1); font-weight: 600; }

/* 右侧设置卡片：顶部下划线页签（字段 / 选中字段 / 单据打印） */
.dme-side { gap: 12px; }
.dme-tabs { display: flex; gap: 16px; border-bottom: 1px solid var(--fui-stroke-2); }
.dme-tabs button {
  height: 32px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--fui-text-3);
  font: inherit;
  font-size: var(--fui-fs-base);
  cursor: pointer;
  white-space: nowrap;
}
.dme-tabs button:hover { color: var(--fui-text-1); }
/* 选中的下划线用内阴影画，压在页签栏的底线上 */
.dme-tabs button.on { box-shadow: inset 0 -2px 0 var(--fui-brand); color: var(--fui-text-1); font-weight: 600; }
.dme-pane { display: flex; flex-direction: column; gap: 10px; }
.dme-stack { display: flex; flex-direction: column; gap: 4px; font-size: var(--fui-fs-sm); }
.dme-h { margin: 0; display: flex; align-items: baseline; gap: 8px; font-size: var(--fui-fs-base); font-weight: 600; color: var(--fui-text-1); }
.dme-h span { font-size: var(--fui-fs-xs); font-weight: 400; color: var(--fui-text-3); }
.dme-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 2px 8px; }
.dme-field { display: flex; align-items: center; gap: 6px; padding: 2px 6px; border-radius: var(--fui-radius-md); font-size: var(--fui-fs-sm); color: var(--fui-text-2); cursor: pointer; }
.dme-field:hover { background: var(--fui-neutral-hover); }
.dme-field.on { background: var(--fui-brand-subtle); color: var(--fui-brand); }
.dme-tag { margin-left: auto; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.dme-local { display: flex; flex-direction: column; gap: 8px; padding-top: 10px; border-top: 1px solid var(--fui-stroke-subtle); }

.dme-props { display: grid; grid-template-columns: 64px minmax(0, 1fr); gap: 8px 10px; align-items: center; }
.dme-props .dme-span { grid-column: 1 / -1; }
.dme-text { width: 100%; font-size: var(--fui-fs-sm); }
.dme-cols { display: flex; flex-direction: column; gap: 4px; }
.dme-col { display: grid; grid-template-columns: 20px minmax(0, 1fr) 72px; gap: 8px; align-items: center; }
.dme-col :deep(.p-inputtext) { width: 100%; }
.dme-sum { margin: 0; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.dme-sum.is-err { color: var(--fui-danger-fg); }
.dme-hint { margin: 0; font-size: var(--fui-fs-xs); line-height: 1.6; color: var(--fui-text-3); }
.dme-warn {
  margin: 0;
  padding: 6px 10px;
  display: flex;
  align-items: flex-start;
  gap: 6px;
  border-radius: var(--fui-radius-md);
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
  font-size: var(--fui-fs-sm);
  line-height: 1.6;
}
.dme-warn svg { flex: none; margin-top: 4px; }
.dme-link { padding: 0; border: none; background: transparent; color: inherit; font: inherit; font-weight: 600; text-decoration: underline; cursor: pointer; }
</style>
