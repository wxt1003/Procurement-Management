<script setup lang="ts">
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Dialog from 'primevue/dialog'
import { useAccountWorkspace } from '../../composables/useAccountWorkspace'

const {
  debtOrderDialogVisible,
  debtOrderLoading,
  debtOrderSearch,
  debtLedgers,
  debtLedgerSelectedId,
  debtOrderTargetRow,
  filteredDebtLedgers,
  selectedDebtLedger,
  loadDebtLedgers,
  selectDebtLedger,
  applyDebtOrderSelection,
  formatSignedMoney,
  handleDebtOrderDialogHide,
  debtOrderAmountClass,
  debtLedgerBalanceLabel,
} = useAccountWorkspace()
</script>

<template>
<Dialog
      v-model:visible="debtOrderDialogVisible"
      header="选择欠款地址"
      modal
      :draggable="false"
      class="debt-order-dialog"
      :style="{ width: '940px', maxWidth: 'calc(100vw - 32px)' }"
      @hide="handleDebtOrderDialogHide"
    >
      <div class="debt-order-picker debt-order-picker--expanded">
        <section class="debt-order-selected-pane" aria-label="已选欠款地址">
          <header class="debt-order-pane-header">
            <div>
              <span>已选欠款地址</span>
              <strong>
                {{ selectedDebtLedger ? '1 个地址' : '未选择' }}
                <em v-if="selectedDebtLedger" class="debt-order-total-amount" :class="debtOrderAmountClass(selectedDebtLedger.total)">
                  · {{ formatSignedMoney(selectedDebtLedger.total) }}
                </em>
              </strong>
            </div>
            <button
              v-if="selectedDebtLedger"
              type="button"
              class="debt-order-panel-toggle debt-order-panel-toggle--clear"
              @click="debtLedgerSelectedId = null"
            >
              <FluentIcon name="delete" :size="12" />
              清空
            </button>
          </header>

          <div class="debt-order-selected-list">
            <article v-if="selectedDebtLedger" class="debt-order-selected-item">
              <span class="debt-order-main">
                <strong>{{ selectedDebtLedger.address }}</strong>
                <em>{{ selectedDebtLedger.customer }}</em>
              </span>
              <span class="debt-order-meta">
                <span>{{ debtLedgerBalanceLabel(selectedDebtLedger.total) }} · {{ selectedDebtLedger.txCount }} 条流水</span>
              </span>
              <strong class="debt-order-amount" :class="debtOrderAmountClass(selectedDebtLedger.total)">
                {{ formatSignedMoney(selectedDebtLedger.total) }}
              </strong>
              <button type="button" class="debt-order-remove" :aria-label="`移除 ${selectedDebtLedger.address}`" @click="debtLedgerSelectedId = null">
                <FluentIcon name="dismiss" :size="12" />
              </button>
            </article>

            <div v-if="!debtOrderLoading && !selectedDebtLedger" class="debt-order-empty debt-order-empty--selected">
              <FluentIcon name="checkmark-circle" :size="24" />
              <span>尚未选择欠款地址</span>
            </div>
          </div>
        </section>

        <section class="debt-order-source-pane" aria-label="可选欠款地址">
          <header class="debt-order-source-head">
            <div>
              <span>欠款地址列表</span>
              <strong>仅显示有欠款的地址，有结余的账本请在欠款管理里操作</strong>
            </div>
            <FluentIcon name="receipt" :size="16" />
          </header>

          <div class="debt-order-filters">
            <span class="debt-order-search" :class="{ 'has-value': Boolean(debtOrderSearch) }">
              <FluentIcon name="search" :size="14" class="debt-order-search-icon" />
              <InputText v-model="debtOrderSearch" placeholder="搜索客户 / 地址 / 电话 / 备注" />
              <button
                v-if="Boolean(debtOrderSearch)"
                type="button"
                class="debt-order-search-clear"
                aria-label="清空搜索内容"
                title="清空"
                @click.stop="debtOrderSearch = ''"
              >
                <FluentIcon name="dismiss" :size="12" />
              </button>
            </span>
            <button
              type="button"
              class="debt-order-clear"
              v-tooltip.top="'重新加载欠款地址'"
              @click="loadDebtLedgers(true)"
            >
              <FluentIcon :name="debtOrderLoading ? 'sync' : 'refresh'" :size="14" :class="{ spin: debtOrderLoading }" />
            </button>
          </div>

          <div class="debt-order-count">
            <span>搜索结果 <strong>{{ filteredDebtLedgers.length }}</strong> / {{ debtLedgers.length }} 个地址</span>
          </div>

          <div class="debt-order-list">
            <button
              v-for="ledger in filteredDebtLedgers"
              :key="ledger.id"
              type="button"
              class="debt-order-option"
              :class="{ selected: debtLedgerSelectedId === ledger.id }"
              @click="selectDebtLedger(ledger)"
            >
              <span class="debt-order-check">
                <FluentIcon :name="debtLedgerSelectedId === ledger.id ? 'check' : 'add'" :size="12" />
              </span>
              <span class="debt-order-main">
                <strong>{{ ledger.address }}</strong>
                <em>{{ ledger.customer }}<template v-if="ledger.phone"> · {{ ledger.phone }}</template></em>
              </span>
              <span class="debt-order-meta">
                <span>{{ ledger.txCount }} 条流水</span>
                <strong class="debt-order-amount" :class="debtOrderAmountClass(ledger.total)">
                  {{ formatSignedMoney(ledger.total) }}
                </strong>
              </span>
              <span class="debt-order-state-slot">
                <span class="debt-order-amount-tag" :class="debtOrderAmountClass(ledger.total)">
                  {{ debtLedgerBalanceLabel(ledger.total) }}
                </span>
              </span>
            </button>

            <div v-if="!debtOrderLoading && !filteredDebtLedgers.length" class="debt-order-empty">
              <FluentIcon name="filter-off" :size="24" />
              <span>没有找到有欠款或结余的地址</span>
            </div>
            <div v-if="debtOrderLoading" class="debt-order-empty">
              <FluentIcon name="sync" :size="24" class="spin" />
              <span>正在加载欠款地址</span>
            </div>
          </div>
        </section>
      </div>

      <template #footer>
        <Button label="取消" severity="secondary" outlined @click="debtOrderDialogVisible = false" />
        <Button label="确认选择" :disabled="!debtOrderTargetRow || !selectedDebtLedger" @click="applyDebtOrderSelection">
          <FluentIcon name="check" :size="14" />
          <span>确认选择</span>
        </Button>
      </template>
    </Dialog>
</template>
