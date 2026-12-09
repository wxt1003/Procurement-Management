<script setup lang="ts">
/**
 * 居中备忘录浮窗（类似 Ctrl+K 面板重心）：原生 <dialog> 顶层模态 + 顶部一行回车速记 + 精确到时分提醒 + 推送给同店负责人。
 * 遵循 modern-web-guidance 的 dialog 与 animate-to-from-top-layer 规范。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, useId, watch } from 'vue'
import { useMemoDrawer, type MemoDrawerTab } from '../../composables/useMemoDrawer'
import { getAuthUser } from '../../services/authSession'
import PushPlusConfigDialog from '../user/PushPlusConfigDialog.vue'
import {
  buildMemoDueDateTime,
  buildQuickRemindPreset,
  formatMemoDue,
  groupInboxMemos,
  isMemoCreator,
  isMemoInMyInbox,
  isMemoPushedToMe,
  isMemoSentByMe,
  localDateIso,
  parseMemoDueParts,
  type MemoQuickPreset,
} from '../../domain/memoPresentation'
import type { TodoTask } from '../../types'

const {
  drawerVisible,
  activeTab,
  highlightMemoId,
  memos,
  assignees,
  loading,
  nowTick,
  currentUserId,
  isAdmin,
  counts,
  closeMemoDrawer,
  createMemo,
  updateMemo,
  toggleMemoDone,
  deleteMemo,
  markInboxUnreadAsRead,
} = useMemoDrawer()

const titleId = useId()
const searchPopoverId = useId()
const dialogRef = ref<HTMLDialogElement | null>(null)
const quickInputRef = ref<HTMLInputElement | null>(null)
const quickDateInputRef = ref<HTMLInputElement | null>(null)
const searchBtnRef = ref<HTMLButtonElement | null>(null)
const searchPopoverRef = ref<HTMLElement | null>(null)
const searchInputRef = ref<HTMLInputElement | null>(null)

// ── 顶部一行速记表单 ──
const quickTitle = ref('')
const quickDesc = ref('')
const showQuickDesc = ref(false)
const quickDate = ref('')
const quickTime = ref('')
const quickPreset = ref<MemoQuickPreset | 'custom' | ''>('')
const quickAssigneeUserId = ref(0)
const quickImportant = ref(false)
const quickSaving = ref(false)
const assigneePickerOpen = ref(false)

// ── 列表轻搜索与微信推送配置 ──
const searchOpen = ref(false)
const searchQuery = ref('')
const pushConfigOpen = ref(false)
const pushConfigured = ref(Boolean(getAuthUser()?.pushplusConfigured))

function syncPushConfigured() {
  pushConfigured.value = Boolean(getAuthUser()?.pushplusConfigured)
}

function onPushConfigSaved(cfg: { token: string; enabled: boolean }) {
  pushConfigured.value = Boolean(cfg.enabled && cfg.token.trim())
}

// ── 原地展开详情 / 编辑 ──
const expandedId = ref<number | null>(null)
const editSaving = ref(false)
const editForm = reactive({
  title: '',
  description: '',
  date: '',
  time: '',
  assigneeUserId: 0,
  important: false,
})

/** 推送候选列表：排除自己（留给自己直接选「仅自己」） */
const pushableAssignees = computed(() =>
  assignees.value.filter(user => user.id !== currentUserId.value),
)

const selectedQuickAssignee = computed(() =>
  pushableAssignees.value.find(user => user.id === quickAssigneeUserId.value) ?? null,
)

const filteredMemos = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return memos.value
  return memos.value.filter(task =>
    `${task.title} ${task.description} ${task.assignee} ${task.createdByName}`.toLowerCase().includes(q),
  )
})

const inboxSections = computed(() =>
  groupInboxMemos(filteredMemos.value, currentUserId.value, isAdmin.value, nowTick.value),
)

const sentMemos = computed(() =>
  filteredMemos.value
    .filter(task => isMemoSentByMe(task, currentUserId.value, isAdmin.value))
    .sort((a, b) => {
      const doneA = a.status === 'DONE' ? 1 : 0
      const doneB = b.status === 'DONE' ? 1 : 0
      if (doneA !== doneB) return doneA - doneB
      const dueA = a.dueDate ?? '9999'
      const dueB = b.dueDate ?? '9999'
      if (dueA !== dueB) return dueA.localeCompare(dueB)
      return b.id - a.id
    }),
)

const doneMemos = computed(() =>
  filteredMemos.value
    .filter(task => task.status === 'DONE' && isMemoInMyInbox(task, currentUserId.value, isAdmin.value))
    .sort((a, b) => (b.completedAt || b.updatedAt).localeCompare(a.completedAt || a.updatedAt)),
)

const currentTabMatchCount = computed(() => {
  if (activeTab.value === 'sent') return sentMemos.value.length
  if (activeTab.value === 'done') return doneMemos.value.length
  return inboxSections.value.reduce((sum, sec) => sum + sec.items.length, 0)
})

const quickDuePreview = computed(() => {
  const due = buildMemoDueDateTime(quickDate.value, quickTime.value)
  if (!due) return ''
  return formatMemoDue(due, 'TODO', nowTick.value).text
})

function toggleQuickPreset(preset: MemoQuickPreset) {
  if (quickPreset.value === preset) {
    clearQuickDue()
    return
  }
  const next = buildQuickRemindPreset(preset, new Date())
  quickDate.value = next.date
  quickTime.value = next.time
  quickPreset.value = preset
}

function openCustomQuickDate() {
  if (!quickDate.value) {
    const next = buildQuickRemindPreset('tomorrow', new Date())
    quickDate.value = next.date
    quickTime.value = next.time
  }
  quickPreset.value = 'custom'
  nextTick(() => quickDateInputRef.value?.focus())
}

function clearQuickDue() {
  quickDate.value = ''
  quickTime.value = ''
  quickPreset.value = ''
}

function onQuickDateManualChange() {
  if (!quickDate.value) {
    quickTime.value = ''
    quickPreset.value = ''
    return
  }
  if (!quickTime.value) quickTime.value = '09:00'
  quickPreset.value = 'custom'
}

function pickQuickAssignee(userId: number) {
  quickAssigneeUserId.value = userId
  assigneePickerOpen.value = false
}

async function submitQuickMemo() {
  const title = quickTitle.value.trim()
  if (!title || quickSaving.value) return
  quickSaving.value = true
  try {
    const dueDate = buildMemoDueDateTime(quickDate.value, quickTime.value)
    const saved = await createMemo({
      title,
      description: quickDesc.value.trim(),
      status: 'TODO',
      priority: quickImportant.value ? 'HIGH' : 'MEDIUM',
      assigneeUserId: quickAssigneeUserId.value,
      dueDate,
    })
    if (saved) {
      quickTitle.value = ''
      quickDesc.value = ''
      showQuickDesc.value = false
      clearQuickDue()
      quickImportant.value = false
      if (saved.assigneeUserId > 0) {
        activeTab.value = 'sent'
      } else {
        activeTab.value = 'inbox'
      }
      quickAssigneeUserId.value = 0
      assigneePickerOpen.value = false
      await nextTick()
      quickInputRef.value?.focus()
    }
  } finally {
    quickSaving.value = false
  }
}

const supportsNativeAnchorPosition =
  typeof window !== 'undefined' && Boolean(window.CSS?.supports?.('position-area', 'block-end'))

/** 在不支持 CSS Anchor Positioning 的运行时（如 Electron 30 / Chromium 124）按搜索按钮位置锚定浮层 */
function positionSearchPopoverFallback() {
  if (supportsNativeAnchorPosition) return
  const btn = searchBtnRef.value
  const pop = searchPopoverRef.value
  if (!btn || !pop) return
  const rect = btn.getBoundingClientRect()
  const estimatedHeight = 46
  const belowTop = Math.round(rect.bottom + 6)
  const top =
    belowTop + estimatedHeight <= window.innerHeight - 8
      ? belowTop
      : Math.max(8, Math.round(rect.top - estimatedHeight - 6))
  const right = Math.max(8, Math.round(window.innerWidth - rect.right))
  pop.style.setProperty('--md-search-top', `${top}px`)
  pop.style.setProperty('--md-search-right', `${right}px`)
}

function onSearchPopoverBeforeToggle(event: Event) {
  const state = (event as Event & { newState?: string }).newState
  if (state === 'open') {
    positionSearchPopoverFallback()
  }
}

function onSearchPopoverToggle(event: Event) {
  const isOpen = (event as Event & { newState?: string }).newState === 'open'
  searchOpen.value = isOpen
  if (isOpen) {
    positionSearchPopoverFallback()
    void nextTick(() => {
      searchInputRef.value?.focus()
      searchInputRef.value?.select()
    })
  }
}

function closeSearchPopover() {
  const pop = searchPopoverRef.value as (HTMLElement & { hidePopover?: () => void }) | null
  if (pop?.matches?.(':popover-open')) {
    pop.hidePopover?.()
  }
  searchOpen.value = false
}

function clearSearch() {
  searchQuery.value = ''
  if (searchOpen.value) {
    void nextTick(() => searchInputRef.value?.focus())
  }
}

function onWindowResize() {
  if (searchOpen.value) positionSearchPopoverFallback()
}

function canEditMemo(task: TodoTask) {
  return isMemoCreator(task, currentUserId.value, isAdmin.value)
}

function isPushedMemo(task: TodoTask) {
  return isMemoPushedToMe(task, currentUserId.value)
}

function toggleExpand(task: TodoTask) {
  if (expandedId.value === task.id) {
    expandedId.value = null
    return
  }
  expandedId.value = task.id
  const parts = parseMemoDueParts(task.dueDate)
  editForm.title = task.title
  editForm.description = task.description
  editForm.date = parts?.date ?? ''
  editForm.time = parts?.time || (parts?.date ? '09:00' : '')
  editForm.assigneeUserId = task.assigneeUserId
  editForm.important = task.priority === 'HIGH'
}

function applyEditPreset(preset: MemoQuickPreset) {
  const next = buildQuickRemindPreset(preset, new Date())
  editForm.date = next.date
  editForm.time = next.time
}

function clearEditDue() {
  editForm.date = ''
  editForm.time = ''
}

function onEditDateManualChange() {
  if (!editForm.date) {
    editForm.time = ''
    return
  }
  if (!editForm.time) editForm.time = '09:00'
}

function handleDialogClick(event: MouseEvent) {
  if (!assigneePickerOpen.value) return
  const target = event.target as HTMLElement | null
  if (!target?.closest('.md-assignee-wrap')) {
    assigneePickerOpen.value = false
  }
}

async function saveExpandedMemo(task: TodoTask) {
  if (!canEditMemo(task) || editSaving.value) return
  const title = editForm.title.trim()
  if (!title) return
  editSaving.value = true
  try {
    const dueDate = buildMemoDueDateTime(editForm.date, editForm.time)
    const saved = await updateMemo(task.id, {
      title,
      description: editForm.description.trim(),
      priority: editForm.important ? 'HIGH' : 'MEDIUM',
      assigneeUserId: editForm.assigneeUserId,
      dueDate,
    })
    if (saved) expandedId.value = null
  } finally {
    editSaving.value = false
  }
}

async function handleDelete(task: TodoTask) {
  if (!canEditMemo(task)) return
  const ok = await deleteMemo(task)
  if (ok && expandedId.value === task.id) expandedId.value = null
}

function dueBadge(task: TodoTask) {
  return formatMemoDue(task.dueDate, task.status, nowTick.value)
}

function sentStatusChip(task: TodoTask): { label: string; tone: 'done' | 'read' | 'unread'; title: string } {
  if (task.status === 'DONE') {
    return {
      label: '已完成',
      tone: 'done',
      title: task.completedAt ? `完成于 ${task.completedAt.slice(0, 16)}` : '负责人已标记完成',
    }
  }
  if (task.assigneeReadAt) {
    return {
      label: '已读',
      tone: 'read',
      title: `已读于 ${task.assigneeReadAt.slice(0, 16)}`,
    }
  }
  return { label: '未读', tone: 'unread', title: '对方尚未打开查看' }
}

function avatarInitial(name: string) {
  return (name || '?').trim().slice(0, 1) || '?'
}

function switchTab(nextTab: MemoDrawerTab) {
  activeTab.value = nextTab
  expandedId.value = null
  if (nextTab === 'inbox') {
    void markInboxUnreadAsRead()
  }
}

// ── 原生 <dialog> 顶层开关与渐进退场动画（遵循 dialog + animate-to-from-top-layer） ──
let supportsDisplayTransition: boolean | undefined
function canTransitionDisplay() {
  if (supportsDisplayTransition !== undefined) return supportsDisplayTransition
  if (typeof window === 'undefined' || !window.CSS?.supports?.('transition-behavior', 'allow-discrete') || !document.body) {
    return false
  }
  const probe = document.createElement('div')
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;'
  document.body.appendChild(probe)
  getComputedStyle(probe).display
  probe.style.display = 'none'
  supportsDisplayTransition = getComputedStyle(probe).display === 'block'
  probe.remove()
  return supportsDisplayTransition
}

function supportsTopLayerExit() {
  return typeof window !== 'undefined' && Boolean(window.CSS?.supports?.('overlay', 'auto')) && canTransitionDisplay()
}

async function closeTopLayer(el: HTMLDialogElement) {
  if (!el.open) return
  if (!supportsTopLayerExit()) {
    el.setAttribute('data-closing', '')
    const animations = el.getAnimations({ subtree: true })
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map(a => a.finished)),
        new Promise(resolve => setTimeout(resolve, 400)),
      ])
    }
    if (!el.hasAttribute('data-closing')) return
    el.removeAttribute('data-closing')
  }
  if (el.open) el.close()
}

function syncDialogState(open: boolean) {
  const el = dialogRef.value
  if (!el) return
  if (open) {
    el.removeAttribute('data-closing')
    if (!el.open) el.showModal()
    nextTick(() => quickInputRef.value?.focus())
  } else if (el.open) {
    void closeTopLayer(el)
  }
}

function requestClose() {
  const el = dialogRef.value
  if (el?.open) {
    void closeTopLayer(el)
  } else {
    closeMemoDrawer()
  }
}

function onNativeCancel(event: Event) {
  const el = dialogRef.value
  if (!el) return
  if (!supportsTopLayerExit()) {
    event.preventDefault()
    void closeTopLayer(el)
  }
}

function onNativeClose() {
  closeSearchPopover()
  searchQuery.value = ''
  if (dialogRef.value) dialogRef.value.returnValue = ''
  assigneePickerOpen.value = false
  if (drawerVisible.value) closeMemoDrawer()
}

/* closedby="any" 在旧版浏览器缺失时的点击外部关闭兜底 */
let pressedOutside = false
const needsClosedbyFallback = typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)

function isOutsideDialog(e: PointerEvent, dialog: HTMLDialogElement) {
  if (searchPopoverRef.value?.contains(e.target as Node)) return false
  const r = dialog.getBoundingClientRect()
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
}

function onPointerDown(e: PointerEvent) {
  if (!needsClosedbyFallback || !dialogRef.value) return
  // 悬浮搜索框或微信推送配置弹窗打开时，点外部只先收起上层浮层，不连带关闭备忘录浮窗
  if (searchOpen.value || pushConfigOpen.value) {
    pressedOutside = false
    return
  }
  pressedOutside = isOutsideDialog(e, dialogRef.value)
}

function onPointerUp(e: PointerEvent) {
  if (!needsClosedbyFallback || !dialogRef.value) return
  if (pressedOutside && isOutsideDialog(e, dialogRef.value)) {
    void closeTopLayer(dialogRef.value)
  }
  pressedOutside = false
}

watch(drawerVisible, open => syncDialogState(open))

watch(
  [drawerVisible, highlightMemoId],
  ([open, id]) => {
    if (!open || !id) return
    if (searchQuery.value) searchQuery.value = ''
    void nextTick(() => {
      const target = dialogRef.value?.querySelector<HTMLElement>(`[data-memo-id="${id}"]`)
      target?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
    })
  },
)

onMounted(() => {
  window.addEventListener('resize', onWindowResize)
  window.addEventListener('auth:user-updated', syncPushConfigured)
  syncPushConfigured()
  if (drawerVisible.value) syncDialogState(true)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', onWindowResize)
  window.removeEventListener('auth:user-updated', syncPushConfigured)
  closeSearchPopover()
  if (dialogRef.value?.open) dialogRef.value.close()
})
</script>

<template>
  <dialog
    ref="dialogRef"
    class="memo-dialog"
    closedby="any"
    :aria-labelledby="titleId"
    @cancel="onNativeCancel"
    @close="onNativeClose"
    @click="handleDialogClick"
    @pointerdown="onPointerDown"
    @pointerup="onPointerUp"
  >
    <!-- ── 头部 ── -->
    <header class="md-head">
      <div class="md-head-l">
        <FluentIcon name="note" :size="16" class="md-head-icon" />
        <h1 :id="titleId" class="md-title">备忘录</h1>
        <span v-if="counts.openCount > 0" class="md-head-sub tnum">{{ counts.openCount }} 条未完成</span>
      </div>
      <div class="md-head-r">
        <button
          type="button"
          class="md-icon-btn md-push-trigger"
          :class="{ 'is-active': pushConfigOpen }"
          :title="pushConfigured ? '微信推送已开启 (PushPlus) · 点击配置' : '配置微信推送提醒 (PushPlus)'"
          aria-label="配置微信推送提醒"
          @click="pushConfigOpen = true"
        >
          <FluentIcon name="alert" :size="14" />
          <span v-if="pushConfigured" class="md-push-dot" aria-hidden="true" />
        </button>

        <button
          ref="searchBtnRef"
          type="button"
          class="md-icon-btn md-search-trigger"
          :class="{ 'is-active': searchOpen || Boolean(searchQuery.trim()) }"
          :popovertarget="searchPopoverId"
          :title="searchQuery.trim() ? `正在筛选「${searchQuery.trim()}」` : '搜索备忘'"
          aria-label="搜索备忘"
          :aria-expanded="searchOpen"
        >
          <FluentIcon name="search" :size="14" />
          <span v-if="searchQuery.trim()" class="md-search-dot" aria-hidden="true" />
        </button>

        <!-- 以标题栏搜索按钮为锚点的原生 Popover 悬浮搜索框 -->
        <div
          :id="searchPopoverId"
          ref="searchPopoverRef"
          popover="auto"
          class="md-search-pop"
          @beforetoggle="onSearchPopoverBeforeToggle"
          @toggle="onSearchPopoverToggle"
        >
          <div class="md-search-pop-box">
            <FluentIcon name="search" :size="14" class="md-search-ico" />
            <input
              ref="searchInputRef"
              v-model="searchQuery"
              type="search"
              class="md-search-input"
              placeholder="筛选内容、备注或发起人…"
              aria-label="搜索备忘"
              @keydown.enter.prevent="closeSearchPopover"
            />
            <span v-if="searchQuery.trim()" class="md-search-match tnum">{{ currentTabMatchCount }} 条</span>
            <button
              v-if="searchQuery"
              type="button"
              class="md-dt-clear"
              title="清空搜索"
              aria-label="清空搜索"
              @click="clearSearch"
            >
              <FluentIcon name="dismiss" :size="11" />
            </button>
          </div>
        </div>

        <button
          type="button"
          class="md-icon-btn"
          title="关闭 (Esc)"
          aria-label="关闭备忘录"
          @click="requestClose"
        >
          <FluentIcon name="dismiss" :size="14" />
        </button>
      </div>
    </header>

    <!-- ── 顶部一行速记区（零弹窗） ── -->
    <section class="md-composer" aria-label="快速新增备忘">
      <div class="md-input-row">
        <input
          id="memo-quick-input"
          ref="quickInputRef"
          v-model="quickTitle"
          type="text"
          autofocus
          class="md-quick-input"
          placeholder="记一条备忘，回车保存…"
          autocomplete="off"
          @keydown.enter.prevent="submitQuickMemo"
        />
        <button
          type="button"
          class="md-submit-btn"
          :disabled="quickSaving || !quickTitle.trim()"
          @click="submitQuickMemo"
        >
          {{ selectedQuickAssignee ? '推送' : '记下' }}
        </button>
      </div>

      <textarea
        v-if="showQuickDesc"
        v-model="quickDesc"
        rows="2"
        class="md-quick-desc"
        placeholder="补充说明、客户电话或交办要点（可选）"
      />

      <!-- 快捷日期、负责人与工具条 -->
      <div class="md-tools">
        <div class="md-presets" role="group" aria-label="快捷提醒日期">
          <button
            type="button"
            class="md-chip"
            :class="{ 'is-on': quickPreset === 'today' }"
            @click="toggleQuickPreset('today')"
          >今天</button>
          <button
            type="button"
            class="md-chip"
            :class="{ 'is-on': quickPreset === 'tomorrow' }"
            @click="toggleQuickPreset('tomorrow')"
          >明天</button>
          <button
            type="button"
            class="md-chip"
            :class="{ 'is-on': quickPreset === 'dayAfter' }"
            @click="toggleQuickPreset('dayAfter')"
          >后天</button>
          <button
            type="button"
            class="md-chip"
            :class="{ 'is-on': quickPreset === 'custom' }"
            title="自选提醒日期与时分"
            @click="openCustomQuickDate"
          >
            <FluentIcon name="calendar" :size="12" />
            <span>其他时间</span>
          </button>
        </div>

        <div class="md-tools-r">
          <div class="md-assignee-wrap">
            <button
              type="button"
              class="md-chip"
              :class="{ 'is-on': Boolean(selectedQuickAssignee) }"
              :title="selectedQuickAssignee ? `将推送给 ${selectedQuickAssignee.displayName}` : '默认仅自己可见，点击可推送给同事'"
              @click="assigneePickerOpen = !assigneePickerOpen"
            >
              <FluentIcon name="person" :size="12" />
              <span>{{ selectedQuickAssignee ? `推给 ${selectedQuickAssignee.displayName}` : '仅自己' }}</span>
            </button>

            <div v-if="assigneePickerOpen" class="md-assignee-pop" role="listbox" aria-label="选择推送负责人">
              <button
                type="button"
                class="md-assignee-opt"
                :class="{ 'is-picked': quickAssigneeUserId === 0 }"
                @click="pickQuickAssignee(0)"
              >
                <span class="md-ava md-ava--self">我</span>
                <span class="md-assignee-name">仅自己</span>
                <FluentIcon v-if="quickAssigneeUserId === 0" name="checkmark" :size="12" class="md-assignee-chk" />
              </button>
              <button
                v-for="user in pushableAssignees"
                :key="user.id"
                type="button"
                class="md-assignee-opt"
                :class="{ 'is-picked': quickAssigneeUserId === user.id }"
                @click="pickQuickAssignee(user.id)"
              >
                <span class="md-ava">{{ avatarInitial(user.displayName) }}</span>
                <span class="md-assignee-name">{{ user.displayName }}</span>
                <FluentIcon v-if="quickAssigneeUserId === user.id" name="checkmark" :size="12" class="md-assignee-chk" />
              </button>
              <div v-if="pushableAssignees.length === 0" class="md-assignee-empty">暂无其他同店操作员</div>
            </div>
          </div>

          <button
            type="button"
            class="md-mini-btn"
            :class="{ 'is-star': quickImportant }"
            title="标为重要"
            aria-label="标为重要"
            @click="quickImportant = !quickImportant"
          >
            <FluentIcon name="star" :size="13" :filled="quickImportant" />
          </button>
          <button
            type="button"
            class="md-mini-btn"
            :class="{ 'is-active': showQuickDesc }"
            title="补充说明"
            aria-label="补充说明"
            @click="showQuickDesc = !showQuickDesc"
          >
            <FluentIcon name="edit" :size="13" />
          </button>
        </div>
      </div>

      <!-- 选中提醒日期后展示精确到时分的微调条 -->
      <div v-if="quickDate" class="md-dt-bar">
        <FluentIcon name="clock" :size="12" class="md-dt-ico" />
        <input
          ref="quickDateInputRef"
          v-model="quickDate"
          type="date"
          class="md-dt-input"
          aria-label="提醒日期"
          @change="onQuickDateManualChange"
        />
        <input
          v-model="quickTime"
          type="time"
          class="md-dt-input md-dt-time"
          aria-label="提醒时间"
        />
        <span v-if="quickDuePreview" class="md-dt-preview">{{ quickDuePreview }}</span>
        <button
          type="button"
          class="md-dt-clear"
          title="清除提醒时间"
          aria-label="清除提醒时间"
          @click="clearQuickDue"
        >
          <FluentIcon name="dismiss" :size="11" />
        </button>
      </div>
    </section>

    <!-- ── 页签与轻搜索 ── -->
    <div class="md-tabs-bar">
      <div class="md-tabs" role="tablist" aria-label="备忘分类">
        <button
          type="button"
          role="tab"
          class="md-tab"
          :class="{ 'is-active': activeTab === 'inbox' }"
          :aria-selected="activeTab === 'inbox'"
          @click="switchTab('inbox')"
        >
          <span>待处理</span>
          <span v-if="counts.openCount > 0" class="md-tab-cnt tnum">{{ counts.openCount }}</span>
        </button>
        <button
          type="button"
          role="tab"
          class="md-tab"
          :class="{ 'is-active': activeTab === 'sent' }"
          :aria-selected="activeTab === 'sent'"
          @click="switchTab('sent')"
        >
          <span>我发出的</span>
          <span v-if="counts.sentPendingCount > 0" class="md-tab-cnt tnum">{{ counts.sentPendingCount }}</span>
        </button>
        <button
          type="button"
          role="tab"
          class="md-tab"
          :class="{ 'is-active': activeTab === 'done' }"
          :aria-selected="activeTab === 'done'"
          @click="switchTab('done')"
        >
          <span>已完成</span>
          <span v-if="counts.doneCount > 0" class="md-tab-cnt tnum">{{ counts.doneCount }}</span>
        </button>
      </div>

      <div v-if="searchQuery.trim()" class="md-filter-chip">
        <span class="md-filter-txt">筛选：{{ searchQuery.trim() }}</span>
        <button
          type="button"
          class="md-filter-clear"
          title="清除筛选"
          aria-label="清除搜索筛选"
          @click="clearSearch"
        >
          <FluentIcon name="dismiss" :size="10" />
        </button>
      </div>
    </div>

    <!-- ── 列表主体 ── -->
    <div class="md-body">
      <div v-if="loading" class="md-empty">
        <FluentIcon name="sync" :size="20" class="md-spin" />
        <span>加载备忘中…</span>
      </div>

      <!-- 1. 待处理（我的个人备忘 + 别人推给我的） -->
      <template v-else-if="activeTab === 'inbox'">
        <div v-if="inboxSections.length === 0" class="md-empty">
          <FluentIcon name="checkmark-circle" :size="28" class="md-empty-ico" />
          <strong>{{ searchQuery ? '没有匹配的备忘' : '目前没有待处理的备忘' }}</strong>
          <span>{{ searchQuery ? '换个关键词试试' : '在上方输入内容按回车，随时记下要办的事' }}</span>
        </div>

        <section
          v-for="section in inboxSections"
          :key="section.key"
          class="md-section"
          :aria-label="section.label"
        >
          <header class="md-sec-head" :class="`is-${section.tone}`">
            <span>{{ section.label }}</span>
            <span class="md-sec-cnt tnum">{{ section.items.length }}</span>
          </header>

          <ul class="md-list">
            <li
              v-for="task in section.items"
              :key="task.id"
              :data-memo-id="task.id"
              class="md-item"
              :class="{
                'is-highlight': highlightMemoId === task.id,
                'is-expanded': expandedId === task.id,
                'is-unread': isPushedMemo(task) && !task.assigneeReadAt,
              }"
            >
              <div class="md-row">
                <button
                  type="button"
                  class="md-check"
                  title="标记完成"
                  :aria-label="`将「${task.title}」标记为已完成`"
                  @click.stop="toggleMemoDone(task)"
                >
                  <FluentIcon name="checkmark" :size="11" class="md-check-ico" />
                </button>

                <button
                  type="button"
                  class="md-main"
                  @click="toggleExpand(task)"
                >
                  <div class="md-title-line">
                    <span v-if="isPushedMemo(task) && !task.assigneeReadAt" class="md-unread-dot" title="未读推送" />
                    <FluentIcon v-if="task.priority === 'HIGH'" name="star" :size="12" filled class="md-star-ico" />
                    <span class="md-item-title">{{ task.title }}</span>
                  </div>
                  <p v-if="task.description && expandedId !== task.id" class="md-item-desc">{{ task.description }}</p>
                  <div v-if="dueBadge(task).text || isPushedMemo(task)" class="md-meta">
                    <span
                      v-if="dueBadge(task).text"
                      class="md-pill tnum"
                      :class="`is-${dueBadge(task).tone}`"
                    >
                      <FluentIcon name="clock" :size="11" />
                      <span>{{ dueBadge(task).text }}</span>
                    </span>
                    <span v-if="isPushedMemo(task)" class="md-pill is-neutral">
                      来自 {{ task.createdByName || '同事' }}
                    </span>
                  </div>
                </button>
              </div>

              <!-- 原地展开详情 / 编辑 -->
              <div v-if="expandedId === task.id" class="md-detail">
                <template v-if="canEditMemo(task)">
                  <input
                    v-model="editForm.title"
                    type="text"
                    class="md-edit-input"
                    aria-label="备忘标题"
                    @keydown.enter.prevent="saveExpandedMemo(task)"
                  />
                  <textarea
                    v-model="editForm.description"
                    rows="2"
                    class="md-edit-textarea"
                    placeholder="补充说明（可选）"
                    aria-label="备忘说明"
                  />
                  <div class="md-edit-dt">
                    <button type="button" class="md-chip" @click="applyEditPreset('today')">今天</button>
                    <button type="button" class="md-chip" @click="applyEditPreset('tomorrow')">明天</button>
                    <button type="button" class="md-chip" @click="applyEditPreset('dayAfter')">后天</button>
                    <input v-model="editForm.date" type="date" class="md-dt-input" aria-label="提醒日期" @change="onEditDateManualChange" />
                    <input v-model="editForm.time" type="time" class="md-dt-input md-dt-time" aria-label="提醒时间" />
                    <button v-if="editForm.date" type="button" class="md-dt-clear" title="清除提醒" @click="clearEditDue">
                      <FluentIcon name="dismiss" :size="11" />
                    </button>
                  </div>
                  <div class="md-edit-foot">
                    <label class="md-edit-assign">
                      <span>推送给</span>
                      <select v-model.number="editForm.assigneeUserId" class="md-edit-select">
                        <option :value="0">仅自己</option>
                        <option v-for="user in pushableAssignees" :key="user.id" :value="user.id">
                          {{ user.displayName }}
                        </option>
                      </select>
                    </label>
                    <button
                      type="button"
                      class="md-mini-btn"
                      :class="{ 'is-star': editForm.important }"
                      title="标为重要"
                      @click="editForm.important = !editForm.important"
                    >
                      <FluentIcon name="star" :size="13" :filled="editForm.important" />
                    </button>
                    <div class="md-edit-acts">
                      <button type="button" class="md-txt-btn is-danger" @click="handleDelete(task)">删除</button>
                      <button type="button" class="md-txt-btn" @click="expandedId = null">取消</button>
                      <button
                        type="button"
                        class="md-save-btn"
                        :disabled="editSaving || !editForm.title.trim()"
                        @click="saveExpandedMemo(task)"
                      >保存</button>
                    </div>
                  </div>
                </template>
                <template v-else>
                  <p v-if="task.description" class="md-readonly-desc">{{ task.description }}</p>
                  <div class="md-readonly-foot">
                    <span class="md-readonly-meta">由 {{ task.createdByName || '同事' }} 推送 · 仅发起人可修改内容</span>
                    <button type="button" class="md-save-btn" @click="toggleMemoDone(task)">标记完成</button>
                  </div>
                </template>
              </div>
            </li>
          </ul>
        </section>
      </template>

      <!-- 2. 我发出的 -->
      <template v-else-if="activeTab === 'sent'">
        <div v-if="sentMemos.length === 0" class="md-empty">
          <FluentIcon name="person" :size="28" class="md-empty-ico" />
          <strong>{{ searchQuery ? '没有匹配的发出备忘' : '还没有推送给同事的备忘' }}</strong>
          <span>在上方选择负责人即可直接推送给对方提醒</span>
        </div>

        <ul v-else class="md-list">
          <li
            v-for="task in sentMemos"
            :key="task.id"
            :data-memo-id="task.id"
            class="md-item"
            :class="{
              'is-done': task.status === 'DONE',
              'is-expanded': expandedId === task.id,
              'is-highlight': highlightMemoId === task.id,
            }"
          >
            <div class="md-row">
              <button
                type="button"
                class="md-check"
                :class="{ 'is-checked': task.status === 'DONE' }"
                :title="task.status === 'DONE' ? '恢复为待处理' : '标记完成'"
                @click.stop="toggleMemoDone(task)"
              >
                <FluentIcon name="checkmark" :size="11" class="md-check-ico" />
              </button>

              <button type="button" class="md-main" @click="toggleExpand(task)">
                <div class="md-title-line">
                  <FluentIcon v-if="task.priority === 'HIGH'" name="star" :size="12" filled class="md-star-ico" />
                  <span class="md-item-title">{{ task.title }}</span>
                </div>
                <p v-if="task.description && expandedId !== task.id" class="md-item-desc">{{ task.description }}</p>
                <div class="md-meta">
                  <span class="md-pill is-neutral">推给 {{ task.assignee || '同事' }}</span>
                  <span
                    class="md-pill"
                    :class="`is-rcpt-${sentStatusChip(task).tone}`"
                    :title="sentStatusChip(task).title"
                  >{{ sentStatusChip(task).label }}</span>
                  <span
                    v-if="dueBadge(task).text"
                    class="md-pill tnum"
                    :class="`is-${dueBadge(task).tone}`"
                  >
                    <FluentIcon name="clock" :size="11" />
                    <span>{{ dueBadge(task).text }}</span>
                  </span>
                </div>
              </button>
            </div>

            <div v-if="expandedId === task.id" class="md-detail">
              <input
                v-model="editForm.title"
                type="text"
                class="md-edit-input"
                aria-label="备忘标题"
                @keydown.enter.prevent="saveExpandedMemo(task)"
              />
              <textarea
                v-model="editForm.description"
                rows="2"
                class="md-edit-textarea"
                placeholder="补充说明（可选）"
                aria-label="备忘说明"
              />
              <div class="md-edit-dt">
                <button type="button" class="md-chip" @click="applyEditPreset('today')">今天</button>
                <button type="button" class="md-chip" @click="applyEditPreset('tomorrow')">明天</button>
                <button type="button" class="md-chip" @click="applyEditPreset('dayAfter')">后天</button>
                <input v-model="editForm.date" type="date" class="md-dt-input" aria-label="提醒日期" @change="onEditDateManualChange" />
                <input v-model="editForm.time" type="time" class="md-dt-input md-dt-time" aria-label="提醒时间" />
                <button v-if="editForm.date" type="button" class="md-dt-clear" title="清除提醒" @click="clearEditDue">
                  <FluentIcon name="dismiss" :size="11" />
                </button>
              </div>
              <div class="md-edit-foot">
                <label class="md-edit-assign">
                  <span>负责人</span>
                  <select v-model.number="editForm.assigneeUserId" class="md-edit-select">
                    <option :value="0">收回为仅自己</option>
                    <option v-for="user in pushableAssignees" :key="user.id" :value="user.id">
                      {{ user.displayName }}
                    </option>
                  </select>
                </label>
                <button
                  type="button"
                  class="md-mini-btn"
                  :class="{ 'is-star': editForm.important }"
                  title="标为重要"
                  @click="editForm.important = !editForm.important"
                >
                  <FluentIcon name="star" :size="13" :filled="editForm.important" />
                </button>
                <div class="md-edit-acts">
                  <button type="button" class="md-txt-btn is-danger" @click="handleDelete(task)">删除</button>
                  <button type="button" class="md-txt-btn" @click="expandedId = null">取消</button>
                  <button
                    type="button"
                    class="md-save-btn"
                    :disabled="editSaving || !editForm.title.trim()"
                    @click="saveExpandedMemo(task)"
                  >保存</button>
                </div>
              </div>
            </div>
          </li>
        </ul>
      </template>

      <!-- 3. 已完成 -->
      <template v-else>
        <div v-if="doneMemos.length === 0" class="md-empty">
          <FluentIcon name="archive" :size="28" class="md-empty-ico" />
          <strong>{{ searchQuery ? '没有匹配的已完成备忘' : '暂无已完成记录' }}</strong>
        </div>

        <ul v-else class="md-list">
          <li
            v-for="task in doneMemos"
            :key="task.id"
            :data-memo-id="task.id"
            class="md-item is-done"
            :class="{ 'is-expanded': expandedId === task.id, 'is-highlight': highlightMemoId === task.id }"
          >
            <div class="md-row">
              <button
                type="button"
                class="md-check is-checked"
                title="恢复为待处理"
                :aria-label="`将「${task.title}」恢复为待处理`"
                @click.stop="toggleMemoDone(task)"
              >
                <FluentIcon name="checkmark" :size="11" class="md-check-ico" />
              </button>

              <button type="button" class="md-main" @click="toggleExpand(task)">
                <div class="md-title-line">
                  <span class="md-item-title">{{ task.title }}</span>
                </div>
                <div class="md-meta">
                  <span v-if="task.completedAt" class="md-pill is-neutral tnum">
                    完成于 {{ task.completedAt.startsWith(localDateIso(nowTick)) ? `今天 ${task.completedAt.slice(11, 16)}` : task.completedAt.slice(5, 16) }}
                  </span>
                  <span v-if="isPushedMemo(task)" class="md-pill is-neutral">
                    来自 {{ task.createdByName || '同事' }}
                  </span>
                </div>
              </button>
            </div>

            <div v-if="expandedId === task.id" class="md-detail">
              <p v-if="task.description" class="md-readonly-desc">{{ task.description }}</p>
              <div class="md-readonly-foot">
                <span class="md-readonly-meta">
                  {{ isPushedMemo(task) ? `来自 ${task.createdByName || '同事'}` : '个人备忘' }}
                </span>
                <div class="md-edit-acts">
                  <button type="button" class="md-txt-btn" @click="toggleMemoDone(task)">恢复待处理</button>
                  <button v-if="canEditMemo(task)" type="button" class="md-txt-btn is-danger" @click="handleDelete(task)">删除</button>
                </div>
              </div>
            </div>
          </li>
        </ul>
      </template>
    </div>
  </dialog>

  <PushPlusConfigDialog
    :visible="pushConfigOpen"
    @close="pushConfigOpen = false"
    @saved="onPushConfigSaved"
  />
</template>

<!-- @starting-style 必须保持顶层非 scoped（modern-web-guidance: animate-to-from-top-layer） -->
<style>
.memo-dialog {
  width: min(580px, calc(100vw - 32px));
  height: min(600px, 80dvh);
  max-width: calc(100vw - 32px);
  max-height: 82dvh;
  margin: 8vh auto auto;
  padding: 0;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-lg);
  overflow: hidden;
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  box-shadow: var(--fui-shadow-dialog);
  font-family: var(--fui-font-base);
  opacity: 0;
  transition-property: opacity, transform, display, overlay;
  transition-duration: 160ms;
  transition-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
  transition-behavior: allow-discrete;
}

@media (prefers-reduced-motion: no-preference) {
  .memo-dialog {
    transform: translateY(-10px) scale(0.98);
  }
}

.memo-dialog:modal {
  overscroll-behavior: contain;
}

.memo-dialog::backdrop {
  background-color: transparent;
  overflow: hidden;
  overscroll-behavior: contain;
  transition-property: background-color, display, overlay;
  transition-duration: 160ms;
  transition-timing-function: ease-out;
  transition-behavior: allow-discrete;
}

.memo-dialog[open] {
  display: flex;
  flex-direction: column;
}

.memo-dialog[open]:where(:not([data-closing])) {
  opacity: 1;
}

@starting-style {
  .memo-dialog[open]:where(:not([data-closing])) {
    opacity: 0;
  }
}

@media (prefers-reduced-motion: no-preference) {
  .memo-dialog[open]:where(:not([data-closing])) {
    transform: translateY(0) scale(1);
  }

  @starting-style {
    .memo-dialog[open]:where(:not([data-closing])) {
      transform: translateY(-10px) scale(0.98);
    }
  }
}

.memo-dialog[open]:where(:not([data-closing]))::backdrop {
  background-color: var(--fui-dialog-overlay);
}

@starting-style {
  .memo-dialog[open]:where(:not([data-closing]))::backdrop {
    background-color: transparent;
  }
}

@media (prefers-reduced-motion: reduce) {
  .memo-dialog,
  .memo-dialog::backdrop,
  .md-search-pop {
    transition-duration: 80ms;
  }
}

/* ── 以标题栏搜索按钮为锚点的悬浮搜索框（CSS Anchor Positioning + Chromium 124 回退） ── */
.md-search-pop {
  width: min(300px, calc(100vw - 32px));
  padding: 6px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  box-shadow: var(--fui-shadow-flyout);
  font-family: var(--fui-font-base);
  transform-origin: top right;
  opacity: 0;
  transition-property: opacity, transform, display, overlay;
  transition-duration: 140ms;
  transition-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
  transition-behavior: allow-discrete;
}

@media (prefers-reduced-motion: no-preference) {
  .md-search-pop {
    transform: translateY(-6px) scale(0.96);
  }
}

@supports (position-area: block-end) {
  .md-search-pop {
    inset: auto;
    margin: 6px 0 0;
    position-area: block-end span-inline-start;
    position-try-fallbacks: flip-inline, flip-block, flip-block flip-inline;
  }
}

@supports not (position-area: block-end) {
  .md-search-pop {
    position: fixed;
    inset: var(--md-search-top, 12vh) var(--md-search-right, 20px) auto auto;
    margin: 0;
  }
}

.md-search-pop:popover-open {
  opacity: 1;
}

@starting-style {
  .md-search-pop:popover-open {
    opacity: 0;
  }
}

@media (prefers-reduced-motion: no-preference) {
  .md-search-pop:popover-open {
    transform: translateY(0) scale(1);
  }

  @starting-style {
    .md-search-pop:popover-open {
      transform: translateY(-6px) scale(0.96);
    }
  }
}
</style>

<style scoped>
.tnum {
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
}

/* ── 浮窗头部 ── */
.md-head {
  padding: 12px 20px;
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-shrink: 0;
}

.md-head-l {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.md-head-icon {
  color: var(--fui-brand);
  flex-shrink: 0;
}

.md-title {
  margin: 0;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  color: var(--fui-text-1);
  line-height: 1.2;
}

.md-head-sub {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.md-head-r {
  display: flex;
  align-items: center;
  gap: 4px;
}

.md-icon-btn {
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background-color 100ms ease, color 100ms ease;
}

.md-icon-btn:hover,
.md-icon-btn.is-active {
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-1);
}

.md-search-trigger,
.md-push-trigger {
  position: relative;
}

.md-push-dot {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 6px;
  height: 6px;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-success-fg);
}

.md-search-dot {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 6px;
  height: 6px;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-brand);
}

.md-search-pop-box {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--fui-stroke-focus-1);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-2);
}

.md-search-match {
  flex-shrink: 0;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  white-space: nowrap;
}

/* ── 顶部一行速记 ── */
.md-composer {
  padding: 12px 20px;
  border-bottom: 1px solid var(--fui-stroke-2);
  background-color: var(--fui-neutral-bg-2);
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex-shrink: 0;
}

.md-input-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.md-quick-input {
  flex: 1;
  min-width: 0;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font-family: inherit;
  font-size: var(--fui-fs-base);
  outline: none;
  transition: border-color 120ms ease;
}

.md-quick-input:focus {
  border-color: var(--fui-stroke-focus-1);
}

.md-quick-input::placeholder {
  color: var(--fui-text-3);
}

.md-submit-btn {
  flex-shrink: 0;
  height: 32px;
  padding: 0 12px;
  border: none;
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-brand);
  color: var(--fui-on-brand);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  cursor: pointer;
  transition: background-color 120ms ease, opacity 120ms ease;
}

.md-submit-btn:hover:not(:disabled) {
  background-color: var(--fui-brand-hover);
}

.md-submit-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.md-quick-desc {
  width: 100%;
  box-sizing: border-box;
  padding: 6px 10px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  line-height: 1.5;
  resize: vertical;
  outline: none;
}

.md-quick-desc:focus {
  border-color: var(--fui-stroke-focus-1);
}

.md-tools {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}

.md-presets,
.md-tools-r {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

.md-chip {
  height: 24px;
  padding: 0 8px;
  border: none;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-2);
  font-family: inherit;
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 100ms ease, color 100ms ease;
}

.md-chip:hover {
  background-color: var(--fui-neutral-bg-4);
  color: var(--fui-text-1);
}

.md-chip.is-on {
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-weight: 600;
}

.md-mini-btn {
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background-color 100ms ease, color 100ms ease;
}

.md-mini-btn:hover,
.md-mini-btn.is-active {
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-1);
}

.md-mini-btn.is-star {
  color: var(--fui-warning-fg);
  background-color: var(--fui-warning-bg);
}

/* ── 推送负责人浮层 ── */
.md-assignee-wrap {
  position: relative;
}

.md-assignee-pop {
  position: absolute;
  right: 0;
  top: calc(100% + 4px);
  z-index: 20;
  min-width: 156px;
  max-height: 220px;
  overflow-y: auto;
  padding: 4px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-flyout);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.md-assignee-opt {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px 8px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-1);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  text-align: left;
  cursor: pointer;
}

.md-assignee-opt:hover {
  background-color: var(--fui-neutral-bg-3);
}

.md-assignee-opt.is-picked {
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-weight: 600;
}

.md-ava {
  width: 20px;
  height: 20px;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-neutral-bg-4);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.md-ava--self {
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.md-assignee-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.md-assignee-chk {
  flex-shrink: 0;
  color: var(--fui-brand);
}

.md-assignee-empty {
  padding: 8px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
  text-align: center;
}

/* ── 精确到时分微调条 ── */
.md-dt-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 6px 8px;
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-1);
  border: 1px solid var(--fui-stroke-2);
}

.md-dt-ico {
  color: var(--fui-brand);
  flex-shrink: 0;
}

.md-dt-input {
  height: 24px;
  padding: 0 6px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-sm);
  background-color: var(--fui-neutral-bg-2);
  color: var(--fui-text-1);
  font-family: var(--fui-font-number);
  font-size: var(--fui-fs-xs);
  flex-shrink: 0;
  outline: none;
}

.md-dt-input:focus {
  border-color: var(--fui-stroke-focus-1);
}

.md-dt-time {
  field-sizing: content;
  width: auto;
  min-inline-size: 80px;
  max-inline-size: 160px;
}

.md-dt-preview {
  margin-left: auto;
  font-size: var(--fui-fs-xs);
  color: var(--fui-brand);
  font-weight: 500;
  white-space: nowrap;
}

.md-dt-clear {
  width: 20px;
  height: 20px;
  padding: 0;
  border: none;
  border-radius: var(--fui-radius-sm);
  background: transparent;
  color: var(--fui-text-3);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.md-dt-clear:hover {
  background-color: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
}

/* ── 页签与激活筛选提示 ── */
.md-tabs-bar {
  padding: 0 20px;
  border-bottom: 1px solid var(--fui-stroke-2);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-shrink: 0;
}

.md-tabs {
  display: flex;
  align-items: center;
  gap: 16px;
}

.md-tab {
  position: relative;
  padding: 10px 0;
  border: none;
  background: transparent;
  color: var(--fui-text-3);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  transition: color 120ms ease;
}

.md-tab:hover {
  color: var(--fui-text-1);
}

.md-tab.is-active {
  color: var(--fui-text-1);
  font-weight: 600;
}

.md-tab.is-active::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 2px;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-brand);
}

.md-tab-cnt {
  padding: 0 6px;
  height: 16px;
  line-height: 16px;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
}

.md-tab.is-active .md-tab-cnt {
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.md-filter-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 180px;
  height: 22px;
  padding: 0 6px 0 8px;
  border: none;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
}

.md-filter-txt {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.md-filter-clear {
  width: 16px;
  height: 16px;
  padding: 0;
  border: none;
  border-radius: var(--fui-radius-full);
  background: transparent;
  color: inherit;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.md-filter-clear:hover {
  background-color: var(--fui-neutral-bg-3);
}

.md-search-ico {
  color: var(--fui-text-3);
  flex-shrink: 0;
}

.md-search-input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  color: var(--fui-text-1);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  outline: none;
}

.md-search-input::-webkit-search-cancel-button {
  display: none;
}

/* ── 列表主体 ── */
.md-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 20px 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.md-empty {
  margin: auto 0;
  padding: 32px 16px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  text-align: center;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
}

.md-empty strong {
  color: var(--fui-text-2);
  font-size: var(--fui-fs-base);
  font-weight: 600;
}

.md-empty-ico {
  color: var(--fui-text-disabled);
}

.md-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.md-sec-head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  color: var(--fui-text-3);
  padding: 0 4px;
}

.md-sec-head.is-danger {
  color: var(--fui-danger-fg);
}

.md-sec-head.is-brand {
  color: var(--fui-brand);
}

.md-sec-cnt {
  font-weight: 500;
  opacity: 0.75;
}

.md-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.md-item {
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background-color: var(--fui-neutral-bg-1);
  transition: border-color 120ms ease, background-color 120ms ease;
}

.md-item:hover {
  border-color: var(--fui-stroke-1);
}

.md-item.is-highlight {
  border-color: var(--fui-brand);
  background-color: var(--fui-brand-subtle);
}

.md-item.is-unread {
  background-color: var(--fui-neutral-bg-2);
}

.md-item.is-done {
  opacity: 0.72;
}

.md-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
}

.md-check {
  width: 18px;
  height: 18px;
  margin-top: 2px;
  padding: 0;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-neutral-bg-1);
  color: transparent;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  transition: border-color 100ms ease, background-color 100ms ease, color 100ms ease;
}

.md-check:hover {
  border-color: var(--fui-brand);
  color: var(--fui-brand);
}

.md-check.is-checked {
  border-color: var(--fui-success-fg);
  background-color: var(--fui-success-fg);
  color: var(--fui-on-brand);
}

.md-main {
  flex: 1;
  min-width: 0;
  padding: 0;
  border: none;
  background: transparent;
  text-align: left;
  font-family: inherit;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.md-title-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.md-unread-dot {
  width: 6px;
  height: 6px;
  border-radius: var(--fui-radius-full);
  background-color: var(--fui-brand);
  flex-shrink: 0;
}

.md-star-ico {
  color: var(--fui-warning-fg);
  flex-shrink: 0;
}

.md-item-title {
  color: var(--fui-text-1);
  font-size: var(--fui-fs-base);
  font-weight: 500;
  line-height: 1.45;
  word-break: break-word;
}

.md-item.is-done .md-item-title {
  color: var(--fui-text-3);
  text-decoration: line-through;
}

.md-item-desc {
  margin: 0;
  color: var(--fui-text-3);
  font-size: var(--fui-fs-sm);
  line-height: 1.45;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}

.md-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  margin-top: 2px;
}

/* ── 无边框柔和状态胶囊（与全站一致） ── */
.md-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 18px;
  padding: 0 6px;
  border: none;
  border-radius: var(--fui-radius-full);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
}

.md-pill.is-overdue {
  background-color: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
}

.md-pill.is-today {
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.md-pill.is-upcoming,
.md-pill.is-neutral {
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
}

.md-pill.is-rcpt-done {
  background-color: var(--fui-success-bg);
  color: var(--fui-success-fg);
}

.md-pill.is-rcpt-read {
  background-color: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.md-pill.is-rcpt-unread {
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-3);
}

/* ── 原地展开详情 / 编辑 ── */
.md-detail {
  padding: 0 12px 12px 32px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.md-edit-input,
.md-edit-textarea {
  width: 100%;
  box-sizing: border-box;
  padding: 6px 8px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font-family: inherit;
  font-size: var(--fui-fs-sm);
  outline: none;
}

.md-edit-input:focus,
.md-edit-textarea:focus {
  border-color: var(--fui-stroke-focus-1);
}

.md-edit-dt {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

.md-edit-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.md-edit-assign {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.md-edit-select {
  height: 24px;
  padding: 0 6px;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-sm);
  background-color: var(--fui-neutral-bg-2);
  color: var(--fui-text-1);
  font-family: inherit;
  font-size: var(--fui-fs-xs);
  outline: none;
}

.md-edit-acts {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 6px;
}

.md-txt-btn {
  height: 26px;
  padding: 0 8px;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-2);
  font-family: inherit;
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  cursor: pointer;
}

.md-txt-btn:hover {
  background-color: var(--fui-neutral-bg-3);
  color: var(--fui-text-1);
}

.md-txt-btn.is-danger {
  color: var(--fui-danger-fg);
}

.md-txt-btn.is-danger:hover {
  background-color: var(--fui-danger-bg);
}

.md-save-btn {
  height: 26px;
  padding: 0 10px;
  border: none;
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-brand);
  color: var(--fui-on-brand);
  font-family: inherit;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  cursor: pointer;
}

.md-save-btn:hover:not(:disabled) {
  background-color: var(--fui-brand-hover);
}

.md-save-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.md-readonly-desc {
  margin: 0;
  padding: 8px 10px;
  border-radius: var(--fui-radius-md);
  background-color: var(--fui-neutral-bg-2);
  color: var(--fui-text-2);
  font-size: var(--fui-fs-sm);
  line-height: 1.5;
  white-space: pre-wrap;
}

.md-readonly-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.md-readonly-meta {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.md-spin {
  animation: md-spin 0.9s linear infinite;
}

@keyframes md-spin {
  to { transform: rotate(360deg); }
}
</style>
