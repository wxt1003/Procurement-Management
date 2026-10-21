import { computed, onBeforeUnmount, ref } from 'vue'

/**
 * 设置页卡片的折叠：默认收起，只露图标、标题和一句说明，点标题行展开（2026-10-16 用户定）。
 * 卡片一多全摊开密密麻麻，要找的功能得翻半天；收起后一屏就能扫完有哪些设置。
 *
 * 同一时间只展开一张（2026-10-21 用户定）：展开某张时，其他已展开的自动收起。
 * 所以「当前展开的是哪张」放在模块级共享，各卡片只比对自己的编号。
 *
 * 每次进设置页都从收起开始，不记上次展开了哪张 —— 用户要的就是「默认折叠」。
 * 卡片卸载（切页签、离开设置页）时若它正开着就清掉，下次进来仍是全收起。
 * 内容用 v-show 藏而不是 v-if：卡片照常在挂载时拉数据，展开时不再闪一下加载态。
 */
const openSectionId = ref<number | null>(null)
let nextSectionId = 0

export function useSectionCollapse(initialOpen = false) {
  const id = ++nextSectionId
  if (initialOpen) openSectionId.value = id

  const sectionOpen = computed({
    get: () => openSectionId.value === id,
    set: (open: boolean) => {
      if (open) openSectionId.value = id
      else if (openSectionId.value === id) openSectionId.value = null
    },
  })

  function toggleSection() {
    sectionOpen.value = !sectionOpen.value
  }

  onBeforeUnmount(() => {
    if (openSectionId.value === id) openSectionId.value = null
  })

  return { sectionOpen, toggleSection }
}
