<script setup lang="ts">
/**
 * 顶部统计条里「Top N 排行」悬停浮层的统一内容模板。
 * 配合 StatBarItem 的 #popover 插槽使用（供货商排行 / 类型金额排行 / 欠款客户排行共用）。
 */
export interface StatRankEntry {
  key: string | number
  name: string
  meta?: string
  valueText: string
  percent: number
}

withDefaults(defineProps<{
  title: string
  items: StatRankEntry[]
  emptyText?: string
}>(), {
  emptyText: '暂无数据',
})
</script>

<template>
  <div class="srp-wrap">
    <div class="srp-title">{{ title }}</div>
    <template v-if="items.length">
      <div v-for="(item, idx) in items" :key="item.key" class="srp-row">
        <span class="srp-rank" :class="{ 'is-top': idx === 0 }">{{ idx + 1 }}</span>
        <span class="srp-name" :title="item.meta ? `${item.name}（${item.meta}）` : item.name">
          <span class="srp-name-text">{{ item.name }}</span>
          <small v-if="item.meta" class="srp-meta">{{ item.meta }}</small>
        </span>
        <span class="srp-bar"><i :style="{ width: `${item.percent}%` }" /></span>
        <span class="srp-val">{{ item.valueText }}</span>
      </div>
    </template>
    <div v-else class="srp-empty">{{ emptyText }}</div>
  </div>
</template>

<style scoped>
.srp-title {
  margin-bottom: 8px;
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  color: var(--fui-text-3);
}

.srp-row {
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr) 48px 84px;
  align-items: center;
  gap: 8px;
  font-size: var(--fui-fs-sm);
}

.srp-row + .srp-row {
  margin-top: 6px;
}

.srp-rank {
  width: 16px;
  height: 16px;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.srp-rank.is-top {
  background-color: var(--fui-brand);
  color: var(--fui-on-brand);
}

.srp-name {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  min-width: 0;
  color: var(--fui-text-1);
}

.srp-name-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.srp-meta {
  flex-shrink: 0;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.srp-bar {
  height: 4px;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-neutral-bg-3);
  overflow: hidden;
}

.srp-bar i {
  display: block;
  height: 100%;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-brand);
}

.srp-val {
  text-align: right;
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  color: var(--fui-text-1);
}

.srp-empty {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3);
}
</style>
