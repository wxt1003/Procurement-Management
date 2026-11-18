import assert from 'node:assert/strict'
import { contextFromQuery, contextToQuery, legacyContextIdentityKey } from './legacyWindow'

const context = { phone: '13883660319', addr: '地址一号楼', cust: '工程客户', label: '收货人',
  customerId: 12, ledgerId: 34, warehouseId: 2, excludeOrderId: 56, isWalkIn: true,
  goodsIds: [7, 8], tab: 'goods' as const, goodsId: 8 }
assert.deepEqual(contextFromQuery(contextToQuery(context)), context, '新窗口首屏必须保留身份、仓库、排除单据和商品条件')
const empty = contextFromQuery({ customerId: 'bad', ledgerId: '', goodsIds: '', isWalkIn: '0' })
assert.equal(empty.customerId, 0)
assert.equal(empty.isWalkIn, false)
assert.deepEqual(empty.goodsIds, [])
assert.equal(legacyContextIdentityKey({}), legacyContextIdentityKey(contextFromQuery({})), '未传 ID / 散客标记与路由中的 0 / false 等价')
assert.equal(legacyContextIdentityKey(context), legacyContextIdentityKey({ ...context, label: '新称呼', goodsIds: [99] }), '称呼和商品变化不应重置查询筛选')
assert.notEqual(legacyContextIdentityKey(context), legacyContextIdentityKey({ ...context, ledgerId: 99 }), '不同地址必须触发查询对象变化')
console.log('legacy window context tests passed')
