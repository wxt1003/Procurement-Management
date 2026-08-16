<script setup lang="ts">
import { computed } from 'vue'
import Pagination from '../layout/Pagination.vue'
import {
  PURCHASE_STOCK_LABELS as SL,
  isPurchaseRecordEditable as isRecordEditable,
  purchaseRecordLockReason as recordLockReason,
  supplierTypeLabel,
  supplierTypeStyle,
  formatSignedCurrency,
  type PurchaseFilterState,
} from '../../domain/purchasePresentation'
import type { PurchaseRecord, QtyDirection, StockStatus } from '../../types'

const props = defineProps<{
  records: PurchaseRecord[]
  selected: PurchaseRecord[]
  loading: boolean
  total: number
  page: number
  pageSize: number
  totalPages: number
  totalQty: number
  totalSub: number
  filters?: PurchaseFilterState
  formatSpecDisplay: (spec: string, specUnit?: string | null) => string
  formatSignedNumber: (value: number, digits?: number) => string
  purchaseQuantityCopyText: (row: PurchaseRecord) => string
  purchaseNoteCopyText: (row: PurchaseRecord) => string
  copyPurchaseCell: (value: unknown, label: string) => void | Promise<void>
}>()

const emit = defineEmits<{
  'update:selected': [value: PurchaseRecord[]]
  rowContextmenu: [row: PurchaseRecord, event: MouseEvent]
  cycleStock: [row: PurchaseRecord]
  cyclePay: [row: PurchaseRecord]
  edit: [row: PurchaseRecord]
  remove: [row: PurchaseRecord]
  page: [value: number]
  pageSize: [value: number]
  filterStock: [value: StockStatus | null]
  filterPay: [value: 0 | 1 | null]
  filterQtyDirection: [value: QtyDirection | null]
  copySelected: []
  refresh: []
}>()

const isAllSelected = computed(() => {
  return props.records.length > 0 && props.selected.length === props.records.length
})

function toggleSelectAll(e: Event) {
  const target = e.target as HTMLInputElement
  if (target.checked) {
    emit('update:selected', [...props.records])
  } else {
    emit('update:selected', [])
  }
}

function toggleRowSelect(row: PurchaseRecord) {
  const exists = props.selected.some(r => r.id === row.id)
  if (exists) {
    emit('update:selected', props.selected.filter(r => r.id !== row.id))
  } else {
    emit('update:selected', [...props.selected, row])
  }
}

function isRowSelected(row: PurchaseRecord) {
  return props.selected.some(r => r.id === row.id)
}

const inStockCount = computed(() => props.records.filter(r => r.stockStatus === 1).length)
const unstockedCount = computed(() => props.records.filter(r => r.stockStatus === 0).length)
const invoicedCount = computed(() => props.records.filter(r => r.stockStatus === 2).length)

const paidCount = computed(() => props.records.filter(r => r.payStatus === 1).length)
const unpaidCount = computed(() => props.records.filter(r => r.payStatus === 0).length)

const purchaseCount = computed(() => props.records.filter(r => r.qty > 0).length)
const returnCount = computed(() => props.records.filter(r => r.qty < 0).length)

function getPaymentTooltip(r: PurchaseRecord): string {
  if (r.payStatus !== 1) {
    return '待付款 (点击登记付款)'
  }
  const method = r.payMethod ? `付款方式: ${r.payMethod}` : '付款方式: 未记录'
  const amountVal = r.payAmount != null ? r.payAmount : r.subtotal
  const amount = `付款金额: ¥${Number(amountVal).toFixed(2)}`
  const time = `付款时间: ${r.payDate || r.date || '未记录'}`
  return `${method}\n${amount}\n${time}\n(点击可撤销付款)`
}
</script>

<template>
  <div class="fb-grid-container">
    <!-- Toolbar with Quick Segment Filters -->
    <div class="fb-grid-toolbar">
      <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap">
        <strong style="font-size: 13px">进货明细记录</strong>

        <!-- ① 入库状态分段快选块 -->
        <div class="fb-segment-group" title="快速筛选入库状态">
          <button
            type="button"
            class="fb-segment-btn"
            :class="{ active: filters?.stockStatus == null }"
            @click="emit('filterStock', null)"
          >
            <span>全部</span>
            <span class="fb-segment-badge">{{ records.length }}</span>
          </button>
          <button
            type="button"
            class="fb-segment-btn"
            :class="{ active: filters?.stockStatus === 1, 'tone-success': filters?.stockStatus === 1 }"
            @click="emit('filterStock', 1)"
          >
            <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--green-500, #59BA8B)"></span>
            <span>已入库</span>
            <span class="fb-segment-badge">{{ inStockCount }}</span>
          </button>
          <button
            type="button"
            class="fb-segment-btn"
            :class="{ active: filters?.stockStatus === 0, 'tone-warning': filters?.stockStatus === 0 }"
            @click="emit('filterStock', 0)"
          >
            <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--orange-500, #E86C13)"></span>
            <span>未入库</span>
            <span class="fb-segment-badge">{{ unstockedCount }}</span>
          </button>
          <button
            type="button"
            class="fb-segment-btn"
            :class="{ active: filters?.stockStatus === 2 }"
            @click="emit('filterStock', 2)"
          >
            <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--blue-500, #33A1FF)"></span>
            <span>已打单</span>
            <span class="fb-segment-badge">{{ invoicedCount }}</span>
          </button>
        </div>

        <div class="fb-toolbar-divider"></div>

        <!-- ② 付款状态分段快选块 -->
        <div class="fb-segment-group" title="快速筛选付款状态">
          <button
            type="button"
            class="fb-segment-btn"
            :class="{ active: filters?.payStatus == null }"
            @click="emit('filterPay', null)"
          >
            <span>全部</span>
            <span class="fb-segment-badge">{{ records.length }}</span>
          </button>
          <button
            type="button"
            class="fb-segment-btn"
            :class="{ active: filters?.payStatus === 1, 'tone-success': filters?.payStatus === 1 }"
            @click="emit('filterPay', 1)"
          >
            <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--green-500, #59BA8B)"></span>
            <span>已付款</span>
            <span class="fb-segment-badge">{{ paidCount }}</span>
          </button>
          <button
            type="button"
            class="fb-segment-btn"
            :class="{ active: filters?.payStatus === 0, 'tone-danger': filters?.payStatus === 0 }"
            @click="emit('filterPay', 0)"
          >
            <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--red-500, #E03636)"></span>
            <span>待付款</span>
            <span class="fb-segment-badge">{{ unpaidCount }}</span>
          </button>
        </div>

        <div class="fb-toolbar-divider"></div>

        <!-- ③ 业务类型分段快选块 -->
        <div class="fb-segment-group" title="快速筛选进货/退货类型">
          <button
            type="button"
            class="fb-segment-btn"
            :class="{ active: filters?.qtyDirection == null }"
            @click="emit('filterQtyDirection', null)"
          >
            <span>全部</span>
            <span class="fb-segment-badge">{{ records.length }}</span>
          </button>
          <button
            type="button"
            class="fb-segment-btn"
            :class="{ active: filters?.qtyDirection === 'in', 'tone-success': filters?.qtyDirection === 'in' }"
            @click="emit('filterQtyDirection', 'in')"
          >
            <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--green-500, #59BA8B)"></span>
            <span>进货</span>
            <span class="fb-segment-badge">{{ purchaseCount }}</span>
          </button>
          <button
            type="button"
            class="fb-segment-btn"
            :class="{ active: filters?.qtyDirection === 'out', 'tone-danger': filters?.qtyDirection === 'out' }"
            @click="emit('filterQtyDirection', 'out')"
          >
            <span style="width: 5px; height: 5px; border-radius: 50%; background: var(--red-500, #E03636)"></span>
            <span>退货</span>
            <span class="fb-segment-badge">{{ returnCount }}</span>
          </button>
        </div>

        <span style="color: var(--text-faint, #999999); font-size: 11px">共 {{ total }} 笔</span>
        <span v-if="selected.length > 0" class="fb-chip" style="color: var(--blue-600, #1E8AE6)">
          已选 {{ selected.length }} 项
        </span>
      </div>

      <div style="display: flex; gap: 6px; align-items: center">
        <button
          v-if="selected.length > 0"
          type="button"
          class="fb-btn sm"
          title="复制已选记录 (F3)"
          @click="emit('copySelected')"
        >
          <i class="ti ti-copy"></i> 复制已选
        </button>
        <button
          type="button"
          class="fb-btn sm"
          title="刷新最新数据"
          @click="emit('refresh')"
        >
          <i class="ti ti-refresh"></i> 刷新
        </button>
      </div>
    </div>

    <!-- Table Container -->
    <div class="fb-table-wrap">
      <table class="fb-table">
        <thead>
          <tr>
            <th style="width: 36px; text-align: center">
              <input
                type="checkbox"
                :checked="isAllSelected"
                @change="toggleSelectAll"
              />
            </th>
            <th style="width: 110px">进货日期</th>
            <th style="width: 160px">商品编号</th>
            <th>供货商名称</th>
            <th>规格型号</th>
            <th style="width: 50px">单位</th>
            <th style="text-align: right">进货数量</th>
            <th style="text-align: right">进货单价</th>
            <th style="text-align: right">小计金额</th>
            <th style="text-align: center; width: 90px">入库状态</th>
            <th style="text-align: center; width: 100px">付款状态</th>
            <th>收货仓位</th>
            <th>备注说明</th>
            <th style="width: 80px; text-align: center">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="loading && records.length === 0">
            <td colspan="14" style="text-align: center; padding: 30px; color: var(--text-faint, #999999)">
              正在加载记录...
            </td>
          </tr>
          <tr v-else-if="records.length === 0">
            <td colspan="14" style="text-align: center; padding: 30px; color: var(--text-faint, #999999)">
              暂无匹配进货明细记录
            </td>
          </tr>
          <tr
            v-for="r in records"
            :key="r.id"
            :class="{ selected: isRowSelected(r), 'is-return-row': r.qty < 0 }"
            @contextmenu.prevent="emit('rowContextmenu', r, $event)"
          >
            <!-- Checkbox -->
            <td style="text-align: center">
              <input
                type="checkbox"
                :checked="isRowSelected(r)"
                @change="toggleRowSelect(r)"
              />
            </td>

            <!-- Date -->
            <td class="tnum">{{ r.date }}</td>

            <!-- Code -->
            <td>
              <div class="copyable-cell">
                <div style="display: flex; align-items: center; gap: 4px; min-width: 0">
                  <strong class="tnum" style="color: var(--text, #171717)">{{ r.code }}</strong>
                  <span
                    v-if="r.qty < 0"
                    style="font-size: 9.5px; color: var(--red-600, #C72525); background: var(--red-50, #FFF1F1); border: 1px solid rgba(224,54,54,0.3); border-radius: 3px; padding: 0 3px; font-weight: 600"
                  >
                    退货
                  </span>
                </div>
                <button
                  type="button"
                  class="cell-copy-btn"
                  title="复制编号"
                  @click.stop="copyPurchaseCell(r.code, '商品编号')"
                >
                  <i class="ti ti-copy"></i>
                </button>
              </div>
            </td>

            <!-- Supplier -->
            <td>
              <div class="copyable-cell">
                <span class="pv-supplier-cell">
                  <span
                    v-if="r.supplierType"
                    class="supplier-kind"
                    :style="supplierTypeStyle(r.supplierType)"
                  >
                    {{ supplierTypeLabel(r.supplierType) }}
                  </span>
                  <span class="supplier-name">{{ r.supplierName }}</span>
                </span>
                <button
                  type="button"
                  class="cell-copy-btn"
                  title="复制供货商"
                  @click.stop="copyPurchaseCell(r.supplierName, '供货商')"
                >
                  <i class="ti ti-copy"></i>
                </button>
              </div>
            </td>

            <!-- Spec -->
            <td>
              <div class="copyable-cell">
                <span class="goods-spec" style="color: var(--text-muted, #7C7C7C)">
                  {{ formatSpecDisplay(r.spec, r.specUnit) || '—' }}
                </span>
                <button
                  v-if="r.spec"
                  type="button"
                  class="cell-copy-btn"
                  title="复制规格"
                  @click.stop="copyPurchaseCell(formatSpecDisplay(r.spec, r.specUnit), '规格')"
                >
                  <i class="ti ti-copy"></i>
                </button>
              </div>
            </td>

            <!-- Unit -->
            <td>{{ r.unit }}</td>

            <!-- Qty -->
            <td
              class="num-cell"
              :style="{ fontWeight: 600, color: r.qty < 0 ? 'var(--red-600, #C72525)' : 'var(--text, #171717)' }"
            >
              <div class="copyable-cell" style="justify-content: flex-end">
                <span>{{ formatSignedNumber(r.qty) }}</span>
                <button
                  type="button"
                  class="cell-copy-btn"
                  title="复制数量"
                  @click.stop="copyPurchaseCell(r.qty, '进货数量')"
                >
                  <i class="ti ti-copy"></i>
                </button>
              </div>
            </td>

            <!-- Price -->
            <td class="num-cell">
              <div class="copyable-cell" style="justify-content: flex-end">
                <span>¥{{ Number(r.price).toFixed(2) }}</span>
                <button
                  type="button"
                  class="cell-copy-btn"
                  title="复制单价"
                  @click.stop="copyPurchaseCell(r.price, '进货单价')"
                >
                  <i class="ti ti-copy"></i>
                </button>
              </div>
            </td>

            <!-- Subtotal -->
            <td
              class="num-cell"
              :style="{ fontWeight: 700, color: r.qty < 0 ? 'var(--red-600, #C72525)' : 'var(--text, #171717)' }"
            >
              <div class="copyable-cell" style="justify-content: flex-end">
                <span>{{ formatSignedCurrency(r.subtotal) }}</span>
                <button
                  type="button"
                  class="cell-copy-btn"
                  title="复制小计"
                  @click.stop="copyPurchaseCell(r.subtotal, '小计金额')"
                >
                  <i class="ti ti-copy"></i>
                </button>
              </div>
            </td>

            <!-- Stock Status (Clickable Pill) -->
            <td style="text-align: center">
              <span
                class="fb-status-pill"
                :class="r.stockStatus === 1 ? 'success' : (r.stockStatus === 2 ? 'info' : 'warning')"
                title="点击直接流转入库状态"
                @click="emit('cycleStock', r)"
              >
                <span class="dot"></span>
                {{ SL[r.stockStatus] }}
              </span>
            </td>

            <!-- Payment Status (Clickable Pill with Payment Details Tooltip) -->
            <td style="text-align: center">
              <span
                class="fb-status-pill"
                :class="r.payStatus === 1 ? 'success' : 'danger'"
                v-tooltip.top="getPaymentTooltip(r)"
                @click="emit('cyclePay', r)"
              >
                <span class="dot"></span>
                {{ r.payStatus === 1 ? '已付款' : '未付款' }}
              </span>
            </td>

            <!-- Address -->
            <td style="color: var(--text-muted, #7C7C7C); max-width: 140px; overflow: hidden; text-overflow: ellipsis">
              {{ r.address || '—' }}
            </td>

            <!-- Remark -->
            <td style="color: var(--text-faint, #999999); max-width: 140px; overflow: hidden; text-overflow: ellipsis">
              {{ r.remark || '—' }}
            </td>

            <!-- Actions -->
            <td style="text-align: center">
              <div style="display: flex; gap: 4px; justify-content: center">
                <button
                  v-if="isRecordEditable(r)"
                  type="button"
                  class="fb-btn sm"
                  title="载入上方进行编辑"
                  @click.stop="emit('edit', r)"
                >
                  <i class="ti ti-pencil"></i>
                </button>
                <button
                  v-else
                  type="button"
                  class="fb-btn sm"
                  disabled
                  :title="`${recordLockReason(r)}状态下不可直接编辑`"
                  style="opacity: 0.4; cursor: not-allowed"
                >
                  <i class="ti ti-lock"></i>
                </button>
                <button
                  type="button"
                  class="fb-btn sm"
                  title="删除"
                  style="color: var(--red-600, #C72525)"
                  @click.stop="emit('remove', r)"
                >
                  <i class="ti ti-trash"></i>
                </button>
              </div>
            </td>
          </tr>
        </tbody>

        <!-- Footer Summary Row -->
        <tfoot>
          <tr>
            <td></td>
            <td colspan="5" style="text-align: left">本页记录合计汇总（共 {{ totalPages }} 页）</td>
            <td class="num-cell">{{ formatSignedNumber(totalQty) }}</td>
            <td></td>
            <td class="num-cell" style="color: var(--primary-bg, #171717)">
              {{ formatSignedCurrency(totalSub) }}
            </td>
            <td colspan="5"></td>
          </tr>
        </tfoot>
      </table>
    </div>

    <!-- Pagination -->
    <Pagination
      :total="total"
      :page="page"
      :page-size="pageSize"
      @change="emit('page', $event)"
      @update:page-size="emit('pageSize', $event)"
    />
  </div>
</template>

