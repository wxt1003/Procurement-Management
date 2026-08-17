<script setup lang="ts">
type AccountSubView = 'entries' | 'deposits'

const props = defineProps<{
  modelValue: AccountSubView
}>()

const emit = defineEmits<{
  'update:modelValue': [value: AccountSubView]
}>()

function select(value: AccountSubView) {
  emit('update:modelValue', value)
}
</script>

<template>
  <div class="account-subnav-group" aria-label="账户子模块切换">
    <button
      type="button"
      class="subnav-btn"
      :class="{ active: props.modelValue === 'entries' }"
      @click="select('entries')"
    >
      <i class="ti ti-table-options"></i>
      <span>流水记录明细</span>
    </button>
    <button
      type="button"
      class="subnav-btn"
      :class="{ active: props.modelValue === 'deposits' }"
      @click="select('deposits')"
    >
      <i class="ti ti-coins"></i>
      <span>定金管理</span>
    </button>
  </div>
</template>

<style scoped>
.account-subnav-group {
  display: inline-flex;
  align-items: center;
  background-color: #F3F4F6;
  padding: 3px;
  border-radius: 6px;
  border: 1px solid #E5E7EB;
  gap: 2px;
}

.subnav-btn {
  height: 26px;
  padding: 0 12px;
  border: none;
  background: transparent;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 400;
  color: #6B7280;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: all 120ms ease;
  user-select: none;
  font-family: inherit;
}

.subnav-btn:hover {
  color: #111827;
  background-color: rgba(0, 0, 0, 0.04);
}

.subnav-btn.active {
  background-color: #FFFFFF;
  color: #111827;
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.06);
}

.subnav-btn i {
  font-size: 14px;
}
</style>
