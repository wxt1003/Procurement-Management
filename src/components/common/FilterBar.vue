<script setup lang="ts">
/**
 * 列表页的过滤栏（2026-10-16 起全站统一，样板是销售业务页）。
 *
 * 左边（默认插槽）：分段按钮 SegFilter、日期范围 DateRangeFilter、已生效的筛选标签 FilterTag、
 * 「＋ 添加筛选」FilterMenu，按这个顺序放；有筛选生效时末尾自动出「清除筛选」。
 * 右边（search 插槽）：搜索框 SearchBox，只放搜索——批量操作、导出这类按钮放页头或表格卡片头。
 *
 * 控件直接落在画布上，不包卡片。各控件的样子在它们自己的组件里，这里只管排布。
 */
defineProps<{
  /** 有用户加的筛选时为 true，末尾出「清除筛选」 */
  clearable?: boolean
  /** 「清除筛选」的悬停说明；有默认值的页面写清楚清除后回到什么，比如「回到本月、按编号」 */
  clearTitle?: string
  ariaLabel?: string
}>()
const emit = defineEmits<{ clear: [] }>()
</script>

<template>
  <div class="fbar" role="search" :aria-label="ariaLabel ?? '搜索与筛选'">
    <div class="fbar-group">
      <slot />
      <button v-if="clearable" type="button" class="fbar-clear" :title="clearTitle ?? '重置所有筛选条件'" @click="emit('clear')">
        <FluentIcon name="filter-dismiss" :size="13" />
        <span>清除筛选</span>
      </button>
    </div>
    <div v-if="$slots.search" class="fbar-group fbar-search">
      <slot name="search" />
    </div>
  </div>
</template>

<style scoped>
.fbar { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; flex-shrink: 0; }
.fbar-group { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.fbar-search { flex: 0 1 390px; min-width: 220px; justify-content: flex-end; }
.fbar-search :slotted(.pm-search-box) { flex: 1 1 390px; max-width: 390px; }
.fbar-clear {
  display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0;
  padding: 4px 8px; border: none; border-radius: var(--fui-radius-md); background: transparent;
  font-family: inherit; font-size: var(--fui-fs-sm); color: var(--fui-brand); cursor: pointer; white-space: nowrap;
}
.fbar-clear:hover { background-color: var(--fui-brand-subtle); }
</style>
