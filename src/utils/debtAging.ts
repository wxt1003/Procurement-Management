/* ─── 往来账龄分档 ────────────────────────────────────────────────────────
   「客户往来管理 重设计」1B 方案的账龄看板把待收客户按欠款天数分成四档，
   分档同时驱动三处渲染：顶部四张分档卡（既是看板也是筛选器）、客户表格的
   账龄 chip + 进度条、以及右侧抽屉里每个送货地址账本的账龄 chip。

   三处共用同一份定义，避免"卡片说 61 天算逾期、表格 chip 却按 60 天染色"
   这类漂移。颜色不在此处硬编码：分档只产出 `bk-b1`…`bk-b4` 类名，具体色值
   由各组件样式表映射到 --fui-* token（见 fluent-tokens.css）。 */

import { moneyToCents } from './money'

export type AgingBucketKey = 'b1' | 'b2' | 'b3' | 'b4'

export interface AgingBucket {
  key: AgingBucketKey
  /** 卡片主标题，如「31–60 天」 */
  label: string
  /** 分档语义名，如「关注」 */
  name: string
  /** 闭区间下界（天） */
  min: number
  /** 闭区间上界（天），最后一档为 Infinity */
  max: number
}

export const AGING_BUCKETS: readonly AgingBucket[] = [
  { key: 'b1', label: '0–30 天', name: '正常', min: 0, max: 30 },
  { key: 'b2', label: '31–60 天', name: '关注', min: 31, max: 60 },
  { key: 'b3', label: '61–90 天', name: '逾期', min: 61, max: 90 },
  { key: 'b4', label: '90 天以上', name: '严重', min: 91, max: Number.POSITIVE_INFINITY },
]

/** 账龄进度条的归一化上限：超过一年的陈年欠款一律按满格绘制，
    否则单个 1985 天的极端值会把其余所有条形压成看不见的一丝。 */
export const AGING_BAR_CAP_DAYS = 365

/**
 * 从 `YYYY-MM-DD` 算到今天的天数。日期缺失或不可解析时返回 null，
 * 未来日期按 0 天处理（时区/时钟偏差不应渲染成负账龄）。
 */
export function daysSince(date?: string | null): number | null {
  if (!date) return null
  const time = new Date(`${date}T00:00:00`).getTime()
  if (!Number.isFinite(time)) return null
  const diff = Math.floor((Date.now() - time) / 86_400_000)
  return diff >= 0 ? diff : 0
}

/**
 * 判定所属分档。仅对「有待收欠款且账龄可知」的对象分档；
 * 已结清、有结余、以及查不到起算日期的一律返回 null（不参与看板统计）。
 */
export function bucketOf(debt: number, days: number | null): AgingBucket | null {
  if (moneyToCents(debt) <= 0) return null
  if (days === null) return null
  return AGING_BUCKETS.find((b) => days >= b.min && days <= b.max) ?? null
}

export interface AgingChip {
  /** chip 文案，如「106 天 · 严重」 */
  text: string
  /** 样式类名，供组件映射到具体 token 配色 */
  cls: string
}

/** 账龄 chip 的文案与配色类名。无分档时退化为中性的状态描述。 */
export function agingChip(debt: number, days: number | null): AgingChip {
  const bucket = bucketOf(debt, days)
  if (!bucket) {
    const cents = moneyToCents(debt)
    if (cents < 0) return { text: '有结余', cls: 'bk-none' }
    if (cents > 0) return { text: '账龄未知', cls: 'bk-none' }
    return { text: '已结清', cls: 'bk-none' }
  }
  return { text: `${days} 天 · ${bucket.name}`, cls: `bk-${bucket.key}` }
}

/** 进度条宽度百分比，形如 `62.5%`；max 为 0 时返回 `0%` 以免除零。 */
export function barWidth(value: number, max: number): string {
  if (!(max > 0)) return '0%'
  const pct = (Math.max(0, value) / max) * 100
  return `${Math.min(100, pct).toFixed(1)}%`
}
