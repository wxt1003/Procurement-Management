<script setup lang="ts">
import { nextTick, onBeforeUnmount, watch } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import Select from 'primevue/select'
import { useAccountWorkspace } from '../../composables/useAccountWorkspace'
import { formatMoney } from '../../composables/account/format'
import { paymentMethodIcon } from '../../domain/accountPresentation'

const {
  expenseKind,expenseEditorVisible,expenseBusy,expenseLoading,expenseError,expenseTarget,expenseMethod,expenseTracking,
  expenseCandidates,expenseSelected,expenseSearch,expenseStatus,expenseSupplier,expensePage,expenseCandidateTotal,
  expenseSuppliers,expenseCandidateError,expensePendingRequest,expenseLinked,expensePreview,expensePaymentTotal,expenseRefundTotal,
  expensePages,expenseFrozen,paymentMethods,closeExpenseEditor,saveExpenseEditor,addExpenseTracking,changeExpenseTracking,
  checkExpenseTracking,loadExpenseCandidates,toggleExpensePurchase,
} = useAccountWorkspace()
let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(expenseSearch,()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>{expensePage.value=1;void loadExpenseCandidates()},300)})
onBeforeUnmount(()=>clearTimeout(searchTimer))
async function submit() {
  await saveExpenseEditor()
  if (!expenseError.value) return
  await nextTick()
  const invalid=document.querySelector<HTMLInputElement>('.account-expense-dialog [aria-invalid="true"]')
  if(invalid) invalid.focus(); else document.querySelector<HTMLElement>('#expense-submit-error')?.focus()
}
async function focusTracking(index: number) {await nextTick();document.querySelector<HTMLInputElement>(`#expense-tracking-${index}`)?.focus()}
async function addTracking() {addExpenseTracking();await focusTracking(expenseTracking.value.length-1)}
async function trackingEnter(event: KeyboardEvent,index: number) {
  if(event.isComposing)return
  event.preventDefault()
  if(!expenseTracking.value[index].value.trim()||!await checkExpenseTracking(expenseTracking.value[index]))return
  if(index===expenseTracking.value.length-1)await addTracking();else await focusTracking(index+1)
}
function removeTracking(index:number) {expenseTracking.value.splice(index,1);if(!expenseTracking.value.length)addExpenseTracking();void focusTracking(Math.min(index,expenseTracking.value.length-1))}
function selectPage(event:Event) {
  const checked=(event.target as HTMLInputElement).checked
  expenseCandidates.value.forEach(record=>{if(expenseSelected.value.some(item=>item.record.id===record.id)!==checked)toggleExpensePurchase(record)})
}
function amountDifference(item: typeof expenseSelected.value[number]) {
  if(item.amount==null||item.amount<=0)return '请填写大于0的实际金额'
  const difference=Math.round(item.amount*100)-Math.round(Math.abs(item.record.subtotal)*100)
  return difference?`比应${item.record.qty<0?'退':'付'}${difference>0?'多':'少'} ¥${formatMoney(Math.abs(difference)/100)}，确认后标为已${item.record.qty<0?'退款':'付款'}`:''
}
</script>

<template>
  <Dialog :visible="expenseEditorVisible" modal :header="expenseKind==='LOGISTICS'?'登记物流单号':expenseLinked?'关联调货货款':'登记调货货款'"
    class="account-expense-dialog" :class="{'account-expense-dialog--logistics':expenseKind==='LOGISTICS'}"
    :style="{width:expenseKind==='LOGISTICS'?'620px':'1120px',maxWidth:'calc(100vw - 24px)'}" :draggable="false" :closable="!expenseFrozen" :close-on-escape="!expenseFrozen"
    @update:visible="!$event&&closeExpenseEditor()">
    <form id="account-expense-form" class="expense-editor-form" @submit.prevent="submit">
      <div class="expense-meta"><span>记账日期 <strong>{{expenseTarget?.date}}</strong></span><span>{{expenseKind==='LOGISTICS'?'费用类型：物流费':'来源：进货管理 / 调货记录'}}</span></div>
      <div v-if="expenseLinked" class="expense-linked-detail">
        <p>{{expenseTarget?.subject.replace(/ \/ #\d+$/, '')}}</p><dl><dt>实际收付款</dt><dd>¥{{formatMoney(Math.abs(expenseTarget?.amount||0))}}</dd><dt>支付方式</dt><dd>{{expenseTarget?.paymentMethod}}</dd></dl>
        <p class="expense-hint">这笔货款已关联调货，仅可修改备注。需更正金额或支付方式时，请从流水删除该笔记录以撤销付款，再重新登记。</p>
      </div>
      <fieldset v-else-if="expenseKind==='LOGISTICS'" class="expense-logistics-fields" :disabled="expenseFrozen">
        <legend class="sr-only">物流单号登记</legend>
        <div class="expense-section-head"><h3>物流单号 <small>{{expenseTracking.filter(field=>field.value.trim()).length}} 个</small></h3><button type="button" class="expense-btn" @click="addTracking"><FluentIcon name="add" :size="14"/>添加单号</button></div>
        <p class="expense-hint">每行一个，回车继续添加。</p>
        <div class="expense-tracking-list">
          <div v-for="(field,index) in expenseTracking" :key="field.key" class="expense-tracking-row">
            <span class="expense-tracking-index">{{index+1}}</span><div class="expense-tracking-control">
              <label :for="`expense-tracking-${index}`" class="sr-only">物流单号 {{index+1}}</label>
              <InputText :id="`expense-tracking-${index}`" :model-value="field.value" :name="`tracking-${index}`" placeholder="输入物流单号" autocomplete="off" autocorrect="off" autocapitalize="none" :spellcheck="false" enterkeyhint="next"
                :aria-invalid="Boolean(field.error)" :aria-describedby="`expense-tracking-status-${field.key}`" @update:model-value="changeExpenseTracking(field,$event??'')" @blur="checkExpenseTracking(field)" @keydown.enter="trackingEnter($event,index)"/>
              <span :id="`expense-tracking-status-${field.key}`" aria-live="polite" class="expense-tracking-status" :class="{'is-error':field.error}">{{field.checking?'正在检查历史付款…':field.error||field.note}}</span>
            </div><button type="button" class="expense-icon-btn" :aria-label="`删除第${index+1}个单号`" @click="removeTracking(index)"><FluentIcon name="delete" :size="16"/></button>
          </div>
        </div>
        <div class="expense-preview"><label for="expense-subject-preview">回填后的科目预览</label><output id="expense-subject-preview">{{expensePreview||'请先填写物流单号'}}</output></div>
      </fieldset>
      <fieldset v-else class="expense-purchase-grid" :disabled="expenseFrozen">
        <legend class="sr-only">调货货款登记</legend>
        <section class="expense-candidate-pane">
          <div class="expense-section-head"><h3>选择调货记录 <small>{{expenseCandidateTotal}} 条待结算</small></h3></div>
          <search class="expense-candidate-filters">
            <InputText v-model="expenseSearch" aria-label="搜索供应商、编号、规格" placeholder="搜索供应商、编号、规格"/>
            <Select v-model="expenseStatus" :options="[{label:'全部待结算',value:'all'},{label:'未付款',value:'in'},{label:'待退款',value:'out'}]" option-label="label" option-value="value" aria-label="付款状态"/>
            <Select v-model="expenseSupplier" :options="expenseSuppliers" show-clear placeholder="全部供应商" aria-label="供应商"/>
          </search>
          <p v-if="expenseCandidateError" class="expense-error" role="alert">{{expenseCandidateError}} <button type="button" class="expense-btn" @click="loadExpenseCandidates">重试</button></p>
          <div class="expense-candidate-table"><table><caption class="sr-only">未付款与待退款的调货记录</caption><thead><tr><th class="expense-check"><input type="checkbox" aria-label="选择本页全部记录" :checked="expenseCandidates.length>0&&expenseCandidates.every(record=>expenseSelected.some(item=>item.record.id===record.id))" @change="selectPage"></th><th>日期</th><th>供应商 / 编号规格</th><th class="expense-num">应付 / 应退</th><th>状态</th></tr></thead><tbody>
            <tr v-if="expenseLoading"><td colspan="5" class="expense-empty">正在加载调货记录…</td></tr>
            <tr v-else-if="!expenseCandidates.length"><td colspan="5" class="expense-empty">暂无匹配记录，可调整筛选条件。</td></tr>
            <tr v-for="record in expenseLoading?[]:expenseCandidates" :key="record.id" :class="{'is-selected':expenseSelected.some(item=>item.record.id===record.id)}">
              <td><input type="checkbox" :aria-label="`选择调货 ${record.date} ${record.supplierName} ${record.code} ${record.spec}`" :checked="expenseSelected.some(item=>item.record.id===record.id)" @change="toggleExpensePurchase(record)"></td>
              <td>{{record.date}}</td><td>{{record.supplierName}}<small>{{record.code}} · {{record.spec}}</small></td><td class="expense-num">{{formatMoney(Math.abs(record.subtotal))}}<small>{{record.qty<0?'退货 ':''}}{{Math.abs(record.qty)}} {{record.unit}}</small></td><td><span class="expense-status" :class="{'is-refund':record.qty<0}">{{record.qty<0?'待退款':'未付款'}}</span></td>
            </tr>
          </tbody></table></div>
          <div class="expense-pagination"><span>{{expenseCandidateTotal?`${(expensePage-1)*8+1}–${Math.min(expensePage*8,expenseCandidateTotal)} / ${expenseCandidateTotal} 条`:'0 条'}} · 跨页保留选择</span><button type="button" class="expense-icon-btn" aria-label="上一页" :disabled="expensePage<=1" @click="expensePage--"><FluentIcon name="chevron-left" :size="14"/></button><span>{{expensePage}} / {{expensePages}}</span><button type="button" class="expense-icon-btn" aria-label="下一页" :disabled="expensePage>=expensePages" @click="expensePage++"><FluentIcon name="chevron-right" :size="14"/></button></div>
          <p class="expense-hint">可结算往日调货。待退款按收回退款处理，回填为收入。</p>
        </section>
        <section class="expense-selected-pane">
          <div class="expense-section-head"><h3>本次结算 <small>{{expenseSelected.length}} 笔</small></h3><button v-if="expenseSelected.length" type="button" class="expense-text-btn" @click="expenseSelected=[]">清空选择</button></div>
          <div class="expense-selected-list"><p v-if="!expenseSelected.length" class="expense-selection-empty">从左侧勾选调货记录<br><small>可多选，每笔分别填写实际金额</small></p>
            <article v-for="item in expenseSelected" :key="item.record.id" class="expense-selected-item">
              <div class="expense-section-head"><strong>{{item.record.supplierName}}</strong><span class="expense-status" :class="{'is-refund':item.record.qty<0}">{{item.record.qty<0?'收回退款':'付款'}}</span><button type="button" class="expense-icon-btn" :aria-label="`移除调货 ${item.record.date} ${item.record.code} ${item.record.spec}`" @click="toggleExpensePurchase(item.record)"><FluentIcon name="dismiss" :size="14"/></button></div>
              <small>{{item.record.code}} · {{item.record.spec}} · {{item.record.date}} · 应{{item.record.qty<0?'退':'付'}} ¥{{formatMoney(Math.abs(item.record.subtotal))}}</small>
              <label class="expense-amount-label" :for="`expense-purchase-amount-${item.record.id}`">本次{{item.record.qty<0?'收回':'付款'}}<InputNumber :input-id="`expense-purchase-amount-${item.record.id}`" v-model="item.amount" mode="decimal" :min-fraction-digits="2" :max-fraction-digits="2" :min="0" inputmode="decimal"/></label>
              <p v-if="amountDifference(item)" class="expense-difference">{{amountDifference(item)}}</p>
            </article>
          </div>
          <fieldset class="expense-methods"><legend>收付款方式（应用于本次全部记录）</legend><label v-for="method in paymentMethods" :key="method" :class="{'is-selected':expenseMethod===method}"><input v-model="expenseMethod" type="radio" name="expense-payment-method" :value="method"><FluentIcon :name="paymentMethodIcon(method)" :size="14"/>{{method}}</label></fieldset>
          <p class="expense-hint">每条调货分别生成一条流水。付款记支出，收回退款记收入。</p>
        </section>
      </fieldset>
      <p v-if="expenseError" id="expense-submit-error" tabindex="-1" class="expense-error" role="alert">{{expenseError}}</p>
    </form>
    <template #footer>
      <div class="expense-footer-summary" v-if="expenseKind==='PURCHASE'&&!expenseLinked"><span>付款 <strong>¥{{formatMoney(expensePaymentTotal)}}</strong></span><span>收回退款 <strong class="expense-income">¥{{formatMoney(expenseRefundTotal)}}</strong></span><span>将生成 {{expenseSelected.length}} 条流水</span></div>
      <span v-else class="expense-footer-summary">{{expenseKind==='LOGISTICS'?'确认后回填科目，金额和支付方式沿用流水。':''}}</span>
      <button type="button" class="expense-btn" :disabled="expenseFrozen" @click="closeExpenseEditor">{{expenseLinked?'关闭':'取消'}}</button>
      <button v-if="!expenseLinked" type="submit" form="account-expense-form" class="expense-btn expense-btn-primary" :disabled="expenseBusy">{{expenseBusy?'处理中…':expensePendingRequest?'重试原请求':expenseKind==='LOGISTICS'?'确认并回填科目':`确认并回填 ${expenseSelected.length} 条流水`}}</button>
    </template>
  </Dialog>
</template>

<style src="../../styles/account-expenses.css"></style>
