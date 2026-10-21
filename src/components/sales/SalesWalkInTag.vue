<script setup lang="ts">
/**
 * 「散客」类型标签。散客是系统内置的一类客户，不是某个人的名字：
 * 用标签的样子（小号字 + 圆角胶囊 + 人形图标）和粗体客户名区分开，扫一眼就知道这是一类客户。
 * 中性灰：蓝色在销售页表示链接 / 色号，黄、红表示要处理的问题，散客只是类型，不该引起警觉。
 * 销售列表、单据页、开单表单共用。compact：列表里只留图标（圆形），悬停看说明。
 */
defineProps<{ compact?: boolean }>()
</script>

<template>
  <span
    class="walkin-tag" :class="{ 'is-compact': compact }"
    title="散客单：零散现结，不建档、不允许欠款" :aria-label="compact ? '散客' : undefined"
  >
    <FluentIcon name="person" :size="12" />
    <span v-if="!compact">散客</span>
  </span>
</template>

<style scoped>
.walkin-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 8px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
  vertical-align: middle;
}
.walkin-tag.is-compact {
  justify-content: center;
  width: 20px;
  padding: 0;
}
</style>
