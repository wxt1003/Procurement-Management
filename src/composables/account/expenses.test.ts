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
  const ordinary=(key:string):EntryRow=>({id:key,syncKey:key,date:'2026-11-15',entryType:'费用',expenseSubtype:'DAILY',subject:'开支',direction:'EXPENSE',paymentMethod:'现金',amount:-10,remark:''})
  const rows=ref([ordinary('target')]), scope=effectScope()
  let changed=0,flushed=0,committed=0
  const commands:string[]=[], payloads:unknown[]=[]
  const state=scope.run(()=>createAccountExpenses({readOnly:ref(false),canEditPurchase:ref(true),rows,paymentMethods:ref(['现金']),flush:async()=>{flushed++},changed:()=>{changed++},onClose(){},commitPayments:async(entries,key)=>{committed++;commands.push(key);payloads.push(JSON.stringify(entries));if(committed===1)throw Error('response lost')}}))!
  try {
    await state.openExpenseEditor(rows.value[0],'LOGISTICS')
    state.changeExpenseTracking(state.expenseTracking.value[0],'ｓｆ００１–ａ')
    assert.equal(await state.checkExpenseTracking(state.expenseTracking.value[0]),true)
    assert.equal(state.expenseTracking.value[0].value,'SF001-A')
    state.closeExpenseEditor()
    assert.equal(rows.value[0].expenseSubtype,'DAILY','取消不修改原行')
    assert.equal(changed,0)

    let drafts:EntryRow[]=[]
    await state.openExpenseEditor(rows.value[0],'LOGISTICS',{onSave:value=>{drafts=value},getRows:()=>rows.value})
    state.changeExpenseTracking(state.expenseTracking.value[0], '000123')
    state.addExpenseTracking('sf002')
    state.addExpenseTracking('SF003')
    await state.saveExpenseEditor()
    assert.deepEqual(drafts[0].trackingNumbers,['000123','SF002','SF003'])
    assert.equal(flushed,1,'助手不刷新或保存主表')
    assert.equal(changed,0)
    assert.equal(committed,0)
    assert.equal(rows.value[0].expenseSubtype,'DAILY')

    paid=[{syncKey:'old',date:'2026-11-01',paymentMethod:'现金',subject:'物流单号：SF001-A',amount:-30}]
    await state.openExpenseEditor(rows.value[0],'LOGISTICS')
    const field=state.expenseTracking.value[0]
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
    state.changeExpenseTracking(state.expenseTracking.value[0],'SF001-A')
    assert.equal(await state.checkExpenseTracking(state.expenseTracking.value[0]),true,'助手已移除的旧单号可合法替换')
    assert.match(state.expenseTracking.value[0].note,/删除或替换/)
    state.closeExpenseEditor()

    await state.openExpenseEditor(rows.value[0],'PURCHASE')
    assert.deepEqual(state.expenseSuppliers.value, ['供货商','退款供货商'])
    state.expenseSupplier.value = '供货商'
    await nextTick()
    await state.loadExpenseCandidates()
    assert.equal(candidateQueries.at(-1)?.searchParams.get('supplierName'), '供货商')
    assert.equal(candidateQueries.at(-1)?.searchParams.has('supplierId'), false)
    assert.equal(candidateQueries.at(-1)?.searchParams.has('dateFrom'), false)
    assert.equal(candidateQueries.at(-1)?.searchParams.has('dateTo'), false)
    state.toggleExpensePurchase({id:11,date:'2026-11-01',supplierName:'供货商',code:'A',spec:'600',qty:2,subtotal:60,paymentVersion:3,warehouseId:1} as any)
    await state.saveExpenseEditor()
    assert.ok(state.expensePendingRequest.value)
    assert.equal(state.expensePendingRequest.value.entries[0].subject, '供货商 / A 600')
    state.closeExpenseEditor()
    assert.equal(state.expenseEditorVisible.value,true,'结果未知时保留原请求并阻止关闭')
    await state.saveExpenseEditor()
    assert.equal(commands[0],commands[1],'重试沿用同一命令')
    assert.equal(payloads[0],payloads[1],'重试沿用同一不可变快照')
    assert.equal(state.expenseEditorVisible.value,false)
    console.log('费用编辑草稿隔离、失焦查重、乱序响应、最终变更及幂等重试测试通过')
  } finally {scope.stop()}
}
main().catch(error=>{console.error(error);process.exitCode=1})
