/**
 * 单据打印设置（销售出库 / 退货单、采购入库单共用），在「设置 → 系统配置 → 单据打印」维护，全局生效。
 * 原型见 specs/002-inventory/prototypes/m5-print.html。
 *
 * 抬头不在这里存：直接复用报价单的公司信息（app_settings.quote_company_info），不重复维护两份。
 * 读的时候逐项兜底——存的是 JSON，以后加字段、老数据缺字段都不该让打印失败。
 */
import { createValidationError, getSetting, safeParseJson, setSetting, type AppDatabase } from './core'
import {
  DOT_MATRIX_PRESET_MAX,
  dotMatrixKindName,
  normalizeDotMatrixLayout,
  normalizeDotMatrixPresetName,
  normalizeDotMatrixPresets,
  type DotMatrixKind,
  type DotMatrixLayout,
  type DotMatrixPreset,
} from '../../src/domain/dotMatrixLayout'
import { writeLog } from './log'

export type DocPrintPaper = 'A4' | 'A4_LANDSCAPE' | 'A5'

export interface DocPrintSettings {
  paper: DocPrintPaper
  /** 明细不满这么多行时补空行，签名区位置固定——套打预印刷单据纸时不会错位。0 = 不补 */
  minRows: number
  /** 一式几联：每联内容一样，只是联名不同（客户联 / 存根联 / 送货联） */
  copies: 1 | 2 | 3
  showAmountInWords: boolean
  /** 销售出库单页脚的注意事项，一行一条 */
  salesNotes: string
}

export const DEFAULT_DOC_PRINT_SETTINGS: DocPrintSettings = {
  paper: 'A4',
  minRows: 5,
  copies: 2,
  showAmountInWords: true,
  salesNotes: '请当场核对编号、色号与数量，签收后视为验收合格。\n同一编号不同色号存在色差属正常现象，请一次性备足用量。',
}

const KEY = 'doc_print_settings'
const PAPERS: DocPrintPaper[] = ['A4', 'A4_LANDSCAPE', 'A5']
const MAX_MIN_ROWS = 30
const MAX_NOTES_LENGTH = 500

function normalize(source: Record<string, unknown>): DocPrintSettings {
  const paper = PAPERS.includes(source.paper as DocPrintPaper) ? source.paper as DocPrintPaper : DEFAULT_DOC_PRINT_SETTINGS.paper
  const rows = Math.trunc(Number(source.minRows))
  const copies = Math.trunc(Number(source.copies))
  return {
    paper,
    minRows: Number.isFinite(rows) ? Math.min(MAX_MIN_ROWS, Math.max(0, rows)) : DEFAULT_DOC_PRINT_SETTINGS.minRows,
    copies: copies === 1 || copies === 2 || copies === 3 ? copies : DEFAULT_DOC_PRINT_SETTINGS.copies,
    showAmountInWords: typeof source.showAmountInWords === 'boolean' ? source.showAmountInWords : DEFAULT_DOC_PRINT_SETTINGS.showAmountInWords,
    salesNotes: typeof source.salesNotes === 'string'
      ? source.salesNotes.slice(0, MAX_NOTES_LENGTH)
      : DEFAULT_DOC_PRINT_SETTINGS.salesNotes,
  }
}

export function getDocPrintSettings(db: AppDatabase): DocPrintSettings {
  const parsed = safeParseJson(getSetting(db, KEY))
  return normalize(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {})
}

/** 整体保存；传进来缺的字段沿用当前值，不是回到默认值 */
export function setDocPrintSettings(db: AppDatabase, input: unknown): DocPrintSettings {
  const patch = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {}
  const settings = normalize({ ...getDocPrintSettings(db), ...patch })
  setSetting(db, KEY, JSON.stringify(settings))
  writeLog(db, '更新单据打印设置', 'system')
  return settings
}

/* ── 针式打印四联排版（241 × 93 mm），销售出库单 / 退货单各一套 ──
 * 结构和兜底规则在 src/domain/dotMatrixLayout.ts，前后端共用一份；这里只管存取。 */

const DOT_MATRIX_KEYS: Record<DotMatrixKind, string> = {
  sales: 'dotmatrix_layout_sales',
  return: 'dotmatrix_layout_return',
}

export function readDotMatrixKind(value: unknown): DotMatrixKind {
  if (value === 'sales' || value === 'return') return value
  throw createValidationError('单据类型只能是 sales 或 return')
}

export function getDotMatrixLayout(db: AppDatabase, kind: DotMatrixKind): DotMatrixLayout {
  return normalizeDotMatrixLayout(kind, safeParseJson(getSetting(db, DOT_MATRIX_KEYS[kind])))
}

/** 整体保存；按默认排版兜底，存进去的永远是完整、合法的一份 */
export function setDotMatrixLayout(db: AppDatabase, kind: DotMatrixKind, input: unknown): DotMatrixLayout {
  const layout = normalizeDotMatrixLayout(kind, input)
  setSetting(db, DOT_MATRIX_KEYS[kind], JSON.stringify(layout))
  writeLog(db, `更新${dotMatrixKindName(kind)}四联针式排版`, 'system')
  return layout
}

/* ── 格式库：另存的命名排版，套用时只换编辑中的排版，点「保存」才用来打印 ── */

const DOT_MATRIX_PRESET_KEYS: Record<DotMatrixKind, string> = {
  sales: 'dotmatrix_presets_sales',
  return: 'dotmatrix_presets_return',
}

export function listDotMatrixPresets(db: AppDatabase, kind: DotMatrixKind): DotMatrixPreset[] {
  return normalizeDotMatrixPresets(kind, safeParseJson(getSetting(db, DOT_MATRIX_PRESET_KEYS[kind])))
}

function writePresets(db: AppDatabase, kind: DotMatrixKind, list: DotMatrixPreset[]) {
  setSetting(db, DOT_MATRIX_PRESET_KEYS[kind], JSON.stringify(list))
}

/** 另存为：同名覆盖（保留原位置），新名字排最前；返回最新清单 */
export function saveDotMatrixPreset(db: AppDatabase, kind: DotMatrixKind, input: unknown): DotMatrixPreset[] {
  const source = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const name = normalizeDotMatrixPresetName(source.name)
  if (!name) throw createValidationError('请填格式名称')
  const list = listDotMatrixPresets(db, kind)
  const preset: DotMatrixPreset = { name, savedAt: new Date().toISOString(), layout: normalizeDotMatrixLayout(kind, source.layout) }
  const index = list.findIndex(item => item.name === name)
  if (index >= 0) list[index] = preset
  else if (list.length >= DOT_MATRIX_PRESET_MAX) throw createValidationError(`格式最多存 ${DOT_MATRIX_PRESET_MAX} 套，先删掉不用的`)
  else list.unshift(preset)
  writePresets(db, kind, list)
  writeLog(db, `${index >= 0 ? '覆盖' : '另存'}${dotMatrixKindName(kind)}四联排版格式「${name}」`, 'system')
  return list
}

export function deleteDotMatrixPreset(db: AppDatabase, kind: DotMatrixKind, name: unknown): DotMatrixPreset[] {
  const target = normalizeDotMatrixPresetName(name)
  const list = listDotMatrixPresets(db, kind)
  const next = list.filter(item => item.name !== target)
  if (next.length === list.length) throw createValidationError('格式不存在，可能已被删除')
  writePresets(db, kind, next)
  writeLog(db, `删除${dotMatrixKindName(kind)}四联排版格式「${target}」`, 'system')
  return next
}
