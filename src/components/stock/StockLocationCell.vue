<script setup lang="ts">
/**
 * 台账上的库位格：平时显示文字，有权限的人点一下变成下拉，选完即存。
 * 货挪了地方就在这里改，不经过任何单据；只能选库位字典里的，和入库时一样。
 *
 * 同一批货分放几处时，台账按库位一处一行（2026-10-23），这一格改的是这一行（这一处）的货：
 * 整处挪到选的库位。选的库位上已经有同色号的货时，先问要不要把数量合并过去
 * （后端报 LOCATION_MERGE_REQUIRED，问过再带 merge 重发）。
 *
 * 事件都在格子里 stop 掉：外层行的双击 / 回车是「进流水页」。
 */
import { computed, nextTick, ref } from 'vue'
import { moveBatchLocation } from '../../services/stockService'
import { ApiError } from '../../services/api'
import { useAppToast } from '../../composables/useAppToast'
import { useConfirmDialog } from '../../composables/useConfirmDialog'
import type { LocationHint } from '../../domain/locationPicker'
import type { StockBalance } from '../../types'
import LocationPicker from './LocationPicker.vue'

const props = defineProps<{
  /** 台账的一行：一个批次在一个库位上的货（location 空串 = 未指定库位） */
  row: StockBalance
  /** 库位字典，设置里维护 */
  locations: string[]
  editable: boolean
}>()

/** 挪完后台账的行会拆 / 并，交给父组件整个重取 */
const emit = defineEmits<{ saved: [] }>()

const appToast = useAppToast()
const { askConfirm } = useConfirmDialog()
const editing = ref(false)
const saving = ref(false)
const pickerRef = ref<InstanceType<typeof LocationPicker> | null>(null)

const canEdit = computed(() => props.editable && (props.locations.length > 0 || props.row.location !== ''))

/** 同批次其他已放库位排在推荐里，合并挪位时一眼点到 */
const hints = computed<LocationHint[]>(() =>
  (props.row.locations ?? [])
    .map(split => split.location)
    .filter(name => Boolean(name) && name !== props.row.location)
    .map(name => ({ name, tag: '同批' })),
)

async function start() {
  editing.value = true
  await nextTick()
  pickerRef.value?.focus()
}

async function move(to: string, merge: boolean): Promise<void> {
  const from = props.row.location
  try {
    await moveBatchLocation({
      goodsId: props.row.goodsId,
      colorCode: props.row.colorCode,
      warehouseId: props.row.warehouseId,
      from,
      to,
      merge,
    })
    emit('saved')
    appToast.success(merge ? '库位已合并' : '库位已修改', `${props.row.code} · ${props.row.colorCode}：${from || '未指定'} → ${to || '未指定'}`, 2000)
  } catch (error) {
    if (error instanceof ApiError && error.code === 'LOCATION_MERGE_REQUIRED') {
      const detail = (error.details ?? {}) as { existingQty?: number; movingQty?: number; mergedQty?: number }
      const unit = props.row.unit
      const ok = await askConfirm({
        header: '合并库存数量？',
        message: `「${to}」已经有 ${props.row.code} 色号 ${props.row.colorCode} 的货 ${detail.existingQty ?? ''}${unit}。`
          + `把这里的 ${detail.movingQty ?? ''}${unit} 挪过去后，两行合并成「${to}」${detail.mergedQty ?? ''}${unit}。`,
        acceptLabel: '合并',
      })
      if (ok) return move(to, true)
      return
    }
    appToast.error('库位修改失败', error)
  }
}

async function onPick(value: string) {
  if (value === props.row.location) {
    editing.value = false
    return
  }
  saving.value = true
  try {
    await move(value, false)
  } finally {
    saving.value = false
    editing.value = false
  }
}

function onClose() {
  if (!saving.value) editing.value = false
}
</script>

<template>
  <span
    v-if="editing"
    class="loc-edit"
    @click.stop
    @dblclick.stop
    @keydown.enter.stop
    @keydown.esc.stop="onClose"
  >
    <LocationPicker
      ref="pickerRef"
      variant="compact"
      :model-value="row.location"
      :locations="locations"
      :hints="hints"
      :disabled="saving"
      placeholder="不指定"
      empty-action-label="不指定库位"
      :pop-title="`${row.code} · 修改库位`"
      aria-label="库位"
      @select="onPick"
      @close="onClose"
    />
  </span>
  <button
    v-else-if="canEdit"
    type="button"
    class="loc-btn"
    :class="{ 'is-empty': !row.location }"
    title="修改库位（货挪了地方）；改成同色号已有的库位时会询问是否合并数量"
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
.loc-edit {
  display: inline-flex;
  width: 100%;
  min-width: 0;
}
.loc-btn {
  display: inline-flex; align-items: center; gap: 4px; max-width: 100%;
  padding: 0 4px; margin: 0 -4px;
  border: 1px solid transparent; border-radius: var(--fui-radius-md);
  background: none; font: inherit; color: inherit; cursor: pointer; text-align: left;
}
.loc-btn span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.loc-btn.is-empty, .loc-empty { color: var(--fui-text-3); }
.loc-icon { color: var(--fui-text-3); opacity: 0; flex: none; }
.loc-btn:hover, .loc-btn:focus-visible { border-color: var(--fui-stroke-1); background: var(--fui-neutral-bg-1); }
.loc-btn:hover .loc-icon, .loc-btn:focus-visible .loc-icon, tr:hover .loc-icon { opacity: 1; }
</style>
