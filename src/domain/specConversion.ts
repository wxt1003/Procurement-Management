import { resolveSpecProfile, type SpecProfileSource } from './specProfile'
import type { SpecProfile } from '../types'

/**
 * 规格换算。**全系统唯一一份实现**，前后端要算都走这里的口径。
 *
 * 基准单位固定是「箱」：一条规格说明 1 箱 = N 片 = M kg。
 * 录入端几乎全是「片」（实测 3083 个商品里 3060 个、359 条采购记录里 336 条），
 * 所以除不尽是主路径而不是特例，两套口径必须分清楚：
 *
 * - **显示**用混合单位 `X箱Y片`，永远不出现「33.3 箱」这种用户看不懂的写法；
 * - **计费**向上取整成整箱，不足一箱按一箱。**这里不存在四舍五入**，`33箱2片` 和 `33箱1片` 都按 34 箱。
 *
 * 两者必须由同一次除法推出来（见 `toBoxBillable` 的实现），否则会出现
 * 「显示 33箱1片、计费按 33 箱」的错位。
 *
 * 缺规格资料时所有函数返回 `null`（不可换算），由调用方走降级分支，**一律不抛错**：
 * 规格资料要几周才补得齐，业务不能停；`goods_id = 0`（手填编号查不到商品）也是常规路径。
 *
 * 重量当前只做展示，不参与任何金额计算。
 */

/** 能参与换算的录入单位。其余（平方、条、桶、包…）一律按不可换算处理。 */
export const BOX_UNIT = '箱'
export const PIECE_UNIT = '片'

/** 浮点噪声容差。片数实际上都是整数，这里只是防 `3 / 0.3 = 9.999...` 这类误差。 */
const EPSILON = 1e-9

export interface BoxBreakdown {
  /** 整箱数 */
  boxes: number
  /** 余下的零头，单位是 remainderUnit；0 表示正好整箱 */
  remainder: number
  /** 零头的单位，就是录入单位 */
  remainderUnit: string
  /** 是否正好除尽。除不尽本身是个信号：要么换算录错了，要么厂家允许不足整箱 */
  exact: boolean
}

function round(value: number, digits = 3) {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function normalizeUnit(unit: string | null | undefined) {
  return String(unit ?? '').trim()
}

/** 换算至少要有「1 箱 = 几片」。重量可以留空（只展示），片数不行。 */
function piecesPerBoxOf(profile: SpecProfile | null | undefined) {
  const pieces = Number(profile?.piecesPerBox ?? 0)
  return Number.isFinite(pieces) && pieces > 0 ? pieces : 0
}

function readQty(qty: unknown) {
  const value = Number(qty ?? 0)
  // 负数不是业务上会出现的量，与其猜一个负箱数不如当成不可换算
  return Number.isFinite(value) && value >= 0 ? value : null
}

/**
 * 显示口径：把录入数量拆成「X 箱 + Y 片」。
 *
 * 录入单位本来就是箱时直接原样返回，不需要规格资料。
 * 其余情况缺规格、缺片/箱、单位不可换算，一律返回 null。
 */
export function toBoxDisplay(
  qty: unknown,
  fromUnit: string | null | undefined,
  profile: SpecProfile | null | undefined,
): BoxBreakdown | null {
  const amount = readQty(qty)
  if (amount === null) return null

  const unit = normalizeUnit(fromUnit)
  if (unit === BOX_UNIT) {
    // 已经是箱了，不用换算，也不需要规格资料
    const boxes = round(amount)
    return { boxes, remainder: 0, remainderUnit: BOX_UNIT, exact: true }
  }
  if (unit !== PIECE_UNIT) return null

  const pieces = piecesPerBoxOf(profile)
  if (!pieces) return null

  const boxes = Math.floor(amount / pieces + EPSILON)
  const remainder = Math.max(0, round(amount - boxes * pieces))
  return { boxes, remainder, remainderUnit: unit, exact: remainder === 0 }
}

/**
 * 计费口径：不足一箱按一箱，**向上取整**。
 *
 * 刻意由 `toBoxDisplay` 推出来，保证和显示的数字同源——
 * 显示 `33箱1片` 时计费一定是 34 箱，不会两边各算各的。
 */
export function toBoxBillable(
  qty: unknown,
  fromUnit: string | null | undefined,
  profile: SpecProfile | null | undefined,
): number | null {
  const breakdown = toBoxDisplay(qty, fromUnit, profile)
  if (!breakdown) return null
  if (breakdown.remainderUnit === BOX_UNIT) return Math.ceil(breakdown.boxes - EPSILON)
  return breakdown.boxes + (breakdown.exact ? 0 : 1)
}

/**
 * 这批货的重量（kg）。按实际数量等比例算，**不按计费取整的箱数算**——
 * 取整是计费规则，不是物理事实。缺重量资料返回 null。
 *
 * 当前只用于展示，不参与运费/装车计算（备忘录结论 14）。
 */
export function weightOf(
  qty: unknown,
  fromUnit: string | null | undefined,
  profile: SpecProfile | null | undefined,
): number | null {
  const amount = readQty(qty)
  if (amount === null) return null

  const weightPerBox = Number(profile?.weightPerBox ?? 0)
  if (!Number.isFinite(weightPerBox) || weightPerBox <= 0) return null

  const unit = normalizeUnit(fromUnit)
  if (unit === BOX_UNIT) return round(amount * weightPerBox)
  if (unit !== PIECE_UNIT) return null

  const pieces = piecesPerBoxOf(profile)
  if (!pieces) return null
  return round(amount / pieces * weightPerBox)
}

/** 箱 → 片。缺片/箱资料返回 null。 */
export function boxesToPieces(boxes: unknown, profile: SpecProfile | null | undefined) {
  const amount = readQty(boxes)
  if (amount === null) return null
  const pieces = piecesPerBoxOf(profile)
  if (!pieces) return null
  return round(amount * pieces)
}

/**
 * `33箱1片` / `25箱` / `1片`。
 * **绝不写成 `33.3箱`** ——用户看不懂，也无法核对。
 */
export function formatBoxBreakdown(breakdown: BoxBreakdown | null | undefined) {
  if (!breakdown) return ''
  const parts: string[] = []
  if (breakdown.boxes > 0) parts.push(`${trim(breakdown.boxes)}${BOX_UNIT}`)
  if (breakdown.remainder > 0) parts.push(`${trim(breakdown.remainder)}${breakdown.remainderUnit}`)
  // 数量本来就是 0 时给个 0 箱，不要返回空串让调用方去猜
  if (parts.length === 0) return `0${BOX_UNIT}`
  return parts.join('')
}

/** 重量展示：保留 1 位小数，整数不拖 `.0`。 */
export function formatWeight(kg: number | null | undefined) {
  if (kg == null || !Number.isFinite(kg)) return ''
  return `${trim(round(kg, 1))}kg`
}

function trim(value: number) {
  return String(round(value))
}

// ── 组合入口 ────────────────────────────────────────────────────────────
// 单据行 → 「用哪条规格」→「换算成箱和重量」→「怎么写出来」。
// 阶段 4a 的每个显示点都需要这一整串，放一处免得各写各的。

/** 单据行/商品行里跟换算有关的那几个字段。 */
export interface ConvertibleRow {
  spec?: string | null
  unit?: string | null
  qty?: unknown
  /** 该编号绑定的规格 id（单据行上叫 goodsSpecId，商品行上叫 specId）；0 = 跟随尺寸默认 */
  specId?: number | null
}

export interface ConversionDisplay {
  /** `33箱1片` */
  boxText: string
  /** `900kg`，重量没录时是空串 */
  weightText: string
  /** 是否正好整箱。除不尽要在 UI 上能看出来，它是「换算录错了」的信号 */
  exact: boolean
  /** 规格是跟随尺寸默认来的，还是这个编号显式绑定的 */
  source: SpecProfileSource
  profile: SpecProfile
}

/**
 * 算出一行的换算展示。任何一环缺资料都返回 `null`，调用方直接不显示这一段——
 * 规格资料要几周才补得齐，这期间列表不该挂满「无换算」。
 */
export function describeConversion(
  profiles: SpecProfile[],
  row: ConvertibleRow | null | undefined,
): ConversionDisplay | null {
  if (!row) return null
  const resolved = resolveSpecProfile(profiles, row.spec, row.specId)
  if (!resolved) return null

  const breakdown = toBoxDisplay(row.qty, row.unit, resolved.profile)
  if (!breakdown) return null

  return {
    boxText: formatBoxBreakdown(breakdown),
    weightText: formatWeight(weightOf(row.qty, row.unit, resolved.profile)),
    exact: breakdown.exact,
    source: resolved.source,
    profile: resolved.profile,
  }
}
