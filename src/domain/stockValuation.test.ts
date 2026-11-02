import assert from 'node:assert/strict'
import type { StockBalance } from '../types'
import { splitStockByLocation, summarizeStockValues } from './stockValuation'

const base: StockBalance = {
  goodsId: 1, code: 'TEST', supplierName: '', brand: '', spec: '', specUnit: '', unit: '片', specId: 0,
  colorCode: 'A1', warehouseId: 1, warehouseName: '默认仓', qty: 2, updatedAt: '', location: '',
  locations: [{ location: 'A区', qty: 1 }, { location: 'B区', qty: 1 }], lastCostCents: 101,
  valueCents: 201, locationValues: [{ location: 'A区', valueCents: 100 }, { location: 'B区', valueCents: 101 }],
  idleDays: null, disabled: false, isNew: false,
}
const split = splitStockByLocation([base])
assert.deepEqual(split.map(row => row.valueCents), [100, 101], '拆库位必须使用已分配的金额，不复制批次总额')
assert.deepEqual(split.map(row => row.qty), [1, 1])
assert.equal(summarizeStockValues(split).valueCents, 201)
const missing = splitStockByLocation([{ ...base, colorCode: 'M1', valueCents: null, locationValues: [{ location: 'A区', valueCents: null }, { location: 'B区', valueCents: null }] }])
assert.deepEqual(summarizeStockValues(missing), { valueCents: null, costMissingRows: 1, costedRows: 0, negativeRows: 0 }, '同一缺成本批次分放两处只提示一次')
const negative = { ...base, colorCode: 'NEG', qty: -0.5, valueCents: -51, locations: [] }
assert.deepEqual(summarizeStockValues([...split, ...missing, negative]), { valueCents: 150, costMissingRows: 1, costedRows: 2, negativeRows: 1 })
assert.equal(summarizeStockValues([{ ...base, qty: 0, valueCents: 0 }]).valueCents, 0)
assert.equal(summarizeStockValues([]).valueCents, 0)
assert.equal(splitStockByLocation([negative])[0].valueCents, -51)
console.log('库存金额展示与编号汇总测试通过')
