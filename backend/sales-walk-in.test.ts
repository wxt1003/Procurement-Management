/**
 * 散客：零散购买、现场结清的客户，不建档，共用系统内置的「散客」客户 + 地址账本。
 *
 * 守住的约束：
 * · 内置档案首次取用时才建，重复取是同一条；不出现在客户 / 地址账本列表里
 * · 不能改、不能加地址、不能往它的账本记欠款（散客现结，要赊账就先建档）
 * · 散客单没选付款方式不能过账；选了可以；普通客户的未付款单不受影响
 * · 单据带 isWalkIn；出库单的地址搜索可以排除散客，退货单仍能搜到
 * · 散客退货同样必须当场退款才能过账；不限制是否买过、不限数量（商品库里的任何一件货都能退），普通客户不放宽
 * · 散客单可以改挂正式客户的地址（转为正式客户）
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  createDebtCustomer,
  createDebtLedger,
  createDebtTransaction,
  createGoods,
  createDebtCustomerWithLedger,
  createSalesOrder,
  createSalesReturn,
  deleteSalesOrder,
  getDebtCustomers,
  getDebtLedgers,
  getDefaultWarehouseId,
  getPaymentMethods,
  getSalesOrder,
  getSalesOrders,
  getWalkInLedger,
  openAppDatabase,
  postSalesOrder,
  postStockMovement,
  prepareLedgerReturn,
  searchSalesLedgers,
  updateDebtCustomer,
  updateSalesOrder,
  updateSalesReturn,
  type AppDatabase,
  type SalesOrder,
} from './db'

fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-sales-walk-in-'))
let db: AppDatabase | null = null

function expectError(fn: () => unknown, pattern: RegExp | string, label: string) {
  assert.throws(fn, error => {
    const message = error instanceof Error ? error.message : String(error)
    return typeof pattern === 'string' ? message.includes(pattern) : pattern.test(message)
  }, label)
}

function localToday() {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

try {
  console.log('--- 散客测试 ---')
  db = openAppDatabase(path.join(tempDir, 'sales-walk-in.db'))
  const database = db
  const today = localToday()
  const warehouseId = getDefaultWarehouseId(database)
  const method = getPaymentMethods(database)[0]
  assert.ok(method, '种子数据里应有付款方式')

  const tile = createGoods(database, { code: '84301', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6 })
  postStockMovement(database, {
    date: today, type: 'PURCHASE_IN', goodsId: tile.id, colorCode: '2605', qty: 1000, costCents: 400, warehouseId,
    sourceType: 'inbound_item', sourceLineId: 1,
  })
  const items = [{ goodsId: tile.id, colorCode: '2605', qty: 10, priceCents: 600 }]

  /* ── 1. 内置档案 ─────────────────────────────────────────── */
  const walkIn = getWalkInLedger(database)
  assert.equal(walkIn.customer, '散客')
  assert.equal(getWalkInLedger(database).id, walkIn.id, '重复取是同一条，不会越建越多')
  assert.equal(getWalkInLedger(database).customerId, walkIn.customerId)

  const normalCustomer = createDebtCustomer(database, { name: '唐老师', type: 'INDIVIDUAL' })
  const normalLedger = createDebtLedger(database, { customerId: normalCustomer.id, address: '城东工地 3 号楼' })
  assert.deepEqual(getDebtCustomers(database, { includeInactive: true }).map(c => c.name), ['唐老师'], '客户列表不含散客')
  assert.deepEqual(getDebtLedgers(database).map(l => l.address), ['城东工地 3 号楼'], '地址账本列表不含散客')

  /* ── 2. 不能改、不能记欠款 ───────────────────────────────── */
  expectError(() => updateDebtCustomer(database, walkIn.customerId, { name: '改名', type: 'INDIVIDUAL' }),
    '系统内置', '散客档案不能改')
  expectError(() => createDebtLedger(database, { customerId: walkIn.customerId, address: '另一个地址' }),
    '系统内置', '散客不能加地址')
  expectError(() => createDebtTransaction(database, {
    ledgerId: walkIn.id, type: 'DEBT', amount: 100, date: today, orderNo: 'XSCKD-TEST-0001',
  }), '不记欠款', '散客的账本不能记欠款')

  /* ── 3. 散客单必须现结才能过账 ───────────────────────────── */
  const unpaid = createSalesOrder(database, { date: today, ledgerId: walkIn.id, items })
  assert.equal(unpaid.isWalkIn, true, '散客单带 isWalkIn')
  assert.equal(unpaid.customerName, '散客')
  expectError(() => postSalesOrder(database, unpaid.id), '当场结清', '散客单没选付款方式不能过账')
  assert.equal(getSalesOrder(database, unpaid.id).status, 'DRAFT', '被拦下的单仍是草稿')

  const paid = createSalesOrder(database, {
    date: today, ledgerId: walkIn.id, items, paymentMethod: method, recipient: '路过的王师傅', recipientPhone: '13900000001',
  })
  const posted = postSalesOrder(database, paid.id).order
  assert.equal(posted.status, 'POSTED')
  assert.equal(posted.recipient, '路过的王师傅', '收货人是每单自己填的，不进档案')
  assert.equal(posted.debtState, 'paid', '现结的散客单：没有欠款流水，状态是已付清')

  /* ── 3b. 台账搜索框：收货人、收货电话、客户电话都能搜 ─────── */
  const searchIds = (search: string) => (getSalesOrders(database, { search, docType: 'ALL' }) as SalesOrder[]).map(order => order.id)
  assert.ok(searchIds('王师傅').includes(paid.id), '按收货人搜')
  assert.ok(searchIds('00000001').includes(paid.id), '按收货电话搜')
  const phoneCustomer = createDebtCustomer(database, { name: '电话客户', type: 'INDIVIDUAL', phone: '13877776666' })
  const phoneLedger = createDebtLedger(database, { customerId: phoneCustomer.id, address: '南湖工地' })
  const phoneOrder = createSalesOrder(database, { date: today, ledgerId: phoneLedger.id, items })
  assert.deepEqual(searchIds('7777'), [phoneOrder.id], '按客户档案电话搜')

  /* ── 3a. 散客的送货地址现场填，记在单据上 ─────────────────── */
  assert.equal(unpaid.address, '', '没填地址的散客单：内置账本的占位地址不当真，按空处理')
  const withAddress = createSalesOrder(database, { date: today, ledgerId: walkIn.id, items, address: '  幸福小区 2 栋 301  ' })
  assert.equal(withAddress.address, '幸福小区 2 栋 301', '散客单的地址取开单时填的')
  assert.equal(updateSalesOrder(database, withAddress.id, { remark: '改备注' }).address, '幸福小区 2 栋 301', '不传地址 = 沿用原来的')
  assert.equal(updateSalesOrder(database, withAddress.id, { address: '幸福小区 5 栋' }).address, '幸福小区 5 栋', '可以改')

  const normalUnpaid = createSalesOrder(database, { date: today, ledgerId: normalLedger.id, items, address: '乱填的地址' })
  assert.equal(normalUnpaid.address, '城东工地 3 号楼', '普通客户的地址只认地址账本，传了也不用')
  assert.equal(normalUnpaid.isWalkIn, false)
  assert.equal(postSalesOrder(database, normalUnpaid.id).order.status, 'POSTED', '普通客户的未付款单照旧能过账')

  /* ── 4. 地址搜索 ─────────────────────────────────────────── */
  assert.ok(searchSalesLedgers(database, {}).some(l => l.id === walkIn.id), '默认搜得到散客地址（退货单要用）')
  assert.ok(!searchSalesLedgers(database, { excludeWalkIn: true }).some(l => l.id === walkIn.id), '出库单的地址下拉排除散客')
  assert.equal(searchSalesLedgers(database, { ledgerId: walkIn.id, excludeWalkIn: true })[0]?.id, walkIn.id,
    '按 id 精确取不受排除影响：草稿挂着的散客地址要能回显')

  /* ── 4a. 散客退货界面不整表载入：按编号查，过滤只影响列表，不影响退货校验 ── */
  assert.equal(prepareLedgerReturn(database, walkIn.id).lines.length, 1, '不带编号 = 整个地址')
  assert.equal(prepareLedgerReturn(database, walkIn.id, '8430').lines[0]?.code, '84301', '编号含这段文字就列出来')
  assert.equal(prepareLedgerReturn(database, walkIn.id, '99999').lines.length, 0, '没卖过的编号查不到')
  assert.equal(prepareLedgerReturn(database, walkIn.id, '%').lines.length, 0, '% 按字面找，不当通配符')

  /* ── 4b. 散客退货：按散客地址开，必须当场退款才能过账 ───────── */
  const walkInReturnLines = [{ goodsId: tile.id, colorCode: '2605', qty: 3, priceCents: 600 }]
  const unrefunded = createSalesReturn(database, { date: today, ledgerId: walkIn.id, lines: walkInReturnLines })
  assert.equal(unrefunded.isWalkIn, true, '退货单也带 isWalkIn')
  // 散客退货的送货地址也是现场填；没填的按空处理，不拿内置账本的占位地址充数
  assert.equal(unrefunded.address, '', '没填地址的散客退货单地址为空')
  const addressed = createSalesReturn(database, { date: today, ledgerId: walkIn.id, lines: walkInReturnLines, address: ' 幸福小区 2 栋 301 ' })
  assert.equal(addressed.address, '幸福小区 2 栋 301', '散客退货单的地址取开单时填的')
  assert.equal(updateSalesReturn(database, addressed.id, { remark: '改备注' }).address, '幸福小区 2 栋 301', '不传地址 = 沿用原来的')
  assert.equal(updateSalesReturn(database, addressed.id, { address: '幸福小区 5 栋' }).address, '幸福小区 5 栋', '散客退货单的地址可以改')
  expectError(() => postSalesOrder(database, unrefunded.id), '当场退款', '散客退货没选退款方式不能过账')
  const refunded = createSalesReturn(database, { date: today, ledgerId: walkIn.id, lines: walkInReturnLines, paymentMethod: method })
  assert.equal(postSalesOrder(database, refunded.id).order.status, 'POSTED', '选了已退款可以过账')
  // 散客退货不限制是否买过、不限数量：超过累计已售的、从没卖给散客的商品都能退
  const overReturn = createSalesReturn(database, {
    date: today, ledgerId: walkIn.id, lines: [{ goodsId: tile.id, colorCode: '2605', qty: 999, priceCents: 600 }], paymentMethod: method,
  })
  assert.equal(postSalesOrder(database, overReturn.id).order.status, 'POSTED', '超过累计已售也能退、也能过账')
  const neverSold = createGoods(database, { code: '77001', brand: '诺贝尔', spec: '800*800', unit: '片', price: 9 })
  const freeReturn = createSalesReturn(database, {
    date: today, ledgerId: walkIn.id, lines: [{ goodsId: neverSold.id, colorCode: '2605', qty: 5, priceCents: 900 }], paymentMethod: method,
  })
  assert.equal(freeReturn.items?.[0]?.code, '77001', '商品库里的任何一件货都能退，行上的编号 / 规格来自商品档案')
  assert.equal(freeReturn.items?.[0]?.priceSource, 'MANUAL', '没有出货记录的行，单价算手填')
  assert.equal(postSalesOrder(database, freeReturn.id).order.status, 'POSTED')
  // 普通客户也能退没买过的（老系统时期卖的货，2026-10-24）：记成无出货记录
  const normalFree = createSalesReturn(database, {
    date: today, ledgerId: normalLedger.id, lines: [{ goodsId: neverSold.id, colorCode: '2605', qty: 1, priceCents: 900 }],
  })
  assert.equal(normalFree.items?.[0]?.untrackedQty, 1, '普通客户没买过的整行记成无出货记录')
  deleteSalesOrder(database, normalFree.id)

  /* ── 5. 散客转正式客户：走一次建档，建完单据能改挂新地址 ─────── */
  const created = createDebtCustomerWithLedger(database, {
    name: '王师傅', phone: '13900000001', address: '南湖路 8 号', recipient: '王师傅', recipientPhone: '13900000001',
  })
  assert.equal(created.ledger?.customerId, created.customer.id)
  const converted = updateSalesOrder(database, unpaid.id, { ledgerId: created.ledger!.id })
  assert.equal(converted.isWalkIn, false, '改挂新地址后不再是散客单')
  assert.equal(converted.customerName, '王师傅')

  console.log('散客测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
