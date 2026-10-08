<script setup lang="ts">
/**
 * 销售出库单 / 销售退货单的打印版式（原型 m5-print.html「销售出库单」）。
 *
 * · 色号必须印上——客户补货时要报色号，印漏了等于没记。
 * · 「折合」按规格换算（400*800 = 7 片/箱），客户按箱点货、按片计价，两个口径都要在单子上。
 *   合计行不加折合：不同规格的「箱」大小不一样，加起来没有意义。
 * · 明细不满「最少行数」时补空行，签名区位置固定，套打预印刷单据纸不会错位。
 * · 单据费用印在合计上方，金额大写对的是含费用的合计——和欠款、销售额同一个数。
 *
 * 屏幕上不显示，由 useDocPrint().printDocument() 调起打印时才露出来。
 */
import { computed } from 'vue'
import { copyLabels, useDocPrint } from '../../composables/useDocPrint'
import { useSpecProfiles } from '../../composables/useSpecProfiles'
import { formatMoney, rmbUpper } from '../../utils/money'
import type { SalesOrder, SalesOrderItem } from '../../types'
import { conversionRowOf } from '../sales/salesDraft'
import { useColorLabel } from '../../composables/useColorLabel'

const { colorLabel } = useColorLabel()

const props = defineProps<{ order: SalesOrder }>()

const { companyInfo, settings } = useDocPrint()
const { describeRow } = useSpecProfiles()

const isReturn = computed(() => props.order.docType === 'RETURN')
const title = computed(() => (isReturn.value ? '销售退货单' : '销售出库单'))
const copies = computed(() => copyLabels('sales', settings.value.copies))
const items = computed(() => props.order.items ?? [])
const fees = computed(() => props.order.fees ?? [])
const blankRows = computed(() => Math.max(0, settings.value.minRows - items.value.length))
const totalQty = computed(() => Math.round(items.value.reduce((sum, item) => sum + item.qty, 0) * 10000) / 10000)
const goodsCents = computed(() => props.order.totalCents - props.order.feeCents)

const money = (cents: number) => formatMoney(cents / 100)
const signed = (cents: number) => `${cents > 0 ? '+' : cents < 0 ? '−' : ''}¥${formatMoney(Math.abs(cents) / 100)}`
/** 按档案规格匹配尺寸：item.spec 是「规格 + 品牌」，拿它去匹配，有品牌的编号永远算不出折合 */
function packText(item: SalesOrderItem) {
  return describeRow(conversionRowOf(item))?.boxText ?? ''
}

/** 注意事项按行编号；多联时补一句各联内容一致 */
const notes = computed(() => {
  const lines = isReturn.value ? [] : settings.value.salesNotes.split('\n').map(line => line.trim()).filter(Boolean)
  if (copies.value.length > 1) {
    lines.push(`本单一式${['', '一', '两', '三'][copies.value.length]}联，${copies.value.join('与')}内容一致。`)
  }
  return lines
})
</script>

<template>
  <Teleport to="body">
    <div class="doc-print-root">
      <section
        v-for="copy in copies" :key="copy" class="dp-page"
        :class="{ 'is-a5': settings.paper === 'A5' }"
      >
        <!-- 抬头照报价单：左公司、右单据名，下压一条深色线 -->
        <header class="dp-head">
          <div class="dp-brand">
            <h1 class="dp-company-name">{{ companyInfo.name }}</h1>
            <p v-if="companyInfo.contact" class="dp-company">{{ companyInfo.contact }}</p>
            <p v-if="companyInfo.address" class="dp-company is-sub">{{ companyInfo.address }}</p>
          </div>
          <div class="dp-head-right">
            <strong class="dp-title">{{ title }}</strong>
            <span v-if="copy" class="dp-copy">{{ copy }}</span>
          </div>
        </header>

        <div class="dp-info">
          <div class="dp-kv">
            <span>客户：<b>{{ order.customerName || '—' }}</b></span>
            <span v-if="order.recipientPhone">电话：<span class="dp-num">{{ order.recipientPhone }}</span></span>
          </div>
          <div class="dp-kv dp-right">
            <span>单号：<b class="dp-num">{{ order.orderNo }}</b></span>
            <span>日期：<span class="dp-num">{{ order.date }}</span></span>
          </div>
          <!-- 散客是系统内置的共用地址，没有真实地址可印；空一格保持两列对齐 -->
          <div class="dp-kv"><span v-if="!order.isWalkIn || order.address">送货地址：{{ order.address || '—' }}</span></div>
          <div class="dp-kv dp-right">
            <span>收货人：{{ order.recipient || '—' }}</span>
            <span>经手人：{{ order.createdByName || '—' }}</span>
          </div>
          <template v-if="isReturn">
            <div class="dp-kv"><span>退货原因：{{ order.reason || '—' }}</span></div>
            <div class="dp-kv dp-right">
              <span v-if="order.returnSourceNos.length">原单：<span class="dp-num">{{ order.returnSourceNos.join('、') }}</span></span>
            </div>
          </template>
        </div>

        <table class="dp-table">
          <colgroup>
            <col style="width: 7%"><col style="width: 13%"><col style="width: 12%"><col style="width: 9%"><col style="width: 6%">
            <col style="width: 9%"><col style="width: 10%"><col style="width: 10%"><col style="width: 12%"><col>
          </colgroup>
          <thead>
            <tr>
              <th class="c">序</th><th>编号</th><th>规格</th><th class="c">色号</th><th class="c">单位</th>
              <th class="r">{{ isReturn ? '退货量' : '数量' }}</th><th class="r">折合</th><th class="r">单价</th>
              <th class="r">{{ isReturn ? '退款' : '金额' }}</th><th>备注</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(item, index) in items" :key="item.id">
              <td class="c">{{ index + 1 }}</td>
              <td class="dp-num">{{ item.code }}</td>
              <td>{{ item.spec }}</td>
              <td class="c dp-num">{{ colorLabel(item.colorCode) }}</td>
              <td class="c">{{ item.unit }}</td>
              <td class="r">{{ item.qty.toLocaleString() }}</td>
              <td class="r">{{ packText(item) }}</td>
              <td class="r">{{ money(item.priceCents) }}</td>
              <td class="r">{{ money(item.amountCents) }}</td>
              <td>{{ item.remark }}</td>
            </tr>
            <tr v-for="n in blankRows" :key="`blank-${n}`" aria-hidden="true">
              <td v-for="c in 10" :key="c"></td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <td></td><td colspan="4">合计</td>
              <td class="r">{{ totalQty.toLocaleString() }}</td><td></td><td></td>
              <td class="r">{{ money(goodsCents) }}</td><td></td>
            </tr>
          </tfoot>
        </table>

        <div class="dp-totals">
          <div v-if="settings.showAmountInWords" class="dp-words">金额大写：<b>{{ rmbUpper(order.totalCents) }}</b></div>
          <div v-else></div>
          <div class="dp-sum">
            <template v-if="fees.length">
              <div class="dp-sum-row"><span>货款</span><span class="dp-num">¥{{ money(goodsCents) }}</span></div>
              <div v-for="(fee, index) in fees" :key="index" class="dp-sum-row">
                <span>{{ fee.name }}</span><span class="dp-num">{{ signed(fee.amountCents) }}</span>
              </div>
            </template>
            <div class="dp-sum-row is-grand">
              <span>{{ isReturn ? '退款合计' : '合计' }}</span><span class="dp-num">¥{{ money(order.totalCents) }}</span>
            </div>
          </div>
        </div>

        <div class="dp-signs">
          <span>制单：{{ order.createdByName || '—' }}</span>
          <template v-if="isReturn">
            <span>收货：<i class="dp-line"></i></span>
            <span>客户签字：<i class="dp-line"></i></span>
          </template>
          <template v-else>
            <span>发货：<i class="dp-line"></i></span>
            <span>送货：<i class="dp-line"></i></span>
            <span>客户签收：<i class="dp-line"></i></span>
          </template>
        </div>

        <div v-if="order.remark || notes.length" class="dp-notes">
          <p v-if="order.remark">备注：{{ order.remark }}</p>
          <p v-for="(note, index) in notes" :key="index">{{ index === 0 ? '注意事项：' : '' }}{{ index + 1 }}. {{ note }}</p>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style src="./doc-print.css"></style>
