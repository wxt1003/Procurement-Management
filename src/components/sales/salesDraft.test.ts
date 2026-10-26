import assert from 'node:assert/strict'
import { batchShortages, conversionRowOf, lineCents, locationShortLines, toItemDto, untrackedReturnQty, type SalesDraftItem } from './salesDraft'
import { describeConversion } from '../../domain/specConversion'
import type { SpecProfile } from '../../types'

const base: SalesDraftItem = {
  goodsId: 1, code: '84301', spec: '400*800', colorCode: 'DF', unit: '片',
  qty: 1, price: 0, priceSource: 'MANUAL', priceSourceNote: '', remark: '', availableQty: 10, batchQty: 10, location: '', locationSummary: '',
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

// 超量看整批结存：选的那一处不够只是提醒（过账从别处补），同色号各库位合计超过结存才算缺货
{
  const a = { ...base, location: 'A区', qty: 8, availableQty: 5, batchQty: 20 }
  assert.deepEqual(batchShortages([a]), [], 'A区 只有 5，但整批有 20：不算缺货')
  assert.deepEqual(locationShortLines([a]), [a], '只提醒 A区 不够')
  const b = { ...base, location: 'B区', qty: 15, availableQty: 15, batchQty: 20 }
  const short = batchShortages([a, b])
  assert.deepEqual(short.map(group => [group.qty, group.batchQty]), [[23, 20]], '两行合计 23 超过结存 20')
  assert.deepEqual(locationShortLines([a, b]), [], '整批都不够的已经报了缺货，不再重复提醒库位')
  assert.deepEqual(locationShortLines([{ ...base, qty: 15, availableQty: 10, batchQty: 10 }]), [], '没选库位的行不提醒库位')
  // 同一处开了两行（2026-10-25）：每行都够，合计不够也要提醒，一处一条
  const c1 = { ...base, location: 'A区', qty: 3, availableQty: 5, batchQty: 20 }
  const c2 = { ...c1, qty: 4 }
  assert.deepEqual(locationShortLines([c1, c2]).map(group => [group.location, group.qty]), [['A区', 7]], '两行合计 7 超过 A区 的 5')
}


// 退货的无出货记录数量：同色号各库位行按先后分可退量，分不到的是无出货记录（口径同后端 resolveReturnLines）
{
  const result = untrackedReturnQty([
    { key: 'A|K1|C区', colorKey: 'A|K1', qty: 6, returnableQty: 10 },
    { key: 'A|K1|D区', colorKey: 'A|K1', qty: 7, returnableQty: 10 },
    { key: 'B|DF|', colorKey: 'B|DF', qty: 4, returnableQty: 0 },
    { key: 'C|DF|', colorKey: 'C|DF', qty: 0, returnableQty: 5 },
  ])
  assert.equal(result.get('A|K1|C区'), 0, '第一行全部对得上出货记录')
  assert.equal(result.get('A|K1|D区'), 3, '可退 10 被第一行用掉 6，第二行只分到 4，多出 3')
  assert.equal(result.get('B|DF|'), 4, '这个地址没卖过的整行都是无出货记录')
  assert.equal(result.get('C|DF|'), 0, '没填数量不算')
  assert.equal(untrackedReturnQty([{ key: 'x', colorKey: 'x', qty: 2, returnableQty: -1 }]).get('x'), 2, '可退量为负（超退的老数据）按 0 算')
}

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
