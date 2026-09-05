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
      <FluentIcon name="document-table" :size="14" />
      <span>流水记录明细</span>
    </button>
    <button
      type="button"
      class="subnav-btn"
      :class="{ active: props.modelValue === 'deposits' }"
      @click="select('deposits')"
    >
      <FluentIcon name="money" :size="14" />
      <span>定金管理</span>
    </button>
  </div>
</template>

<style scoped>
.account-subnav-group {
  display: inline-flex;
  align-items: center;
  background-color: var(--fui-neutral-bg-4, #F0F0F0);
  padding: 2px;
  border-radius: var(--fui-radius-md, 4px);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  gap: 2px;
}

.subnav-btn {
  height: 26px;
  padding: 0 12px;
  border: none;
  background: transparent;
  border-radius: var(--fui-radius-md, 4px);
  font-size: 12px;
  font-weight: 500;
  color: var(--fui-text-3, #616161);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: all 120ms ease;
  user-select: none;
  font-family: inherit;
}

.subnav-btn:hover {
  color: var(--fui-text-1, #242424);
  background-color: var(--fui-neutral-hover, rgba(0, 0, 0, 0.04));
}

.subnav-btn.active {
  background-color: var(--fui-neutral-bg-1, #FFFFFF);
  color: var(--fui-brand-foreground, #0F6CBD);
  font-weight: 600;
  box-shadow: var(--fui-shadow-card, 0 1px 3px rgba(0, 0, 0, 0.04), 0 0 1px rgba(0, 0, 0, 0.04));
}

.subnav-btn:focus-visible {
  outline: 1px solid var(--fui-stroke-focus-1, #0F6CBD);
  outline-offset: 2px;
}

.subnav-btn i {
  font-size: 14px;
}
</style>
