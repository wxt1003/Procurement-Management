<script lang="ts">
let nextDialogId = 0
</script>

<script setup lang="ts">
/**
 * 地址账本里试图删除关联「已过账且未红冲」销售出库单 / 销售退货单的欠款流水时的强提示确认框。
 *
 * · 明确告知删除账本流水不会撤销销售单 / 退货单，也不会动库存，且原单会变回「未记账 / 未冲减」；
 * · 默认聚焦「取消」防误按回车，同时提供「查看原单」直达单据页，确认无误才点「仍要删除」。
 */
import { computed, nextTick, ref, type ComponentPublicInstance } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import { debtTransactionAmountText, type ActiveSalesOrderDeleteTarget } from '../../domain/ledgerPresentation'
import type { DebtTransaction } from '../../types'

export interface SalesOrderDeletePrompt {
  ledgerAddress: string
  tx: DebtTransaction
  order: ActiveSalesOrderDeleteTarget
}

const props = defineProps<{
  target: SalesOrderDeletePrompt | null
  busy?: boolean
}>()

const emit = defineEmits<{
  close: []
  confirm: []
  openOrder: []
}>()

const titleId = `lsd-title-${++nextDialogId}`
const cancelBtn = ref<ComponentPublicInstance | null>(null)

const isReturn = computed(() => props.target?.order.docType === 'RETURN')
const docLabel = computed(() => (isReturn.value ? '销售退货单' : '销售出库单'))
const amountText = computed(() => (props.target ? debtTransactionAmountText(props.target.tx) : ''))

function onShow() {
  void nextTick(() => {
    const el = cancelBtn.value?.$el as HTMLElement | undefined
    el?.focus()
  })
}

function onVisibleChange(visible: boolean) {
  if (!visible && !props.busy) emit('close')
}
</script>

<template>
  <Dialog
    :visible="Boolean(props.target)"
    modal
    :draggable="false"
    :dismissable-mask="!props.busy"
    :close-on-escape="!props.busy"
    :closable="!props.busy"
    :style="{ width: '480px', maxWidth: 'calc(100vw - 32px)' }"
    :pt="{ root: { 'aria-labelledby': titleId } }"
    @show="onShow"
    @update:visible="onVisibleChange"
  >
    <template #header>
      <div class="lsd-header">
        <span class="lsd-icon" aria-hidden="true">
          <FluentIcon name="warning" :size="18" />
        </span>
        <div class="lsd-head-text">
          <h1 :id="titleId" class="lsd-title">
            {{ isReturn ? '删除正常退货单的冲减流水？' : '删除正常销售单的欠款流水？' }}
          </h1>
          <p class="lsd-desc">
            关联{{ docLabel }}当前处于已过账（未红冲）状态，删除账本流水不会撤销原单
          </p>
        </div>
      </div>
    </template>

    <div v-if="props.target" class="lsd-body">
      <dl class="lsd-facts">
        <dt>地址</dt>
        <dd>{{ props.target.ledgerAddress }}</dd>
        <dt>关联单据</dt>
        <dd class="lsd-doc">
          <span class="lsd-no">{{ props.target.order.orderNo }}</span>
          <span class="lsd-tag">{{ docLabel }} · 未红冲</span>
        </dd>
        <dt>{{ isReturn ? '冲减金额' : '欠款金额' }}</dt>
        <dd class="lsd-amount">
          {{ amountText }} · {{ props.target.tx.date }}
        </dd>
        <template v-if="props.target.tx.remark">
          <dt>备注</dt>
          <dd>{{ props.target.tx.remark }}</dd>
        </template>
      </dl>

      <section class="lsd-warn">
        <h2 class="lsd-warn-head">
          <FluentIcon name="warning" :size="14" aria-hidden="true" />
          <span>删除前请确认</span>
        </h2>
        <ul v-if="isReturn" class="lsd-list">
          <li>删除后只会清除地址账本中的冲减记录，<strong>不会撤销销售退货单，也不会扣回已回补的库存</strong>。</li>
          <li>该退货单在「销售业务」中会变回「未冲减」状态，本地址欠款余额将重新计算。</li>
          <li>如果这张退货单开错了，请先点「查看原单」前往整单红冲；确定仅需撤销账本冲减时再继续删除。</li>
        </ul>
        <ul v-else class="lsd-list">
          <li>删除后只会清除地址账本中的欠款记录，<strong>不会撤销销售出库单，也不会回补库存</strong>。</li>
          <li>该销售单在「销售业务」中会变回「未记账」状态，本地址欠款余额将重新计算。</li>
          <li>如果这张销售单开错了，请先点「查看原单」前往整单红冲或开退货单；确定仅需撤销账本欠款时再继续删除。</li>
        </ul>
      </section>
    </div>

    <template #footer>
      <div class="lsd-footer">
        <Button
          type="button"
          size="small"
          label="查看原单"
          severity="secondary"
          outlined
          class="lsd-open-order"
          :disabled="props.busy"
          @click="emit('openOrder')"
        />
        <Button
          ref="cancelBtn"
          type="button"
          size="small"
          label="取消"
          severity="secondary"
          outlined
          autofocus
          :disabled="props.busy"
          @click="emit('close')"
        />
        <Button
          type="button"
          size="small"
          :label="props.busy ? '删除中…' : '仍要删除'"
          severity="danger"
          :loading="props.busy"
          :disabled="props.busy"
          @click="emit('confirm')"
        />
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.lsd-header {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  min-width: 0;
}

.lsd-icon {
  width: 32px;
  height: 32px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--fui-radius-full);
  background: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
}

.lsd-head-text {
  min-width: 0;
}

.lsd-title {
  margin: 0;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
  line-height: 1.4;
}

.lsd-desc {
  margin: 4px 0 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
  line-height: 1.4;
}

.lsd-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
  font-size: var(--fui-fs-base);
  color: var(--fui-text-2);
}

.lsd-facts {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 6px 12px;
  margin: 0;
}

.lsd-facts dt {
  color: var(--fui-text-3);
  white-space: nowrap;
}

.lsd-facts dd {
  margin: 0;
  min-width: 0;
  color: var(--fui-text-1);
  overflow-wrap: anywhere;
}

.lsd-doc {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.lsd-no {
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

.lsd-tag {
  display: inline-flex;
  align-items: center;
  padding: 2px 6px;
  border-radius: var(--fui-radius-sm);
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  line-height: 1.2;
}

.lsd-amount {
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

.lsd-warn {
  padding: 10px 12px;
  border: 1px solid var(--fui-danger-stroke);
  border-radius: var(--fui-radius-md);
  background: var(--fui-danger-bg);
}

.lsd-warn-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 6px;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-danger-fg);
}

.lsd-list {
  margin: 0;
  padding-left: 20px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: var(--fui-fs-sm);
  line-height: 1.6;
  color: var(--fui-text-1);
}

.lsd-list strong {
  font-weight: 600;
}

.lsd-footer {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.lsd-open-order {
  margin-right: auto;
}
</style>
