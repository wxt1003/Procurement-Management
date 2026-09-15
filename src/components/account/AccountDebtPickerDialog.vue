<script setup lang="ts">
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Dialog from 'primevue/dialog'
import { useAccountWorkspace } from '../../composables/useAccountWorkspace'
import type { Ledger } from '../../types'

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
  ledgerUnlinkedPayment,
  hiddenDebtLedgerCount,
} = useAccountWorkspace()

/**
 * 「账本记了、但没进资金流水」的提示文案。
 *
 * 这一行是给**被自己冲平的地址**准备的：用户先在地址账本里记了收款，
 * 欠款当场归零，回到这里只看见「欠款 ¥0」，反而不知道这次该记多少。
 * 钱没丢，只是从欠款余额挪进了这笔还没有来源的收款里 —— 所以把它原样写出来，
 * 金额和日期都给全，不去合成一个账本页对不上的数字。
 */
function unlinkedNote(ledger: Ledger) {
  const pending = ledgerUnlinkedPayment(ledger)
  if (!pending) return ''
  const amount = `¥${pending.amount.toLocaleString()}`
  return pending.count > 1
    ? `账本有 ${pending.count} 笔共 ${amount} 收款未进流水（最近 ${pending.latestDate}）`
    : `账本有 1 笔 ${amount} 收款未进流水（${pending.latestDate}）`
}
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
              <!-- 确认前最后一眼也要看得见：这地址的欠款为什么是 0、这次该记多少 -->
              <span v-if="unlinkedNote(selectedDebtLedger)" class="debt-order-unlinked">
                <FluentIcon name="warning" :size="13" />
                <span>{{ unlinkedNote(selectedDebtLedger) }}</span>
              </span>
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
              <strong>显示还有欠款、或账本里有收款未进流水的地址；搜索可查全部地址</strong>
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
            <!-- 收起来的地址得交代一声，否则用户会以为地址丢了（以前就是直接消失） -->
            <span v-if="hiddenDebtLedgerCount > 0" class="debt-order-count-hint">
              已结清的 {{ hiddenDebtLedgerCount }} 个地址未列出，搜地址名可直接选中
            </span>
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
              <span v-if="unlinkedNote(ledger)" class="debt-order-unlinked">
                <FluentIcon name="warning" :size="13" />
                <span>{{ unlinkedNote(ledger) }}</span>
              </span>
            </button>

            <div v-if="!debtOrderLoading && !filteredDebtLedgers.length" class="debt-order-empty">
              <FluentIcon name="filter-off" :size="24" />
              <span>{{ debtOrderSearch.trim() ? '没有找到匹配的地址' : '暂无有欠款或待入流水收款的地址，搜索地址名可查全部' }}</span>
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
