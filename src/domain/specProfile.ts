import type { Goods, SpecProfile } from '../types'

/**
 * 规格实体的解析与展示。
 *
 * 一条规格 = (尺寸, N 个录入单位 = 1 个包装单位, kg/包装单位)。
 * **单位对由用户自己填，不是写死的「片 / 箱」**：瓷砖是 7 片 = 1 箱，
 * 腰线可能是 7 支 = 1 盒，辅料可能是 10 个 = 1 包。
 *
 * 同一尺寸可以有多条规则（不同箱规、也可能是不同单位），所以**没有唯一可读名**，
 * 任何下拉/列表/选择器都必须显示复合标签，只显示尺寸用户无法区分该选哪条。
 *
 * 这里只做「挑出哪一条规格」和「怎么写出来」，**不做任何换算**。
 * 换算（录入单位 ↔ 包装单位 ↔ 重量）是独立的一套函数，见备忘录 4.2。
 */

/** 该编号的规格是怎么定下来的。UI 要区分显示：跟随默认是灰的，显式绑定是正常色。 */
export type SpecProfileSource = 'bound' | 'default'

export interface ResolvedSpecProfile {
  profile: SpecProfile
  source: SpecProfileSource
}

/** 新建规格时的默认单位对：瓷砖占绝对多数，先填上省得每次都敲。 */
export const DEFAULT_SUB_UNIT = '片'
export const DEFAULT_BASE_UNIT = '箱'

/** 尺寸文本按精确匹配，绝不做 fuzzy：宁可解析不到走降级，也不要匹配错箱规安静地算错钱。 */
function normalizeText(text: string | null | undefined) {
  return String(text ?? '').trim()
}

/**
 * 这条规格管不管得着某个录入单位。
 *
 * 两头都算数：单据按「片」录 → 匹配 subUnit；按「箱」录 → 匹配 baseUnit（这一行本来就是整箱，
 * 换算是恒等的，但重量还得靠这条规格算）。都对不上就不是这条规格的事。
 */
export function profileHandlesUnit(profile: SpecProfile, unit: string | null | undefined) {
  const clean = normalizeText(unit)
  if (!clean) return true
  return clean === normalizeText(profile.subUnit) || clean === normalizeText(profile.baseUnit)
}

/** `600*600 · 7片/箱 · 28kg/箱`。重量没录时省掉那一段，不写成 `0kg/箱`。 */
export function formatSpecProfileLabel(profile: SpecProfile) {
  const parts = [profile.sizeText]
  const conversion = formatSpecConversion(profile)
  if (conversion) parts.push(conversion)
  return parts.join(' · ')
}

/** 只有换算部分：`7支/盒 · 5kg/盒`。用在已经显示过尺寸的地方，避免重复。 */
export function formatSpecConversion(profile: SpecProfile) {
  const subUnit = normalizeText(profile.subUnit)
  const baseUnit = normalizeText(profile.baseUnit)
  const parts: string[] = []
  if (profile.subPerBase > 0 && subUnit && baseUnit) {
    parts.push(`${trimNumber(profile.subPerBase)}${subUnit}/${baseUnit}`)
  }
  if (profile.weightPerBase > 0 && baseUnit) parts.push(`${trimNumber(profile.weightPerBase)}kg/${baseUnit}`)
  return parts.join(' · ')
}

/** 4.0 写成 4，28.50 写成 28.5——换算数字要给人看，不要拖着无意义的小数位。 */
function trimNumber(value: number) {
  if (!Number.isFinite(value)) return '0'
  return String(Math.round(value * 1000) / 1000)
}

/** 某个尺寸下的全部规格；给了 unit 就只留管得着这个单位的那些。 */
export function profilesOfSize(
  profiles: SpecProfile[],
  sizeText: string | null | undefined,
  unit?: string | null,
) {
  const size = normalizeText(sizeText)
  if (!size) return []
  return profiles.filter(item =>
    normalizeText(item.sizeText) === size && profileHandlesUnit(item, unit))
}

export function findDefaultProfile(
  profiles: SpecProfile[],
  sizeText: string | null | undefined,
  unit?: string | null,
) {
  const candidates = profilesOfSize(profiles, sizeText, unit)
  return candidates.find(item => item.isDefault) ?? null
}

/**
 * 解析一个编号用哪条规格。口径见备忘录 5.1：
 * - `specId > 0`：人工显式绑定，**永远覆盖默认**；绑定的那条被删掉时退回默认。
 * - `specId = 0`（或缺省）：跟随「该尺寸 + 该录入单位」的默认规格。
 * - 都找不到：返回 null，调用方走降级分支（不许抛错，也不许猜）。
 *
 * `unit` 传的是商品/单据行的录入单位。**不传就不筛单位**（老调用方的行为），
 * 但只要手里有单位就该传：同一个尺寸下按片卖和按平方卖的编号是两回事，
 * 拿片/箱那条规则去算「平方」会安静地算出一个错箱数。
 */
export function resolveSpecProfile(
  profiles: SpecProfile[],
  spec: string | null | undefined,
  specId?: number | null,
  unit?: string | null,
): ResolvedSpecProfile | null {
  const boundId = Number(specId ?? 0)
  if (boundId > 0) {
    const bound = profiles.find(item => item.id === boundId)
    // 绑的那条跟录入单位对不上，说明单位后来改过：宁可退回默认，也不要用一条对不上的规则
    if (bound && profileHandlesUnit(bound, unit)) return { profile: bound, source: 'bound' }
  }
  const fallback = findDefaultProfile(profiles, spec, unit)
  return fallback ? { profile: fallback, source: 'default' } : null
}

/** 商品档案的便捷入口，省得每个调用方都拆字段。单位直接取商品的 `unit`。 */
export function resolveGoodsSpecProfile(
  profiles: SpecProfile[],
  goods: Pick<Goods, 'spec' | 'specId' | 'unit'> | null | undefined,
) {
  if (!goods) return null
  return resolveSpecProfile(profiles, goods.spec, goods.specId, goods.unit)
}

/**
 * 某个尺寸是否存在歧义——同一录入单位下有 ≥2 条规则。
 * 只有这种情况「跟随默认」的编号才需要人工复核；只有一条时默认继承一定对（备忘录 5.2）。
 */
export function isAmbiguousSize(
  profiles: SpecProfile[],
  sizeText: string | null | undefined,
  unit?: string | null,
) {
  return profilesOfSize(profiles, sizeText, unit).length >= 2
}

/** 按尺寸分组，尺寸按字典序，组内默认那条排最前。规格管理页用。 */
export function groupProfilesBySize(profiles: SpecProfile[]) {
  const groups = new Map<string, SpecProfile[]>()
  for (const profile of profiles) {
    const size = normalizeText(profile.sizeText)
    const bucket = groups.get(size)
    if (bucket) bucket.push(profile)
    else groups.set(size, [profile])
  }
  return Array.from(groups.entries())
    .map(([sizeText, items]) => ({
      sizeText,
      profiles: [...items].sort(compareProfiles),
    }))
    .sort((a, b) => a.sizeText.localeCompare(b.sizeText, 'zh-CN'))
}

/** 组内排序：默认在前，再按单位、倍数、id。列表和展开区共用同一个口径。 */
export function compareProfiles(a: SpecProfile, b: SpecProfile) {
  if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1
  if (a.subUnit !== b.subUnit) return a.subUnit.localeCompare(b.subUnit, 'zh-CN')
  if (a.subPerBase !== b.subPerBase) return a.subPerBase - b.subPerBase
  return a.id - b.id
}
