<script setup lang="ts">
/**
 * 出库单 / 退货单的「客户」格：散客放进客户下拉里，不再单独占一行「客户开单 | 散客」开关（2026-10-21 用户定）。
 *
 * · 下拉第一项固定是「散客」（图标 + 分隔线和普通客户隔开），在搜索框里打「散客」也能搜到。
 * · 选了散客，客户格换成散客标签，尾部 × = 改回按客户开单；选别的客户照常发 update / change。
 * · creatable：下拉底部固定一条「＋ 新建客户」（出库单用；退货单不在这里建档）。
 */
import { computed } from 'vue'
import FbSearchSelect from '../frappe/FbSearchSelect.vue'
import SalesWalkInTag from './SalesWalkInTag.vue'

/** 下拉里「散客」那一项的值；客户 id 都是正整数，不会撞上 */
const WALK_IN = 'walk-in'

const props = defineProps<{
  /** 选中的客户 id，0 = 没选 */
  customerId: number
  options: Array<{ label: string; value: number; subtext?: string }>
  isWalkIn: boolean
  disabled?: boolean
  creatable?: boolean
  /** 散客一项的说明，出库单「现场结清」、退货单「现场退款」 */
  walkInHint: string
}>()
const emit = defineEmits<{
  'update:customerId': [id: number]
  change: []
  'walk-in': []
  customer: []
  create: []
}>()

const allOptions = computed(() => [
  { label: '散客', value: WALK_IN, subtext: props.walkInHint, keywords: '散客 零售 不建档', icon: 'person' as const, divider: true },
  ...props.options,
])

function onUpdate(value: unknown) {
  if (value === WALK_IN) {
    emit('walk-in')
    return
  }
  emit('update:customerId', Number(value) || 0)
  emit('change')
}
</script>

<template>
  <div v-if="isWalkIn" class="party-walkin" :class="{ 'is-disabled': disabled }">
    <SalesWalkInTag />
    <span class="party-walkin-hint">{{ walkInHint }}</span>
    <button
      v-if="!disabled" type="button" class="party-walkin-x" title="改回按客户开单" aria-label="改回按客户开单"
      @click="emit('customer')"
    >
      <FluentIcon name="dismiss" :size="12" />
    </button>
  </div>
  <!-- 0 = 未选。下拉只把 null / 空串当「没选」，直接传 0 会显示成「0」 -->
  <FbSearchSelect
    v-else
    :model-value="customerId || null" :options="allOptions" :allow-custom="false" :disabled="disabled"
    placeholder="选择客户或散客…" search-placeholder="输入客户名、电话，或选择「散客」…"
    @update:model-value="onUpdate"
  >
    <template v-if="creatable" #dropdown-footer="{ close }">
      <button type="button" class="party-create" @click="close(); emit('create')">
        <FluentIcon name="add" :size="12" />
        <span>新建客户</span>
      </button>
    </template>
  </FbSearchSelect>
</template>

<style scoped>
/* 散客：和下拉同样的框（32px、同色边框），里面是类型标签而不是客户名 */
.party-walkin {
  height: 32px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 4px 0 8px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  min-width: 0;
}
.party-walkin.is-disabled { background: var(--fui-neutral-bg-2); }
.party-walkin-hint {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}
.party-walkin-x {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  padding: 0;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
}
.party-walkin-x:hover { background: var(--fui-neutral-hover); color: var(--fui-text-1); }
.party-walkin-x:focus-visible { outline: 2px solid var(--fui-stroke-focus-1); outline-offset: -2px; }

.party-create {
  width: 100%;
  height: 28px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 6px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-brand);
  font: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  cursor: pointer;
}
.party-create:hover { background: var(--fui-brand-subtle); }
</style>
