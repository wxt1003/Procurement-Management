<script setup lang="ts">
import Button from 'primevue/button'
import InputNumber from 'primevue/inputnumber'
import Select from 'primevue/select'
import Popover from 'primevue/popover'
import { depositStatusLabel } from '../../domain/accountPresentation'
import { moneyToCents } from '../../utils/money'
import { useAccountWorkspace } from '../../composables/useAccountWorkspace'

const {
  salesSettlementPopover,
  salesSettlementLoading,
  salesSettlementSaving,
  salesSettlementAttention,
  salesSettlementDraft,
  salesSettlementTargetRow,
  salesSettlementActualAmount,
  salesSettlementDepositOptions,
  salesSettlementDepositAmount,
  salesSettlementGrossOutstanding,
  salesSettlementWriteOffAmount,
  salesSettlementOutstanding,
  salesSettlementEditorTitle,
  salesSettlementAmountLabel,
  salesSettlementAmountPlaceholder,
  hasSalesSettlement,
  handleSalesSettlementShow,
  handleSalesSettlementHide,
  toggleSalesSettlementWriteOff,
  saveSalesSettlement,
  clearSalesSettlement,
  formatMoney,
} = useAccountWorkspace()
</script>

<template>
<Popover
      ref="salesSettlementPopover"
      class="sales-settlement-popover"
      :class="{ 'sales-settlement-popover--attention': salesSettlementAttention }"
      :dismissable="false"
      @show="handleSalesSettlementShow"
      @hide="handleSalesSettlementHide"
    >
      <div v-if="salesSettlementTargetRow" class="sales-settlement-editor">
        <div class="sales-settlement-head">
          <span class="sales-settlement-icon"><FluentIcon name="calculator" :size="16" /></span>
          <div>
            <strong>{{ salesSettlementEditorTitle }}</strong>
            <small>{{ salesSettlementTargetRow.subject || (salesSettlementTargetRow.entryType === '欠款入账' ? '当前欠款记录' : '当前销售单') }}</small>
          </div>
          <button
            type="button"
            class="sales-settlement-close"
            aria-label="关闭结算浮层"
            title="关闭"
            @click="salesSettlementPopover?.hide()"
          >
            <FluentIcon name="dismiss" :size="12" />
          </button>
        </div>

        <label class="sales-settlement-field">
          <span>{{ salesSettlementAmountLabel }}</span>
          <InputNumber
            v-model="salesSettlementDraft.orderAmount"
            mode="currency"
            currency="CNY"
            locale="zh-CN"
            :min="0"
            :min-fraction-digits="2"
            :max-fraction-digits="2"
            :placeholder="salesSettlementAmountPlaceholder"
          />
        </label>

        <label class="sales-settlement-field">
          <span>定金抵扣 <small>可选</small></span>
          <Select
            v-model="salesSettlementDraft.depositId"
            :options="salesSettlementDepositOptions"
            option-label="label"
            option-value="value"
            filter
            show-clear
            append-to="self"
            :loading="salesSettlementLoading"
            placeholder="选择一笔待抵扣定金"
            filter-placeholder="搜索订单号或地址"
            empty-message="暂无可用定金"
          >
            <template #option="{ option }">
              <div class="sales-settlement-deposit-option">
                <strong>{{ option.label.split(' · ')[0] }}</strong>
                <span>￥{{ formatMoney(option.amount) }}</span>
                <small>{{ option.label.split(' · ').slice(2).join(' · ') || depositStatusLabel(option.status) }}</small>
              </div>
            </template>
          </Select>
        </label>

        <div class="sales-settlement-summary">
          <div>
            <span>本次实收</span>
            <strong>￥{{ formatMoney(salesSettlementActualAmount) }}</strong>
            <small>计入当天流水</small>
          </div>
          <FluentIcon name="add" :size="12" />
          <div>
            <span>定金抵扣</span>
            <strong>￥{{ formatMoney(salesSettlementDepositAmount) }}</strong>
            <small>不重复计入流水</small>
          </div>
          <span class="sales-summary-op">=</span>
          <div :class="{ invalid: moneyToCents(salesSettlementOutstanding) < 0, outstanding: moneyToCents(salesSettlementOutstanding) > 0 }">
            <span>{{ moneyToCents(salesSettlementOutstanding) < 0 ? '超出金额' : '本单未收' }}</span>
            <div class="sales-settlement-outstanding-line">
              <strong>￥{{ formatMoney(Math.abs(salesSettlementOutstanding)) }}</strong>
              <button
                v-if="moneyToCents(salesSettlementGrossOutstanding) > 0 || salesSettlementWriteOffAmount > 0"
                type="button"
                class="sales-settlement-writeoff-btn"
                :class="{ active: salesSettlementWriteOffAmount > 0 && moneyToCents(salesSettlementOutstanding) === 0 }"
                @click="toggleSalesSettlementWriteOff"
              >
                {{ salesSettlementWriteOffAmount > 0 && moneyToCents(salesSettlementOutstanding) === 0
                  ? '撤销抹零'
                  : salesSettlementWriteOffAmount > 0 ? '重新抹零' : '抹零' }}
              </button>
            </div>
            <small v-if="salesSettlementWriteOffAmount > 0">已抹零 ￥{{ formatMoney(salesSettlementWriteOffAmount) }}</small>
            <small v-else>{{ moneyToCents(salesSettlementOutstanding) > 0 ? '仍需后续收款' : '结算结果' }}</small>
          </div>
        </div>

        <p class="sales-settlement-tip">
          <FluentIcon name="info" :size="14" />
          金额单元格始终表示当天实际收款，定金抵扣和抹零金额都不会重复计入资金流水。
        </p>

        <div class="sales-settlement-actions">
          <Button size="small"
            v-if="hasSalesSettlement(salesSettlementTargetRow)"
            label="清除拆分"
            severity="secondary"
            text
            :disabled="salesSettlementSaving"
            @click="clearSalesSettlement"
          />
          <span></span>
          <Button size="small" label="取消" severity="secondary" outlined @click="salesSettlementPopover?.hide()" />
          <Button size="small" label="保存结算" :loading="salesSettlementSaving" @click="saveSalesSettlement">
            <FluentIcon name="checkmark" :size="14" />
            <span>保存结算</span>
          </Button>
        </div>
      </div>
    </Popover>
</template>
