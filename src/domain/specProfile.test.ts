import assert from 'node:assert/strict'
import {
  findDefaultProfile,
  formatSpecConversion,
  formatSpecProfileLabel,
  groupProfilesBySize,
  isAmbiguousSize,
  profileHandlesUnit,
  profilesOfSize,
  resolveGoodsSpecProfile,
  resolveSpecProfile,
} from './specProfile'
import type { SpecProfile } from '../types'

function profile(patch: Partial<SpecProfile> & { id: number }): SpecProfile {
  return {
    sizeText: '600*600',
    specUnit: 'mm',
    subUnit: '片',
    baseUnit: '箱',
    subPerBase: 4,
    weightPerBase: 28,
    isDefault: false,
    remark: '',
    ...patch,
  }
}

const fourPiece = profile({ id: 1, isDefault: true })
const fivePiece = profile({ id: 2, subPerBase: 5, weightPerBase: 30 })
const noWeight = profile({ id: 3, sizeText: '800*800', subPerBase: 3, weightPerBase: 0, isDefault: true })
const all = [fourPiece, fivePiece, noWeight]

// 单位对不是写死的片/箱：腰线按支论、按盒装
const stripBox = profile({
  id: 4, sizeText: '200*1200', subUnit: '支', baseUnit: '盒', subPerBase: 7, weightPerBase: 5, isDefault: true,
})

// ── 标签 ────────────────────────────────────────────────────────────────
assert.equal(formatSpecProfileLabel(fourPiece), '600*600 · 4片/箱 · 28kg/箱')
assert.equal(formatSpecConversion(fourPiece), '4片/箱 · 28kg/箱')
// 单位跟着规格走，不是永远的「片/箱」
assert.equal(formatSpecProfileLabel(stripBox), '200*1200 · 7支/盒 · 5kg/盒')
// 重量没录时不写成 0kg/箱
assert.equal(formatSpecProfileLabel(noWeight), '800*800 · 3片/箱')
assert.equal(formatSpecConversion(noWeight), '3片/箱')
// 换算数字给人看，不拖无意义的小数位
assert.equal(formatSpecConversion(profile({ id: 9, subPerBase: 4.0, weightPerBase: 28.5 })), '4片/箱 · 28.5kg/箱')
// 一条换算都没有时标签退回纯尺寸，而不是留下孤零零的分隔符
assert.equal(
  formatSpecProfileLabel(profile({ id: 10, subPerBase: 0, weightPerBase: 0 })),
  '600*600',
)
// 单位缺失（老数据没迁移干净）时不拼出「4/」这种半截标签
assert.equal(formatSpecConversion(profile({ id: 11, subUnit: '', baseUnit: '' })), '')

// ── 单位归属 ────────────────────────────────────────────────────────────
assert.equal(profileHandlesUnit(fourPiece, '片'), true)
// 按包装单位录的行也归这条规格管：换算是恒等的，但重量还得靠它算
assert.equal(profileHandlesUnit(fourPiece, '箱'), true)
assert.equal(profileHandlesUnit(fourPiece, '平方'), false)
assert.equal(profileHandlesUnit(stripBox, '支'), true)
assert.equal(profileHandlesUnit(stripBox, '片'), false)
// 不传单位就不筛（老调用方的行为）
assert.equal(profileHandlesUnit(fourPiece, ''), true)
assert.equal(profileHandlesUnit(fourPiece, null), true)

// ── 按尺寸取 ────────────────────────────────────────────────────────────
assert.deepEqual(profilesOfSize(all, '600*600').map(p => p.id), [1, 2])
assert.equal(findDefaultProfile(all, '600*600')?.id, 1)
// 尺寸文本精确匹配，不做 fuzzy：脏文本解析不到就走降级，不许猜
assert.deepEqual(profilesOfSize(all, '600X600'), [])
assert.equal(findDefaultProfile(all, '600X600'), null)
// 首尾空格不算脏数据
assert.equal(findDefaultProfile(all, '  600*600  ')?.id, 1)
assert.equal(findDefaultProfile(all, ''), null)
assert.equal(findDefaultProfile(all, null), null)

// 同一尺寸下两种录入单位各有自己的规格：实测 300*300 就既有「片」也有「平方」的编号
const mixedSize = [
  profile({ id: 20, sizeText: '300*300', subUnit: '片', baseUnit: '箱', subPerBase: 11, isDefault: true }),
  profile({ id: 21, sizeText: '300*300', subUnit: '条', baseUnit: '包', subPerBase: 6, isDefault: true }),
]
assert.deepEqual(profilesOfSize(mixedSize, '300*300', '片').map(p => p.id), [20])
assert.deepEqual(profilesOfSize(mixedSize, '300*300', '条').map(p => p.id), [21])
// 对不上任何一条：宁可不换算，也不要拿片/箱那条去算「平方」
assert.deepEqual(profilesOfSize(mixedSize, '300*300', '平方'), [])
assert.equal(findDefaultProfile(mixedSize, '300*300', '平方'), null)
assert.equal(findDefaultProfile(mixedSize, '300*300', '条')?.id, 21)

// ── 解析口径 ────────────────────────────────────────────────────────────
// specId = 0 跟随该尺寸的默认
assert.deepEqual(resolveSpecProfile(all, '600*600', 0), { profile: fourPiece, source: 'default' })
assert.deepEqual(resolveSpecProfile(all, '600*600', undefined), { profile: fourPiece, source: 'default' })
// 显式绑定永远覆盖默认
assert.deepEqual(resolveSpecProfile(all, '600*600', 2), { profile: fivePiece, source: 'bound' })
// 绑定的那条被删掉了：退回默认，而不是返回 null
assert.deepEqual(resolveSpecProfile(all, '600*600', 999), { profile: fourPiece, source: 'default' })
// 该尺寸没有任何规格资料：返回 null，调用方走降级
assert.equal(resolveSpecProfile(all, '300*600', 0), null)
assert.equal(resolveSpecProfile([], '600*600', 0), null)
// 绑定的规格属于别的尺寸也照样生效——绑定就是人工说了算
assert.deepEqual(resolveSpecProfile(all, '300*600', 1), { profile: fourPiece, source: 'bound' })

// 带上录入单位解析
assert.equal(resolveSpecProfile(mixedSize, '300*300', 0, '条')?.profile.id, 21)
assert.equal(resolveSpecProfile(mixedSize, '300*300', 0, '平方'), null)
// 绑定的那条跟录入单位对不上（单位后来改过）：退回默认，不用一条管不着的规则
assert.equal(resolveSpecProfile(mixedSize, '300*300', 20, '条')?.profile.id, 21)
assert.equal(resolveSpecProfile(mixedSize, '300*300', 20, '平方'), null)

assert.equal(resolveGoodsSpecProfile(all, null), null)
assert.equal(resolveGoodsSpecProfile(all, { spec: '600*600', specId: 2, unit: '片' })?.profile.id, 2)
assert.equal(resolveGoodsSpecProfile(all, { spec: '600*600', specId: undefined, unit: '片' })?.source, 'default')
assert.equal(resolveGoodsSpecProfile(all, { spec: '600*600', specId: 0, unit: '平方' }), null)

// ── 歧义判定：只有同一单位下 ≥2 条规则的尺寸才需要人工复核 ──────────────
assert.equal(isAmbiguousSize(all, '600*600'), true)
assert.equal(isAmbiguousSize(all, '800*800'), false)
assert.equal(isAmbiguousSize(all, '300*600'), false)
// 两条规则但单位不同：各管各的，跟随默认一定对，不算歧义
assert.equal(isAmbiguousSize(mixedSize, '300*300', '片'), false)
assert.equal(isAmbiguousSize(mixedSize, '300*300'), true)

// ── 分组：尺寸排序，组内默认排最前 ──────────────────────────────────────
const grouped = groupProfilesBySize([fivePiece, noWeight, fourPiece])
assert.deepEqual(grouped.map(g => g.sizeText), ['600*600', '800*800'])
assert.deepEqual(grouped[0].profiles.map(p => p.id), [1, 2])

console.log('规格解析与展示测试通过')
