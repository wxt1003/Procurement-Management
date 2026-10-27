<script setup lang="ts">
/**
 * 采购入库单 / 采购退货单的打印版式（原型 m5-print.html「采购入库单」）。
 *
 * 入库单主要给内部存档和供应商对账用，不给客户，所以比销售单多印两样：
 * **开单量 vs 实收量的差异（带差异原因）**、**审核人**。采购退货单没有开单量，印退货量。
 *
 * 入库单印库位（2026-10-27）：分放到几处的逐处带数量，如「A-01 80、B-02 40」。
 *
 * 进价按「看成本」权限在后端脱敏：拿到的是 null 就整列不印（不印一列空格子），
 * 金额也跟着不印——没权限的人打出来的单子上不该有进价。
 */
import { computed } from 'vue'
import { copyLabels, useDocPrint } from '../../composables/useDocPrint'
import { formatMoney } from '../../utils/money'
import type { StockInboundOrder } from '../../types'
import { useColorLabel } from '../../composables/useColorLabel'
import { inboundLocationText } from '../../domain/inboundReview'

const { colorLabel } = useColorLabel()

const props = defineProps<{ order: StockInboundOrder }>()

const { companyInfo, settings } = useDocPrint()

const isIn = computed(() => props.order.docType === 'IN')
const title = computed(() => ({ IN: '采购入库单', RETURN: '采购退货单', REVERSAL: '入库红冲单' }[props.order.docType] ?? '采购入库单'))
const copies = computed(() => copyLabels('inbound', settings.value.copies))
const items = computed(() => props.order.items ?? [])
/** 后端脱敏后 price 是 null（类型上写的是 number） */
const showPrice = computed(() => items.value.every(item => item.price != null))
const columnCount = computed(() => (isIn.value ? 10 : 7) + (showPrice.value ? 2 : 0))
const blankRows = computed(() => Math.max(0, settings.value.minRows - items.value.length))

const sum = (pick: (item: (typeof items.value)[number]) => number) =>
  Math.round(items.value.reduce((total, item) => total + pick(item), 0) * 10000) / 10000
const totalOrdered = computed(() => sum(item => item.orderedQty))
const totalReceived = computed(() => sum(item => item.receivedQty))
const totalDiff = computed(() => sum(item => item.diffQty))
/** 按分算再合计，避免浮点：金额 = 实收 × 进价 */
const lineCents = (item: (typeof items.value)[number]) => Math.round(item.receivedQty * Number(item.price) * 100)
const totalCents = computed(() => items.value.reduce((total, item) => total + lineCents(item), 0))

const money = (cents: number) => formatMoney(cents / 100)
const diffText = (qty: number) => (qty === 0 ? '—' : qty > 0 ? `+${qty}` : String(qty))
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
            <p class="dp-company is-sub">{{ order.warehouseName }}</p>
          </div>
          <div class="dp-head-right">
            <strong class="dp-title">{{ title }}</strong>
            <span v-if="copy" class="dp-copy">{{ copy }}</span>
          </div>
        </header>

        <div class="dp-info">
          <div class="dp-kv">
            <span>供应商：<b>{{ order.supplierName || '—' }}</b></span>
            <span>仓库：{{ order.warehouseName || '—' }}</span>
          </div>
          <div class="dp-kv dp-right">
            <span>单号：<b class="dp-num">{{ order.orderNo }}</b></span>
            <span>日期：<span class="dp-num">{{ order.date }}</span></span>
          </div>
          <template v-if="!isIn">
            <div class="dp-kv"><span>{{ order.docType === 'RETURN' ? '退货原因' : '红冲原因' }}：{{ order.reason || '—' }}</span></div>
            <div class="dp-kv dp-right">
              <span v-if="order.sourceOrderNo">原单：<span class="dp-num">{{ order.sourceOrderNo }}</span></span>
            </div>
          </template>
        </div>

        <table class="dp-table">
          <thead>
            <tr>
              <th class="c" style="width: 6%">序</th>
              <th :style="{ width: isIn ? '11%' : '12%' }">编号</th>
              <th :style="{ width: isIn ? '10%' : '11%' }">规格</th>
              <th class="c" style="width: 8%">色号</th>
              <th v-if="isIn" style="width: 11%">库位</th>
              <th class="c" style="width: 6%">单位</th>
              <template v-if="isIn">
                <th class="r" style="width: 8%">开单量</th>
                <th class="r" style="width: 8%">实收量</th>
                <th class="r" style="width: 6%">差异</th>
              </template>
              <th v-else class="r" style="width: 10%">{{ order.docType === 'RETURN' ? '退货量' : '冲回量' }}</th>
              <template v-if="showPrice">
                <th class="r" :style="{ width: isIn ? '8%' : '9%' }">进价</th>
                <th class="r" :style="{ width: isIn ? '10%' : '11%' }">金额</th>
              </template>
              <th>{{ isIn ? '差异原因' : '备注' }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(item, index) in items" :key="item.id">
              <td class="c">{{ index + 1 }}</td>
              <td class="dp-num">{{ item.code }}</td>
              <td>{{ item.spec }}</td>
              <td class="c dp-num">{{ colorLabel(item.colorCode) }}</td>
              <td v-if="isIn" class="wrap">{{ inboundLocationText(item) }}</td>
              <td class="c">{{ item.unit }}</td>
              <template v-if="isIn">
                <td class="r">{{ item.orderedQty.toLocaleString() }}</td>
                <td class="r">{{ item.receivedQty.toLocaleString() }}</td>
                <td class="r">{{ diffText(item.diffQty) }}</td>
              </template>
              <td v-else class="r">{{ item.receivedQty.toLocaleString() }}</td>
              <template v-if="showPrice">
                <td class="r">{{ formatMoney(Number(item.price)) }}</td>
                <td class="r">{{ money(lineCents(item)) }}</td>
              </template>
              <td class="wrap">{{ isIn ? item.diffReason : item.remark }}</td>
            </tr>
            <tr v-for="n in blankRows" :key="`blank-${n}`" aria-hidden="true">
              <td v-for="c in columnCount" :key="c"></td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <td></td><td :colspan="isIn ? 5 : 4">合计</td>
              <template v-if="isIn">
                <td class="r">{{ totalOrdered.toLocaleString() }}</td>
                <td class="r">{{ totalReceived.toLocaleString() }}</td>
                <td class="r">{{ diffText(totalDiff) }}</td>
              </template>
              <td v-else class="r">{{ totalReceived.toLocaleString() }}</td>
              <template v-if="showPrice">
                <td></td>
                <td class="r">{{ money(totalCents) }}</td>
              </template>
              <td></td>
            </tr>
          </tfoot>
        </table>

        <div class="dp-totals">
          <div>入库时间：<span class="dp-num">{{ order.approvedAt || order.createdAt || '—' }}</span></div>
          <div v-if="showPrice" class="dp-sum">
            <div class="dp-sum-row is-grand"><span>合计金额</span><span class="dp-num">¥{{ money(totalCents) }}</span></div>
          </div>
        </div>

        <div class="dp-signs">
          <span>采购制单：{{ order.submittedByName || '' }}<i v-if="!order.submittedByName" class="dp-line"></i></span>
          <span>点货：<i class="dp-line"></i></span>
          <span>审核入库：{{ order.approvedByName || '—' }}</span>
          <span>仓管签字：<i class="dp-line"></i></span>
        </div>

        <div class="dp-notes">
          <p v-if="order.remark">备注：{{ order.remark }}</p>
          <p v-if="isIn">本单由进货记录经审核过账生成，实收量为库存入账依据。差异行须经供应商确认后方可对账结算。</p>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style src="./doc-print.css"></style>
