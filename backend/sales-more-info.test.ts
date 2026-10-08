/**
 * 销售单 / 退货单的「更多信息」：业务员、业务备注、送货方式、司机、车牌、预计送达、卸货要求。
 *
 * 守住的约束：
 * · 建单、改草稿随单据一起存；没传的字段不改
 * · 业务员取考勤人员，单据记下名字快照：人员改名或删除后老单据照样显示当时的名字，也能照常保存别的字段
 * · 选已删除的人员、不认识的送货方式 / 装卸要求、格式不对的日期都拒绝
 * · 过账后还能单独改（不动库存和金额），作废的单不能改
 * · 退货单同样能存；红冲单照抄原单
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  createAttendanceEmployee,
  createDebtCustomer,
  createDebtLedger,
  createGoods,
  createSalesOrder,
  createSalesReturn,
  deleteAttendanceEmployee,
  getDefaultWarehouseId,
  getSalesOrder,
  openAppDatabase,
  postSalesOrder,
  postStockMovement,
  reverseSalesOrder,
  updateAttendanceEmployee,
  updateSalesOrder,
  updateSalesOrderMoreInfo,
  updateSalesReturn,
  voidSalesOrder,
  type AppDatabase,
} from './db'

fs.mkdirSync(path.join(process.cwd(), '.tmp'), { recursive: true })
const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-sales-more-info-'))
let db: AppDatabase | null = null

function localToday() {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

try {
  console.log('--- 销售单更多信息测试 ---')
  db = openAppDatabase(path.join(tempDir, 'sales-more-info.db'))
  const database = db
  const today = localToday()
  const warehouseId = getDefaultWarehouseId(database)

  const tile = createGoods(database, { code: '84301', brand: '路易多拉', spec: '400*800', unit: '片', price: 4.6 })
  postStockMovement(database, {
    date: today, type: 'PURCHASE_IN', goodsId: tile.id, colorCode: '2605', qty: 1000, costCents: 400, warehouseId,
    sourceType: 'inbound_item', sourceLineId: 1,
  })
  const customer = createDebtCustomer(database, { name: '唐老师', type: 'INDIVIDUAL' })
  const ledger = createDebtLedger(database, { customerId: customer.id, address: '城东工地 3 号楼' })
  const zhang = createAttendanceEmployee(database, { name: '张三' })
  const li = createAttendanceEmployee(database, { name: '李四' })
  const items = [{ goodsId: tile.id, colorCode: '2605', qty: 10, priceCents: 600 }]

  /* ── 1. 建单、改草稿 ─────────────────────────────────────── */
  const draft = createSalesOrder(database, {
    date: today, ledgerId: ledger.id, warehouseId, items,
    salespersonId: zhang.id, deliveryMethod: 'OWN_VEHICLE', driver: ' 老周 ', vehicleNo: '渝A12345',
    deliveryDate: today, unloading: 'ELEVATOR',
  })
  assert.equal(draft.salespersonId, zhang.id)
  assert.equal(draft.salespersonName, '张三')
  assert.equal(draft.deliveryMethod, 'OWN_VEHICLE')
  assert.equal(draft.driver, '老周', '前后空格去掉')
  assert.equal(draft.vehicleNo, '渝A12345')
  assert.equal(draft.deliveryDate, today)
  assert.equal(draft.unloading, 'ELEVATOR')

  const edited = updateSalesOrder(database, draft.id, { remark: '只改备注' })
  assert.equal(edited.salespersonName, '张三', '没传的字段不改')
  assert.equal(edited.driver, '老周')
  const cleared = updateSalesOrder(database, draft.id, { salespersonId: 0, driver: '' })
  assert.equal(cleared.salespersonId, 0)
  assert.equal(cleared.salespersonName, '', '清空业务员连名字一起清')
  assert.equal(cleared.driver, '')
  assert.equal(cleared.vehicleNo, '渝A12345', '没传的字段不改')

  /* ── 2. 校验 ─────────────────────────────────────────────── */
  assert.throws(() => updateSalesOrder(database, draft.id, { deliveryMethod: 'TRUCK' }), /送货方式不正确/)
  assert.throws(() => updateSalesOrder(database, draft.id, { unloading: '扛上去' }), /卸货要求不正确/)
  assert.throws(() => updateSalesOrder(database, draft.id, { bizRemark: '字'.repeat(201) }), /备注最多 200 个字/)
  const remarked = updateSalesOrder(database, draft.id, { bizRemark: ' 先打电话再送 ', remark: '打印备注' })
  assert.equal(remarked.bizRemark, '先打电话再送', '业务备注和单头备注分开存')
  assert.equal(remarked.remark, '打印备注')
  assert.throws(() => updateSalesOrder(database, draft.id, { deliveryDate: '10月9日' }), /日期格式不正确/)
  assert.throws(() => updateSalesOrder(database, draft.id, { vehicleNo: 'x'.repeat(31) }), /最多 30 个字/)
  assert.throws(() => updateSalesOrder(database, draft.id, { salespersonId: 99999 }), /不存在或已从考勤人员里删除/)

  /* ── 3. 人员改名、删除：单据留着当时的名字 ──────────────────── */
  updateSalesOrder(database, draft.id, { salespersonId: li.id })
  updateAttendanceEmployee(database, li.id, { name: '李四（已离职）' })
  assert.equal(getSalesOrder(database, draft.id).salespersonName, '李四', '改名不影响已开的单')
  deleteAttendanceEmployee(database, li.id)
  assert.equal(updateSalesOrder(database, draft.id, { driver: '老王' }).driver, '老王', '业务员已删除，别的字段照常能存')
  assert.equal(getSalesOrder(database, draft.id).salespersonName, '李四')
  assert.throws(() => createSalesOrder(database, {
    date: today, ledgerId: ledger.id, warehouseId, items, salespersonId: li.id,
  }), /不存在或已从考勤人员里删除/, '新单不能选已删除的人员')

  /* ── 4. 过账后单独改；作废的单不能改 ───────────────────────── */
  const posted = postSalesOrder(database, draft.id).order
  assert.equal(posted.status, 'POSTED')
  assert.throws(() => updateSalesOrder(database, draft.id, { driver: '老刘' }), /已过账/, '过账后整单不能改')
  const patched = updateSalesOrderMoreInfo(database, draft.id, { driver: '老刘', vehicleNo: '渝B88888', unloading: 'STAIRS' })
  assert.equal(patched.driver, '老刘')
  assert.equal(patched.vehicleNo, '渝B88888')
  assert.equal(patched.unloading, 'STAIRS')
  assert.equal(patched.totalCents, posted.totalCents, '金额不变')
  assert.equal(patched.salespersonName, '李四', '没传的字段不改（人员已删除，名字快照还在）')

  const toVoid = createSalesOrder(database, { date: today, ledgerId: ledger.id, warehouseId, items })
  voidSalesOrder(database, toVoid.id)
  assert.throws(() => updateSalesOrderMoreInfo(database, toVoid.id, { driver: '老刘' }), /已作废/)

  /* ── 5. 退货单、红冲单 ────────────────────────────────────── */
  const ret = createSalesReturn(database, {
    date: today, ledgerId: ledger.id, warehouseId,
    lines: [{ goodsId: tile.id, colorCode: '2605', qty: 2, priceCents: 600 }],
    salespersonId: zhang.id, deliveryMethod: 'CUSTOMER',
  })
  assert.equal(ret.salespersonName, '张三')
  assert.equal(ret.deliveryMethod, 'CUSTOMER')
  const retEdited = updateSalesReturn(database, ret.id, { deliveryDate: today })
  assert.equal(retEdited.deliveryDate, today)
  assert.equal(retEdited.deliveryMethod, 'CUSTOMER', '没传的字段不改')

  const { reversal } = reverseSalesOrder(database, draft.id, { reason: '开错单' })
  assert.equal(reversal.salespersonName, '李四', '红冲单照抄原单的业务员')
  assert.equal(reversal.driver, '老刘')
  assert.equal(reversal.unloading, 'STAIRS')
  assert.equal(reversal.bizRemark, '先打电话再送')

  console.log('销售单更多信息测试通过')
} finally {
  db?.close()
  fs.rmSync(tempDir, { recursive: true, force: true })
}
