<script setup lang="ts">
/**
 * 台账上的库位格：平时显示文字，有权限的人点一下变成下拉，选完即存。
 * 货挪了地方就在这里改，不经过任何单据；只能选库位字典里的，和入库时一样。
 *
 * 事件都在格子里 stop 掉：外层行的双击 / 回车是「进流水页」。
 */
import { computed, nextTick, ref } from 'vue'
import { updateBatchLocation } from '../../services/stockService'
import { useAppToast } from '../../composables/useAppToast'
import type { StockBalance } from '../../types'

const props = defineProps<{
  row: StockBalance
  /** 库位字典，设置里维护 */
  locations: string[]
  editable: boolean
}>()

const emit = defineEmits<{ saved: [location: string] }>()

const appToast = useAppToast()
const editing = ref(false)
const saving = ref(false)
const selectRef = ref<HTMLSelectElement | null>(null)

/** 当前库位万一已不在字典里，也要留在选项里，否则下拉会显示成空 */
const options = computed(() => {
  const current = props.row.location
  return current && !props.locations.includes(current) ? [current, ...props.locations] : props.locations
})

const canEdit = computed(() => props.editable && (props.locations.length > 0 || props.row.location !== ''))

async function start() {
  editing.value = true
  await nextTick()
  selectRef.value?.focus()
}

async function onChange(event: Event) {
  const value = (event.target as HTMLSelectElement).value
  if (value === props.row.location) {
    editing.value = false
    return
  }
  saving.value = true
  try {
    const saved = await updateBatchLocation({
      goodsId: props.row.goodsId,
      colorCode: props.row.colorCode,
      warehouseId: props.row.warehouseId,
      location: value,
    })
    emit('saved', saved)
    appToast.success('库位已修改', `${props.row.code} · ${props.row.colorCode} → ${saved || '未指定'}`, 2000)
  } catch (e) {
    appToast.error('库位修改失败', e)
  } finally {
    saving.value = false
    editing.value = false
  }
}
</script>

<template>
  <select
    v-if="editing"
    ref="selectRef"
    class="loc-select"
    :value="row.location"
    :disabled="saving"
    aria-label="库位"
    @change="onChange"
    @blur="!saving && (editing = false)"
    @keydown.esc.stop="editing = false"
    @keydown.enter.stop
    @click.stop
    @dblclick.stop
  >
    <option value="">不指定</option>
    <option v-for="name in options" :key="name" :value="name">{{ name }}</option>
  </select>
  <button
    v-else-if="canEdit"
    type="button"
    class="loc-btn"
    :class="{ 'is-empty': !row.location }"
    title="修改库位（货挪了地方）"
    @click.stop="start"
    @dblclick.stop
    @keydown.enter.stop
  >
    <span>{{ row.location || '—' }}</span>
    <FluentIcon name="edit" :size="11" class="loc-icon" />
  </button>
  <span v-else :class="{ 'loc-empty': !row.location }">{{ row.location || '—' }}</span>
</template>

<style scoped>
.loc-btn {
  display: inline-flex; align-items: center; gap: 4px; max-width: 100%;
  padding: 1px 4px; margin: 0 -4px;
  border: 1px solid transparent; border-radius: var(--fui-radius-md, 4px);
  background: none; font: inherit; color: inherit; cursor: pointer; text-align: left;
}
.loc-btn span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.loc-btn.is-empty, .loc-empty { color: var(--fui-text-3); }
.loc-icon { color: var(--fui-text-3); opacity: 0; flex: none; }
.loc-btn:hover, .loc-btn:focus-visible { border-color: var(--fui-stroke-1); background: var(--fui-neutral-bg-1); }
.loc-btn:hover .loc-icon, .loc-btn:focus-visible .loc-icon, tr:hover .loc-icon { opacity: 1; }
.loc-select {
  width: 100%; height: 24px; padding: 0 4px;
  border: 1px solid var(--fui-stroke-focus-1); border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1);
  font-family: inherit; font-size: var(--fui-fs-sm); cursor: pointer; outline: none;
}
</style>
