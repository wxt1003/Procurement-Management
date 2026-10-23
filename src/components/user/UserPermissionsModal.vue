<script setup lang="ts">
/**
 * 业务权限授予。宪法 §V：这是「聚焦单一动作 + 短表单」，所以用 Modal 不用 Drawer，填完即关。
 *
 * 权限点清单来自后端 PERMISSION_DEFINITIONS，不在这里再抄一份文案——
 * 加一个权限点只改后端常量，这个界面自动多一行。「慎重」标记、「编辑含查看」也都来自那份清单。
 */
import { ref, computed, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Checkbox from 'primevue/checkbox'
import Button from 'primevue/button'
import { getPermissionDefinitions, getUserPermissions, setUserPermissions } from '../../services/stockService'
import { useAppToast } from '../../composables/useAppToast'
import type { IconName } from '../common/icons'
import type { PermissionDefinition, PermissionKey } from '../../types'
import type { User } from '../../../backend/models'

const props = defineProps<{
  visible: boolean
  targetUser: User | null
}>()

const emit = defineEmits<{
  saved: []
  close: []
}>()

type Group = PermissionDefinition['group']

const GROUP_ORDER: Group[] = ['进货', '库存操作', '销售操作', '财务', '数据可见']
const GROUP_ICON: Record<Group, IconName> = {
  进货: 'receipt',
  库存操作: 'box',
  销售操作: 'cart',
  财务: 'wallet',
  数据可见: 'eye',
}

const appToast = useAppToast()
const definitions = ref<PermissionDefinition[]>([])
const selected = ref<PermissionKey[]>([])
/** 打开时的授权，用来判断有没有改动 */
const initial = ref<PermissionKey[]>([])
const loading = ref(false)
const saving = ref(false)

/** 超管天然拥有全部业务权限（他本来就能直接改库），勾选没有意义 */
const isAdmin = computed(() => Boolean(props.targetUser?.isSystemAdmin))

const groups = computed(() => GROUP_ORDER
  .map(name => ({ name, icon: GROUP_ICON[name], items: definitions.value.filter(item => item.group === name) }))
  .filter(group => group.items.length > 0))

/*
 * 左右分栏：左边分组导航，右边只显示当前分组。弹窗高度固定，权限再多也只是右栏滚动、左栏多一项，
 * 不会把弹窗越撑越高（2026-10-23 从「分组卡片纵向堆叠」改过来）
 */
const activeGroupName = ref<Group | null>(null)
const activeGroup = computed(() =>
  groups.value.find(group => group.name === activeGroupName.value) ?? groups.value[0] ?? null)

const labelOf = (key: PermissionKey) => definitions.value.find(item => item.key === key)?.label ?? key

/** 被已勾选的上级权限包含（如勾了编辑，查看自动算有）：显示为已勾、不能单独取消 */
function isImplied(item: PermissionDefinition) {
  return Boolean(item.impliedBy && selected.value.includes(item.impliedBy))
}

function isChecked(item: PermissionDefinition) {
  return isAdmin.value || isImplied(item) || selected.value.includes(item.key)
}

const grantedCount = computed(() => definitions.value.filter(isChecked).length)

const dirty = computed(() => {
  if (selected.value.length !== initial.value.length) return true
  return selected.value.some(key => !initial.value.includes(key))
})

/**
 * 一个持审核权的账号都没有时，进货记录会一直停在待入库审核里。
 * （2026-09-23 去掉了「提交人不得审核自己」，一个人就能走完入库流程，所以阈值是 0 而不是 2。）
 */
const approverShortage = computed(() => {
  const def = definitions.value.find(item => item.key === 'stock.inbound.approve')
  return Boolean(def && def.holderCount === 0)
})

watch(() => props.visible, async (open) => {
  if (!open || !props.targetUser) return
  loading.value = true
  try {
    const [defs, granted] = await Promise.all([
      getPermissionDefinitions(),
      getUserPermissions(props.targetUser.id),
    ])
    definitions.value = defs
    selected.value = [...granted]
    initial.value = [...granted]
    activeGroupName.value = groups.value[0]?.name ?? null
  } finally {
    loading.value = false
  }
})

/**
 * 按 Checkbox 报上来的结果赋值，不是取反——只留一个状态源。
 * （同 SupplierView 那次修复：两个状态源各翻一次，会出现「值对、勾选样式反」。）
 */
function setChecked(key: PermissionKey, on: boolean) {
  const index = selected.value.indexOf(key)
  if (on && index < 0) selected.value.push(key)
  else if (!on && index >= 0) selected.value.splice(index, 1)
}

function groupCheckedCount(items: PermissionDefinition[]) {
  return items.filter(isChecked).length
}

/** 分组全选 / 清空：整组都已勾选时清空，否则补齐 */
function toggleGroup(items: PermissionDefinition[]) {
  const allOn = groupCheckedCount(items) === items.length
  for (const item of items) setChecked(item.key, !allOn)
}

async function doSave() {
  if (!props.targetUser || saving.value || !dirty.value) return
  saving.value = true
  try {
    await setUserPermissions(props.targetUser.id, selected.value)
    appToast.success('权限已更新', props.targetUser.displayName, 2000)
    emit('saved')
    emit('close')
  } catch (err) {
    appToast.error('保存权限失败', err)
  } finally {
    saving.value = false
  }
}

function onUpdateVisible(v: boolean) {
  if (!v) emit('close')
}
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    :style="{ width: '680px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="false"
    @update:visible="onUpdateVisible"
  >
    <template #header>
      <div class="up-hd">
        <div class="up-hd-title">编辑进销存权限</div>
        <div v-if="targetUser" class="up-hd-sub">
          <FluentIcon name="person" :size="12" />
          <span class="up-hd-name">{{ targetUser.displayName }}</span>
          <span class="up-hd-user">{{ targetUser.username }}</span>
          <span v-if="isAdmin" class="up-tag up-tag--brand">系统管理员</span>
        </div>
      </div>
    </template>

    <div class="up-body">
      <div v-if="loading" class="up-state">
        <FluentIcon name="sync" :size="16" class="spin" />
        <span>正在加载权限清单…</span>
      </div>

      <template v-else>
        <div v-if="isAdmin" class="up-note up-note--info">
          <FluentIcon name="info" :size="14" class="up-note-icon" />
          <span>系统管理员天然拥有全部业务权限，无需单独授予。</span>
        </div>

        <div v-if="approverShortage" class="up-note up-note--warn">
          <FluentIcon name="warning" :size="14" class="up-note-icon" />
          <span>
            当前没有任何启用账号持有「审核采购入库」，进货记录会一直停在待入库审核里、无法入库。请至少给 1 人授予。
          </span>
        </div>

        <div class="up-split">
          <nav class="up-nav" aria-label="权限分组">
            <button
              v-for="group in groups" :key="group.name" type="button"
              class="up-nav-item" :class="{ 'is-active': activeGroup?.name === group.name }"
              :aria-current="activeGroup?.name === group.name ? 'true' : undefined"
              @click="activeGroupName = group.name"
            >
              <FluentIcon :name="group.icon" :size="14" class="up-nav-icon" />
              <span class="up-nav-name">{{ group.name }}</span>
              <span
                class="up-nav-count tnum"
                :class="{ 'has-any': groupCheckedCount(group.items) > 0 }"
              >{{ groupCheckedCount(group.items) }}/{{ group.items.length }}</span>
            </button>
          </nav>

          <section v-if="activeGroup" class="up-panel">
            <header class="up-panel-hd">
              <span class="up-panel-name">{{ activeGroup.name }}</span>
              <span class="up-panel-count tnum">已选 {{ groupCheckedCount(activeGroup.items) }} / {{ activeGroup.items.length }}</span>
              <span class="up-spacer" />
              <button
                v-if="!isAdmin && activeGroup.items.length > 1"
                type="button" class="up-link" @click="toggleGroup(activeGroup.items)"
              >{{ groupCheckedCount(activeGroup.items) === activeGroup.items.length ? '清空本组' : '全选本组' }}</button>
            </header>

            <div class="up-list">
              <label
                v-for="item in activeGroup.items"
                :key="item.key"
                class="up-item"
                :class="{ 'is-on': isChecked(item), 'is-disabled': isAdmin || isImplied(item) }"
                :title="item.key"
              >
                <Checkbox
                  :model-value="isChecked(item)"
                  :binary="true"
                  :disabled="isAdmin || isImplied(item)"
                  :input-id="`perm-${item.key}`"
                  class="up-check"
                  @update:model-value="(on: boolean) => setChecked(item.key, on)"
                />
                <span class="up-item-main">
                  <span class="up-item-line">
                    <span class="up-item-label">{{ item.label }}</span>
                    <span v-if="item.sensitive" class="up-tag up-tag--warn">慎重授予</span>
                    <span v-if="isImplied(item) && item.impliedBy" class="up-tag">已含在「{{ labelOf(item.impliedBy) }}」中</span>
                  </span>
                  <span class="up-item-desc">{{ item.description }}</span>
                </span>
                <span class="up-item-holders tnum" title="持有该权限的启用账号数（含系统管理员）">
                  {{ item.holderCount }} 人持有
                </span>
              </label>
            </div>
          </section>
        </div>
      </template>
    </div>

    <template #footer>
      <div class="up-footer">
        <span v-if="!loading" class="up-summary">
          已授予 <b class="tnum">{{ grantedCount }}</b> / <span class="tnum">{{ definitions.length }}</span> 项
          <span v-if="dirty" class="up-dirty">· 有未保存的修改</span>
        </span>
        <span class="up-spacer" />
        <template v-if="isAdmin">
          <Button label="关闭" severity="secondary" outlined size="small" @click="emit('close')" />
        </template>
        <template v-else>
          <Button label="取消" severity="secondary" outlined size="small" @click="emit('close')" />
          <Button size="small" :disabled="!dirty || saving || loading" @click="doSave">
            <FluentIcon :name="saving ? 'sync' : 'checkmark'" :size="14" :class="{ spin: saving }" />
            <span>保存</span>
          </Button>
        </template>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
/* ── 标题 ── */
.up-hd { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.up-hd-title { font-size: var(--fui-fs-lg); font-weight: 600; line-height: 24px; color: var(--fui-text-1); }
.up-hd-sub {
  display: flex; align-items: center; gap: 6px; min-width: 0;
  font-size: var(--fui-fs-sm); line-height: 18px; color: var(--fui-text-3);
}
.up-hd-name { font-weight: 500; color: var(--fui-text-2); }
.up-hd-user { font-family: var(--fui-font-number); }

/* ── 主体：提示条 + 固定高度的左右分栏 ── */
.up-body { display: flex; flex-direction: column; gap: 12px; }

.up-state {
  display: flex; align-items: center; justify-content: center; gap: 8px;
  height: 400px;
  color: var(--fui-text-3); font-size: var(--fui-fs-base);
}

.up-note {
  flex-shrink: 0;
  display: flex; align-items: flex-start; gap: 8px;
  padding: 8px 12px;
  border: 1px solid;
  border-radius: var(--fui-radius-md);
  font-size: var(--fui-fs-sm);
  line-height: 18px;
}
.up-note-icon { flex-shrink: 0; margin-top: 2px; }
.up-note--info { background: var(--fui-info-bg); border-color: var(--fui-info-stroke); color: var(--fui-text-2); }
.up-note--info .up-note-icon { color: var(--fui-info-fg); }
.up-note--warn { background: var(--fui-warning-bg); border-color: var(--fui-warning-stroke); color: var(--fui-text-2); }
.up-note--warn .up-note-icon { color: var(--fui-warning-fg); }

/* 高度固定：权限变多只在右栏里滚动；屏幕矮时跟着窗口收 */
.up-split {
  flex-shrink: 0;
  display: grid;
  grid-template-columns: 160px minmax(0, 1fr);
  height: min(400px, calc(100vh - 240px));
  min-height: 240px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  overflow: hidden;
}

/* ── 左栏：分组导航 ── */
.up-nav {
  display: flex; flex-direction: column; gap: 2px;
  padding: 8px;
  overflow-y: auto;
  background: var(--fui-neutral-bg-2);
  border-right: 1px solid var(--fui-stroke-2);
}
.up-nav-item {
  position: relative;
  flex-shrink: 0;
  display: flex; align-items: center; gap: 8px;
  height: 32px;
  padding: 0 8px 0 10px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-2);
  font: inherit;
  font-size: var(--fui-fs-base);
  text-align: left;
  cursor: pointer;
}
.up-nav-item:hover { background: var(--fui-neutral-hover); }
.up-nav-item.is-active { background: var(--fui-neutral-bg-1); color: var(--fui-text-1); font-weight: 500; }
/* 选中条用伪元素画：全局 :focus 规则会把 box-shadow 清掉，点完就看不见了 */
.up-nav-item.is-active::after {
  content: '';
  position: absolute;
  left: 0; top: 8px; bottom: 8px;
  width: 2px;
  border-radius: var(--fui-radius-full);
  background: var(--fui-brand);
}
.up-nav-icon { flex-shrink: 0; color: var(--fui-text-3); }
.up-nav-item.is-active .up-nav-icon { color: var(--fui-brand); }
.up-nav-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.up-nav-count { flex-shrink: 0; font-size: var(--fui-fs-xs); font-weight: 400; color: var(--fui-text-disabled); }
.up-nav-count.has-any { color: var(--fui-brand); }

/* ── 右栏：当前分组 ── */
.up-panel { display: flex; flex-direction: column; min-height: 0; background: var(--fui-neutral-bg-1); }
.up-panel-hd {
  flex-shrink: 0;
  display: flex; align-items: center; gap: 8px;
  height: 40px;
  padding: 0 12px 0 16px;
  border-bottom: 1px solid var(--fui-stroke-2);
}
.up-panel-name { font-size: var(--fui-fs-md); font-weight: 600; color: var(--fui-text-1); }
.up-panel-count { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.up-spacer { flex: 1; }
.up-link {
  height: 24px;
  padding: 0 6px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-brand);
  font: inherit;
  font-size: var(--fui-fs-sm);
  cursor: pointer;
}
.up-link:hover { background: var(--fui-neutral-hover); }

.up-list { flex: 1; min-height: 0; overflow-y: auto; }

/* ── 权限行 ── */
.up-item {
  display: flex; align-items: flex-start; gap: 10px;
  padding: 12px 16px;
  cursor: pointer;
  transition: background-color 0.12s ease;
}
.up-item + .up-item { border-top: 1px solid var(--fui-stroke-subtle); }
.up-item:hover { background: var(--fui-neutral-hover); }
.up-item.is-disabled { cursor: default; }
.up-item.is-disabled:hover { background: transparent; }
.up-check { flex-shrink: 0; margin-top: 2px; }

.up-item-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.up-item-line { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.up-item-label { font-size: var(--fui-fs-base); font-weight: 500; line-height: 20px; color: var(--fui-text-2); }
.up-item.is-on .up-item-label { color: var(--fui-text-1); }
.up-item-desc { font-size: var(--fui-fs-sm); line-height: 18px; color: var(--fui-text-3); }

.up-item-holders {
  flex-shrink: 0;
  font-size: var(--fui-fs-xs);
  line-height: 20px;
  color: var(--fui-text-3);
}

.up-tag {
  display: inline-flex; align-items: center;
  height: 18px;
  padding: 0 6px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  font-weight: 400;
  white-space: nowrap;
}
.up-tag--warn { background: var(--fui-warning-bg); border-color: var(--fui-warning-stroke); color: var(--fui-warning-fg); }
.up-tag--brand { background: var(--fui-brand-subtle); border-color: var(--fui-brand-border); color: var(--fui-brand); }

/* ── 底部 ── */
.up-footer { display: flex; align-items: center; gap: 8px; width: 100%; }
.up-summary { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.up-summary b { font-weight: 600; color: var(--fui-text-1); }
.up-dirty { color: var(--fui-warning-fg); }
</style>
