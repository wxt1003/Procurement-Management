import assert from 'node:assert/strict'
import { lineCents, toItemDto, type SalesDraftItem } from './salesDraft'

const base: SalesDraftItem = {
  goodsId: 1, code: '84301', spec: '400*800', colorCode: 'DF', unit: '片',
  qty: 1, price: 0, priceSource: 'MANUAL', priceSourceNote: '', remark: '', availableQty: 10, location: '',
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

console.log('✅ salesDraft tests passed')
