<script setup lang="ts">
import { ref } from 'vue'
import Popover from 'primevue/popover'
import { currentPreset, setPreset, type PresetName } from '../../primevue'
import type { IconName } from '../common/icons'

interface PresetOption {
  name: PresetName
  label: string
  hint: string
  icon: IconName
}

const PRESETS: PresetOption[] = [
  { name: 'aura', label: 'Aura', hint: '现代圆润',  icon: 'sparkle' },
  { name: 'material', label: 'Material', hint: '谷歌质感', icon: 'square-multiple' },
  { name: 'lara', label: 'Lara', hint: '平衡通用',  icon: 'grid' },
  { name: 'nora', label: 'Nora', hint: '紧凑数据', icon: 'table' },
]

const popover = ref()

function toggle(e: Event) {
  popover.value?.toggle(e)
}

function pick(name: PresetName) {
  setPreset(name)
  popover.value?.hide()
}
</script>

<template>
  <button class="theme-trigger" @click="toggle" v-tooltip.bottom="'切换主题'">
    <FluentIcon name="palette" :size="16" />
  </button>

  <Popover ref="popover" class="theme-popover">
    <div class="theme-list">
      <div class="theme-list-title">PrimeVue 主题</div>
      <button
        v-for="p in PRESETS"
        :key="p.name"
        class="theme-item"
        :class="{ active: currentPreset === p.name }"
        @click="pick(p.name)"
      >
        <span class="theme-item-icon">
          <FluentIcon :name="p.icon" :filled="currentPreset === p.name" :size="18" />
        </span>
        <div class="theme-item-text">
          <span class="theme-item-name">{{ p.label }}</span>
          <span class="theme-item-hint">{{ p.hint }}</span>
        </div>
        <FluentIcon v-if="currentPreset === p.name" name="checkmark" :size="14" class="theme-item-check" />
      </button>
    </div>
  </Popover>
</template>

<style scoped>
.theme-trigger {
  width: 30px; height: 30px;
  border: none; border-radius: 8px;
  background: transparent; color: #414755;
  display: flex; align-items: center; justify-content: center;
  cursor: pointer; font-size: var(--fui-fs-lg);
  transition: background .12s, color .12s;
}
.theme-trigger:hover { background: #ecedf9; color: #0057c2; }

.theme-list { display: flex; flex-direction: column; gap: 2px; min-width: 200px; }
.theme-list-title {
  font-size: var(--fui-fs-sm); color: #888; font-weight: 600;
  padding: 2px 8px 8px; text-transform: uppercase; letter-spacing: .06em;
}
.theme-item {
  display: flex; align-items: center; gap: 10px;
  padding: 8px 10px; border: none; border-radius: 6px;
  background: transparent; color: #1a2745; cursor: pointer;
  font-family: inherit; text-align: left;
  transition: background .12s;
}
.theme-item:hover { background: #f0f3f7; }
.theme-item.active { background: #e8efff; }

.theme-item-icon {
  font-size: var(--fui-fs-xl); color: #6b8bbf;
  width: 28px; height: 28px;
  display: flex; align-items: center; justify-content: center;
  background: #f5f8fc; border-radius: 6px;
  flex-shrink: 0;
}
.theme-item.active .theme-item-icon { background: #d9e6ff; color: #2b5797; }

.theme-item-text { display: flex; flex-direction: column; flex: 1; min-width: 0; }
.theme-item-name { font-size: var(--fui-fs-base); font-weight: 600; color: #1a2745; }
.theme-item-hint { font-size: var(--fui-fs-sm); color: #888; }

.theme-item-check { font-size: var(--fui-fs-md); color: #2b5797; flex-shrink: 0; }
</style>
