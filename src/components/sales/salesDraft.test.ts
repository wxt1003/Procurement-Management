import assert from 'node:assert/strict'
import { conversionRowOf, lineCents, toItemDto, type SalesDraftItem } from './salesDraft'
import { describeConversion } from '../../domain/specConversion'
import type { SpecProfile } from '../../types'

const base: SalesDraftItem = {
  goodsId: 1, code: '84301', spec: '400*800', colorCode: 'DF', unit: '片',
  qty: 1, price: 0, priceSource: 'MANUAL', priceSourceNote: '', remark: '', availableQty: 10, location: '', locationSummary: '',
  specId: 0, goodsSpec: '400*800',
}

// 单价按十进制换算：1.005 元是 101 分，不是 Math.round(1.005 * 100) 得到的 100 分
assert.equal(toItemDto({ ...base, price: 1.005 }).priceCents, 101)
assert.equal(toItemDto({ ...base, price: 0.285 }).priceCents, 29)

// 行金额与后端同口径：round(单价分 × 数量)
assert.equal(lineCents({ qty: 3, price: 1.115 }), 336)
assert.equal(lineCents({ qty: 2.5, price: 4.6 }), 1150)
assert.equal(lineCents({ qty: 0, price: 9.99 }), 0)

// 非法输入按 0 处理，不出现 NaN
assert.equal(lineCents({ qty: 3, price: Number.NaN }), 0)
assert.equal(toItemDto({ ...base, price: Number.NaN }).priceCents, 0)

// 选的库位要提交（过账先从这一处扣）；只用来展示的分布不提交
assert.equal(toItemDto({ ...base, location: 'A区' }).location, 'A区')
assert.equal('locationSummary' in toItemDto({ ...base, locationSummary: 'A区(3)、B区(2)' }), false)


// 折合按档案规格匹配尺寸：明细 spec 是「规格 + 品牌」，直接拿它去匹配永远对不上
{
  const profiles: SpecProfile[] = [{
    id: 1, sizeText: '400*800', specUnit: 'mm', subUnit: '片', baseUnit: '箱',
    subPerBase: 7, weightPerBase: 28, isDefault: true, remark: '',
  }]
  const item = { spec: '400*800 路易多拉', goodsSpec: '400*800', unit: '片', qty: 232, specId: 0 }
  assert.equal(describeConversion(profiles, { spec: item.spec, unit: item.unit, qty: item.qty }), null, '带品牌的 spec 匹配不上')
  assert.equal(describeConversion(profiles, conversionRowOf(item))?.boxText, '33箱1片')
  // 老数据没带 goodsSpec 时退回 spec
  assert.equal(conversionRowOf({ spec: '400*800', unit: '片', qty: 7 }).spec, '400*800')
}

console.log('✅ salesDraft tests passed')
