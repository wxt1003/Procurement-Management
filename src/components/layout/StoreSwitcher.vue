<script setup lang="ts">
/**
 * 顶栏的「当前门店」（2026-10-05 多门店独立核算）。一个门店对应一个仓库，切门店就是切仓库，
 * 仓库名放在提示里。普通用户只有自己的门店，是不可点的标签；系统管理员门店多于一个时点开选，选了会整页刷新。
 */
import { onBeforeUnmount, ref, watch } from 'vue'
import { useAppToast } from '../../composables/useAppToast'
import { useCurrentStore } from '../../composables/useCurrentStore'
import { useCurrentWarehouse } from '../../composables/useCurrentWarehouse'

const appToast = useAppToast()
const { stores, currentStoreId, currentStoreName, canSwitchStore, switchCurrentStore } = useCurrentStore()
const { currentWarehouseName } = useCurrentWarehouse()

const open = ref(false)
const rootRef = ref<HTMLElement | null>(null)

function pick(id: number) {
  open.value = false
  const reason = switchCurrentStore(id)
  if (reason) appToast.warn('现在不能切换门店', reason, 4000)
}

function onDocumentPointer(event: PointerEvent) {
  if (rootRef.value && !rootRef.value.contains(event.target as Node)) open.value = false
}
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') open.value = false
}
watch(open, value => {
  if (value) {
    document.addEventListener('pointerdown', onDocumentPointer)
    document.addEventListener('keydown', onKeydown)
  } else {
    document.removeEventListener('pointerdown', onDocumentPointer)
    document.removeEventListener('keydown', onKeydown)
  }
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointer)
  document.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div v-if="currentStoreName" ref="rootRef" class="ss-root">
    <button
      type="button" class="ss-trigger" :class="{ 'is-open': open }"
      :disabled="!canSwitchStore"
      :title="`${currentWarehouseName ? `仓库：${currentWarehouseName}。` : ''}${canSwitchStore ? '切换门店（连同仓库）后整页刷新' : '各门店的数据互相独立'}`"
      aria-haspopup="listbox" :aria-expanded="open"
      @click="open = !open"
    >
      <FluentIcon name="building" :size="13" />
      <span class="ss-name">{{ currentStoreName }}</span>
      <FluentIcon v-if="canSwitchStore" name="chevron-down" :size="11" class="ss-caret" />
    </button>

    <div v-if="open" class="ss-menu" role="listbox" aria-label="选择门店">
      <div class="ss-head">切换门店后整页刷新</div>
      <button
        v-for="s in stores" :key="s.id" type="button" class="ss-item" role="option"
        :class="{ 'is-selected': s.id === currentStoreId }" :aria-selected="s.id === currentStoreId"
        @click="pick(s.id)"
      >
        <span class="ss-label">{{ s.name }}</span>
        <FluentIcon v-if="s.id === currentStoreId" name="checkmark" :size="13" class="ss-check" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.ss-root { position: relative; display: inline-flex; -webkit-app-region: no-drag; }

.ss-trigger {
  height: 26px;
  padding: 0 8px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}
.ss-trigger:disabled { cursor: default; }
.ss-trigger:not(:disabled):hover,
.ss-trigger.is-open { border-color: var(--fui-brand); }
.ss-name { max-width: 140px; overflow: hidden; text-overflow: ellipsis; }
.ss-caret { opacity: .7; }

.ss-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: var(--fui-z-topbar-menu);
  min-width: 160px;
  padding: 4px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-flyout);
}
.ss-head { padding: 6px 10px 4px; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.ss-item {
  width: 100%;
  height: 32px;
  padding: 0 10px;
  display: flex;
  align-items: center;
  gap: 8px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-1);
  font: inherit;
  font-size: var(--fui-fs-base);
  text-align: left;
  cursor: pointer;
}
.ss-item:hover { background: var(--fui-neutral-hover); }
.ss-item.is-selected { color: var(--fui-brand); font-weight: 600; }
.ss-label { flex: 1; white-space: nowrap; }
.ss-check { color: var(--fui-brand); }
</style>
