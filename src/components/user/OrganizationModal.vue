<script setup lang="ts">
import { ref, watch } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import { getOrganizations, createOrganization, updateOrganization, deleteOrganization } from '../../services/authService'
import { useAppToast } from '../../composables/useAppToast'
import { useCurrentStore } from '../../composables/useCurrentStore'
import { errMsg } from '../../utils/errors'
import type { Organization } from '../../../backend/models'

const props = defineProps<{
  visible: boolean
}>()

const emit = defineEmits<{
  close: []
  updated: [organizations: Organization[], newlyCreatedId?: number]
}>()

const appToast = useAppToast()
/** 组织就是门店：新建、改名、删除后顶栏的门店列表跟着刷新 */
const { refreshStores } = useCurrentStore()
const organizations = ref<Organization[]>([])
const loading = ref(false)
const newName = ref('')
const adding = ref(false)
const addError = ref('')

const editingId = ref<number | null>(null)
const editingName = ref('')
const savingEdit = ref(false)
const editError = ref('')

async function fetchList() {
  loading.value = true
  try {
    organizations.value = await getOrganizations()
  } catch (err) {
    console.error('获取组织列表失败', err)
  } finally {
    loading.value = false
  }
}

watch(() => props.visible, async (v) => {
  if (v) {
    newName.value = ''
    addError.value = ''
    editingId.value = null
    editError.value = ''
    await fetchList()
  }
})

async function handleAdd() {
  const name = newName.value.trim()
  if (!name) {
    addError.value = '请输入门店名称'
    return
  }
  adding.value = true
  addError.value = ''
  try {
    const created = await createOrganization({ name })
    newName.value = ''
    await fetchList()
    void refreshStores()
    emit('updated', organizations.value, created.id)
    appToast.success('添加成功', `门店「${created.name}」已创建，第一次进入时新建它的空账套`, 2000)
  } catch (err) {
    addError.value = errMsg(err, '添加失败')
  } finally {
    adding.value = false
  }
}

function beginEdit(org: Organization) {
  editingId.value = org.id
  editingName.value = org.name
  editError.value = ''
}

function cancelEdit() {
  editingId.value = null
  editingName.value = ''
  editError.value = ''
}

async function confirmEdit(id: number) {
  const name = editingName.value.trim()
  if (!name) {
    editError.value = '门店名称不能为空'
    return
  }
  savingEdit.value = true
  editError.value = ''
  try {
    const updated = await updateOrganization(id, { name })
    editingId.value = null
    await fetchList()
    void refreshStores()
    emit('updated', organizations.value)
    appToast.success('修改成功', `门店已更名为「${updated.name}」`, 2000)
  } catch (err) {
    editError.value = errMsg(err, '修改失败')
  } finally {
    savingEdit.value = false
  }
}

async function handleDelete(org: Organization) {
  if (organizations.value.length <= 1) {
    appToast.warn('无法删除', '系统至少需要保留一个门店', 2500)
    return
  }
  try {
    await deleteOrganization(org.id)
    await fetchList()
    void refreshStores()
    emit('updated', organizations.value)
    appToast.info('已删除', `门店「${org.name}」已移除`, 2000)
  } catch (err) {
    appToast.error('删除失败', errMsg(err, '无法删除该门店'), 3000)
  }
}

function onUpdateVisible(v: boolean) {
  if (!v) emit('close')
}
</script>

<template>
  <!-- ── Fluent 2 Organization Management Modal (460px Compact Cardless Flat Layout) ── -->
  <Dialog
    :visible="visible"
    modal
    class="fui-org-dialog"
    :style="{ width: '460px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    :dismissable-mask="true"
    @update:visible="onUpdateVisible"
  >
    <!-- ── Header ── -->
    <template #header>
      <div class="f-header">
        <div class="f-header-badge">
          <FluentIcon name="building" :size="18" />
        </div>
        <div class="f-header-text">
          <div class="f-title">门店管理</div>
          <p class="f-desc">各门店独立核算、数据互相独立；已有业务数据的门店不能删除，只能改名</p>
        </div>
      </div>
    </template>

    <!-- ── Body ── -->
    <div class="f-body">
      <!-- 贯穿分割线 1 -->
      <div class="f-divider" role="separator"></div>

      <!-- ── Section 1: 快捷新增 ── -->
      <div class="f-section">
        <div class="f-field">
          <label class="f-label" for="org-add-input">
            <span>新增门店 <span class="f-req">*</span></span>
          </label>
          <div class="f-add-row">
            <InputText
              id="org-add-input"
              v-model="newName"
              placeholder="门店名称，例如「鱼洞店」"
              class="f-input"
              :class="{ 'is-invalid': !!addError }"
              autofocus
              @input="addError = ''"
              @keydown.enter="handleAdd"
            />
            <button
              type="button"
              class="f-btn f-btn-pri"
              :disabled="!newName.trim() || adding"
              @click="handleAdd"
            >
              <FluentIcon :name="adding ? 'sync' : 'add'" :size="13" :class="{ spin: adding }" />
              <span>添加</span>
            </button>
          </div>
          <small v-if="addError" class="f-err-text">{{ addError }}</small>
        </div>
      </div>

      <!-- 贯穿分割线 2 -->
      <div class="f-divider" role="separator"></div>

      <!-- ── Section 2: 组织列表 ── -->
      <div class="f-section">
        <div class="f-field">
          <div class="f-field-header">
            <label class="f-label">现有门店</label>
            <span class="f-count-badge tnum">{{ organizations.length }} 个</span>
          </div>

          <div class="f-org-list-wrap">
            <div
              v-for="org in organizations"
              :key="org.id"
              class="f-org-item"
              :class="{ 'is-editing': editingId === org.id }"
            >
              <!-- 编辑模式 -->
              <template v-if="editingId === org.id">
                <div class="f-org-edit-row">
                  <InputText
                    v-model="editingName"
                    class="f-input f-input-edit"
                    :class="{ 'is-invalid': !!editError }"
                    autofocus
                    @input="editError = ''"
                    @keydown.enter="confirmEdit(org.id)"
                    @keydown.esc="cancelEdit"
                  />
                  <div class="f-org-edit-actions">
                    <button
                      type="button"
                      class="f-icon-btn check"
                      title="保存修改"
                      :disabled="savingEdit || !editingName.trim()"
                      @click="confirmEdit(org.id)"
                    >
                      <FluentIcon :name="savingEdit ? 'sync' : 'checkmark'" :size="13" :class="{ spin: savingEdit }" />
                    </button>
                    <button
                      type="button"
                      class="f-icon-btn cancel"
                      title="取消"
                      @click="cancelEdit"
                    >
                      <FluentIcon name="dismiss" :size="13" />
                    </button>
                  </div>
                </div>
                <small v-if="editError" class="f-err-text inline-err">{{ editError }}</small>
              </template>

              <!-- 查看模式 -->
              <template v-else>
                <div class="f-org-main">
                  <FluentIcon name="building" :size="14" class="f-org-icon" />
                  <span class="f-org-name">{{ org.name }}</span>
                </div>

                <div class="f-org-actions">
                  <button
                    type="button"
                    class="f-icon-btn"
                    title="编辑名称"
                    @click="beginEdit(org)"
                  >
                    <FluentIcon name="edit" :size="13" />
                  </button>
                  <button
                    type="button"
                    class="f-icon-btn delete"
                    title="删除门店"
                    :disabled="organizations.length <= 1"
                    @click="handleDelete(org)"
                  >
                    <FluentIcon name="delete" :size="13" />
                  </button>
                </div>
              </template>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- ── Footer ── -->
    <template #footer>
      <div class="f-footer-layout">
        <div class="f-footer-hint">
        </div>

        <div class="f-footer-actions">
          <button
            type="button"
            class="f-btn f-btn-pri"
            @click="emit('close')"
          >
            <FluentIcon name="checkmark" :size="14" />
            <span>完成</span>
          </button>
        </div>
      </div>
    </template>
  </Dialog>
</template>

<style scoped>
/* ═══════════════════════════════════════════════════════════════════════════
   Fluent 2 — Organization Modal (Cardless Flat + Edge-to-Edge Dividers)
   ═══════════════════════════════════════════════════════════════════════════ */

/* ── 1. Header ── */
.f-header {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  width: 100%;
}

.f-header-badge {
  width: 36px;
  height: 36px;
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-brand-subtle, #EBF3FC);
  color: var(--fui-brand, #0F6CBD);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.f-header-text {
  flex: 1;
  min-width: 0;
}

.f-title {
  font-size: var(--fui-fs-lg);
  font-weight: 650;
  color: var(--fui-text-1, #242424);
  line-height: 22px;
}

.f-desc {
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-3, #616161);
  margin: 2px 0 0;
  line-height: 17px;
}

/* ── 2. Body & Sections ── */
.f-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 0;
}

.f-divider {
  height: 1px;
  background-color: var(--fui-stroke-2, #E0E0E0);
  margin: 2px -16px;
  width: calc(100% + 32px);
  border: none;
  flex-shrink: 0;
}

.f-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.f-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.f-field-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.f-label {
  display: flex;
  align-items: center;
  gap: 3px;
  color: var(--fui-text-2, #424242);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  line-height: 16px;
}

.f-req {
  color: var(--fui-status-danger-fg, #BC1010);
  font-weight: 700;
  margin-left: 1px;
}

.f-count-badge {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3, #616161);
  background: var(--fui-neutral-bg-3, #F5F5F5);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-sm, 3px);
  padding: 1px 6px;
}

/* ── 3. Add Row ── */
.f-add-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
}

.f-add-row :deep(.p-inputtext),
.f-add-row .f-input {
  flex: 1;
  min-width: 0;
}

.f-add-row .f-btn {
  flex-shrink: 0;
  white-space: nowrap;
}

.f-err-text {
  display: block;
  color: var(--fui-status-danger-fg, #BC1010);
  font-size: var(--fui-fs-sm);
}
.f-err-text.inline-err {
  margin-top: 4px;
}

/* ── 4. Org List ── */
.f-org-list-wrap {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 220px;
  overflow-y: auto;
  padding-right: 2px;
}

.f-org-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 10px;
  border-radius: var(--fui-radius-md, 4px);
  background: var(--fui-neutral-bg-2, #FAFAFA);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  transition: all 80ms ease;
}
.f-org-item:hover {
  background: var(--fui-neutral-bg-3, #F5F5F5);
  border-color: var(--fui-stroke-1, #D1D1D1);
}
.f-org-item.is-editing {
  background: var(--fui-neutral-bg-1, #FFFFFF);
  border-color: var(--fui-brand, #0F6CBD);
  flex-direction: column;
  align-items: stretch;
}

.f-org-main {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.f-org-icon {
  color: var(--fui-text-3, #616161);
  flex-shrink: 0;
}

.f-org-name {
  font-size: var(--fui-fs-base);
  font-weight: 500;
  color: var(--fui-text-1, #242424);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.f-org-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.f-icon-btn {
  width: 26px;
  height: 26px;
  border-radius: var(--fui-radius-sm, 3px);
  border: 1px solid transparent;
  background: transparent;
  color: var(--fui-text-3, #616161);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: all 80ms ease;
  padding: 0;
}
.f-icon-btn:hover:not(:disabled) {
  background: var(--fui-neutral-hover, rgba(0, 0, 0, 0.05));
  color: var(--fui-text-1, #242424);
}
.f-icon-btn.delete:hover:not(:disabled) {
  background: #FEF2F2;
  color: var(--fui-status-danger-fg, #BC1010);
}
.f-icon-btn.check {
  color: var(--fui-status-success-fg, #0E700E);
}
.f-icon-btn.check:hover:not(:disabled) {
  background: #EDF7ED;
}
.f-icon-btn.cancel:hover:not(:disabled) {
  background: var(--fui-neutral-hover, rgba(0, 0, 0, 0.05));
}
.f-icon-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.f-org-edit-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
}

.f-input-edit {
  height: 28px !important;
  font-size: var(--fui-fs-sm) !important;
}

.f-org-edit-actions {
  display: flex;
  align-items: center;
  gap: 2px;
}

/* ── 5. Footer Layout & Buttons ── */
.f-footer-layout {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
}

.f-footer-hint {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--fui-text-3, #616161);
  font-size: var(--fui-fs-sm);
  font-weight: 500;
}

.f-footer-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.f-btn {
  height: 32px;
  padding: 0 16px;
  border-radius: var(--fui-radius-md, 4px);
  font: inherit;
  font-size: var(--fui-fs-base);
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  transition: all 80ms ease;
  user-select: none;
  box-sizing: border-box;
  white-space: nowrap;
  flex-shrink: 0;
}

.f-btn-pri {
  border: 1px solid transparent;
  background: var(--fui-brand, #0F6CBD);
  color: var(--fui-on-brand, #FFFFFF);
}
.f-btn-pri:hover:not(:disabled) {
  background: var(--fui-brand-hover, #115EA3);
}

.f-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.tnum {
  font-variant-numeric: tabular-nums;
}
</style>
