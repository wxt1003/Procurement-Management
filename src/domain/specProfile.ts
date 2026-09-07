import type { Goods, SpecProfile } from '../types'

/**
 * 规格实体的解析与展示。
 *
 * 规格 = (尺寸, 片/箱, kg/箱) 三元组，同一尺寸可以有多条箱规，所以**没有唯一可读名**，
 * 任何下拉/列表/选择器都必须显示复合标签，只显示尺寸用户无法区分该选哪条。
 *
 * 这里只做「挑出哪一条规格」和「怎么写出来」，**不做任何换算**。
 * 换算（片 ↔ 箱 ↔ 重量）是独立的一套函数，见备忘录 4.2。
 */

/** 该编号的规格是怎么定下来的。UI 要区分显示：跟随默认是灰的，显式绑定是正常色。 */
export type SpecProfileSource = 'bound' | 'default'

export interface ResolvedSpecProfile {
  profile: SpecProfile
  source: SpecProfileSource
}

/** 尺寸文本按精确匹配，绝不做 fuzzy：宁可解析不到走降级，也不要匹配错箱规安静地算错钱。 */
function normalizeSize(text: string | null | undefined) {
  return String(text ?? '').trim()
}

/** `600*600 · 4片/箱 · 28kg/箱`。重量没录时省掉那一段，不写成 `0kg/箱`。 */
export function formatSpecProfileLabel(profile: SpecProfile) {
  const parts = [profile.sizeText]
  const conversion = formatSpecConversion(profile)
  if (conversion) parts.push(conversion)
  return parts.join(' · ')
}

/** 只有换算部分：`4片/箱 · 28kg/箱`。用在已经显示过尺寸的地方，避免重复。 */
export function formatSpecConversion(profile: SpecProfile) {
  const parts: string[] = []
  if (profile.piecesPerBox > 0) parts.push(`${trimNumber(profile.piecesPerBox)}片/箱`)
  if (profile.weightPerBox > 0) parts.push(`${trimNumber(profile.weightPerBox)}kg/箱`)
  return parts.join(' · ')
}

/** 4.0 写成 4，28.50 写成 28.5——换算数字要给人看，不要拖着无意义的小数位。 */
function trimNumber(value: number) {
  if (!Number.isFinite(value)) return '0'
  return String(Math.round(value * 1000) / 1000)
}

/** 某个尺寸下的全部规格，默认那条排在最前。 */
export function profilesOfSize(profiles: SpecProfile[], sizeText: string | null | undefined) {
  const size = normalizeSize(sizeText)
  if (!size) return []
  return profiles.filter(item => normalizeSize(item.sizeText) === size)
}

export function findDefaultProfile(profiles: SpecProfile[], sizeText: string | null | undefined) {
  return profilesOfSize(profiles, sizeText).find(item => item.isDefault) ?? null
}

/**
 * 解析一个编号用哪条规格。口径见备忘录 5.1：
 * - `specId > 0`：人工显式绑定，**永远覆盖默认**；绑定的那条被删掉时退回默认。
 * - `specId = 0`（或缺省）：跟随该尺寸的默认规格。
 * - 都找不到：返回 null，调用方走降级分支（不许抛错，也不许猜）。
 */
export function resolveSpecProfile(
  profiles: SpecProfile[],
  spec: string | null | undefined,
  specId?: number | null,
): ResolvedSpecProfile | null {
  const boundId = Number(specId ?? 0)
  if (boundId > 0) {
    const bound = profiles.find(item => item.id === boundId)
    if (bound) return { profile: bound, source: 'bound' }
  }
  const fallback = findDefaultProfile(profiles, spec)
  return fallback ? { profile: fallback, source: 'default' } : null
}

/** 商品档案的便捷入口，省得每个调用方都拆字段。 */
export function resolveGoodsSpecProfile(
  profiles: SpecProfile[],
  goods: Pick<Goods, 'spec' | 'specId'> | null | undefined,
) {
  if (!goods) return null
  return resolveSpecProfile(profiles, goods.spec, goods.specId)
}

/**
 * 某个尺寸是否存在歧义——有 ≥2 条箱规。
 * 只有这种尺寸下「跟随默认」的编号才需要人工复核；只有一条时默认继承一定对（备忘录 5.2）。
 */
export function isAmbiguousSize(profiles: SpecProfile[], sizeText: string | null | undefined) {
  return profilesOfSize(profiles, sizeText).length >= 2
}

/** 按尺寸分组，尺寸按字典序，组内默认那条排最前。规格管理页用。 */
export function groupProfilesBySize(profiles: SpecProfile[]) {
  const groups = new Map<string, SpecProfile[]>()
  for (const profile of profiles) {
    const size = normalizeSize(profile.sizeText)
    const bucket = groups.get(size)
    if (bucket) bucket.push(profile)
    else groups.set(size, [profile])
  }
  return Array.from(groups.entries())
    .map(([sizeText, items]) => ({
      sizeText,
      profiles: [...items].sort((a, b) => {
        if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1
        if (a.piecesPerBox !== b.piecesPerBox) return a.piecesPerBox - b.piecesPerBox
        return a.id - b.id
      }),
    }))
    .sort((a, b) => a.sizeText.localeCompare(b.sizeText, 'zh-CN'))
}
