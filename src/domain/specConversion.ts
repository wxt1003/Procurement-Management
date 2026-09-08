import { resolveSpecProfile, type SpecProfileSource } from './specProfile'
import type { SpecProfile } from '../types'

/**
 * 规格换算。**全系统唯一一份实现**，前后端要算都走这里的口径。
 *
 * 一条规格说明「N 个录入单位 = 1 个包装单位 = M kg」。**单位对不是写死的「片 / 箱」**——
 * 瓷砖是 7 片 = 1 箱，腰线可能是 7 支 = 1 盒，辅料可能是 10 个 = 1 包。
 * 换算前先拿录入单位跟规格上的 `subUnit` / `baseUnit` 对，对不上一律不可换算。
 *
 * 录入端几乎全是零售单位（实测 3083 个商品里 3060 个按「片」录），
 * 所以除不尽是主路径而不是特例，两套口径必须分清楚：
 *
 * - **显示**用混合单位 `X箱Y片`（跟着规格的单位走，也可能是 `14盒2支`），
 *   永远不出现「33.3 箱」这种用户看不懂的写法；
 * - **计费**向上取整成整包装，不足一个按一个。**这里不存在四舍五入**，
 *   `33箱2片` 和 `33箱1片` 都按 34 箱。
 *
 * 两者必须由同一次除法推出来（见 `toBaseBillable` 的实现），否则会出现
 * 「显示 33箱1片、计费按 33 箱」的错位。
 *
 * 缺规格资料时所有函数返回 `null`（不可换算），由调用方走降级分支，**一律不抛错**：
 * 规格资料要几周才补得齐，业务不能停；`goods_id = 0`（手填编号查不到商品）也是常规路径。
 *
 * 重量当前只做展示，不参与任何金额计算。
 */

/** 浮点噪声容差。倍数实际上都是整数，这里只是防 `3 / 0.3 = 9.999...` 这类误差。 */
const EPSILON = 1e-9

export interface BaseBreakdown {
  /** 整包装数（几箱 / 几盒 / 几包） */
  base: number
  /** 包装单位，来自规格 */
  baseUnit: string
  /** 余下的零头，单位是 remainderUnit；0 表示正好整包装 */
  remainder: number
  /** 零头的单位，就是录入单位 */
  remainderUnit: string
  /** 是否正好除尽。除不尽本身是个信号：要么换算录错了，要么厂家允许拆包 */
  exact: boolean
}

function round(value: number, digits = 3) {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function normalizeUnit(unit: string | null | undefined) {
  return String(unit ?? '').trim()
}

/** 换算至少要有「1 个包装 = 几个零售单位」。重量可以留空（只展示），倍数不行。 */
function subPerBaseOf(profile: SpecProfile | null | undefined) {
  const ratio = Number(profile?.subPerBase ?? 0)
  return Number.isFinite(ratio) && ratio > 0 ? ratio : 0
}

function readQty(qty: unknown) {
  const value = Number(qty ?? 0)
  // 负数不是业务上会出现的量，与其猜一个负箱数不如当成不可换算
  return Number.isFinite(value) && value >= 0 ? value : null
}

/**
 * 显示口径：把录入数量拆成「X 箱 + Y 片」（单位跟着规格走）。
 *
 * 录入单位就是包装单位时是恒等换算，但仍然需要规格资料——
 * 没有规格就不知道「箱」在这里指的是不是这条规则里的箱，也算不出重量。
 * 单位对不上、缺倍数，一律返回 null。
 */
export function toBaseDisplay(
  qty: unknown,
  fromUnit: string | null | undefined,
  profile: SpecProfile | null | undefined,
): BaseBreakdown | null {
  const amount = readQty(qty)
  if (amount === null || !profile) return null

  const unit = normalizeUnit(fromUnit)
  const subUnit = normalizeUnit(profile.subUnit)
  const baseUnit = normalizeUnit(profile.baseUnit)
  if (!subUnit || !baseUnit) return null

  if (unit === baseUnit) {
    // 已经按包装单位录的，不用换算
    return { base: round(amount), baseUnit, remainder: 0, remainderUnit: baseUnit, exact: true }
  }
  if (unit !== subUnit) return null

  const ratio = subPerBaseOf(profile)
  if (!ratio) return null

  const base = Math.floor(amount / ratio + EPSILON)
  const remainder = Math.max(0, round(amount - base * ratio))
  return { base, baseUnit, remainder, remainderUnit: unit, exact: remainder === 0 }
}

/**
 * 计费口径：不足一个整包装按一个，**向上取整**。
 *
 * 刻意由 `toBaseDisplay` 推出来，保证和显示的数字同源——
 * 显示 `33箱1片` 时计费一定是 34 箱，不会两边各算各的。
 */
export function toBaseBillable(
  qty: unknown,
  fromUnit: string | null | undefined,
  profile: SpecProfile | null | undefined,
): number | null {
  const breakdown = toBaseDisplay(qty, fromUnit, profile)
  if (!breakdown) return null
  if (breakdown.remainderUnit === breakdown.baseUnit) return Math.ceil(breakdown.base - EPSILON)
  return breakdown.base + (breakdown.exact ? 0 : 1)
}

/**
 * 这批货的重量（kg）。按实际数量等比例算，**不按计费取整的包装数算**——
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
  if (amount === null || !profile) return null

  const weightPerBase = Number(profile.weightPerBase ?? 0)
  if (!Number.isFinite(weightPerBase) || weightPerBase <= 0) return null

  const unit = normalizeUnit(fromUnit)
  const subUnit = normalizeUnit(profile.subUnit)
  const baseUnit = normalizeUnit(profile.baseUnit)
  if (baseUnit && unit === baseUnit) return round(amount * weightPerBase)
  if (!subUnit || unit !== subUnit) return null

  const ratio = subPerBaseOf(profile)
  if (!ratio) return null
  return round(amount / ratio * weightPerBase)
}

/** 包装单位 → 录入单位（箱 → 片 / 盒 → 支）。缺倍数返回 null。 */
export function baseToSub(base: unknown, profile: SpecProfile | null | undefined) {
  const amount = readQty(base)
  if (amount === null) return null
  const ratio = subPerBaseOf(profile)
  if (!ratio) return null
  return round(amount * ratio)
}

/**
 * `33箱1片` / `25箱` / `14盒2支`。
 * **绝不写成 `33.3箱`** ——用户看不懂，也无法核对。
 */
export function formatBaseBreakdown(breakdown: BaseBreakdown | null | undefined) {
  if (!breakdown) return ''
  const parts: string[] = []
  if (breakdown.base > 0) parts.push(`${trim(breakdown.base)}${breakdown.baseUnit}`)
  if (breakdown.remainder > 0) parts.push(`${trim(breakdown.remainder)}${breakdown.remainderUnit}`)
  // 数量本来就是 0 时给个 0 箱，不要返回空串让调用方去猜
  if (parts.length === 0) return `0${breakdown.baseUnit}`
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
// 单据行 → 「用哪条规格」→「换算成包装数和重量」→「怎么写出来」。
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
  /** `33箱1片` / `14盒2支` */
  boxText: string
  /** `900kg`，重量没录时是空串 */
  weightText: string
  /** 包装单位（箱 / 盒 / 包），提示文案要用它，别再写死「箱」 */
  baseUnit: string
  /** 是否正好整包装。除不尽要在 UI 上能看出来，它是「换算录错了」的信号 */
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
  // 单位一起参与解析：同一尺寸下按片卖和按平方卖的编号不该共用一条规则
  const resolved = resolveSpecProfile(profiles, row.spec, row.specId, row.unit)
  if (!resolved) return null

  const breakdown = toBaseDisplay(row.qty, row.unit, resolved.profile)
  if (!breakdown) return null

  return {
    boxText: formatBaseBreakdown(breakdown),
    weightText: formatWeight(weightOf(row.qty, row.unit, resolved.profile)),
    baseUnit: breakdown.baseUnit,
    exact: breakdown.exact,
    source: resolved.source,
    profile: resolved.profile,
  }
}
