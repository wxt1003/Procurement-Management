import assert from 'node:assert/strict'
import {
  findDefaultProfile,
  formatSpecConversion,
  formatSpecProfileLabel,
  groupProfilesBySize,
  isAmbiguousSize,
  profilesOfSize,
  resolveGoodsSpecProfile,
  resolveSpecProfile,
} from './specProfile'
import type { SpecProfile } from '../types'

function profile(patch: Partial<SpecProfile> & { id: number }): SpecProfile {
  return {
    sizeText: '600*600',
    specUnit: 'mm',
    piecesPerBox: 4,
    weightPerBox: 28,
    isDefault: false,
    remark: '',
    ...patch,
  }
}

const fourPiece = profile({ id: 1, isDefault: true })
const fivePiece = profile({ id: 2, piecesPerBox: 5, weightPerBox: 30 })
const noWeight = profile({ id: 3, sizeText: '800*800', piecesPerBox: 3, weightPerBox: 0, isDefault: true })
const all = [fourPiece, fivePiece, noWeight]

// ── 标签 ────────────────────────────────────────────────────────────────
assert.equal(formatSpecProfileLabel(fourPiece), '600*600 · 4片/箱 · 28kg/箱')
assert.equal(formatSpecConversion(fourPiece), '4片/箱 · 28kg/箱')
// 重量没录时不写成 0kg/箱
assert.equal(formatSpecProfileLabel(noWeight), '800*800 · 3片/箱')
assert.equal(formatSpecConversion(noWeight), '3片/箱')
// 换算数字给人看，不拖无意义的小数位
assert.equal(formatSpecConversion(profile({ id: 9, piecesPerBox: 4.0, weightPerBox: 28.5 })), '4片/箱 · 28.5kg/箱')
// 一条换算都没有时标签退回纯尺寸，而不是留下孤零零的分隔符
assert.equal(
  formatSpecProfileLabel(profile({ id: 10, piecesPerBox: 0, weightPerBox: 0 })),
  '600*600',
)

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

assert.equal(resolveGoodsSpecProfile(all, null), null)
assert.equal(resolveGoodsSpecProfile(all, { spec: '600*600', specId: 2 })?.profile.id, 2)
assert.equal(resolveGoodsSpecProfile(all, { spec: '600*600', specId: undefined })?.source, 'default')

// ── 歧义判定：只有 ≥2 条箱规的尺寸才需要人工复核 ────────────────────────
assert.equal(isAmbiguousSize(all, '600*600'), true)
assert.equal(isAmbiguousSize(all, '800*800'), false)
assert.equal(isAmbiguousSize(all, '300*600'), false)

// ── 分组：尺寸排序，组内默认排最前 ──────────────────────────────────────
const grouped = groupProfilesBySize([fivePiece, noWeight, fourPiece])
assert.deepEqual(grouped.map(g => g.sizeText), ['600*600', '800*800'])
assert.deepEqual(grouped[0].profiles.map(p => p.id), [1, 2])

console.log('规格解析与展示测试通过')
