<script setup lang="ts">
/**
 * 仓库管理（只给系统管理员，挂在「操作员管理」页头）。2026-10-05 起每个门店一个库：
 * 这里管的是**顶栏当前门店**的仓库，门店里的人都能用这个门店启用中的仓库。
 *
 * · 仓库不删除，只停用：流水、单据都挂着仓库。默认仓库、还有结存 / 待审进货 / 草稿单据的仓库不能停用，
 *   原因由后端给出，这里原样提示。
 * · 要管别的门店的仓库，先在顶栏切到那个门店。
 */
import { computed, ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Button from 'primevue/button'
import { createWarehouse, getManagedWarehouses, updateWarehouse } from '../../services/stockService'
import { useAppToast } from '../../composables/useAppToast'
import { refreshWarehouses } from '../../composables/useCurrentWarehouse'
import { useCurrentStore } from '../../composables/useCurrentStore'
import { errMsg } from '../../utils/errors'
import type { Warehouse } from '../../types'

const props = defineProps<{ visible: boolean }>()
const emit = defineEmits<{ close: []; changed: [] }>()

const appToast = useAppToast()
const { currentStoreName } = useCurrentStore()
const warehouses = ref<Warehouse[]>([])
const loading = ref(false)
/** 正在保存的仓库 id，那一行的按钮先禁用 */
const busyId = ref(0)

const newName = ref('')
const adding = ref(false)
const editingId = ref(0)
const editingName = ref('')

const activeCount = computed(() => warehouses.value.filter(w => w.isActive).length)

async function fetchAll() {
  loading.value = true
  try {
    warehouses.value = await getManagedWarehouses()
  } catch (err) {
    appToast.error('读取仓库失败', errMsg(err, '请稍后再试'))
  } finally {
    loading.value = false
  }
}

watch(() => props.visible, open => {
  if (!open) return
  newName.value = ''
  editingId.value = 0
  void fetchAll()
})

/** 改动成功后：替换这一行、刷新顶栏能切的仓库、通知父页面 */
function applied(next: Warehouse) {
  const index = warehouses.value.findIndex(w => w.id === next.id)
  if (index >= 0) warehouses.value.splice(index, 1, next)
  else warehouses.value.push(next)
  void refreshWarehouses()
  emit('changed')
}

async function run(id: number, action: () => Promise<Warehouse>, failTitle: string, after?: () => void) {
  busyId.value = id
  try {
    applied(await action())
    after?.()
  } catch (err) {
    appToast.error(failTitle, errMsg(err, '操作失败'), 4000)
  } finally {
    busyId.value = 0
  }
}

async function add() {
  const name = newName.value.trim()
  if (!name || adding.value) return
  adding.value = true
  try {
    applied(await createWarehouse({ name }))
    newName.value = ''
    appToast.success('仓库已新增', `「${currentStoreName.value}」的人都能在顶栏切到「${name}」`, 3000)
  } catch (err) {
    appToast.error('新增失败', errMsg(err, '操作失败'), 4000)
  } finally {
    adding.value = false
  }
}

function beginRename(w: Warehouse) {
  editingId.value = w.id
  editingName.value = w.name
}

function confirmRename(w: Warehouse) {
  const name = editingName.value.trim()
  if (!name || name === w.name) {
    editingId.value = 0
    return
  }
  void run(w.id, () => updateWarehouse(w.id, { name }), '改名失败', () => { editingId.value = 0 })
}

function setDefault(w: Warehouse) {
  void run(w.id, async () => {
    const next = await updateWarehouse(w.id, { isDefault: true })
    // 原来的默认仓库也变了，整表重取最省事
    await fetchAll()
    return next
  }, '设为默认失败')
}

function toggleActive(w: Warehouse) {
  void run(w.id, () => updateWarehouse(w.id, { isActive: !w.isActive }), w.isActive ? '停用失败' : '启用失败')
}

function onUpdateVisible(value: boolean) {
  if (!value) emit('close')
}
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    :style="{ width: '560px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="true"
    @update:visible="onUpdateVisible"
  >
    <template #header>
      <div class="fb-dialog-header-text">
        <div class="fb-dialog-title">仓库管理 · {{ currentStoreName }}</div>
        <div class="fb-dialog-desc">这个门店的人都能用它启用中的仓库；要管别的门店的仓库，先在顶栏切到那个门店</div>
      </div>
    </template>

    <div class="wm-body">
      <div class="wm-add">
        <InputText
          v-model="newName" class="wm-add-input" placeholder="新仓库名称，例如「江北仓库」" maxlength="30"
          @keydown.enter="add"
        />
        <Button size="small" class="fui-btn-primary" :disabled="!newName.trim() || adding" @click="add">
          <FluentIcon :name="adding ? 'sync' : 'add'" :size="13" :class="{ spin: adding }" />
          <span>新增仓库</span>
        </Button>
      </div>

      <div v-if="loading && !warehouses.length" class="wm-empty">
        <FluentIcon name="sync" :size="16" class="spin" />
        <span>正在读取仓库...</span>
      </div>

      <table v-else class="wm-table">
        <thead>
          <tr>
            <th>仓库</th>
            <th style="width: 220px" class="wm-right"></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="w in warehouses" :key="w.id" :class="{ 'is-off': !w.isActive }">
            <td>
              <div v-if="editingId === w.id" class="wm-rename">
                <InputText
                  v-model="editingName" class="wm-rename-input" maxlength="30" autofocus
                  @keydown.enter="confirmRename(w)" @keydown.esc="editingId = 0"
                />
                <button type="button" class="wm-icon" title="保存" :disabled="busyId === w.id" @click="confirmRename(w)">
                  <FluentIcon name="checkmark" :size="13" />
                </button>
                <button type="button" class="wm-icon" title="取消" @click="editingId = 0">
                  <FluentIcon name="dismiss" :size="13" />
                </button>
              </div>
              <div v-else class="wm-name">
                <span class="wm-name-text">{{ w.name }}</span>
                <span v-if="w.isDefault" class="wm-tag is-brand">默认</span>
                <span v-if="!w.isActive" class="wm-tag">已停用</span>
              </div>
            </td>
            <td class="wm-right">
              <div class="wm-actions">
                <button type="button" class="wm-link" :disabled="busyId === w.id" @click="beginRename(w)">改名</button>
                <button
                  v-if="w.isActive && !w.isDefault" type="button" class="wm-link" :disabled="busyId === w.id"
                  title="新用户、没选过仓库的账号，顶栏默认落在这个仓库"
                  @click="setDefault(w)"
                >设为默认</button>
                <button
                  v-if="!w.isDefault" type="button" class="wm-link" :class="{ 'is-danger': w.isActive }"
                  :disabled="busyId === w.id || (w.isActive && activeCount <= 1)"
                  :title="w.isActive ? '停用后谁都不能再选它；还有结存、待审进货或草稿单据时不能停用' : '重新启用'"
                  @click="toggleActive(w)"
                >{{ w.isActive ? '停用' : '启用' }}</button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <template #footer>
      <div class="wm-foot">
        <span class="wm-foot-hint">仓库不能删除，只能停用——流水和单据都记着它</span>
        <Button size="small" class="fui-btn-primary" @click="emit('close')">完成</Button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.wm-body { display: flex; flex-direction: column; gap: 12px; }
.wm-add { display: flex; align-items: center; gap: 8px; }
.wm-add-input { flex: 1; min-width: 0; }
.wm-empty {
  display: flex; align-items: center; justify-content: center; gap: 8px;
  padding: 24px 0; color: var(--fui-text-3); font-size: var(--fui-fs-sm);
}

.wm-table { width: 100%; border-collapse: collapse; font-size: var(--fui-fs-base); }
.wm-table th {
  padding: 6px 10px; text-align: left; font-size: var(--fui-fs-xs); font-weight: 600; color: var(--fui-text-3);
  border-bottom: 1px solid var(--fui-stroke-2); white-space: nowrap;
}
.wm-table td { padding: 8px 10px; border-bottom: 1px solid var(--fui-stroke-subtle); vertical-align: top; }
.wm-table tr.is-off td { color: var(--fui-text-3); }
.wm-right { text-align: right; }

.wm-name { display: flex; align-items: center; gap: 6px; min-height: 24px; flex-wrap: wrap; }
.wm-name-text { font-weight: 600; color: var(--fui-text-1); }
tr.is-off .wm-name-text { color: var(--fui-text-3); }
.wm-tag {
  display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-3); color: var(--fui-text-3); font-size: var(--fui-fs-xs); font-weight: 500;
}
.wm-tag.is-brand { background: var(--fui-brand-subtle); color: var(--fui-brand); }

.wm-rename { display: flex; align-items: center; gap: 4px; }
.wm-rename-input { flex: 1; min-width: 0; height: 28px; }
.wm-icon {
  width: 24px; height: 24px; display: inline-flex; align-items: center; justify-content: center;
  border: none; border-radius: var(--fui-radius-md); background: transparent; color: var(--fui-text-3); cursor: pointer;
}
.wm-icon:hover:not(:disabled) { background: var(--fui-neutral-hover); color: var(--fui-text-1); }


.wm-actions { display: inline-flex; align-items: center; gap: 12px; min-height: 24px; }
.wm-link {
  padding: 0; border: none; background: transparent; color: var(--fui-brand);
  font: inherit; font-size: var(--fui-fs-sm); cursor: pointer; white-space: nowrap;
}
.wm-link:hover:not(:disabled) { text-decoration: underline; }
.wm-link.is-danger { color: var(--fui-danger-fg); }
.wm-link:disabled { color: var(--fui-text-3); cursor: default; text-decoration: none; }

.wm-foot { display: flex; align-items: center; justify-content: space-between; width: 100%; gap: 12px; }
.wm-foot-hint { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
</style>
