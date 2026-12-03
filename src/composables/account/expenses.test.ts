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
  let candidateResponse: { rows: unknown[]; total: number; suppliers: string[]; supplierSummaries?: unknown[] } = {
    rows: [],
    total: 0,
    suppliers: ['供货商', '退款供货商'],
  }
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
      return response(candidateResponse)
    }
    throw Error(`Unexpected request: ${url.pathname}`)
  }
  const {createAccountExpenses}=await import('./expenses')
  const {isPurchasePaymentRow}=await import('./entryRules')
  const ordinary=(key:string):EntryRow=>({id:key,syncKey:key,date:'2026-11-15',entryType:'费用',expenseSubtype:'DAILY',subject:'开支',direction:'EXPENSE',paymentMethod:'现金',amount:-10,remark:''})
  const rows=ref([ordinary('target')]), scope=effectScope()
  let changed=0,flushed=0,committed=0,cancelCommit=false
  const commands:string[]=[], payloads:unknown[]=[], revoked:string[]=[]
  const state=scope.run(()=>createAccountExpenses({readOnly:ref(false),canEditPurchase:ref(true),rows,paymentMethods:ref(['现金']),flush:async()=>{flushed++},changed:()=>{changed++},onClose(){},commitPayments:async(entries,key)=>{if(cancelCommit)return false;committed++;commands.push(key);payloads.push(JSON.stringify(entries));if(committed===1)throw Error('response lost')},revokePayment:async(row)=>{revoked.push(String(row.syncKey ?? ''))}}))!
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

    // 差异原因校验、分批付款同日复用、「其他」必填、改回全额清空及老数据不强制补选
    const diffDrafts: EntryRow[] = []
    await state.openExpenseEditor(
      { ...ordinary('order-diff-1'), version: 0 }, 'PURCHASE',
      { onSave: value => diffDrafts.push(...value), getRows: () => diffDrafts },
    )
    state.pickExpenseSupplier('供货商')
    state.toggleExpensePurchase({ id: -41, purchaseOrderId: 41, code: 'PO-41', spec: '采购单', date: '2026-11-16', supplierName: '供货商', qty: 1, subtotal: 100, paymentVersion: 1, warehouseId: 1 } as any)
    state.expenseSelected.value[0].amount = 60
    await state.saveExpenseEditor()
    assert.match(state.expenseError.value, /选择差异原因/, '少付未选原因被前端拦截')
    state.setExpenseItemDiffReason(state.expenseSelected.value[0], 'OTHER')
    await state.saveExpenseEditor()
    assert.match(state.expenseError.value, /差异原因说明/, '选择其他未填说明被拦截')
    // 切换为多付时自动清空仅适用于少付的原因
    state.setExpenseItemDiffReason(state.expenseSelected.value[0], 'PARTIAL_PAYMENT')
    state.expenseSelected.value[0].amount = 110
    state.syncExpenseItemDiff(state.expenseSelected.value[0])
    assert.equal(state.expenseSelected.value[0].diffReason, '', '改为多付时自动清空分批付款原因')
    // 改回少付并选分批付款 -> 成功暂存，且允许同日另一条流水继续对该采购单付款
    state.expenseSelected.value[0].amount = 60
    state.setExpenseItemDiffReason(state.expenseSelected.value[0], 'PARTIAL_PAYMENT')
    await state.saveExpenseEditor()
    assert.equal(state.expenseError.value, '')
    assert.equal(diffDrafts[0].purchaseItems?.[0].diffReason, 'PARTIAL_PAYMENT')
    await state.openExpenseEditor(
      { ...ordinary('order-diff-2'), version: 0 }, 'PURCHASE',
      { onSave: value => diffDrafts.push(...value), getRows: () => diffDrafts },
    )
    state.pickExpenseSupplier('供货商')
    state.toggleExpensePurchase({ id: -41, purchaseOrderId: 41, code: 'PO-41', spec: '采购单', date: '2026-11-16', supplierName: '供货商', qty: 1, subtotal: 40, paymentVersion: 2, warehouseId: 1 } as any)
    state.expenseSelected.value[0].amount = 38
    state.setExpenseItemDiffReason(state.expenseSelected.value[0], 'OTHER')
    state.expenseSelected.value[0].diffNote = '抹零两元'
    await state.saveExpenseEditor()
    assert.equal(state.expenseError.value, '')
    assert.equal(diffDrafts[1].purchaseItems?.[0].diffReason, 'OTHER')
    assert.equal(diffDrafts[1].purchaseItems?.[0].diffNote, '抹零两元')
    // 恢复全额时自动清空差异原因与说明
    await state.openExpenseEditor(diffDrafts[1], 'PURCHASE', { onSave() {}, getRows: () => diffDrafts })
    state.restoreExpenseItemFullAmount(state.expenseSelected.value[0])
    assert.equal(state.expenseSelected.value[0].amount, 40)
    assert.equal(state.expenseSelected.value[0].diffReason, '')
    assert.equal(state.expenseSelected.value[0].diffNote, '')
    state.closeExpenseEditor()
    // 历史已保存无差异原因的差额记录：未改金额可直接保存，改金额后要求选原因
    const legacyDiffRow: EntryRow = {
      ...ordinary('legacy-saved-diff'),
      expenseSubtype: 'PURCHASE',
      paymentMethod: '现金',
      subject: '供货商 · LEG',
      amount: -90,
      version: 3,
      purchaseItems: [
        { purchaseRecordId: 91, amount: -90, expectedPaymentVersion: 2, warehouseId: 1, code: 'LEG', spec: '600', date: '2026-11-01', qty: 1, subtotal: 100, supplierName: '供货商', price: 100, unit: '片' },
      ],
    }
    const legacySaved: EntryRow[] = []
    await state.openExpenseEditor(legacyDiffRow, 'PURCHASE', { onSave: value => legacySaved.push(...value), getRows: () => [legacyDiffRow] })
    await state.saveExpenseEditor()
    assert.equal(state.expenseError.value, '', '历史差额未改金额时不强制补选原因')
    assert.equal(legacySaved.length, 1)
    await state.openExpenseEditor(legacyDiffRow, 'PURCHASE', { onSave() {}, getRows: () => [legacyDiffRow] })
    state.expenseSelected.value[0].amount = 85
    await state.saveExpenseEditor()
    assert.match(state.expenseError.value, /选择差异原因/, '修改历史差额金额后需选择原因')
    state.closeExpenseEditor()

    // Review 回归 3：对账助手暂存首笔分期（60）后，经真实 loadExpenseCandidates 加载第二笔时自动扣减草稿余额为 40，无需选少付原因
    const order51Server = {
      id: -51, purchaseOrderId: 51, code: 'PO-51', spec: '采购单 · 2 个编号', date: '2026-11-16',
      supplierName: '供货商', qty: 1, subtotal: 100, orderPayableAmount: 100, payAmount: 0, payStatus: 0,
      paymentVersion: 1, warehouseId: 1,
    }
    candidateResponse = {
      rows: [order51Server],
      total: 1,
      suppliers: ['供货商'],
      supplierSummaries: [{ name: '供货商', payCount: 1, refundCount: 0, payDue: 100, refundDue: 0, latestDate: '2026-11-16', totalCount: 1 }],
    }
    const reconStaged: EntryRow[] = []
    await state.openExpenseEditor(
      { ...ordinary('recon-installment-1'), version: 0 }, 'PURCHASE',
      { onSave: value => reconStaged.push(...value), getRows: () => reconStaged, getBaselineRows: () => [] },
    )
    state.pickExpenseSupplier('供货商')
    await state.loadExpenseCandidates()
    assert.equal(state.expenseCandidates.value[0].subtotal, 100)
    state.toggleExpensePurchase(state.expenseCandidates.value[0])
    state.expenseSelected.value[0].amount = 60
    state.setExpenseItemDiffReason(state.expenseSelected.value[0], 'PARTIAL_PAYMENT')
    await state.saveExpenseEditor()
    assert.equal(state.expenseError.value, '')
    assert.equal(reconStaged.length, 1)

    // 打开第二笔：数据库仍返回 100，弹窗自动扣减第一笔草稿 60 -> 显示剩余 40 且可直接全额付清 40（无差异原因）
    await state.openExpenseEditor(
      { ...ordinary('recon-installment-2'), version: 0 }, 'PURCHASE',
      { onSave: value => reconStaged.push(...value), getRows: () => reconStaged, getBaselineRows: () => [] },
    )
    state.pickExpenseSupplier('供货商')
    await state.loadExpenseCandidates()
    assert.equal(state.expenseCandidates.value.length, 1)
    assert.equal(state.expenseCandidates.value[0].subtotal, 40, '对账助手候选必须扣除已暂存首笔分期 60')
    assert.equal(state.expenseCandidates.value[0].payAmount, 60)
    assert.equal(state.expenseSupplierSummaries.value[0].payDue, 40, '供应商汇总待付金额同步扣减草稿分期')
    state.toggleExpensePurchase(state.expenseCandidates.value[0])
    assert.equal(state.expenseSelected.value[0].amount, 40)
    await state.saveExpenseEditor()
    assert.equal(state.expenseError.value, '', '按扣减后余款 40 录入尾款无需选择少付原因')
    assert.equal(reconStaged[1].purchaseItems?.[0].diffReason, undefined)

    // 第三笔打开时，因前两笔草稿已付清 100，PO-51 自动从候选消失
    await state.openExpenseEditor(
      { ...ordinary('recon-installment-3'), version: 0 }, 'PURCHASE',
      { onSave() {}, getRows: () => reconStaged, getBaselineRows: () => [] },
    )
    state.pickExpenseSupplier('供货商')
    await state.loadExpenseCandidates()
    assert.equal(state.expenseCandidates.value.length, 0, '草稿已付清的采购单不应继续出现在候选中')
    state.closeExpenseEditor()

    // 重开第一笔时不应扣除排在后面的第二笔，且不能把第一笔改成优惠结清同时保留第二笔
    await state.openExpenseEditor(
      reconStaged[0], 'PURCHASE',
      { onSave() {}, getRows: () => reconStaged, getBaselineRows: () => [] },
    )
    assert.equal(state.expenseSelected.value[0].record.subtotal, 100, '重开第一笔保持发生前余额 100')
    state.setExpenseItemDiffReason(state.expenseSelected.value[0], 'DISCOUNT')
    await state.saveExpenseEditor()
    assert.match(state.expenseError.value, /后续付款流水/, '存在后续草稿付款时禁止将前一笔改为结清')
    state.closeExpenseEditor()

    // 对账助手标删已入库首笔分期（60）后，新草稿看到的余额从 40 回加为 100
    const persistedPartial: EntryRow = {
      ...ordinary('persisted-partial-51'),
      id: 501,
      version: 2,
      expenseSubtype: 'PURCHASE',
      amount: -60,
      purchaseItems: [{
        purchaseRecordId: 0, purchaseOrderId: 51, amount: -60, diffReason: 'PARTIAL_PAYMENT',
        code: 'PO-51', spec: '采购单 · 2 个编号', date: '2026-11-16', qty: 1, subtotal: 100,
        supplierName: '供货商', price: 0, unit: '单', warehouseId: 1, expectedPaymentVersion: 2,
        orderPayableAmount: 100, orderPaidAmount: 60,
      }],
    }
    candidateResponse = {
      rows: [{ ...order51Server, subtotal: 40, payAmount: 60, paymentVersion: 2 }],
      total: 1,
      suppliers: ['供货商'],
      supplierSummaries: [{ name: '供货商', payCount: 1, refundCount: 0, payDue: 40, refundDue: 0, latestDate: '2026-11-16', totalCount: 1 }],
    }
    await state.openExpenseEditor(
      { ...ordinary('recon-after-delete'), version: 0 }, 'PURCHASE',
      { onSave() {}, getRows: () => [], getBaselineRows: () => [persistedPartial], deletedSyncKeys: ['persisted-partial-51'] },
    )
    state.pickExpenseSupplier('供货商')
    await state.loadExpenseCandidates()
    assert.equal(state.expenseCandidates.value[0].subtotal, 100, '标删已入库分期后，候选余额应回加为 100')
    state.closeExpenseEditor()

    // Review 回归 4：旧版迁移的未结清采购单（同日已有 diffReason 为空的已入库流水）同日追加尾款不能被前端误拦
    const legacyUnpaidRow: EntryRow = {
      ...ordinary('legacy-order-same-day'),
      id: 601,
      version: 2,
      expenseSubtype: 'PURCHASE',
      amount: -10,
      purchaseItems: [{
        purchaseRecordId: 0, purchaseOrderId: 61, amount: -10,
        code: 'PO-LEGACY-61', spec: '采购单 · 1 个编号', date: '2026-11-15', qty: 1, subtotal: 30,
        supplierName: '供货商', price: 0, unit: '单', warehouseId: 1, expectedPaymentVersion: 2,
        orderPayableAmount: 30, orderPaidAmount: 10,
      }],
    }
    rows.value.push(legacyUnpaidRow)
    const legacyOrder61Candidate = {
      id: -61, purchaseOrderId: 61, code: 'PO-LEGACY-61', spec: '采购单 · 1 个编号', date: '2026-11-15',
      supplierName: '供货商', qty: 1, subtotal: 20, orderPayableAmount: 30, payAmount: 10, payStatus: 0,
      paymentVersion: 2, warehouseId: 1,
    }
    candidateResponse = {
      rows: [legacyOrder61Candidate],
      total: 1,
      suppliers: ['供货商'],
      supplierSummaries: [{ name: '供货商', payCount: 1, refundCount: 0, payDue: 20, refundDue: 0, latestDate: '2026-11-15', totalCount: 1 }],
    }
    const legacyTailDrafts: EntryRow[] = []
    await state.openExpenseEditor(
      { ...ordinary('legacy-order-tail'), version: 0 }, 'PURCHASE',
      { onSave: value => legacyTailDrafts.push(...value), getRows: () => [legacyUnpaidRow], getBaselineRows: () => [legacyUnpaidRow] },
    )
    state.pickExpenseSupplier('供货商')
    await state.loadExpenseCandidates()
    assert.equal(state.expenseCandidates.value.length, 1)
    assert.equal(state.expenseCandidates.value[0].subtotal, 20)
    state.toggleExpensePurchase(state.expenseCandidates.value[0])
    await state.saveExpenseEditor()
    assert.equal(state.expenseError.value, '', '旧版迁移未结清采购单同日追加尾款不能被前端拦截')
    assert.equal(legacyTailDrafts.length, 1)
    assert.equal(legacyTailDrafts[0].amount, -20)

    // 负余额二次确认选择「返回修改」时（commitPayments 返回 false），弹窗保持打开、不冻结、不报红错
    cancelCommit = true
    const cancelTarget = ordinary('cancel-neg-balance')
    rows.value.push(cancelTarget)
    await state.openExpenseEditor(cancelTarget, 'PURCHASE')
    state.pickExpenseSupplier('供货商')
    await state.loadExpenseCandidates()
    state.toggleExpensePurchase(state.expenseCandidates.value[0])
    await state.saveExpenseEditor()
    assert.equal(state.expenseEditorVisible.value, true, '取消提交后货款弹窗应保持打开以便修改')
    assert.equal(state.expenseFrozen.value, false, '取消提交不应冻结弹窗')
    assert.equal(state.expenseError.value, '', '取消提交不应显示错误提示')
    cancelCommit = false
    state.closeExpenseEditor()

    console.log('费用编辑草稿隔离、失焦查重、乱序响应、调货与整单合并/分批/差异原因及幂等重试测试通过')
  } finally {scope.stop()}
}
main().catch(error=>{console.error(error);process.exitCode=1})
