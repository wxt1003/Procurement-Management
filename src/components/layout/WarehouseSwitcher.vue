<script setup lang="ts">
/**
 * 顶栏的仓库提示。一个门店对应一个仓库（2026-10-05），门店名就代表仓库，平时这里什么都不显示。
 * · 门店一个可用仓库都没有：显示「没有可用仓库」。
 * · 过渡：门店库里还留着以前多建的仓库时，只给系统管理员显示切换器，临时切过去红冲 / 清结存，
 *   处理完到「仓库管理」停用，切换器随之消失。单据有未保存内容时 switchCurrentWarehouse 会拦下。
 * 管理员改名 / 停用仓库会触发 stock 同步，这里跟着重取列表。
 */
import { onBeforeUnmount, ref, watch } from 'vue'
import { useAppToast } from '../../composables/useAppToast'
import { useCurrentWarehouse } from '../../composables/useCurrentWarehouse'
import { useDataSyncRefresh } from '../../composables/useDataSyncRefresh'

const appToast = useAppToast()
const {
  warehouses, currentWarehouseId, currentWarehouseName, canSwitchWarehouse, noWarehouse,
  switchCurrentWarehouse, refreshWarehouses,
} = useCurrentWarehouse()
useDataSyncRefresh(['stock'], refreshWarehouses)

const open = ref(false)
const rootRef = ref<HTMLElement | null>(null)

function pick(id: number) {
  open.value = false
  const reason = switchCurrentWarehouse(id)
  if (reason) appToast.warn('现在不能切换仓库', reason, 4000)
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
  <span
    v-if="noWarehouse" class="ws-none"
    title="当前门店没有可用的仓库，库存、进货、销售都用不了。请联系管理员"
  >
    <FluentIcon name="warning" :size="13" />
    <span>没有可用仓库</span>
  </span>
  <div v-else-if="canSwitchWarehouse && currentWarehouseName" ref="rootRef" class="ws-root">
    <button
      type="button" class="ws-trigger" :class="{ 'is-open': open }"
      title="门店里还有以前多建的仓库：切过去处理完结存后，到「操作员管理 › 仓库管理」停用"
      aria-haspopup="listbox" :aria-expanded="open"
      @click="open = !open"
    >
      <FluentIcon name="box" :size="13" />
      <span class="ws-name">{{ currentWarehouseName }}</span>
      <FluentIcon name="chevron-down" :size="11" class="ws-caret" />
    </button>

    <div v-if="open" class="ws-menu" role="listbox" aria-label="选择当前仓库">
      <div class="ws-head">一个门店只能有一个仓库。多出来的仓库处理完结存后请停用</div>
      <button
        v-for="w in warehouses" :key="w.id" type="button" class="ws-item" role="option"
        :class="{ 'is-selected': w.id === currentWarehouseId }" :aria-selected="w.id === currentWarehouseId"
        @click="pick(w.id)"
      >
        <span class="ws-label">{{ w.name }}</span>
        <span v-if="w.isDefault" class="ws-tag">门店仓库</span>
        <FluentIcon v-if="w.id === currentWarehouseId" name="checkmark" :size="13" class="ws-check" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.ws-none {
  height: 26px;
  padding: 0 8px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--fui-warning-stroke);
  border-radius: var(--fui-radius-md);
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  white-space: nowrap;
  cursor: default;
}
.ws-root { position: relative; display: inline-flex; -webkit-app-region: no-drag; }

.ws-trigger {
  height: 26px;
  padding: 0 8px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid var(--fui-brand-border);
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}
.ws-trigger:hover,
.ws-trigger.is-open { border-color: var(--fui-brand); }
.ws-name { max-width: 140px; overflow: hidden; text-overflow: ellipsis; }
.ws-caret { opacity: .7; }

.ws-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: var(--fui-z-topbar-menu);
  width: 240px;
  padding: 4px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-flyout);
}
.ws-head { padding: 6px 10px 4px; font-size: var(--fui-fs-xs); line-height: 1.5; color: var(--fui-text-3); }
.ws-item {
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
.ws-item:hover { background: var(--fui-neutral-hover); }
.ws-item.is-selected { color: var(--fui-brand); font-weight: 600; }
.ws-label { flex: 1; white-space: nowrap; }
.ws-tag { font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.ws-check { color: var(--fui-brand); }
</style>
