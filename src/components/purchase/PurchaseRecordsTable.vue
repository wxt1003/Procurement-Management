<script setup lang="ts">
import DataTable, { type DataTableRowContextMenuEvent } from 'primevue/datatable'
import Column from 'primevue/column'
import ColumnGroup from 'primevue/columngroup'
import Row from 'primevue/row'
import Pagination from '../layout/Pagination.vue'
import { PURCHASE_STOCK_LABELS as SL, isPurchaseRecordEditable as isRecordEditable, purchaseRecordLockReason as recordLockReason, supplierTypeLabel, supplierTypeStyle } from '../../domain/purchasePresentation'
import type { PurchaseRecord } from '../../types'

defineProps<{
  records: PurchaseRecord[]
  selected: PurchaseRecord[]
  loading: boolean
  total: number
  page: number
  pageSize: number
  totalPages: number
  totalQty: number
  totalSub: number
  formatSpecDisplay: (spec: string, specUnit?: string | null) => string
  formatSignedNumber: (value: number, digits?: number) => string
  purchaseQuantityCopyText: (row: PurchaseRecord) => string
  purchaseNoteCopyText: (row: PurchaseRecord) => string
  copyPurchaseCell: (value: unknown, label: string) => void | Promise<void>
}>()

const emit = defineEmits<{
  'update:selected': [value: PurchaseRecord[]]
  rowContextmenu: [event: DataTableRowContextMenuEvent]
  cycleStock: [row: PurchaseRecord]
  cyclePay: [row: PurchaseRecord]
  edit: [row: PurchaseRecord]
  remove: [row: PurchaseRecord]
  page: [value: number]
  pageSize: [value: number]
}>()
</script>

<template>    <div class="pv-table-wrap">
    <DataTable
      :selection="selected" @update:selection="emit('update:selected', $event)"
      :value="records"
      :loading="loading"
      data-key="id"
      size="small"
      scrollable
      scroll-height="flex"
      :row-hover="true"
      context-menu
      :row-class="(data: PurchaseRecord) => data.qty < 0 ? 'row-return' : ''"
      @row-contextmenu="emit('rowContextmenu', $event)"
      class="pv-datatable"
    >
      <template #empty>
        <div class="pv-empty">暂无数据</div>
      </template>
      <template #loading>
        <div class="pv-empty">加载中…</div>
      </template>

      <Column selection-mode="multiple" header-style="width:36px" />
      <Column field="date" header="进货日期" style="width:120px">
        <template #body="{ data }">
          <span class="purchase-date-cell">{{ data.date }}</span>
        </template>
      </Column>
      <Column field="supplierName" header="供货商" style="width:auto">
        <template #body="{ data }">
          <div class="copyable-cell">
            <span class="pv-supplier-cell">
              <span
                class="supplier-kind"
                :style="supplierTypeStyle(data.supplierType)"
                v-tooltip.top="data.supplierType ? supplierTypeLabel(data.supplierType) : '供货商'"
              >
                {{ data.supplierType ? supplierTypeLabel(data.supplierType) : '供货商' }}
              </span>
              <span class="supplier-name">{{ data.supplierName }}</span>
            </span>
            <button
              v-if="data.supplierName"
              type="button"
              class="cell-copy-btn"
              aria-label="复制供货商"
              title="复制供货商"
              @click.stop="copyPurchaseCell(data.supplierName, '供货商')"
            >
              <i class="ti ti-copy"></i>
            </button>
          </div>
        </template>
      </Column>
      <Column field="code" header="编号" style="width:220px">
        <template #body="{ data }">
          <div class="copyable-cell">
            <span class="goods-code pv-mono pv-semibold-number">{{ data.code }}</span>
            <button
              v-if="data.code"
              type="button"
              class="cell-copy-btn"
              aria-label="复制编号"
              title="复制编号"
              @click.stop="copyPurchaseCell(data.code, '编号')"
            >
              <i class="ti ti-copy"></i>
            </button>
          </div>
        </template>
      </Column>
      <Column field="spec" header="规格" style="width:140px">
        <template #body="{ data }">
          <div class="copyable-cell">
            <span class="goods-spec" :class="{ 'pv-muted': !data.spec }">{{ formatSpecDisplay(data.spec, data.specUnit) || '—' }}</span>
            <button
              v-if="formatSpecDisplay(data.spec, data.specUnit)"
              type="button"
              class="cell-copy-btn"
              aria-label="复制规格"
              title="复制规格"
              @click.stop="copyPurchaseCell(formatSpecDisplay(data.spec, data.specUnit), '规格')"
            >
              <i class="ti ti-copy"></i>
            </button>
          </div>
        </template>
      </Column>
      <Column field="qty" header="数量(单位)" style="width:100px" header-style="text-align:left" body-style="text-align:left">
        <template #body="{ data }">
          <div class="copyable-cell">
            <span class="qty-cell pv-num" :class="{ 'pv-negative-number': Number(data.qty) < 0 }">
              <span class="pv-semibold-number">{{ formatSignedNumber(data.qty) }}</span>
              <span class="qty-unit">{{ data.unit }}</span>
            </span>
            <button
              type="button"
              class="cell-copy-btn"
              aria-label="复制数量和单位"
              title="复制数量和单位"
              @click.stop="copyPurchaseCell(purchaseQuantityCopyText(data), '数量和单位')"
            >
              <i class="ti ti-copy"></i>
            </button>
          </div>
        </template>
      </Column>
      <Column field="price" header="单价" style="width:96px" header-style="text-align:left" body-style="text-align:left">
        <template #body="{ data }">
          <div class="copyable-cell">
            <span class="pv-num pv-price">¥{{ Number(data.price).toFixed(2) }}</span>
            <button
              type="button"
              class="cell-copy-btn"
              aria-label="复制单价"
              title="复制单价"
              @click.stop="copyPurchaseCell(Number(data.price).toFixed(2), '单价')"
            >
              <i class="ti ti-copy"></i>
            </button>
          </div>
        </template>
      </Column>
      <Column field="subtotal" header="小计" style="width:120px" header-style="text-align:left" body-style="text-align:left">
        <template #body="{ data }">
          <div class="copyable-cell">
            <strong class="pv-num pv-subtotal pv-semibold-number" :class="{ 'pv-negative-number': Number(data.subtotal) < 0 }">¥{{ formatSignedNumber(data.subtotal, 2) }}</strong>
            <button
              type="button"
              class="cell-copy-btn"
              aria-label="复制小计"
              title="复制小计"
              @click.stop="copyPurchaseCell(Number(data.subtotal).toFixed(2), '小计')"
            >
              <i class="ti ti-copy"></i>
            </button>
          </div>
        </template>
      </Column>
      <Column header="入库状态" style="width:112px" header-class="pv-header-center" header-style="text-align:center" body-style="text-align:center">
        <template #body="{ data }">
          <div class="status-stack">
            <button
              type="button"
              class="status-pill status-pill--stock"
              :class="`status-pill--stock-${data.stockStatus}`"
              title="点击切换"
              @click="emit('cycleStock', data)"
            >
              {{ SL[data.stockStatus] }}
            </button>
          </div>
        </template>
      </Column>
      <Column header="付款状态" style="width:136px" header-class="pv-header-center" header-style="text-align:center" body-style="text-align:center">
        <template #body="{ data }">
          <div class="status-stack">
            <button
              v-if="data.payStatus !== 1"
              type="button"
              class="status-pill status-pill--pay-unpaid"
              title="Set paid"
              @click="emit('cyclePay', data)"
            >
              未付款
            </button>
            <div v-else class="paid-info" title="点击撤销付款" @click="emit('cyclePay', data)">
              <strong class="paid-amount">¥{{ data.payAmount?.toFixed(2) }}<span v-if="data.payMethod" class="paid-method">（{{ data.payMethod }}）</span></strong>
              <span v-if="data.payDate" class="paid-date">{{ data.payDate }}</span>
            </div>
          </div>
        </template>
      </Column>
      <Column header="备注 / 地址" style="min-width:284px">
        <template #body="{ data }">
          <div class="note-cell">
            <div class="copyable-cell copyable-cell--note">
              <div class="note-text">
                <span class="note-address" :class="{ 'pv-muted': !data.address }">{{ data.address || '—' }}</span>
                <span v-if="data.remark" class="note-remark">{{ data.remark }}</span>
              </div>
              <button
                v-if="purchaseNoteCopyText(data)"
                type="button"
                class="cell-copy-btn"
                aria-label="复制备注和地址"
                title="复制备注和地址"
                @click.stop="copyPurchaseCell(purchaseNoteCopyText(data), '备注和地址')"
              >
                <i class="ti ti-copy"></i>
              </button>
            </div>
            <div class="action-button-row">
              <button
                v-if="isRecordEditable(data)"
                type="button"
                class="row-action-btn"
                aria-label="编辑"
                title="编辑"
                @click.stop="emit('edit', data)"
              >
                <i class="ti ti-edit"></i>
              </button>
              <button
                v-else
                type="button"
                class="row-action-btn row-action-btn--disabled"
                aria-label="不可编辑"
                disabled
                :title="`${recordLockReason(data)}状态下，不可编辑`"
              >
                <i class="ti ti-lock"></i>
              </button>
              <button
                type="button"
                class="row-action-btn row-action-btn--danger"
                aria-label="删除"
                title="删除"
                @click.stop="emit('remove', data)"
              >
                <i class="ti ti-trash"></i>
              </button>
            </div>
          </div>
        </template>
      </Column>

      <!-- Footer summary row for the visible page -->
      <ColumnGroup type="footer">
        <Row>
          <Column :footer="`本页合计（共 ${totalPages} 页）：`" :colspan="5" footer-style="text-align:right" />
          <Column :footer="formatSignedNumber(totalQty)" />
          <Column :colspan="1" />
          <Column :footer="`¥${formatSignedNumber(totalSub, 2)}`" footer-style="color:#2b5797;font-weight:700" />
          <Column :colspan="3" />
        </Row>
      </ColumnGroup>
    </DataTable>
  </div>

  <Pagination
    :total="total"
    :page="page"
    :pageSize="pageSize"
    @change="emit('page', $event)"
    @update:pageSize="emit('pageSize', $event)"
  />
</template>
