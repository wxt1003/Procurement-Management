<script setup lang="ts">
/**
 * 复核一笔「让欠款变少、却没有资金流水作证」的账本流水。
 *
 * 复核人点下去，等于替这笔钱担保「公司确实收到了 / 这笔优惠退货确实批过」，
 * 所以先把**这笔是什么、为什么被拦下来、该去核对什么**摆在眼前，再让他点。
 * 说明选填，但会记进操作日志，日后对账时能知道当时凭什么放行的。
 */
import { computed, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import Textarea from 'primevue/textarea'
import type { PendingDebtReview } from '../../types'

const props = defineProps<{
  item: PendingDebtReview | null
  busy?: boolean
}>()

const emit = defineEmits<{
  close: []
  confirm: [note: string]
}>()

const note = ref('')
watch(() => props.item?.transactionId, () => { note.value = '' })

const isReturn = computed(() => props.item?.type === 'DEBT')
const isWriteOff = computed(() => props.item?.type === 'WRITE_OFF')
const kindName = computed(() => (isReturn.value ? '退货冲减' : isWriteOff.value ? '减免' : '账本收款'))
const amountText = computed(() => `¥${Math.abs(props.item?.amount ?? 0).toLocaleString()}`)
</script>

<template>
  <Dialog
    :visible="Boolean(props.item)"
    modal
    :style="{ width: '480px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    @update:visible="v => { if (!v) emit('close') }"
  >
    <template #header>
      <div class="lrv-header">
        <div class="lrv-title">复核{{ kindName }}</div>
        <p class="lrv-desc">{{ isReturn ? '销售业务里没有金额一致的退货单' : isWriteOff ? '减免金额超过审核金额' : '每日流水里没有对应的进账' }}，确认无误后放行</p>
      </div>
    </template>

    <div v-if="props.item" class="lrv-body">
      <dl class="lrv-facts">
        <dt>地址</dt>
        <dd>
          {{ props.item.ledgerAddress }}
          <span v-if="props.item.ledgerStatus === 'ARCHIVED'" class="lrv-archived">已归档</span>
        </dd>
        <dt>客户</dt>
        <dd>{{ props.item.customer || '—' }}</dd>
        <dt>{{ isReturn ? '冲减' : isWriteOff ? '减免' : '收款' }}</dt>
        <dd class="lrv-amount tnum">
          {{ amountText }}<template v-if="isWriteOff && props.item.writeOffReason"> · {{ props.item.writeOffReason }}</template><template v-else-if="props.item.method"> · {{ props.item.method }}</template>
          · {{ props.item.date }}
        </dd>
        <dt>备注</dt>
        <dd>{{ props.item.remark || '无' }}</dd>
        <template v-if="props.item.createdAt">
          <dt>录入时间</dt>
          <dd class="tnum">{{ props.item.createdAt }}</dd>
        </template>
      </dl>

      <section class="lrv-check">
        <h4 class="lrv-check-head">
          <FluentIcon name="warning" :size="16" />
          <span>放行前请核对</span>
        </h4>
        <ul v-if="isReturn" class="lrv-list">
          <li>客户确实退了货，退货单号对得上。</li>
          <li>退货金额和实际退回的货品一致。</li>
        </ul>
        <ul v-else-if="isWriteOff" class="lrv-list">
          <li>这笔减免经过同意（谁批的、为什么减），原因和备注写得清楚。</li>
          <li>不是收了钱没进账、再用减免把欠款冲平。</li>
        </ul>
        <ul v-else class="lrv-list">
          <li>这笔钱确实进了公司账户（转账记录、收款截图、现金交接）。</li>
          <li>如果是抹零 / 优惠，确认是经过同意的。</li>
          <li>钱已到账但每日流水漏记了：<strong>去每日流水补一条欠款入账</strong>，会自动对上，不用在这里放行。</li>
        </ul>
      </section>

      <label class="lrv-note">
        <span class="lrv-note-label">复核说明（选填，记入操作日志）</span>
        <Textarea v-model="note" rows="2" auto-resize maxlength="200" placeholder="例如：客户微信转账截图已核对" />
      </label>
    </div>

    <template #footer>
      <Button size="small" label="取消" severity="secondary" outlined :disabled="props.busy" @click="emit('close')" />
      <Button size="small" :label="props.busy ? '处理中…' : '确认无误'" :disabled="props.busy" @click="emit('confirm', note.trim())" />
    </template>
  </Dialog>
</template>

<style scoped>
.lrv-header { min-width: 0; }

.lrv-title {
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
}

.lrv-desc {
  margin: 4px 0 0;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}

.lrv-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
  font-size: var(--fui-fs-base);
  color: var(--fui-text-2);
}

.lrv-facts {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 6px 12px;
  margin: 0;
}

.lrv-facts dt {
  color: var(--fui-text-3);
}

.lrv-facts dd {
  margin: 0;
  min-width: 0;
  color: var(--fui-text-1);
  overflow-wrap: anywhere;
}

.lrv-amount { font-weight: 600; }

.lrv-archived {
  margin-left: 6px;
  padding: 2px 6px;
  border: none;
  border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-3);
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.lrv-check {
  padding: 10px 12px;
  border: 1px solid var(--fui-warning-stroke);
  border-radius: var(--fui-radius-md);
  background: var(--fui-warning-bg);
}

.lrv-check-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 6px;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-warning-fg);
}

.lrv-list {
  margin: 0;
  padding-left: 20px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  line-height: 1.6;
}

.lrv-note {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.lrv-note-label {
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  color: var(--fui-text-2);
}
</style>
