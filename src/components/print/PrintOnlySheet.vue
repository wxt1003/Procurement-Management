<script setup lang="ts">
import { computed } from 'vue'
import { manualItemFilled, manualLineCents, manualTotals, type ManualDocument, type ManualItem, type ManualFee } from '../../domain/printOnlyDocument'
import { formatMoney, rmbUpper } from '../../utils/money'

const props = defineProps<{ form: ManualDocument; items: ManualItem[]; fees: ManualFee[] }>()
const rows = computed(() => props.items.filter(manualItemFilled))
const totals = computed(() => manualTotals(props.items, props.fees))
const money = (cents: number) => formatMoney(cents / 100)
</script>

<template>
  <section class="po-sheet">
    <header class="po-sheet-head">
      <div><h2>{{ form.company }}</h2><p>{{ form.contact }}</p><p>{{ form.companyAddress }}</p></div>
      <h3>{{ form.kind === 'RETURN' ? '销售退货单' : '销售出库单' }}</h3>
    </header>
    <div class="po-sheet-info">
      <span>客户：{{ form.customer || '—' }}</span><span>单号：{{ form.orderNo || '—' }}</span>
      <span>联系电话：{{ form.phone || '—' }}</span><span>日期：{{ form.date || '—' }}</span>
      <span>收货人：{{ form.recipient || '—' }}</span><span>经手人：{{ form.handler || '—' }}</span>
      <span class="po-sheet-address">送货地址：{{ form.address || '—' }}</span>
    </div>
    <table>
      <colgroup><col style="width:5%"><col style="width:14%"><col style="width:13%"><col style="width:8%"><col style="width:6%"><col style="width:9%"><col style="width:9%"><col style="width:11%"><col style="width:12%"><col></colgroup>
      <thead><tr><th>序</th><th>编号</th><th>规格</th><th>色号</th><th>单位</th><th>数量</th><th>折合</th><th>单价</th><th>金额</th><th>备注</th></tr></thead>
      <tbody>
        <tr v-for="(row, i) in rows" :key="i"><td>{{ i + 1 }}</td><td>{{ row.code }}</td><td>{{ row.spec }}</td><td>{{ row.color }}</td><td>{{ row.unit }}</td><td class="po-sheet-num">{{ row.qty }}</td><td>{{ row.pack }}</td><td class="po-sheet-num">{{ formatMoney(row.price) }}</td><td class="po-sheet-num">{{ money(manualLineCents(row)) }}</td><td>{{ row.remark }}</td></tr>
        <tr v-for="n in Math.max(0, 5 - rows.length)" :key="`blank-${n}`"><td v-for="c in 10" :key="c">&nbsp;</td></tr>
      </tbody>
    </table>
    <div v-for="(fee, i) in fees" :key="i" class="po-sheet-fee"><span>{{ fee.name }}</span><span>¥ {{ formatMoney(fee.amount) }}</span></div>
    <div class="po-sheet-sum"><span>商品金额：¥ {{ money(totals.goods) }}</span><strong>{{ form.kind === 'RETURN' ? '退款合计' : '合计' }}：¥ {{ money(totals.total) }}</strong></div>
    <p>金额大写：{{ rmbUpper(totals.total) }}</p>
    <p class="po-sheet-remark">备注：{{ form.remark || '—' }}</p>
    <div class="po-sheet-signs"><span>制单：{{ form.handler || '________' }}</span><span>业务员：{{ form.salesperson || '________' }}</span><span>客户签字：________</span></div>
  </section>
</template>

<style scoped>
.po-sheet{color:#111;background:#fff;padding:26px;font:12px/1.7 'Microsoft YaHei','Segoe UI',sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.po-sheet-head{display:flex;justify-content:space-between;gap:20px;border-bottom:2px solid #222;padding-bottom:16px}.po-sheet h2{font-size:20px;line-height:1.4;margin:0}.po-sheet h3{font-size:18px;margin:0;white-space:nowrap}.po-sheet p{margin:4px 0;white-space:pre-wrap}.po-sheet-info{display:grid;grid-template-columns:1fr 1fr;gap:6px 20px;margin:16px 0}.po-sheet-address{grid-column:1/-1}
.po-sheet table{border-collapse:collapse;width:100%;table-layout:fixed}.po-sheet th,.po-sheet td{border:1px solid #737373;height:36px;padding:5px;color:#111;background:#fff;text-align:left;font-size:12px;font-weight:400}.po-sheet td.po-sheet-num{text-align:right}.po-sheet-fee{display:flex;justify-content:space-between;margin-top:10px}.po-sheet-sum{display:flex;justify-content:space-between;gap:20px;padding:18px 0;border-bottom:1px solid #aaa}.po-sheet-signs{display:flex;justify-content:space-between;margin-top:35px}.po-sheet .po-sheet-remark{margin-top:12px}
@media print{.po-sheet{padding:0;font-size:9pt}.po-sheet thead{display:table-header-group}.po-sheet tr,.po-sheet-head,.po-sheet-sum,.po-sheet-signs{break-inside:avoid}.po-sheet table{font-size:9pt}}
</style>
