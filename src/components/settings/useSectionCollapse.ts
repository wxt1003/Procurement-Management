import { ref } from 'vue'

/**
 * 设置页卡片的折叠：默认收起，只露图标、标题和一句说明，点标题行展开（2026-10-16 用户定）。
 * 卡片一多全摊开密密麻麻，要找的功能得翻半天；收起后一屏就能扫完有哪些设置。
 *
 * 每次进设置页都从收起开始，不记上次展开了哪张 —— 用户要的就是「默认折叠」。
 * 内容用 v-show 藏而不是 v-if：卡片照常在挂载时拉数据，展开时不再闪一下加载态。
 */
export function useSectionCollapse(initialOpen = false) {
  const sectionOpen = ref(initialOpen)
  function toggleSection() {
    sectionOpen.value = !sectionOpen.value
  }
  return { sectionOpen, toggleSection }
}
