<script setup lang="ts">
/**
 * 业务权限授予。宪法 §V：这是「聚焦单一动作 + 短表单」，所以用 Modal 不用 Drawer，填完即关。
 *
 * 权限点清单来自后端 PERMISSION_DEFINITIONS，不在这里再抄一份文案——
 * 加一个权限点只改后端常量，这个界面自动多一行。
 */
import { ref, computed, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Checkbox from 'primevue/checkbox'
import Button from 'primevue/button'
import { getPermissionDefinitions, getUserPermissions, setUserPermissions } from '../../services/stockService'
import { useAppToast } from '../../composables/useAppToast'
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

const appToast = useAppToast()
const definitions = ref<PermissionDefinition[]>([])
const selected = ref<PermissionKey[]>([])
const loading = ref(false)
const saving = ref(false)

/** 超管天然拥有全部业务权限（他本来就能直接改库），勾选没有意义 */
const isAdmin = computed(() => Boolean(props.targetUser?.isSystemAdmin))

const groups = computed(() => {
  const order: PermissionDefinition['group'][] = ['库存操作', '销售操作', '财务', '数据可见']
  return order
    .map(name => ({ name, items: definitions.value.filter(item => item.group === name) }))
    .filter(group => group.items.length > 0)
})

/**
 * 一个持审核权的账号都没有时，进货记录会一直停在待入库审核里。
 * （2026-09-23 去掉了「提交人不得审核自己」，一个人就能走完入库流程，所以阈值是 0 而不是 2。）
 */
const approverShortage = computed(() => {
  const def = definitions.value.find(item => item.key === 'stock.inbound.approve')
  if (!def) return null
  return def.holderCount === 0 ? 0 : null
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
    selected.value = granted
  } finally {
    loading.value = false
  }
})

function isChecked(key: PermissionKey) {
  return isAdmin.value || selected.value.includes(key)
}

/**
 * 按 Checkbox 报上来的结果赋值，不是取反——只留一个状态源。
 * （同 SupplierView 那次修复：两个状态源各翻一次，会出现「值对、勾选样式反」。）
 */
function setChecked(key: PermissionKey, on: boolean) {
  const index = selected.value.indexOf(key)
  if (on && index < 0) selected.value.push(key)
  else if (!on && index >= 0) selected.value.splice(index, 1)
}

async function doSave() {
  if (!props.targetUser || saving.value) return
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
    @update:visible="onUpdateVisible"
    modal
    :style="{ width: '560px' }"
    :draggable="false"
    :dismissable-mask="true"
  >
    <template #header>
      <div class="up-hd">
        <span class="up-hd-icon"><FluentIcon name="shield" :size="20" /></span>
        <div class="up-hd-text">
          <span class="up-hd-title">编辑进销存权限</span>
          <span class="up-hd-sub" v-if="targetUser">
            <strong>{{ targetUser.displayName }}</strong>（{{ targetUser.username }}）
          </span>
        </div>
      </div>
    </template>

    <div class="up-body">
      <div v-if="loading" class="up-state">
        <FluentIcon name="sync" :size="20" class="spin" />
        <span>加载权限清单...</span>
      </div>

      <template v-else>
        <div v-if="isAdmin" class="up-note up-note--info">
          该账号是<strong>系统管理员</strong>，天然拥有全部业务权限，无需单独授予。
        </div>

        <div v-if="approverShortage !== null" class="up-note up-note--warn">
          当前没有任何启用账号持有「审核采购入库」权限，进货记录会一直停在待入库审核里、无法入库。
          请至少给 1 人授予该权限。
        </div>

        <section v-for="group in groups" :key="group.name" class="up-group">
          <h4 class="up-group-title">{{ group.name }}</h4>
          <label
            v-for="item in group.items"
            :key="item.key"
            class="up-item"
            :class="{ 'is-disabled': isAdmin }"
          >
            <Checkbox
              :model-value="isChecked(item.key)"
              :binary="true"
              :disabled="isAdmin"
              :input-id="`perm-${item.key}`"
              @update:model-value="(on: boolean) => setChecked(item.key, on)"
            />
            <span class="up-item-text">
              <span class="up-item-label">{{ item.label }}</span>
              <span class="up-item-desc">
                <code>{{ item.key }}</code> · {{ item.description }}
              </span>
            </span>
            <span class="up-item-count" :title="`持有该权限的启用账号数`">{{ item.holderCount }} 人</span>
          </label>
        </section>
      </template>
    </div>

    <template #footer>
      <div class="up-footer">
        <Button label="取消" severity="secondary" outlined size="small" @click="emit('close')" />
        <Button size="small" :disabled="isAdmin || saving || loading" @click="doSave">
          <FluentIcon :name="saving ? 'sync' : 'checkmark'" :size="14" :class="{ spin: saving }" />
          <span>保存</span>
        </Button>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
.up-hd { display: flex; align-items: center; gap: 12px; }
.up-hd-icon {
  display: inline-flex; align-items: center; justify-content: center;
  width: 36px; height: 36px; flex-shrink: 0;
  border-radius: var(--fui-radius-lg);
  background: var(--fui-brand, #0F6CBD);
  color: var(--fui-on-brand);
}
.up-hd-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.up-hd-title { font-size: var(--fui-fs-lg); font-weight: 600; color: var(--fui-text-1); line-height: 24px; }
.up-hd-sub { font-size: var(--fui-fs-sm); color: var(--fui-text-3); line-height: 18px; }

.up-body { display: flex; flex-direction: column; gap: 12px; padding: 4px 0; }

.up-state {
  display: flex; align-items: center; justify-content: center; gap: 8px;
  padding: 32px 0;
  color: var(--fui-text-3); font-size: var(--fui-fs-base);
}

.up-note {
  padding: 10px 12px;
  border-radius: var(--fui-radius-md);
  font-size: var(--fui-fs-sm);
  line-height: 1.65;
}
.up-note--info {
  background: var(--fui-info-bg);
  border: 1px solid var(--fui-info-stroke);
  color: var(--fui-text-2);
}
.up-note--warn {
  background: var(--fui-warning-bg);
  border: 1px solid var(--fui-warning-stroke);
  color: var(--fui-warning-fg);
}

.up-group { display: flex; flex-direction: column; gap: 2px; }
.up-group-title {
  margin: 0 0 4px;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  color: var(--fui-text-3);
}

.up-item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 8px 10px;
  border-radius: var(--fui-radius-md);
  cursor: pointer;
  transition: background-color 0.12s ease;
}
.up-item:hover { background: var(--fui-neutral-hover); }
.up-item.is-disabled { cursor: not-allowed; opacity: 0.6; }

.up-item-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.up-item-label { font-size: var(--fui-fs-base); font-weight: 500; color: var(--fui-text-1); }
.up-item-desc { font-size: var(--fui-fs-xs); color: var(--fui-text-3); line-height: 1.5; }
.up-item-desc code {
  font-family: ui-monospace, Consolas, monospace;
  font-size: var(--fui-fs-xs);
  padding: 0 4px;
  border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-3);
}

.up-item-count {
  flex-shrink: 0;
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  padding-top: 2px;
}

.up-footer { display: flex; justify-content: flex-end; gap: 8px; width: 100%; }
</style>
