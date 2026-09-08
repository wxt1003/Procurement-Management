import assert from 'node:assert/strict'
import {
  baseToSub,
  describeConversion,
  formatBaseBreakdown,
  formatWeight,
  toBaseBillable,
  toBaseDisplay,
  weightOf,
} from './specConversion'
import type { SpecProfile } from '../types'

function profile(patch: Partial<SpecProfile> = {}): SpecProfile {
  return {
    id: 1,
    sizeText: '600*600',
    specUnit: 'mm',
    subUnit: '片',
    baseUnit: '箱',
    subPerBase: 4,
    weightPerBase: 28,
    isDefault: true,
    remark: '',
    ...patch,
  }
}

const fourPerBox = profile()
const threePerBox = profile({ subPerBase: 3, weightPerBase: 27 })
const noWeight = profile({ subPerBase: 3, weightPerBase: 0 })
const noRatio = profile({ subPerBase: 0, weightPerBase: 28 })
// 单位对不是写死的片/箱：腰线 7 支 = 1 盒 = 5kg
const stripBox = profile({ id: 2, sizeText: '200*1200', subUnit: '支', baseUnit: '盒', subPerBase: 7, weightPerBase: 5 })

// ── 备忘录 4.2.1 里那个例子 ──────────────────────────────────────────────
// 100 片 ÷ 3片/箱 显示成 33箱1片，上车费按 34 箱
{
  const breakdown = toBaseDisplay(100, '片', threePerBox)
  assert.deepEqual(breakdown, { base: 33, baseUnit: '箱', remainder: 1, remainderUnit: '片', exact: false })
  assert.equal(formatBaseBreakdown(breakdown), '33箱1片')
  assert.equal(toBaseBillable(100, '片', threePerBox), 34)
}

// ── 同一套口径换个单位对照样成立：100 支 ÷ 7支/盒 = 14盒2支 ───────────────
{
  const breakdown = toBaseDisplay(100, '支', stripBox)
  assert.deepEqual(breakdown, { base: 14, baseUnit: '盒', remainder: 2, remainderUnit: '支', exact: false })
  assert.equal(formatBaseBreakdown(breakdown), '14盒2支')
  assert.equal(toBaseBillable(100, '支', stripBox), 15)
  // 重量也跟着单位对走：100/7 × 5
  assert.equal(formatWeight(weightOf(100, '支', stripBox)), '71.4kg')
  // 「片」不是这条规则的单位，一律不换算——绝不能拿盒规去算片
  assert.equal(toBaseDisplay(100, '片', stripBox), null)
}

// ── 除得尽 ──────────────────────────────────────────────────────────────
{
  const breakdown = toBaseDisplay(100, '片', fourPerBox)
  assert.deepEqual(breakdown, { base: 25, baseUnit: '箱', remainder: 0, remainderUnit: '片', exact: true })
  assert.equal(formatBaseBreakdown(breakdown), '25箱')
  // 除得尽时计费就是包装数本身，不会多算一个
  assert.equal(toBaseBillable(100, '片', fourPerBox), 25)
}

// ── 不存在四舍五入：余 1 片和余 2 片都进位到同一个数 ──────────────────────
assert.equal(toBaseBillable(100, '片', threePerBox), 34) // 33箱1片
assert.equal(toBaseBillable(101, '片', threePerBox), 34) // 33箱2片
assert.equal(toBaseBillable(102, '片', threePerBox), 34) // 34箱整
assert.equal(toBaseBillable(103, '片', threePerBox), 35) // 34箱1片
// 不足一箱也按一箱
assert.equal(toBaseBillable(1, '片', threePerBox), 1)
assert.equal(formatBaseBreakdown(toBaseDisplay(1, '片', threePerBox)), '1片')

// ── 显示与计费必须同源：billable = base + (除不尽 ? 1 : 0) ────────────────
for (let qty = 0; qty <= 60; qty++) {
  for (const p of [fourPerBox, threePerBox, profile({ subPerBase: 7 }), stripBox]) {
    const breakdown = toBaseDisplay(qty, p.subUnit, p)!
    const billable = toBaseBillable(qty, p.subUnit, p)!
    assert.equal(billable, breakdown.base + (breakdown.exact ? 0 : 1), `qty=${qty} 显示与计费错位`)
    assert.equal(billable, Math.ceil(qty / p.subPerBase), `qty=${qty} 不等于向上取整`)
    // 拆出来的包装数和零头要能还原成原始数量
    assert.equal(breakdown.base * p.subPerBase + breakdown.remainder, qty, `qty=${qty} 拆分对不上`)
    // 永远不出现小数包装
    assert.ok(Number.isInteger(breakdown.base), `qty=${qty} 出现了小数箱`)
  }
}

// ── 0 值 ────────────────────────────────────────────────────────────────
assert.deepEqual(
  toBaseDisplay(0, '片', fourPerBox),
  { base: 0, baseUnit: '箱', remainder: 0, remainderUnit: '片', exact: true },
)
assert.equal(toBaseBillable(0, '片', fourPerBox), 0)
// 数量为 0 时给「0箱」而不是空串，免得调用方去猜
assert.equal(formatBaseBreakdown(toBaseDisplay(0, '片', fourPerBox)), '0箱')

// ── 录入单位已经是包装单位：恒等换算 ─────────────────────────────────────
assert.deepEqual(
  toBaseDisplay(10, '箱', fourPerBox),
  { base: 10, baseUnit: '箱', remainder: 0, remainderUnit: '箱', exact: true },
)
assert.equal(toBaseBillable(10, '箱', fourPerBox), 10)
assert.equal(formatBaseBreakdown(toBaseDisplay(10, '箱', fourPerBox)), '10箱')
// 但没有规格资料就不知道这个「箱」是不是那条规则里的箱，也算不出重量 → 不可换算
assert.equal(toBaseDisplay(10, '箱', null), null)

// ── 缺资料降级：一律 null，绝不抛错 ─────────────────────────────────────
// 没有规格（goods_id = 0 查不到商品，或该尺寸还没录换算）
assert.equal(toBaseDisplay(100, '片', null), null)
assert.equal(toBaseDisplay(100, '片', undefined), null)
assert.equal(toBaseBillable(100, '片', null), null)
assert.equal(weightOf(100, '片', null), null)
assert.equal(baseToSub(10, null), null)
// 有规格但倍数是 0
assert.equal(toBaseDisplay(100, '片', noRatio), null)
assert.equal(toBaseBillable(100, '片', noRatio), null)
assert.equal(baseToSub(10, noRatio), null)
// 规格上的单位没填（老数据没迁移干净）：不猜，直接不可换算
assert.equal(toBaseDisplay(100, '片', profile({ subUnit: '', baseUnit: '' })), null)
// 单位对不上这条规则：实测数据里还有平方、条、桶、包，多数没有「箱」的概念
for (const unit of ['平方', '条', '个', '桶', '包', '支', '件', '', null, undefined]) {
  assert.equal(toBaseDisplay(100, unit, fourPerBox), null, `单位 ${unit} 不该被换算`)
  assert.equal(toBaseBillable(100, unit, fourPerBox), null, `单位 ${unit} 不该被计费换算`)
  assert.equal(weightOf(100, unit, fourPerBox), null, `单位 ${unit} 不该算重量`)
}
// 脏输入不抛错
assert.equal(toBaseDisplay(-5, '片', fourPerBox), null)
assert.equal(toBaseDisplay(Number.NaN, '片', fourPerBox), null)
assert.equal(toBaseDisplay(Number.POSITIVE_INFINITY, '片', fourPerBox), null)
assert.equal(toBaseDisplay(null, '片', fourPerBox)?.base, 0)
assert.equal(formatBaseBreakdown(null), '')
assert.equal(formatWeight(null), '')
assert.equal(formatWeight(Number.NaN), '')

// ── 首尾空格的单位不算脏数据 ────────────────────────────────────────────
assert.equal(toBaseDisplay(100, ' 片 ', threePerBox)?.base, 33)

// ── 重量：按实际数量等比例算，不按计费取整的包装数算 ─────────────────────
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
assert.equal(baseToSub(25, fourPerBox), 100)
assert.equal(baseToSub(0, fourPerBox), 0)
assert.equal(baseToSub(3, stripBox), 21)

// ── 浮点噪声：非整数的倍数不能算出 9 箱 0.3 片这种结果 ────────────────────
{
  const fractional = profile({ subPerBase: 0.3, weightPerBase: 0 })
  const breakdown = toBaseDisplay(3, '片', fractional)!
  assert.equal(breakdown.base, 10)
  assert.equal(breakdown.remainder, 0)
  assert.equal(breakdown.exact, true)
  assert.equal(toBaseBillable(3, '片', fractional), 10)
}
{
  // 2.5 片/箱：5 片正好 2 箱，6 片是 2箱1片
  const half = profile({ subPerBase: 2.5 })
  assert.deepEqual(
    toBaseDisplay(5, '片', half),
    { base: 2, baseUnit: '箱', remainder: 0, remainderUnit: '片', exact: true },
  )
  assert.deepEqual(
    toBaseDisplay(6, '片', half),
    { base: 2, baseUnit: '箱', remainder: 1, remainderUnit: '片', exact: false },
  )
  assert.equal(toBaseBillable(6, '片', half), 3)
}

// ── 大数量不掉精度 ──────────────────────────────────────────────────────
{
  const breakdown = toBaseDisplay(99999, '片', threePerBox)!
  assert.equal(breakdown.base, 33333)
  assert.equal(breakdown.remainder, 0)
  assert.equal(toBaseBillable(99999, '片', threePerBox), 33333)
  assert.equal(toBaseBillable(100000, '片', threePerBox), 33334)
}

// ── 组合入口：解析 + 换算 + 成文，阶段 4a 的每个显示点都走这一条 ─────────
{
  const followsDefault = profile({ id: 1, subPerBase: 3, weightPerBase: 27, isDefault: true })
  const bound = profile({ id: 2, subPerBase: 5, weightPerBase: 30, isDefault: false })
  const profiles = [followsDefault, bound]

  // specId = 0：跟随该尺寸的默认规格
  assert.deepEqual(
    describeConversion(profiles, { spec: '600*600', unit: '片', qty: 100, specId: 0 }),
    {
      boxText: '33箱1片',
      weightText: '900kg',
      baseUnit: '箱',
      exact: false,
      source: 'default',
      profile: followsDefault,
    },
  )
  // 显式绑定覆盖默认——同一行数量，换一条规则就是另一个箱数
  assert.equal(
    describeConversion(profiles, { spec: '600*600', unit: '片', qty: 100, specId: 2 })?.boxText,
    '20箱',
  )
  assert.equal(
    describeConversion(profiles, { spec: '600*600', unit: '片', qty: 100, specId: 2 })?.source,
    'bound',
  )
  // 尺寸没录换算资料 / 单位对不上 / 行本身是空的：一律 null，调用方直接不显示
  assert.equal(describeConversion(profiles, { spec: '300*600', unit: '片', qty: 100, specId: 0 }), null)
  assert.equal(describeConversion(profiles, { spec: '600*600', unit: '桶', qty: 100, specId: 0 }), null)
  assert.equal(describeConversion([], { spec: '600*600', unit: '片', qty: 100, specId: 0 }), null)
  assert.equal(describeConversion(profiles, null), null)
  // goods_id = 0 的手填行：单据上 spec 文本还在，仍然能按尺寸默认算出来
  assert.equal(
    describeConversion(profiles, { spec: '600*600', unit: '片', qty: 12, specId: undefined })?.boxText,
    '4箱',
  )

  // 同一尺寸下两种录入单位各有自己的规则：按哪个单位录就用哪条，不会串
  const mixed = [
    profile({ id: 5, sizeText: '300*300', subUnit: '片', baseUnit: '箱', subPerBase: 11, weightPerBase: 22, isDefault: true }),
    profile({ id: 6, sizeText: '300*300', subUnit: '条', baseUnit: '包', subPerBase: 6, weightPerBase: 3, isDefault: true }),
  ]
  assert.equal(describeConversion(mixed, { spec: '300*300', unit: '片', qty: 22, specId: 0 })?.boxText, '2箱')
  assert.equal(describeConversion(mixed, { spec: '300*300', unit: '条', qty: 13, specId: 0 })?.boxText, '2包1条')
  assert.equal(describeConversion(mixed, { spec: '300*300', unit: '条', qty: 13, specId: 0 })?.baseUnit, '包')
  // 「平方」两条都管不着 → 不显示，而不是拿片/箱那条算出一个错箱数
  assert.equal(describeConversion(mixed, { spec: '300*300', unit: '平方', qty: 13, specId: 0 }), null)

  // 重量没录时 weightText 是空串，调用方据此决定要不要显示那一段
  const weightless = [profile({ id: 3, subPerBase: 4, weightPerBase: 0, isDefault: true })]
  const described = describeConversion(weightless, { spec: '600*600', unit: '片', qty: 8, specId: 0 })
  assert.equal(described?.boxText, '2箱')
  assert.equal(described?.weightText, '')
}

console.log('规格换算（任意单位对、除不尽、降级、0 值、浮点、组合入口）测试通过')
