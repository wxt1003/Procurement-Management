import assert from 'node:assert/strict'
import { effectScope, nextTick, ref } from 'vue'
import type { EntryRow } from './types'

async function main() {
  const values = new Map<string,string>()
  const storage = {getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value),removeItem:(key:string)=>values.delete(key)}
  Object.assign(globalThis,{sessionStorage:storage,localStorage:storage,window:{location:{search:''},localStorage:storage}})
  values.set('procurement:auth-user',JSON.stringify({id:1,isActive:true}))
  values.set('procurement:database-generation','expense-generation')
  let paid: unknown[] = [], fail = false, delay: ((response:Response)=>void) | undefined
  let deferNext = false
  const candidateQueries: URL[] = []
  const response = (data:unknown) => new Response(JSON.stringify({ok:true,data}))
  globalThis.fetch = async input => {
    const url = new URL(String(input))
    if(url.pathname.includes('logistics-payments')) {
      if(deferNext) {deferNext=false;return await new Promise<Response>(resolve=>{delay=resolve})}
      if(fail) throw Error('offline')
      return response(paid)
    }
    if(url.pathname==='/api/warehouses')return response([{id:1,isDefault:true}])
    if(url.pathname.includes('purchase-candidates')) {
      candidateQueries.push(url)
      return response({rows:[],total:0,suppliers:['供货商','退款供货商']})
    }
    throw Error(`Unexpected request: ${url.pathname}`)
  }
  const {createAccountExpenses}=await import('./expenses')
  const {isPurchasePaymentRow}=await import('./entryRules')
  const ordinary=(key:string):EntryRow=>({id:key,syncKey:key,date:'2026-11-15',entryType:'费用',expenseSubtype:'DAILY',subject:'开支',direction:'EXPENSE',paymentMethod:'现金',amount:-10,remark:''})
  const rows=ref([ordinary('target')]), scope=effectScope()
  let changed=0,flushed=0,committed=0
  const commands:string[]=[], payloads:unknown[]=[], revoked:string[]=[]
  const state=scope.run(()=>createAccountExpenses({readOnly:ref(false),canEditPurchase:ref(true),rows,paymentMethods:ref(['现金']),flush:async()=>{flushed++},changed:()=>{changed++},onClose(){},commitPayments:async(entries,key)=>{committed++;commands.push(key);payloads.push(JSON.stringify(entries));if(committed===1)throw Error('response lost')},revokePayment:async(row)=>{revoked.push(String(row.syncKey ?? ''))}}))!
  try {
    await state.openExpenseEditor(rows.value[0],'LOGISTICS')
    assert.equal(state.expenseTracking.value.length, 0, '新建物流单号弹窗不再默认生成多余空输入框')
    state.changeExpenseTracking(state.expenseTrackingInput.value,'ｓｆ００１–ａ')
    assert.deepEqual(state.expenseTrackingPreviewChips.value.map(c => c.value), ['SF001-A'], '输入单号后下方预览区实时以胶囊展示')
    assert.equal(await state.checkExpenseTracking(state.expenseTrackingInput.value),true)
    assert.equal(state.expenseTrackingInput.value.value,'SF001-A')
    assert.equal(state.expenseTrackingInput.value.note,'','无冲突单号不显示多余提示')
    assert.equal(await state.commitExpenseTrackingInput(), true)
    assert.equal(state.expenseTracking.value.length, 1)
    assert.equal(state.expenseTrackingInput.value.value, '', '添加到胶囊后清空单一输入框继续录入')
    state.closeExpenseEditor()
    assert.equal(rows.value[0].expenseSubtype,'DAILY','取消不修改原行')
    assert.equal(changed,0)

    let drafts:EntryRow[]=[]
    await state.openExpenseEditor(rows.value[0],'LOGISTICS',{onSave:value=>{drafts=value},getRows:()=>rows.value})
    state.changeExpenseTracking(state.expenseTrackingInput.value, '000123')
    assert.equal(await state.commitExpenseTrackingInput(), true)
    state.changeExpenseTracking(state.expenseTrackingInput.value, 'sf002')
    assert.equal(await state.commitExpenseTrackingInput(), true)
    state.changeExpenseTracking(state.expenseTrackingInput.value, 'SF999')
    assert.equal(await state.commitExpenseTrackingInput(), true)
    state.removeExpenseTracking(state.expenseTracking.value[2].key)
    state.changeExpenseTracking(state.expenseTrackingInput.value, 'SF003')
    await state.saveExpenseEditor()
    assert.deepEqual(drafts[0].trackingNumbers,['000123','SF002','SF003'])
    assert.equal(flushed,1,'助手不刷新或保存主表')
    assert.equal(changed,0)
    assert.equal(committed,0)
    assert.equal(rows.value[0].expenseSubtype,'DAILY')

    paid=[{syncKey:'old',date:'2026-11-01',paymentMethod:'现金',subject:'物流单号：SF001-A',amount:-30}]
    await state.openExpenseEditor(rows.value[0],'LOGISTICS')
    const field=state.expenseTrackingInput.value
    state.changeExpenseTracking(field,'sf001-a')
    assert.equal(await state.checkExpenseTracking(field),false)
    assert.match(field.error,/该物流单号已付款/)
    deferNext=true
    const stale=state.checkExpenseTracking(field)
    state.changeExpenseTracking(field,'new-number')
    delay!(response(paid));await stale
    assert.equal(field.error,'','旧响应不能污染已修改单号')
    fail=true
    assert.equal(await state.checkExpenseTracking(field),false)
    assert.match(field.error,/历史付款查询失败/)
    fail=false;state.closeExpenseEditor()

    const removed={...ordinary('old'),expenseSubtype:'LOGISTICS' as const,trackingNumbers:['SF002']}
    await state.openExpenseEditor(rows.value[0],'LOGISTICS',{onSave(){},getRows:()=>[rows.value[0],removed]})
    state.changeExpenseTracking(state.expenseTrackingInput.value,'SF001-A')
    assert.equal(await state.checkExpenseTracking(state.expenseTrackingInput.value),true,'助手已移除的旧单号可合法替换')
    assert.match(state.expenseTrackingInput.value.note,/删除或替换/)
    state.closeExpenseEditor()

    await state.openExpenseEditor(rows.value[0],'PURCHASE')
    assert.equal(state.expenseStep.value, 'supplier', '新建默认先进入第1步选择供应商')
    assert.deepEqual(state.expenseSuppliers.value, ['供货商','退款供货商'])
    state.pickExpenseSupplier('供货商')
    assert.equal(state.expenseStep.value, 'records', '选择供应商后进入第2步记录选择')
    await nextTick()
    await state.loadExpenseCandidates()
    assert.equal(candidateQueries.at(-1)?.searchParams.get('supplierName'), '供货商')
    assert.equal(candidateQueries.at(-1)?.searchParams.has('supplierId'), false)
    assert.equal(candidateQueries.at(-1)?.searchParams.has('dateFrom'), false)
    assert.equal(candidateQueries.at(-1)?.searchParams.has('dateTo'), false)
    state.toggleExpensePurchase({id:11,date:'2026-11-01',supplierName:'供货商',code:'A',spec:'600',qty:2,subtotal:60,paymentVersion:3,warehouseId:1} as any)
    state.toggleExpensePurchase({id:12,date:'2026-11-02',supplierName:'供货商',code:'B',spec:'800',qty:-1,subtotal:-20,paymentVersion:1,warehouseId:1} as any)
    // 回到第1步切换到另一供应商时必须先二次确认，确认后清空原选择
    state.enterSupplierStep()
    state.pickExpenseSupplier('退款供货商')
    assert.equal(state.expensePendingSwitchSupplier.value, '退款供货商')
    state.cancelSwitchExpenseSupplier()
    assert.equal(state.expenseSelected.value.length, 2)
    state.pickExpenseSupplier('供货商')
    assert.equal(state.expenseStep.value, 'records')

    await state.saveExpenseEditor()
    assert.ok(state.expensePendingRequest.value)
    assert.equal(state.expensePendingRequest.value.entries.length, 1, '多笔调货合并生成 1 条每日流水')
    assert.equal(state.expensePendingRequest.value.entries[0].subject, '供货商 · A、B')
    assert.equal(state.expensePendingRequest.value.entries[0].amount, -40, '合并净额 = 退款收入 - 付款支出')
    assert.equal(state.expensePendingRequest.value.entries[0].purchaseItems?.length, 2)
    state.closeExpenseEditor()
    assert.equal(state.expenseEditorVisible.value,true,'结果未知时保留原请求并阻止关闭')
    await state.saveExpenseEditor()
    assert.equal(commands[0],commands[1],'重试沿用同一命令')
    assert.equal(payloads[0],payloads[1],'重试沿用同一不可变快照')
    assert.equal(state.expenseEditorVisible.value,false)

    // 复用弹窗重新编辑已合并流水 & 撤销
    const settledRow: EntryRow = {
      ...ordinary('settled-1'),
      expenseSubtype: 'PURCHASE',
      paymentMethod: '农业银行',
      subject: '供货商 · A、B',
      amount: -40,
      version: 2,
      purchaseItems: [
        { purchaseRecordId: 11, amount: -60, expectedPaymentVersion: 4, warehouseId: 1, code: 'A', spec: '600', date: '2026-11-01', qty: 2, subtotal: 60, supplierName: '供货商', price: 30, unit: '片' },
        { purchaseRecordId: 12, amount: 20, expectedPaymentVersion: 2, warehouseId: 1, code: 'B', spec: '800', date: '2026-11-02', qty: -1, subtotal: -20, supplierName: '供货商', price: 20, unit: '片' },
      ],
    }
    rows.value.push(settledRow)
    await state.openExpenseEditor(settledRow, 'PURCHASE')
    assert.equal(state.expenseEditing.value, true)
    assert.equal(state.expenseStep.value, 'records')
    assert.equal(state.expenseSupplier.value, '供货商')
    assert.equal(state.expenseSelected.value.length, 2)
    assert.equal(candidateQueries.at(-1)?.searchParams.get('includeEntrySyncKey'), 'settled-1')
    await state.revokeExpensePayment()
    assert.deepEqual(revoked, ['settled-1'])
    assert.equal(state.expenseEditorVisible.value, false)

    // 对账助手多笔合并草稿、普通流水转换及再次重编时，同步前均标记 purchasePayment 且不被误判为已关联流水
    const stagedDrafts: EntryRow[] = []
    await state.openExpenseEditor(
      { ...ordinary('recon-new-multi'), version: 0 },
      'PURCHASE',
      { onSave: value => stagedDrafts.push(...value), getRows: () => [] },
    )
    state.pickExpenseSupplier('供货商')
    state.toggleExpensePurchase({ id: 21, date: '2026-11-10', supplierName: '供货商', code: 'C201', spec: '600', qty: 2, subtotal: 60, paymentVersion: 3, warehouseId: 1 } as any)
    state.toggleExpensePurchase({ id: 22, date: '2026-11-11', supplierName: '供货商', code: 'C202', spec: '800', qty: -1, subtotal: -20, paymentVersion: 1, warehouseId: 1 } as any)
    await state.saveExpenseEditor()
    assert.equal(stagedDrafts.length, 1)
    assert.equal(stagedDrafts[0].purchaseItems?.length, 2)
    assert.ok(stagedDrafts[0].purchasePayment, '对账助手多笔合并草稿必须携带 purchasePayment 标记')
    assert.equal(isPurchasePaymentRow(stagedDrafts[0]), false, '多笔未同步草稿不能被误判为已关联流水')

    const restaged: EntryRow[] = []
    await state.openExpenseEditor(stagedDrafts[0], 'PURCHASE', { onSave: value => restaged.push(...value), getRows: () => stagedDrafts })
    await state.saveExpenseEditor()
    assert.ok(restaged[0].purchasePayment, '重编未同步的多笔草稿仍应保留 purchasePayment')
    assert.equal(isPurchasePaymentRow(restaged[0]), false)

    const converted: EntryRow[] = []
    await state.openExpenseEditor(
      { ...ordinary('recon-daily-existing'), version: 2, expenseSubtype: 'DAILY' },
      'PURCHASE',
      { onSave: value => converted.push(...value), getRows: () => [] },
    )
    state.pickExpenseSupplier('供货商')
    state.toggleExpensePurchase({ id: 23, date: '2026-11-12', supplierName: '供货商', code: 'C203', spec: '600', qty: 1, subtotal: 30, paymentVersion: 2, warehouseId: 1 } as any)
    await state.saveExpenseEditor()
    assert.ok(converted[0].purchasePayment, '将已有日常开支草稿转为货款在同步前也应带 purchasePayment')
    assert.equal(isPurchasePaymentRow(converted[0]), false)

    const editedSettled: EntryRow[] = []
    await state.openExpenseEditor(settledRow, 'PURCHASE', { onSave: value => editedSettled.push(...value), getRows: () => [settledRow] })
    await state.saveExpenseEditor()
    assert.equal(editedSettled[0].purchasePayment, undefined, '已同步货款重编时保持已关联身份，删除需按撤销处理')
    assert.equal(isPurchasePaymentRow(editedSettled[0]), true)
    const orderDrafts: EntryRow[] = []
    await state.openExpenseEditor(
      { ...ordinary('order-draft'), version: 0 }, 'PURCHASE',
      { onSave: value => orderDrafts.push(...value), getRows: () => [] },
    )
    state.pickExpenseSupplier('供货商')
    for (const record of [
      { id: -31, purchaseOrderId: 31, code: 'PO-31', subtotal: 30 },
      { id: -32, purchaseOrderId: 32, code: 'PO-32', subtotal: 40 },
      { id: 31, code: 'TRANSFER-31', subtotal: 10 },
    ]) state.toggleExpensePurchase({ date: '2026-11-16', supplierName: '供货商', qty: 1, paymentVersion: 2, warehouseId: 1, ...record } as any)
    await state.saveExpenseEditor()
    assert.equal(state.expenseError.value, '')
    assert.equal(orderDrafts[0].amount, -80)
    assert.deepEqual(orderDrafts[0].purchaseItems?.map(item => [item.purchaseRecordId, item.purchaseOrderId]), [[0, 31], [0, 32], [31, undefined]])
    assert.equal(orderDrafts[0].purchaseRecordId, null)
    await state.openExpenseEditor(orderDrafts[0], 'PURCHASE', { onSave() {}, getRows: () => orderDrafts })
    assert.deepEqual(state.expenseSelected.value.map(item => item.record.id), [-31, -32, 31], '重编保持采购单与调货来源独立')
    assert.equal(state.expenseSelected.value[0].record.purchaseOrderId, 31)
    state.closeExpenseEditor()
    console.log('费用编辑草稿隔离、失焦查重、乱序响应、调货与整单合并/重编撤销及幂等重试测试通过')
  } finally {scope.stop()}
}
main().catch(error=>{console.error(error);process.exitCode=1})
