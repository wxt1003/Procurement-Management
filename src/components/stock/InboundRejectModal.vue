<script setup lang="ts">
/**
 * 驳回入库申请。宪法 §V：聚焦单一动作 + 短表单 → Modal。
 *
 * 驳回后单据回到录入人的「被驳回」状态，原因原样显示；修改后可重新提交，
 * **不产生新单号**，流转记录保留全部往返历史。
 */
import { computed, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import Select from 'primevue/select'
import type { PendingInboundLine } from '../../types'

const props = defineProps<{
  visible: boolean
  lines: PendingInboundLine[]
}>()

const emit = defineEmits<{ confirm: [reason: string]; close: [] }>()

const PRESETS = [
  '编号与实物不符',
  '数量差异过大，需重新确认',
  '色号与实物不符',
  '供应商信息有误',
  '重复提交',
  '其他',
]

const preset = ref(PRESETS[0])
const detail = ref('')
const submitting = ref(false)

const reason = computed(() => {
  const extra = detail.value.trim()
  return extra ? `${preset.value}：${extra}` : preset.value
})

watch(() => props.visible, (open) => {
  if (!open) return
  preset.value = PRESETS[0]
  detail.value = ''
  submitting.value = false
})

function confirm() {
  if (submitting.value) return
  submitting.value = true
  emit('confirm', reason.value)
  // 由父组件决定关不关（失败时要留着让人改），这里只解开按钮
  setTimeout(() => { submitting.value = false }, 600)
}

function onUpdateVisible(v: boolean) {
  if (!v) emit('close')
}
</script>

<template>
  <Dialog
    :visible="visible"
    @update:visible="onUpdateVisible"
    modal
    :style="{ width: '520px' }"
    :draggable="false"
    :dismissable-mask="true"
  >
    <template #header>
      <div class="irm-head">
        <span class="irm-head-icon"><FluentIcon name="dismiss-circle" :size="20" /></span>
        <div>
          <div class="irm-head-title">驳回入库申请</div>
          <div class="irm-head-sub">{{ lines.length }} 条明细将退回录入人修改</div>
        </div>
      </div>
    </template>

    <div class="irm-body">
      <div class="irm-lines">
        <div v-for="line in lines.slice(0, 6)" :key="line.recordId" class="irm-line">
          <span class="strong">{{ line.code }}</span>
          <span class="muted">{{ line.spec }}</span>
          <span class="tnum muted">{{ line.remainingQty }} {{ line.unit }}</span>
        </div>
        <div v-if="lines.length > 6" class="irm-more">…… 还有 {{ lines.length - 6 }} 条</div>
      </div>

      <div class="irm-field">
        <label>驳回原因 <span class="req">*</span></label>
        <Select v-model="preset" :options="PRESETS" class="irm-full" />
      </div>

      <div class="irm-field">
        <label>补充说明</label>
        <textarea
          v-model="detail" class="irm-textarea"
          placeholder="写清楚问题在哪，录入人才知道怎么改"
        ></textarea>
      </div>

      <div class="irm-note">
        驳回<strong>不产生新单号</strong>，录入人改完可直接重新提交，流转记录保留全部往返历史。
      </div>
    </div>

    <template #footer>
      <div class="irm-footer">
        <Button label="取消" severity="secondary" outlined size="small" @click="emit('close')" />
        <Button size="small" severity="danger" :disabled="submitting" @click="confirm">
          <FluentIcon :name="submitting ? 'sync' : 'dismiss'" :size="14" :class="{ spin: submitting }" />
          <span>确认驳回</span>
        </Button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.irm-head { display: flex; align-items: center; gap: 12px; }
.irm-head-icon {
  display: inline-flex; align-items: center; justify-content: center;
  width: 36px; height: 36px; flex-shrink: 0;
  border-radius: 10px;
  background: var(--fui-danger-fg); color: #fff;
}
.irm-head-title { font-size: 16px; font-weight: 600; color: var(--fui-text-1); line-height: 24px; }
.irm-head-sub { font-size: 12px; color: var(--fui-text-3); line-height: 18px; }

.irm-body { display: flex; flex-direction: column; gap: 14px; }

.irm-lines {
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md, 6px);
  background: var(--fui-neutral-bg-2);
  padding: 8px 10px;
  max-height: 140px; overflow: auto;
}
.irm-line {
  display: flex; align-items: center; gap: 10px;
  padding: 3px 0; font-size: 12px;
}
.irm-line .strong { font-weight: 600; color: var(--fui-text-1); min-width: 88px; }
.irm-line .muted { color: var(--fui-text-3); }
.irm-line .tnum {
  margin-left: auto;
  font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;
}
.irm-more { font-size: 11px; color: var(--fui-text-3); padding-top: 4px; }

.irm-field { display: flex; flex-direction: column; gap: 4px; }
.irm-field > label { font-size: 12px; color: var(--fui-text-3); font-weight: 500; }
.req { color: var(--fui-danger-fg); }
.irm-full { width: 100%; }

.irm-textarea {
  height: 68px; padding: 7px 9px; resize: vertical;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1);
  font-family: inherit; font-size: 13px; outline: none;
}
.irm-textarea:focus { border-color: var(--fui-stroke-focus-1); }

.irm-note {
  padding: 9px 12px;
  border-radius: var(--fui-radius-md, 6px);
  background: var(--fui-info-bg);
  border: 1px solid var(--fui-info-stroke);
  color: var(--fui-text-2);
  font-size: 11.5px; line-height: 1.65;
}

.irm-footer { display: flex; justify-content: flex-end; gap: 8px; width: 100%; }
</style>
