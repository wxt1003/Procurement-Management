import { ref } from 'vue'

/**
 * Ctrl+K 命令面板的开关状态。面板挂在 App.vue，打开入口在标题栏，
 * 两边共用这一个 ref，避免再各自监听快捷键造成开了又立刻关。
 */
const paletteOpen = ref(false)

export function useCommandPalette() {
  return {
    paletteOpen,
    openPalette: () => { paletteOpen.value = true },
  }
}
