import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { openAppDatabase, getAccountEntriesSnapshot, getDatabaseGeneration, patchAccountEntry, saveAccountEntriesForDate, saveAccountPurchasePayments, getLogisticsPayments, deleteAccountEntry, updatePurchase, getPurchase, getPurchases } from './db'
import { nowLocal } from './db/core'
import { migrateAccountExpenses } from './db/money/expenseSchema'
import { requestContextStore } from './requestContext'
import { setupInitialAdmin, createUser, getPurchasePaymentCandidates } from './db'

const dir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'account-expenses-'))
const db = openAppDatabase(path.join(dir, 'test.db'))
const date = nowLocal().slice(0, 10), generation = getDatabaseGeneration(db)
const nextDate = (() => {
  const [y, m, d] = date.split('-').map(Number)
  const dt = new Date(y, m - 1, d + 1)
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
})()
let command = 0
const id = () => `expense-test-${++command}`
function ordinary(syncKey: string, extra: Record<string, unknown> = {}) {
  return {syncKey, date, entryType:'费用', expenseSubtype:'DAILY', subject:'开支', paymentMethod:'现金', amount:-10, remark:'', ...extra}
}
function source(qty: number, supplierName = '供货商', warehouseId = 1, payStatus = 0, code = 'ABC') {
  return Number(db.prepare("INSERT INTO purchase_records(date, code, spec, supplier_name, qty, subtotal, warehouse_id, pay_status) VALUES (?, ?, '600×600', ?, ?, ?, ?, ?)").run(date, code, supplierName, qty, qty * 10, warehouseId, payStatus).lastInsertRowid)
}
function purchase(syncKey: string, purchaseRecordId: number, amount: number) {
  return ordinary(syncKey, {expenseSubtype:'PURCHASE', purchaseRecordId, version:0, amount, purchasePayment:{expectedPaymentVersion:1,warehouseId:1}})
}
function mergedPurchase(syncKey: string, items: Array<{ purchaseRecordId: number, amount: number, diffReason?: string, diffNote?: string, expectedPaymentVersion?: number, warehouseId?: number }>, extra: Record<string, unknown> = {}) {
  const amount = items.reduce((sum, item) => sum + item.amount, 0)
  return ordinary(syncKey, {
    expenseSubtype: 'PURCHASE',
    version: 0,
    amount,
    purchaseItems: items.map(item => ({ expectedPaymentVersion: 1, warehouseId: 1, ...item })),
    ...extra,
  })
}
try {
  const otherWarehouse = Number(db.prepare('INSERT INTO warehouses(name, created_at) VALUES (?, ?)').run('其他仓库', date).lastInsertRowid)
  source(1);source(2, ' 供货商 ');source(-1, '退款供货商');source(1, '供货商%_')
  source(1, '已结清供货商', 1, 1);source(-1, '已退款供货商', 1, 1);source(1, '其他仓库供货商', otherWarehouse)
  const orderId = Number(db.prepare('INSERT INTO purchase_orders(order_no, date, created_at, updated_at) VALUES (?, ?, ?, ?)').run('candidate-test-order', date, date, date).lastInsertRowid)
  const orderLine = source(1, '采购单供货商')
  db.prepare('UPDATE purchase_records SET order_id = ? WHERE id = ?').run(orderId, orderLine)
  const candidates = getPurchasePaymentCandidates(db, {warehouseId:1, page:1, pageSize:1})
  assert.equal(candidates.rows.length, 1)
  assert.equal(candidates.total, 4)
  assert.deepEqual(new Set(candidates.suppliers), new Set(['供货商', '退款供货商', '供货商%_']), '供应商跨分页去重，排除已结清、其他仓库及采购单明细')
  assert.equal(candidates.supplierSummaries.find(s => s.name === '供货商')?.payCount, 2, '供应商汇总返回准确的未付款笔数与金额')
  const supplierFilter = getPurchasePaymentCandidates(db, {warehouseId:1, supplierName:'供货商', pageSize:1})
  assert.equal(supplierFilter.total, 2, '没有供应商档案 ID 的历史调货也能按名称筛选')
  assert.deepEqual(supplierFilter.suppliers, candidates.suppliers, '筛选供应商不会让其他待结算供应商从下拉框消失')
  assert.equal(getPurchasePaymentCandidates(db, {warehouseId:1, supplierName:'供货商%_'}).total, 1, '名称使用精确匹配')
  const a=source(10,'供货商',1,0,'A101'), b=source(-2,'供货商',1,0,'B102'), g=source(4,'供货商',1,0,'G103')
  const batch=[purchase('pay-a',a,-100),purchase('pay-b',b,20)], batchId=id()
  const saved=saveAccountPurchasePayments(db,date,batch,batchId,generation)
  assert.equal(saved.rows.length,2)
  assert.equal(saved.rows[0].subject, '供货商 · A101', '科目按原型格式展示且不展示内部调货 ID')
  assert.equal((db.prepare('SELECT pay_status FROM purchase_records WHERE id=?').get(a) as any).pay_status,1)
  assert.equal((db.prepare('SELECT pay_amount FROM purchase_records WHERE id=?').get(b) as any).pay_amount,-20)
  assert.equal(saveAccountPurchasePayments(db,date,batch,batchId,generation).idempotentReplay,true)
  assert.equal(getAccountEntriesSnapshot(db,date).rows.length,2)
  const c=source(3), d=source(4)
  db.prepare('UPDATE purchase_records SET price = 9 WHERE id=?').run(d)
  assert.throws(()=>saveAccountPurchasePayments(db,date,[purchase('pay-c',c,-30),purchase('pay-d',d,-40)],id(),generation),/已变化/)
  assert.equal((db.prepare('SELECT pay_status FROM purchase_records WHERE id=?').get(c) as any).pay_status,0)
  assert.equal(db.prepare("SELECT id FROM account_entries WHERE sync_key='pay-c'").get(),undefined)
  const e=source(5)
  assert.throws(()=>saveAccountPurchasePayments(db,date,[purchase('pay-e',e,-50)],id(),generation,{afterReconcile:()=>{throw Error('transaction rollback')}}),/rollback/)
  assert.equal((db.prepare('SELECT pay_status FROM purchase_records WHERE id=?').get(e) as any).pay_status,0)
  const payA=getAccountEntriesSnapshot(db,date).rows.find(row=>row.syncKey==='pay-a')!
  const payB=getAccountEntriesSnapshot(db,date).rows.find(row=>row.syncKey==='pay-b')!
  assert.equal(getPurchase(db, a).payLinkedAccountDate, date, '单条查询返回关联的每日流水日期')
  assert.equal(getPurchases(db, {}).rows.find(row => row.id === a)?.payLinkedAccountDate, date, '列表查询返回关联的每日流水日期')
  assert.throws(()=>patchAccountEntry(db,'pay-a',date,{...payA,amount:-101},payA.version,id(),generation),/货款合计金额与调货明细不一致/)
  assert.throws(()=>updatePurchase(db,a,{qty:11}),/每日流水中撤销付款/)
  // 每日流水「货款」登记的付款/退款不允许从进货记录页手动改回未付款/待退款，且不得删除或改动每日流水
  assert.throws(()=>updatePurchase(db,a,{payStatus:0,payAmount:null,payDate:null,payMethod:null}),/不允许手动改回未付款/)
  assert.throws(()=>updatePurchase(db,a,{payStatus:0}),/不允许手动改回未付款/)
  assert.throws(()=>updatePurchase(db,a,{payMethod:'微信'}),/不允许在此修改付款信息/)
  assert.throws(()=>updatePurchase(db,b,{payStatus:0,payAmount:null,payDate:null,payMethod:null}),/不允许手动改回待退款/)
  assert.equal((db.prepare('SELECT pay_status FROM purchase_records WHERE id=?').get(a) as any).pay_status,1)
  assert.equal((db.prepare('SELECT pay_status FROM purchase_records WHERE id=?').get(b) as any).pay_status,1)
  assert.equal(getAccountEntriesSnapshot(db,date).rows.some(row=>row.syncKey==='pay-a'),true)
  assert.equal(getAccountEntriesSnapshot(db,date).rows.some(row=>row.syncKey==='pay-b'),true)
  // 允许在关联货款后修改收货地址和非结算备注字段
  const metaUpdated = updatePurchase(db, a, { address: '关联货款后改地址', remark: '仅改备注' })
  assert.equal(metaUpdated.address, '关联货款后改地址')
  assert.equal(metaUpdated.remark, '仅改备注')
  // 从每日流水侧删除才撤销付款并清空关联日期
  deleteAccountEntry(db,'pay-a',payA.version,id(),generation)
  deleteAccountEntry(db,'pay-b',payB.version,id(),generation)
  assert.equal((db.prepare('SELECT pay_status FROM purchase_records WHERE id=?').get(a) as any).pay_status,0)
  assert.equal((db.prepare('SELECT pay_status FROM purchase_records WHERE id=?').get(b) as any).pay_status,0)
  assert.equal(getPurchase(db, a).payLinkedAccountDate, null)
  // 未经每日流水、在进货记录页手工登记的付款仍可手动改回未付款
  const manual = source(2, '手工供货商', 1, 0, 'MAN01')
  updatePurchase(db, manual, { payStatus: 1, payAmount: 20, payDate: date, payMethod: '现金' })
  assert.equal(getPurchase(db, manual).payLinkedAccountDate, null)
  updatePurchase(db, manual, { payStatus: 0, payAmount: null, payDate: null, payMethod: null })
  assert.equal((db.prepare('SELECT pay_status FROM purchase_records WHERE id=?').get(manual) as any).pay_status, 0)

  // N-to-1 merged settlement: create -> edit (replace/resize) -> keep visible in candidates -> partial purchase revoke -> net-zero offset -> revoke all
  const merged = saveAccountPurchasePayments(db, date, [mergedPurchase('pay-merged', [
    { purchaseRecordId: a, amount: -100, expectedPaymentVersion: 3 },
    { purchaseRecordId: b, amount: 20, expectedPaymentVersion: 3 },
  ])], id(), generation)
  const mergedRow = (merged.rows as ReturnType<typeof getAccountEntriesSnapshot>['rows']).find(row => row.syncKey === 'pay-merged')!
  assert.equal(mergedRow.amount, -80)
  assert.equal(mergedRow.subject, '供货商 · A101、B102')
  assert.equal(mergedRow.purchaseItems?.length, 2)
  const editCandidates = getPurchasePaymentCandidates(db, { warehouseId: 1, supplierName: '供货商', includeEntrySyncKey: 'pay-merged' })
  assert.ok(editCandidates.rows.some(r => r.id === a) && editCandidates.rows.some(r => r.id === b), '编辑模式候选查询包含本笔已关联调货')
  assert.throws(() => saveAccountPurchasePayments(db, date, [mergedPurchase('pay-merged', [
    { purchaseRecordId: a, amount: -90, expectedPaymentVersion: mergedRow.purchaseItems![0].expectedPaymentVersion },
    { purchaseRecordId: g, amount: -40, expectedPaymentVersion: 1 },
  ], { version: mergedRow.version, paymentMethod: '微信' })], id(), generation), /差异原因/)
  assert.throws(() => saveAccountPurchasePayments(db, date, [mergedPurchase('pay-merged', [
    { purchaseRecordId: a, amount: -90, diffReason: 'PARTIAL_PAYMENT', expectedPaymentVersion: mergedRow.purchaseItems![0].expectedPaymentVersion },
  ], { version: mergedRow.version, paymentMethod: '微信' })], id(), generation), /仅采购单/)
  assert.throws(() => saveAccountPurchasePayments(db, date, [mergedPurchase('pay-merged', [
    { purchaseRecordId: a, amount: -110, diffReason: 'DISCOUNT', expectedPaymentVersion: mergedRow.purchaseItems![0].expectedPaymentVersion },
  ], { version: mergedRow.version, paymentMethod: '微信' })], id(), generation), /不适用/)
  assert.throws(() => saveAccountPurchasePayments(db, date, [mergedPurchase('pay-merged', [
    { purchaseRecordId: a, amount: -90, diffReason: 'OTHER', diffNote: '   ', expectedPaymentVersion: mergedRow.purchaseItems![0].expectedPaymentVersion },
  ], { version: mergedRow.version, paymentMethod: '微信' })], id(), generation), /必须填写说明/)
  const updated = saveAccountPurchasePayments(db, date, [mergedPurchase('pay-merged', [
    { purchaseRecordId: a, amount: -90, diffReason: 'DISCOUNT', expectedPaymentVersion: mergedRow.purchaseItems![0].expectedPaymentVersion },
    { purchaseRecordId: g, amount: -40, expectedPaymentVersion: 1 },
  ], { version: mergedRow.version, paymentMethod: '微信' })], id(), generation)
  const updatedRow = (updated.rows as ReturnType<typeof getAccountEntriesSnapshot>['rows']).find(row => row.syncKey === 'pay-merged')!
  assert.equal(updatedRow.amount, -130)
  assert.equal(updatedRow.subject, '供货商 · A101、G103')
  assert.equal(updatedRow.purchaseItems?.[0].diffReason, 'DISCOUNT')
  assert.equal((db.prepare('SELECT pay_diff_reason FROM purchase_records WHERE id=?').get(a) as any).pay_diff_reason, 'DISCOUNT')
  // 仅修改差异原因（金额不变）也必须持久化并写入审计字段
  const reasonEdited = saveAccountPurchasePayments(db, date, [mergedPurchase('pay-merged', [
    { purchaseRecordId: a, amount: -90, diffReason: 'OTHER', diffNote: '商家让利十元', expectedPaymentVersion: updatedRow.purchaseItems![0].expectedPaymentVersion },
    { purchaseRecordId: g, amount: -40, expectedPaymentVersion: updatedRow.purchaseItems![1].expectedPaymentVersion },
  ], { version: updatedRow.version, paymentMethod: '微信' })], id(), generation)
  const reasonEditedRow = (reasonEdited.rows as ReturnType<typeof getAccountEntriesSnapshot>['rows']).find(row => row.syncKey === 'pay-merged')!
  assert.equal(reasonEditedRow.purchaseItems?.[0].diffReason, 'OTHER')
  assert.equal(reasonEditedRow.purchaseItems?.[0].diffNote, '商家让利十元')
  assert.equal((db.prepare('SELECT pay_diff_note FROM purchase_records WHERE id=?').get(a) as any).pay_diff_note, '商家让利十元')
  assert.equal((db.prepare('SELECT pay_status FROM purchase_records WHERE id=?').get(b) as any).pay_status, 0, '取消勾选的记录恢复待退款')
  assert.equal((db.prepare('SELECT pay_status FROM purchase_records WHERE id=?').get(g) as any).pay_status, 1)
  // 合并货款流水中的调货记录同样禁止从进货记录页改回未付款，避免悄悄改写每日流水金额
  assert.throws(
    () => updatePurchase(db, a, { payStatus: 0, payAmount: null, payDate: null, payMethod: null }),
    /不允许手动改回未付款/,
  )
  assert.equal((db.prepare('SELECT pay_status, pay_diff_reason, pay_diff_note FROM purchase_records WHERE id=?').get(a) as any).pay_status, 1)
  const untouchedMerged = getAccountEntriesSnapshot(db, date).rows.find(row => row.syncKey === 'pay-merged')!
  assert.equal(untouchedMerged.amount, -130)
  assert.equal(untouchedMerged.purchaseItems?.length, 2)
  // 在每日流水弹窗中取消勾选 a，才会将 a 恢复未付款并同步清空差异原因
  const trimmedMerged = saveAccountPurchasePayments(db, date, [mergedPurchase('pay-merged', [
    { purchaseRecordId: g, amount: -40, expectedPaymentVersion: untouchedMerged.purchaseItems![1].expectedPaymentVersion },
  ], { version: untouchedMerged.version, paymentMethod: '微信' })], id(), generation)
  assert.equal((db.prepare('SELECT pay_status, pay_diff_reason, pay_diff_note FROM purchase_records WHERE id=?').get(a) as any).pay_status, 0)
  assert.equal((db.prepare('SELECT pay_diff_reason, pay_diff_note FROM purchase_records WHERE id=?').get(a) as any).pay_diff_reason, '', '每日流水取消勾选同步清空差异原因')
  const afterPartialRevoke = (trimmedMerged.rows as ReturnType<typeof getAccountEntriesSnapshot>['rows']).find(row => row.syncKey === 'pay-merged')!
  assert.equal(afterPartialRevoke.amount, -40)
  assert.equal(afterPartialRevoke.subject, '供货商 · G103')
  assert.equal(afterPartialRevoke.purchaseItems?.length, 1)
  deleteAccountEntry(db, 'pay-merged', afterPartialRevoke.version, id(), generation)
  assert.equal((db.prepare('SELECT pay_status FROM purchase_records WHERE id=?').get(g) as any).pay_status, 0)
  // 历史仅通过 account_entries.purchase_record_id 关联的货款也必须禁止手动改回未付款
  const legacyOnly = source(3, '供货商', 1, 1, 'LEG00')
  db.prepare("UPDATE purchase_records SET pay_amount = 30, pay_date = ?, pay_method = '现金' WHERE id = ?").run(date, legacyOnly)
  db.prepare(`
    INSERT INTO account_entries(sync_key, date, direction, entry_type, expense_subtype, purchase_record_id, subject, payment_method, amount_cents, remark, created_at, updated_at)
    VALUES ('legacy-only-purchase', ?, 'EXPENSE', '费用', 'PURCHASE', ?, '供货商 · LEG00', '现金', -3000, '', ?, ?)
  `).run(date, legacyOnly, date, date)
  assert.equal(getPurchase(db, legacyOnly).payLinkedAccountDate, date)
  assert.throws(() => updatePurchase(db, legacyOnly, { payStatus: 0, payAmount: null, payDate: null, payMethod: null }), /不允许手动改回未付款/)
  const legacyOnlyRow = getAccountEntriesSnapshot(db, date).rows.find(row => row.syncKey === 'legacy-only-purchase')!
  deleteAccountEntry(db, 'legacy-only-purchase', legacyOnlyRow.version, id(), generation)
  assert.equal((db.prepare('SELECT pay_status FROM purchase_records WHERE id=?').get(legacyOnly) as any).pay_status, 0)
  // 历史已保存但无差异原因的差额记录：重编未改该项金额时不强制补选
  const legacyTransfer = source(5, '供货商', 1, 1, 'LEG01')
  db.prepare("UPDATE purchase_records SET pay_amount = 45, pay_date = ?, pay_method = '现金' WHERE id = ?").run(date, legacyTransfer)
  const legacyEntryId = Number(db.prepare(`
    INSERT INTO account_entries(sync_key, date, direction, entry_type, expense_subtype, purchase_record_id, subject, payment_method, amount_cents, remark, created_at, updated_at)
    VALUES ('legacy-diff-transfer', ?, 'EXPENSE', '费用', 'PURCHASE', ?, '供货商 · LEG01', '现金', -4500, '', ?, ?)
  `).run(date, legacyTransfer, date, date).lastInsertRowid)
  db.prepare(`
    INSERT INTO account_entry_purchase_items(entry_id, position, purchase_record_id, amount_cents, diff_reason, diff_note)
    VALUES (?, 0, ?, -4500, '', '')
  `).run(legacyEntryId, legacyTransfer)
  const legacyRow = getAccountEntriesSnapshot(db, date).rows.find(row => row.syncKey === 'legacy-diff-transfer')!
  const legacyResaved = saveAccountPurchasePayments(db, date, [{
    ...legacyRow,
    paymentMethod: '微信',
  }], id(), generation)
  const legacyAfter = (legacyResaved.rows as ReturnType<typeof getAccountEntriesSnapshot>['rows']).find(row => row.syncKey === 'legacy-diff-transfer')!
  assert.equal(legacyAfter.paymentMethod, '微信', '历史差额调货记录仅改付款方式不强制补选原因')
  deleteAccountEntry(db, 'legacy-diff-transfer', legacyAfter.version, id(), generation)
  // Offsetting payment and refund resulting in net ¥0.00
  const verA = (db.prepare('SELECT payment_version FROM purchase_records WHERE id=?').get(a) as { payment_version: number }).payment_version
  const verB = (db.prepare('SELECT payment_version FROM purchase_records WHERE id=?').get(b) as { payment_version: number }).payment_version
  const zeroMerged = saveAccountPurchasePayments(db, date, [mergedPurchase('pay-zero', [
    { purchaseRecordId: a, amount: -20, diffReason: 'DISCOUNT', expectedPaymentVersion: verA },
    { purchaseRecordId: b, amount: 20, expectedPaymentVersion: verB },
  ])], id(), generation)
  const zeroRow = (zeroMerged.rows as ReturnType<typeof getAccountEntriesSnapshot>['rows']).find(row => row.syncKey === 'pay-zero')!
  assert.equal(zeroRow.amount, 0)
  deleteAccountEntry(db, 'pay-zero', zeroRow.version, id(), generation)
  assert.equal((db.prepare('SELECT pay_status FROM purchase_records WHERE id=?').get(a) as any).pay_status, 0)
  assert.equal((db.prepare('SELECT pay_status FROM purchase_records WHERE id=?').get(b) as any).pay_status, 0)

  const log=patchAccountEntry(db,'log',date,ordinary('log',{expenseSubtype:'LOGISTICS',trackingNumbers:['ｓｆ００１−Ａ','000123'],subject:'ignored'}),0,id(),generation).row
  assert.deepEqual(log.trackingNumbers,['SF001-A','000123'])
  assert.equal(log.subject,'物流单号：SF001-A、000123')
  assert.equal(getLogisticsPayments(db,'sf001-a').length,1)
  assert.equal(getLogisticsPayments(db,'SF001').length,0)
  assert.equal(getLogisticsPayments(db,'SF001-A','log').length,0)
  assert.throws(()=>patchAccountEntry(db,'duplicate',nextDate,{...ordinary('duplicate'),date:nextDate,expenseSubtype:'LOGISTICS',trackingNumbers:['SF001-A']},0,id(),generation),/已付款/)
  const baseline=getAccountEntriesSnapshot(db,date)
  const replacement=ordinary('replacement',{expenseSubtype:'LOGISTICS',trackingNumbers:['SF001-A'],amount:-12})
  saveAccountEntriesForDate(db,date,[replacement],baseline.revision,id(),generation)
  assert.equal(getLogisticsPayments(db,'000123').length,0)
  assert.equal(getLogisticsPayments(db,'SF001-A')[0].syncKey,'replacement')
  assert.throws(()=>patchAccountEntry(db,'local-dupe',date,ordinary('local-dupe',{expenseSubtype:'LOGISTICS',trackingNumbers:['abc','ＡＢＣ']}),0,id(),generation),/重复/)
  const cost=patchAccountEntry(db,'cost',date,ordinary('cost',{entryType:'成本',expenseSubtype:undefined}),0,id(),generation).row
  assert.equal(cost.entryType,'费用');assert.equal(cost.expenseSubtype,'COST')
  migrateAccountExpenses(db);migrateAccountExpenses(db)
  // 孤儿 purchase_record_id（历史调货已物理删除）在外键开启时不能导致迁移或同日保存失败
  const legacyDate = '2026-11-10'
  db.prepare(`
    INSERT INTO account_entries(sync_key, date, direction, entry_type, expense_subtype, purchase_record_id, subject, payment_method, amount_cents, remark, created_at, updated_at)
    VALUES ('orphan-purchase', ?, 'EXPENSE', '费用', 'PURCHASE', 999999, '已删除调货', '现金', -5000, '', ?, ?)
  `).run(legacyDate, legacyDate, legacyDate)
  migrateAccountExpenses(db)
  assert.equal((db.prepare('SELECT 1 FROM account_entry_purchase_items WHERE purchase_record_id = 999999').get()), undefined)
  const legacySnap = getAccountEntriesSnapshot(db, legacyDate)
  saveAccountEntriesForDate(db, legacyDate, [...legacySnap.rows, ordinary('sibling-entry', { date: legacyDate })], legacySnap.revision, id(), generation)
  assert.deepEqual(getAccountEntriesSnapshot(db,date).rows.find(row=>row.syncKey==='replacement')!.trackingNumbers,['SF001-A'])
  assert.equal((db.pragma('foreign_key_check') as unknown[]).length,0)
  setupInitialAdmin(db,{username:'admin',displayName:'Admin'},'unused-test-hash')
  const operator=createUser(db,{username:'account-only',displayName:'Account only',isSystemAdmin:false},'unused-test-hash')
  db.prepare("INSERT INTO user_permissions(user_id,permission_key,granted_at) VALUES (?,'account.edit',?)").run(operator.id, date)
  const f=source(6)
  const context={currentUser:{id:operator.id,username:operator.username,displayName:operator.displayName}}
  assert.throws(()=>requestContextStore.run(context,()=>saveAccountPurchasePayments(db,date,[purchase('denied-payment',f,-60)],id(),generation)),/无权限/)
  assert.equal((db.prepare('SELECT pay_status FROM purchase_records WHERE id=?').get(f) as any).pay_status,0)
  saveAccountPurchasePayments(db,date,[purchase('allowed-payment',f,-60)],id(),generation)
  const linked=getAccountEntriesSnapshot(db,date).rows.find(row=>row.syncKey==='allowed-payment')!
  requestContextStore.run(context,()=>patchAccountEntry(db,linked.syncKey,date,{...linked,remark:'仅核对备注'},linked.version,id(),generation))
  const withRemark=getAccountEntriesSnapshot(db,date).rows.find(row=>row.syncKey===linked.syncKey)!
  assert.throws(()=>requestContextStore.run(context,()=>deleteAccountEntry(db,linked.syncKey,withRemark.version,id(),generation)),/无权限/)
  assert.equal((db.prepare('SELECT pay_status FROM purchase_records WHERE id=?').get(f) as any).pay_status,1)
  const untouched=getAccountEntriesSnapshot(db,date)
  requestContextStore.run(context,()=>saveAccountEntriesForDate(db,date,[...untouched.rows,ordinary('account-only-expense')],untouched.revision,id(),generation))
  console.log('费用子类、批量回滚/幂等、每日流水货款保护、结构化物流与最终变更集检查通过')
} finally {db.close();fs.rmSync(dir,{recursive:true,force:true})}
