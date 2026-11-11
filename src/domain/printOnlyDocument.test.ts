import assert from 'node:assert/strict'
import { emptyManualDocument, emptyManualItem, manualItemFilled, manualLineCents, manualPrintData, manualTotals, validateManualDocument } from './printOnlyDocument'

const form = { ...emptyManualDocument(), company: '手填门店', customer: '手填客户' }
const a = { ...emptyManualItem(), code: 'A', qty: '60', price: '28.50', color: 'DF', pack: '20 箱' }
const b = { ...emptyManualItem(), code: 'B', qty: '84', price: '12' }
const fees = [{ name: '运费', amount: '100' }, { name: '优惠', amount: '-0.10' }]
assert.equal(manualItemFilled(emptyManualItem()), false)
assert.equal(manualLineCents({ ...a, qty: '3', price: '0.10' }), 30)
assert.deepEqual(manualTotals([a, b], fees), { goods: 271800, fee: 9990, total: 281790 })
assert.equal(validateManualDocument(form, [a, b], fees), null)
for (const patch of [{ qty: '0' }, { qty: '-1' }, { qty: 'Infinity' }, { price: '' }, { price: '-1' }, { price: 'bad' }, { code: '' }]) {
  assert.ok(validateManualDocument(form, [{ ...a, ...patch }], []))
}
assert.ok(validateManualDocument(form, [], []))
assert.ok(validateManualDocument(form, [a], [{ name: '', amount: 1 }]))
assert.ok(validateManualDocument({ ...form, company: '' }, [a], []))
const doc = manualPrintData(form, [a, b, emptyManualItem()], fees)
assert.equal(doc.items?.length, 2)
assert.equal(doc.totalCents, 281790)
assert.equal(doc.items?.[0].colorCode, 'DF')
assert.equal(doc.items?.[0].remark, '折合：20 箱')
assert.equal(doc.customerName, '手填客户')
assert.equal(doc.items?.[0].goodsId, 0)
assert.equal('id' in doc, false)
assert.equal('status' in doc, false)
assert.equal('ledgerId' in doc, false)
assert.equal(emptyManualDocument().customer, '')
console.log('printOnlyDocument: amounts, validation and identity-free print data passed')
