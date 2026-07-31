<script setup lang="ts">
import DataTable from 'primevue/datatable'
import Column from 'primevue/column'
import Select from 'primevue/select'
import SearchBox from '../common/SearchBox.vue'
import PaymentMethodPill from './PaymentMethodPill.vue'
import DepositStatusPill from './DepositStatusPill.vue'
import AccountSubnav from './AccountSubnav.vue'
import { DEPOSIT_STATUS_FILTER_OPTIONS, DEPOSIT_STATUS_OPTIONS, depositStatusChangedDate, depositStatusIcon, depositStatusTooltip, normalizeDepositStatus } from '../../domain/accountPresentation'
import { useAccountWorkspace } from '../../composables/useAccountWorkspace'

const {
  accountSubView,
  depositLoading,
  depositSearch,
  depositStatusFilter,
  deposits,
  activeDeposits,
  depositTotal,
  loadDeposits,
  setDepositStatusFilter,
  newDepositRecord,
  editDepositRecord,
  updateDepositStatus,
  removeDepositRecord,
  canEditDepositRecord,
  formatNumber,
  formatMoney,
} = useAccountWorkspace()
</script>

<template>
<section v-show="accountSubView === 'deposits'" class="table-card deposit-page-card">
      <div class="table-toolbar table-tabbar deposit-toolbar">
        <div class="table-toolbar-left">
          <AccountSubnav v-model="accountSubView" />
        </div>
      </div>

      <div class="deposit-actionbar">
        <div class="deposit-toolbar-actions">
          <SearchBox
            v-model="depositSearch"
            placeholder="搜索订单号 / 地址 / 联系人 / 电话"
            @search="loadDeposits"
          />
          <button type="button" class="group-toggle-btn" @click="loadDeposits">
            <i :class="depositLoading ? 'ti ti-loader-2 spin' : 'ti ti-refresh'"></i>
            <span>查询</span>
          </button>
          <div class="deposit-status-filter" aria-label="定金状态过滤">
            <button
              v-for="option in DEPOSIT_STATUS_FILTER_OPTIONS"
              :key="option.value || 'ALL'"
              type="button"
              :class="{ active: depositStatusFilter === option.value }"
              @click="setDepositStatusFilter(option.value)"
            >
              {{ option.label }}
            </button>
          </div>
          <button type="button" class="action-btn action-btn--primary deposit-add-btn" @click="newDepositRecord">
            <i class="ti ti-plus"></i>
            <span>新增定金</span>
          </button>
          <span class="deposit-toolbar-total">共 {{ formatNumber(activeDeposits.length) }} 单（待抵扣） · 合计：￥{{ formatMoney(depositTotal) }}</span>
        </div>
      </div>

      <DataTable
        :value="deposits"
        :loading="depositLoading"
        data-key="id"
        paginator
        :rows="20"
        :rows-per-page-options="[10, 20, 50, 100]"
        paginator-template="FirstPageLink PrevPageLink PageLinks NextPageLink LastPageLink RowsPerPageDropdown CurrentPageReport"
        current-page-report-template="共 {totalRecords} 条"
        scrollable
        scroll-height="flex"
        class="account-table deposit-table"
      >
        <template #empty>
          <div class="empty-state">
            <i class="ti ti-coins empty-state-icon"></i>
            <p>暂无定金记录</p>
            <span>点击右上角「新增定金」开始记录</span>
          </div>
        </template>

        <Column header="日期" style="width:140px">
          <template #body="{ data }">
            <span class="deposit-date">{{ data.date }}</span>
          </template>
        </Column>
        <Column header="订单号" style="min-width:130px">
          <template #body="{ data }">
            <strong class="deposit-order-no">{{ data.orderNo }}</strong>
          </template>
        </Column>
        <Column header="支付方式" style="width:130px">
          <template #body="{ data }">
            <PaymentMethodPill :method="data.paymentMethod" />
          </template>
        </Column>
        <Column header="定金" style="width:140px">
          <template #body="{ data }">
            <strong class="deposit-amount">￥{{ formatMoney(data.depositAmount) }}</strong>
          </template>
        </Column>
        <Column header="状态" style="width:150px">
          <template #body="{ data }">
            <div
              class="deposit-status-cell"
              v-tooltip.top="depositStatusTooltip(data)"
            >
              <Select
                :model-value="normalizeDepositStatus(data.status)"
                :options="DEPOSIT_STATUS_OPTIONS"
                option-label="label"
                option-value="value"
                class="deposit-status-select"
                :disabled="!canEditDepositRecord(data)"
                @update:model-value="updateDepositStatus(data, $event)"
              >
                <template #value="{ value }">
                  <DepositStatusPill v-if="normalizeDepositStatus(value) === 'PENDING_DEDUCTION'" :status="value" />
                  <span
                    v-else
                    class="deposit-status-compact"
                    :class="`deposit-status-compact--${normalizeDepositStatus(value).toLowerCase()}`"
                  >
                    <i :class="depositStatusIcon(value)"></i>
                    <span>{{ depositStatusChangedDate(data) }}</span>
                  </span>
                </template>
                <template #option="{ option }">
                  <DepositStatusPill :status="option.value" :label="option.label" option />
                </template>
              </Select>
            </div>
          </template>
        </Column>
        <Column header="联系人" style="width:130px">
          <template #body="{ data }">
            <span class="deposit-text-cell">{{ data.contact || '未填写' }}</span>
          </template>
        </Column>
        <Column header="电话" style="width:150px">
          <template #body="{ data }">
            <span class="deposit-phone">{{ data.contactPhone || '未填写' }}</span>
          </template>
        </Column>
        <Column header="地址" style="min-width:220px">
          <template #body="{ data }">
            <span class="deposit-text-cell">{{ data.address || '未填写' }}</span>
          </template>
        </Column>
        <Column header="备注" style="min-width:180px">
          <template #body="{ data }">
            <span class="deposit-remark">{{ data.remark || '' }}</span>
          </template>
        </Column>
        <Column header="操作" style="width:130px" body-style="text-align:center">
          <template #body="{ data }">
            <button
              type="button"
              class="deposit-row-action"
              aria-label="编辑定金"
              :disabled="!canEditDepositRecord(data)"
              @click="editDepositRecord(data)"
            >
              <i class="ti ti-pencil"></i>
            </button>
            <button
              type="button"
              class="delete-row-btn ledger-delete-row-btn deposit-row-delete"
              aria-label="删除定金"
              :disabled="!canEditDepositRecord(data)"
              @click="removeDepositRecord(data)"
            >
              <i class="ti ti-trash"></i>
            </button>
          </template>
        </Column>
      </DataTable>
    </section>
</template>
