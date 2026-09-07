import assert from 'node:assert/strict'
import {
  boxesToPieces,
  describeConversion,
  formatBoxBreakdown,
  formatWeight,
  toBoxBillable,
  toBoxDisplay,
  weightOf,
} from './specConversion'
import type { SpecProfile } from '../types'

function profile(patch: Partial<SpecProfile> = {}): SpecProfile {
  return {
    id: 1,
    sizeText: '600*600',
    specUnit: 'mm',
    piecesPerBox: 4,
    weightPerBox: 28,
    isDefault: true,
    remark: '',
    ...patch,
  }
}

const fourPerBox = profile()
const threePerBox = profile({ piecesPerBox: 3, weightPerBox: 27 })
const noWeight = profile({ piecesPerBox: 3, weightPerBox: 0 })
const noPieces = profile({ piecesPerBox: 0, weightPerBox: 28 })

// ── 备忘录 4.2.1 里那个例子 ──────────────────────────────────────────────
// 100 片 ÷ 3片/箱 显示成 33箱1片，上车费按 34 箱
{
  const breakdown = toBoxDisplay(100, '片', threePerBox)
  assert.deepEqual(breakdown, { boxes: 33, remainder: 1, remainderUnit: '片', exact: false })
  assert.equal(formatBoxBreakdown(breakdown), '33箱1片')
  assert.equal(toBoxBillable(100, '片', threePerBox), 34)
}

// ── 除得尽 ──────────────────────────────────────────────────────────────
{
  const breakdown = toBoxDisplay(100, '片', fourPerBox)
  assert.deepEqual(breakdown, { boxes: 25, remainder: 0, remainderUnit: '片', exact: true })
  assert.equal(formatBoxBreakdown(breakdown), '25箱')
  // 除得尽时计费就是箱数本身，不会多算一箱
  assert.equal(toBoxBillable(100, '片', fourPerBox), 25)
}

// ── 不存在四舍五入：余 1 片和余 2 片都进位到同一个数 ──────────────────────
assert.equal(toBoxBillable(100, '片', threePerBox), 34) // 33箱1片
assert.equal(toBoxBillable(101, '片', threePerBox), 34) // 33箱2片
assert.equal(toBoxBillable(102, '片', threePerBox), 34) // 34箱整
assert.equal(toBoxBillable(103, '片', threePerBox), 35) // 34箱1片
// 不足一箱也按一箱
assert.equal(toBoxBillable(1, '片', threePerBox), 1)
assert.equal(formatBoxBreakdown(toBoxDisplay(1, '片', threePerBox)), '1片')

// ── 显示与计费必须同源：billable = boxes + (除不尽 ? 1 : 0) ──────────────
for (let qty = 0; qty <= 60; qty++) {
  for (const p of [fourPerBox, threePerBox, profile({ piecesPerBox: 7 })]) {
    const breakdown = toBoxDisplay(qty, '片', p)!
    const billable = toBoxBillable(qty, '片', p)!
    assert.equal(billable, breakdown.boxes + (breakdown.exact ? 0 : 1), `qty=${qty} 显示与计费错位`)
    assert.equal(billable, Math.ceil(qty / p.piecesPerBox), `qty=${qty} 不等于向上取整`)
    // 拆出来的箱和零头要能还原成原始数量
    assert.equal(breakdown.boxes * p.piecesPerBox + breakdown.remainder, qty, `qty=${qty} 拆分对不上`)
    // 永远不出现小数箱
    assert.ok(Number.isInteger(breakdown.boxes), `qty=${qty} 出现了小数箱`)
  }
}

// ── 0 值 ────────────────────────────────────────────────────────────────
assert.deepEqual(toBoxDisplay(0, '片', fourPerBox), { boxes: 0, remainder: 0, remainderUnit: '片', exact: true })
assert.equal(toBoxBillable(0, '片', fourPerBox), 0)
// 数量为 0 时给「0箱」而不是空串，免得调用方去猜
assert.equal(formatBoxBreakdown(toBoxDisplay(0, '片', fourPerBox)), '0箱')

// ── 录入单位已经是箱：原样返回，不需要规格资料 ───────────────────────────
assert.deepEqual(toBoxDisplay(10, '箱', null), { boxes: 10, remainder: 0, remainderUnit: '箱', exact: true })
assert.equal(toBoxBillable(10, '箱', null), 10)
assert.equal(formatBoxBreakdown(toBoxDisplay(10, '箱', null)), '10箱')

// ── 缺资料降级：一律 null，绝不抛错 ─────────────────────────────────────
// 没有规格（goods_id = 0 查不到商品，或该尺寸还没录换算）
assert.equal(toBoxDisplay(100, '片', null), null)
assert.equal(toBoxDisplay(100, '片', undefined), null)
assert.equal(toBoxBillable(100, '片', null), null)
assert.equal(weightOf(100, '片', null), null)
assert.equal(boxesToPieces(10, null), null)
// 有规格但片/箱是 0
assert.equal(toBoxDisplay(100, '片', noPieces), null)
assert.equal(toBoxBillable(100, '片', noPieces), null)
assert.equal(boxesToPieces(10, noPieces), null)
// 不可换算的单位：实测数据里还有平方、条、桶、包，这些没有「箱」的概念
for (const unit of ['平方', '条', '个', '桶', '包', '支', '件', '', null, undefined]) {
  assert.equal(toBoxDisplay(100, unit, fourPerBox), null, `单位 ${unit} 不该被换算`)
  assert.equal(toBoxBillable(100, unit, fourPerBox), null, `单位 ${unit} 不该被计费换算`)
  assert.equal(weightOf(100, unit, fourPerBox), null, `单位 ${unit} 不该算重量`)
}
// 脏输入不抛错
assert.equal(toBoxDisplay(-5, '片', fourPerBox), null)
assert.equal(toBoxDisplay(Number.NaN, '片', fourPerBox), null)
assert.equal(toBoxDisplay(Number.POSITIVE_INFINITY, '片', fourPerBox), null)
assert.equal(toBoxDisplay(null, '片', fourPerBox)?.boxes, 0)
assert.equal(formatBoxBreakdown(null), '')
assert.equal(formatWeight(null), '')
assert.equal(formatWeight(Number.NaN), '')

// ── 首尾空格的单位不算脏数据 ────────────────────────────────────────────
assert.equal(toBoxDisplay(100, ' 片 ', threePerBox)?.boxes, 33)

// ── 重量：按实际数量等比例算，不按计费取整的箱数算 ───────────────────────
// 100 片 = 33箱1片，重量是 100/3 × 27 = 900，而不是计费的 34 箱 × 27 = 918
assert.equal(weightOf(100, '片', threePerBox), 900)
assert.equal(weightOf(100, '片', fourPerBox), 700)
assert.equal(weightOf(10, '箱', fourPerBox), 280)
// 重量没录时返回 null，不要拿 0 冒充
assert.equal(weightOf(100, '片', noWeight), null)
assert.equal(formatWeight(weightOf(100, '片', noWeight)), '')
// 展示保留 1 位小数，整数不拖 .0
assert.equal(formatWeight(280), '280kg')
assert.equal(formatWeight(281.25), '281.3kg')
assert.equal(formatWeight(0), '0kg')

// ── 反向换算 ────────────────────────────────────────────────────────────
assert.equal(boxesToPieces(25, fourPerBox), 100)
assert.equal(boxesToPieces(0, fourPerBox), 0)

// ── 浮点噪声：非整数的片/箱不能算出 9 箱 0.3 片这种结果 ───────────────────
{
  const fractional = profile({ piecesPerBox: 0.3, weightPerBox: 0 })
  const breakdown = toBoxDisplay(3, '片', fractional)!
  assert.equal(breakdown.boxes, 10)
  assert.equal(breakdown.remainder, 0)
  assert.equal(breakdown.exact, true)
  assert.equal(toBoxBillable(3, '片', fractional), 10)
}
{
  // 2.5 片/箱：5 片正好 2 箱，6 片是 2箱1片
  const half = profile({ piecesPerBox: 2.5 })
  assert.deepEqual(toBoxDisplay(5, '片', half), { boxes: 2, remainder: 0, remainderUnit: '片', exact: true })
  assert.deepEqual(toBoxDisplay(6, '片', half), { boxes: 2, remainder: 1, remainderUnit: '片', exact: false })
  assert.equal(toBoxBillable(6, '片', half), 3)
}

// ── 大数量不掉精度 ──────────────────────────────────────────────────────
{
  const breakdown = toBoxDisplay(99999, '片', threePerBox)!
  assert.equal(breakdown.boxes, 33333)
  assert.equal(breakdown.remainder, 0)
  assert.equal(toBoxBillable(99999, '片', threePerBox), 33333)
  assert.equal(toBoxBillable(100000, '片', threePerBox), 33334)
}

// ── 组合入口：解析 + 换算 + 成文，阶段 4a 的每个显示点都走这一条 ─────────
{
  const followsDefault = profile({ id: 1, piecesPerBox: 3, weightPerBox: 27, isDefault: true })
  const bound = profile({ id: 2, piecesPerBox: 5, weightPerBox: 30, isDefault: false })
  const profiles = [followsDefault, bound]

  // specId = 0：跟随该尺寸的默认规格
  assert.deepEqual(
    describeConversion(profiles, { spec: '600*600', unit: '片', qty: 100, specId: 0 }),
    { boxText: '33箱1片', weightText: '900kg', exact: false, source: 'default', profile: followsDefault },
  )
  // 显式绑定覆盖默认——同一行数量，换一条箱规就是另一个箱数
  assert.equal(
    describeConversion(profiles, { spec: '600*600', unit: '片', qty: 100, specId: 2 })?.boxText,
    '20箱',
  )
  assert.equal(
    describeConversion(profiles, { spec: '600*600', unit: '片', qty: 100, specId: 2 })?.source,
    'bound',
  )
  // 尺寸没录换算资料 / 单位不可换算 / 行本身是空的：一律 null，调用方直接不显示
  assert.equal(describeConversion(profiles, { spec: '300*600', unit: '片', qty: 100, specId: 0 }), null)
  assert.equal(describeConversion(profiles, { spec: '600*600', unit: '桶', qty: 100, specId: 0 }), null)
  assert.equal(describeConversion([], { spec: '600*600', unit: '片', qty: 100, specId: 0 }), null)
  assert.equal(describeConversion(profiles, null), null)
  // goods_id = 0 的手填行：单据上 spec 文本还在，仍然能按尺寸默认算出来
  assert.equal(
    describeConversion(profiles, { spec: '600*600', unit: '片', qty: 12, specId: undefined })?.boxText,
    '4箱',
  )
  // 重量没录时 weightText 是空串，调用方据此决定要不要显示那一段
  const weightless = [profile({ id: 3, piecesPerBox: 4, weightPerBox: 0, isDefault: true })]
  const described = describeConversion(weightless, { spec: '600*600', unit: '片', qty: 8, specId: 0 })
  assert.equal(described?.boxText, '2箱')
  assert.equal(described?.weightText, '')
}

console.log('规格换算（除不尽、降级、0 值、浮点、组合入口）测试通过')
