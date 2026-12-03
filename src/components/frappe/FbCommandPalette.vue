<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useRouter } from 'vue-router'
import type { IconName } from '../common/icons'
import { isPrintOnlyMode, setPrintOnlyMode } from '../../services/printOnlyMode'
import { isScreenLocked } from '../../services/screenLock'
import { toggleTheme } from '../../services/themeService'
import { openMemoDrawer } from '../../composables/useMemoDrawer'

const props = withDefaults(defineProps<{
  visible: boolean
}>(), {
  visible: false,
})

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (e: 'select', item: CommandItem): void
}>()

const router = useRouter()
const searchInput = ref<HTMLInputElement | null>(null)
const query = ref('')
const selectedIndex = ref(0)

export interface CommandItem {
  id: string
  title: string
  category: 'Navigation' | 'Action' | 'Theme'
  icon: IconName
  iconColor?: string
  badge?: string
  path?: string
  action?: () => void
}

const DEFAULT_COMMANDS: CommandItem[] = [
  {
    id: 'print-only', title: '切换到打单模式', category: 'Action', icon: 'receipt', badge: 'F5',
    action: async () => {
      setPrintOnlyMode(true)
      // Unmount normal pages (including their leave/save guards) before changing routes.
      await nextTick()
      void router.replace('/print-only')
    },
  },
  { id: 'nav-purchase', title: '跳转至：进货采购记录', category: 'Navigation', icon: 'receipt', badge: 'Nav', path: '/purchase' },
  { id: 'nav-account', title: '跳转至：流水与定金对账', category: 'Navigation', icon: 'wallet', badge: 'Nav', path: '/account' },
  {
    id: 'action-memo',
    title: '打开备忘录（随手记事 / 推送提醒）',
    category: 'Action',
    icon: 'note',
    badge: 'Alt+M',
    action: () => {
      void nextTick(() => openMemoDrawer())
    },
  },
  { id: 'nav-quote', title: '跳转至：报价管理系统', category: 'Navigation', icon: 'document-pdf', badge: 'Nav', path: '/quote' },
  { id: 'nav-debt', title: '跳转至：往来欠款账本', category: 'Navigation', icon: 'book', badge: 'Nav', path: '/debt/ledger' },
  { id: 'nav-customer', title: '跳转至：客户档案管理', category: 'Navigation', icon: 'people', badge: 'Nav', path: '/debt/customer' },
  { id: 'nav-supplier', title: '跳转至：供货商管理', category: 'Navigation', icon: 'building-shop', badge: 'Nav', path: '/supplier' },
  { id: 'nav-goods', title: '跳转至：商品与物料管理', category: 'Navigation', icon: 'box', badge: 'Nav', path: '/goods' },
  { 
    id: 'theme-toggle', 
    title: '切换深色 / 浅色界面外观', 
    category: 'Theme', 
    icon: 'dark-theme', 
    badge: 'Theme',
    action: () => {
      void toggleTheme()
    }
  },
]

const filteredCommands = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return DEFAULT_COMMANDS
  return DEFAULT_COMMANDS.filter(cmd => 
    cmd.title.toLowerCase().includes(q) || 
    cmd.category.toLowerCase().includes(q)
  )
})

function close() {
  emit('update:visible', false)
  query.value = ''
  selectedIndex.value = 0
}

function handleSelect(item: CommandItem) {
  if (item.action) {
    item.action()
  } else if (item.path) {
    router.push(item.path)
  }
  emit('select', item)
  close()
}

function handleKeydown(e: KeyboardEvent) {
  if (isScreenLocked.value || isPrintOnlyMode.value || e.altKey || e.shiftKey) return
  if (!props.visible) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      emit('update:visible', true)
    }
    return
  }

  // 面板已开时 Ctrl+K 再按一次收起，保持快捷键的开关语义
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    close()
  } else if (e.key === 'Escape') {
    e.preventDefault()
    close()
  } else if (e.key === 'ArrowDown') {
    e.preventDefault()
    selectedIndex.value = (selectedIndex.value + 1) % Math.max(1, filteredCommands.value.length)
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    selectedIndex.value = (selectedIndex.value - 1 + filteredCommands.value.length) % Math.max(1, filteredCommands.value.length)
  } else if (e.key === 'Enter') {
    e.preventDefault()
    if (filteredCommands.value[selectedIndex.value]) {
      handleSelect(filteredCommands.value[selectedIndex.value])
    }
  }
}

// 快捷键和标题栏搜索框两种打开方式，都要在面板出现后把焦点放进输入框
watch(() => props.visible, (visible) => {
  if (visible) nextTick(() => searchInput.value?.focus())
})

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeydown)
})
</script>

<template>
  <Teleport to="body">
    <div 
      v-if="visible" 
      class="fb-palette-overlay"
      @click="close"
    >
      <div 
        class="fb-palette-modal"
        @click.stop
      >
        <div class="fb-palette-input-box">
          <FluentIcon name="search" :size="16" class="fb-palette-search-icon" />
          <input 
            ref="searchInput"
            v-model="query"
            type="text"
            class="fb-palette-input"
            placeholder="输入功能、单号或页面进行快速跳转 (Ctrl+K)..."
            @input="selectedIndex = 0"
          />
          <span class="fb-kbd">Esc 退出</span>
        </div>

        <div class="fb-palette-list">
          <div 
            v-for="(item, idx) in filteredCommands"
            :key="item.id"
            class="fb-palette-item"
            :class="{ 'is-selected': idx === selectedIndex }"
            @click="handleSelect(item)"
            @mouseenter="selectedIndex = idx"
          >
            <div class="fb-palette-item-left">
              <FluentIcon :name="item.icon" :size="16" :style="{ color: item.iconColor }" />
              <span>{{ item.title }}</span>
            </div>
            <span v-if="item.badge" class="fb-palette-badge">{{ item.badge }}</span>
          </div>

          <div v-if="filteredCommands.length === 0" class="fb-palette-empty">
            没有找到匹配的指令或页面
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.fb-palette-overlay {
  position: fixed;
  inset: 0;
  background-color: var(--fui-dialog-overlay);
  /* Also usable from the login screen, which sits above the ordinary shell overlays. */
  z-index: max(var(--fui-z-palette), calc(var(--fui-z-auth) + 1));
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 14vh;
  animation: fbBackdropIn 100ms ease;
}

@keyframes fbBackdropIn {
  from { opacity: 0; }
  to { opacity: 1; }
}

.fb-palette-modal {
  width: 560px;
  max-width: 92vw;
  background-color: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-lg);
  box-shadow: var(--fui-shadow-flyout);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  animation: fbModalIn 120ms ease;
}

@keyframes fbModalIn {
  from { opacity: 0; transform: translateY(-12px); }
  to { opacity: 1; transform: translateY(0); }
}

.fb-palette-input-box {
  display: flex;
  align-items: center;
  padding: 12px 16px;
  border-bottom: 1px solid var(--fui-stroke-2);
  gap: 10px;
  background-color: var(--fui-neutral-bg-1);
}

.fb-palette-search-icon {
  font-size: var(--fui-fs-xl);
  color: var(--fui-text-3);
}

.fb-palette-input {
  flex: 1;
  border: 0;
  outline: none;
  background: transparent;
  font-size: var(--fui-fs-base);
  color: var(--fui-text-1);
}

.fb-palette-input::placeholder {
  color: var(--fui-text-3);
}

.fb-kbd {
  font-size: var(--fui-fs-sm);
  font-family: var(--fui-font-base);
  background-color: var(--fui-neutral-bg-2);
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  padding: 2px 6px;
  color: var(--fui-text-3);
  line-height: 14px;
}

.fb-palette-list {
  max-height: 320px;
  overflow-y: auto;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.fb-palette-item {
  padding: 8px 12px;
  border-radius: var(--fui-radius-md);
  display: flex;
  align-items: center;
  justify-content: space-between;
  cursor: pointer;
  font-size: var(--fui-fs-base);
  color: var(--fui-text-1);
  transition: background-color 100ms ease;
}

.fb-palette-item.is-selected {
  background-color: var(--fui-neutral-bg-3);
}

.fb-palette-item-left {
  display: flex;
  align-items: center;
  gap: 10px;
}

.fb-palette-item-left i {
  font-size: var(--fui-fs-lg);
  color: var(--fui-text-2);
}

.fb-palette-badge {
  font-size: var(--fui-fs-sm);
  font-family: var(--fui-font-base);
  padding: 2px 6px;
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-2);
  border: 1px solid var(--fui-stroke-2);
  color: var(--fui-text-3);
}

.fb-palette-empty {
  padding: 24px;
  text-align: center;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}
</style>
