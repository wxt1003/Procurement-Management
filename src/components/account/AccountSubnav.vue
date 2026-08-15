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
  <div class="account-subnav" aria-label="账户子页面">
    <button type="button" :class="{ active: props.modelValue === 'entries' }" @click="select('entries')">
      <i class="ti ti-table-options"></i>
      <span>流水明细</span>
    </button>
    <button type="button" :class="{ active: props.modelValue === 'deposits' }" @click="select('deposits')">
      <i class="ti ti-coins"></i>
      <span>定金管理</span>
    </button>
  </div>
</template>

<style scoped>
.account-subnav {
  display: inline-flex;
  align-items: center;
  gap: 0;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
}

.account-subnav button {
  height: 56px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 0 24px;
  border: 1px solid transparent;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  background: transparent;
  color: var(--color-body, #605d52);
  font-family: inherit;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  transition: all .12s ease;
}

.account-subnav button:hover:not(.active) {
  background: var(--color-canvas-soft, #f4efe9);
  color: var(--color-ink, #201515);
}

.account-subnav button.active {
  border-color: transparent transparent var(--color-primary, #ff4f00);
  background: var(--color-primary-soft, #fff3ec);
  color: var(--color-primary, #ff4f00);
  box-shadow: none;
}

.account-subnav i {
  font-size: 20px;
}

@media (max-width: 980px) {
  .account-subnav button {
    padding: 0 14px;
  }
}
</style>
