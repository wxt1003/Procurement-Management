<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{
  status?: string
  label?: string
  showDot?: boolean
}>(), {
  status: 'draft',
  label: '',
  showDot: true,
})

const normalizedTone = computed(() => {
  const s = (props.status || '').toLowerCase().trim()
  if (['draft', '草稿', '未提交', 'gray', 'neutral'].includes(s)) return 'draft'
  if (['submitted', '已提交', '已保存', 'info', 'blue', 'active'].includes(s)) return 'submitted'
  if (['pending', '审批中', '待审批', '待跟进', '临期', 'warning', 'amber', 'orange', 'partial'].includes(s)) return 'pending'
  if (['completed', '已完成', '已结清', '已付款', 'success', 'green', 'paid', 'approved'].includes(s)) return 'completed'
  if (['rejected', '已驳回', '已作废', '逾期', '欠款', 'danger', 'red', 'cancelled', 'overdue'].includes(s)) return 'rejected'
  return 'draft'
})

const displayLabel = computed(() => {
  if (props.label) return props.label
  return props.status || 'Draft'
})
</script>

<template>
  <span class="fb-status-pill" :class="normalizedTone">
    <span v-if="showDot" class="dot"></span>
    <span class="label-text">{{ displayLabel }}</span>
  </span>
</template>

<style scoped>
.fb-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: var(--radius-full, 9999px);
  font-size: var(--fui-fs-sm);
  font-weight: 400;
  line-height: 16px;
  white-space: nowrap;
  user-select: none;
}

.dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}

/* ─── Semantic Tones (§5) ─── */
.draft {
  background-color: var(--gray-100, #F3F3F3);
  color: var(--gray-700, #525252);
}
.draft .dot {
  background-color: var(--gray-500, #999999);
}

.submitted {
  background-color: var(--blue-50, #EEF7FF);
  color: var(--blue-600, #1E8AE6);
}
.submitted .dot {
  background-color: var(--blue-500, #33A1FF);
}

.pending {
  background-color: var(--orange-50, #FFF6EE);
  color: var(--orange-600, #CC5A09);
}
.pending .dot {
  background-color: var(--orange-500, #E86C13);
}

.completed {
  background-color: var(--green-50, #EEF9F3);
  color: var(--green-600, #429E71);
}
.completed .dot {
  background-color: var(--green-500, #59BA8B);
}

.rejected {
  background-color: var(--red-50, #FFF1F1);
  color: var(--red-600, #C72525);
}
.rejected .dot {
  background-color: var(--red-500, #E03636);
}
</style>
