<script setup lang="ts">
/**
 * 单据页点「打印」先弹的小窗：四联（针式）/ PDF / JPG 三选一，默认上次用的方式。
 * 原型 prototypes/print-dotmatrix.html 第 ② 屏。
 *
 * 四联要选打印机（记住）；勾「下次直接用这个方式」后点打印就直接走，
 * 要改回来到「设置 → 单据打印 → 四联针式排版」里把「打印前询问方式」打开。
 */
import { computed, ref, useId, watch } from 'vue'
import Dialog from 'primevue/dialog'
import Select from 'primevue/select'
import Button from 'primevue/button'
import { canExportJpg, canPrintSilently, listPrinters, type PrintChoice, type PrintMode } from '../../composables/useDotMatrixPrint'
import type { DesktopPrinter } from '../../../electron/remoteConfigContract'
import type { IconName } from '../common/icons'

const props = defineProps<{
  visible: boolean
  /** 单号（兼容既有调用传参，标题栏暂不展示） */
  orderNo?: string
  /** 概况（兼容既有调用传参，标题栏暂不展示） */
  summary?: string
  /** 四联要打几页 */
  pageCount: number
  choice: PrintChoice
  busy?: boolean
  /** Independent printing: choices live in memory, no persistence UI or placeholders. */
  ephemeral?: boolean
}>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
  confirm: [choice: PrintChoice]
}>()

const uid = useId()
const titleId = `${uid}-title`
const printerSelectId = `${uid}-printer`
const rememberId = `${uid}-remember`

const draft = ref<PrintChoice>({ ...props.choice })
const printers = ref<DesktopPrinter[]>([])
const silent = canPrintSilently()
const jpgOk = canExportJpg()

watch(() => props.visible, async open => {
  if (!open) return
  draft.value = { ...props.choice }
  printers.value = await listPrinters()
  // 记住的打印机不在了（换了电脑 / 改了名）就落到系统默认的那台
  if (silent && !printers.value.some(p => p.name === draft.value.printer)) {
    draft.value.printer = printers.value.find(p => p.isDefault)?.name ?? printers.value[0]?.name ?? ''
  }
}, { immediate: true })

const printerOptions = computed(() => printers.value.map(p => ({ label: p.isDefault ? `${p.displayName}（默认）` : p.displayName, value: p.name })))

interface ModeCard {
  mode: PrintMode
  icon: IconName
  title: string
  badge: string
  desc: string
  disabled?: boolean
}

const cards = computed<ModeCard[]>(() => [
  {
    mode: 'dot',
    icon: 'print',
    title: '四联针式',
    badge: `241 × 93 mm · 共 ${props.pageCount} 页`,
    desc: '连续纸一次出四联，按「四联针式排版」输出',
  },
  {
    mode: 'pdf',
    icon: 'document-pdf',
    title: 'PDF 文档',
    badge: props.ephemeral ? 'A4 版式' : 'A4 / A5',
    desc: props.ephemeral
      ? '选择保存位置，浏览器中调用系统打印窗口'
      : '按「设置 → 单据打印」版式导出并选择保存位置',
  },
  {
    mode: 'jpg',
    icon: 'image',
    title: 'JPG 图片',
    badge: jpgOk ? (props.pageCount > 1 ? `共 ${props.pageCount} 张` : '一页一张') : '仅桌面版',
    desc: jpgOk
      ? '按四联版式导出图片，适合直接发微信给客户'
      : '浏览器环境不支持导出图片，请在桌面版中操作',
    disabled: !jpgOk,
  },
])

const confirmLabel = computed(() => (draft.value.mode === 'dot' ? '立即打印' : draft.value.mode === 'pdf' ? '导出 PDF' : '导出 JPG'))
const confirmIcon = computed<IconName>(() => (draft.value.mode === 'dot' ? 'print' : 'arrow-download'))

function confirm() {
  if (props.busy) return
  emit('confirm', { ...draft.value })
}
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    :draggable="false"
    :dismissable-mask="!busy"
    :closable="!busy"
    :close-on-escape="!busy"
    :style="{ width: '500px', maxWidth: 'calc(100vw - 32px)' }"
    :pt="{ root: { 'aria-labelledby': titleId } }"
    @update:visible="emit('update:visible', $event)"
  >
    <template #container="{ closeCallback }">
      <form class="pm-shell" @submit.prevent="confirm">
        <header class="pm-header">
          <span class="pm-header-icon" aria-hidden="true">
            <FluentIcon name="print" :size="16" />
          </span>
          <h2 :id="titleId" class="pm-title">打印单据</h2>
          <button
            v-if="!busy"
            type="button"
            class="pm-close"
            aria-label="关闭"
            title="关闭"
            @click="closeCallback"
          >
            <FluentIcon name="dismiss" :size="16" />
          </button>
        </header>

        <div class="pm-body">
          <fieldset class="pm-group" :disabled="busy">
            <legend class="pm-sr-only">选择打印方式</legend>

            <div
              v-for="card in cards"
              :key="card.mode"
              class="pm-card"
              :class="{ 'is-active': draft.mode === card.mode, 'is-disabled': card.disabled }"
            >
              <label class="pm-card-trigger" :for="`${uid}-${card.mode}`">
                <input
                  :id="`${uid}-${card.mode}`"
                  v-model="draft.mode"
                  type="radio"
                  :name="`${uid}-mode`"
                  :value="card.mode"
                  :disabled="card.disabled || busy"
                  class="pm-sr-only"
                >
                <span class="pm-icon" aria-hidden="true">
                  <FluentIcon :name="card.icon" :size="18" />
                </span>
                <span class="pm-main">
                  <span class="pm-card-head">
                    <span class="pm-card-title">{{ card.title }}</span>
                    <span class="pm-badge tnum">{{ card.badge }}</span>
                  </span>
                  <span class="pm-card-desc">{{ card.desc }}</span>
                </span>
                <span class="pm-radio" aria-hidden="true" />
              </label>

              <div v-if="card.mode === 'dot' && draft.mode === 'dot'" class="pm-extra">
                <template v-if="silent">
                  <div class="pm-printer-row">
                    <label class="pm-printer-label" :for="printerSelectId">打印机</label>
                    <Select
                      v-model="draft.printer"
                      :input-id="printerSelectId"
                      :options="printerOptions"
                      option-label="label"
                      option-value="value"
                      size="small"
                      class="pm-select"
                      :disabled="busy"
                      :placeholder="ephemeral ? undefined : '选择打印机'"
                    />
                  </div>
                  <p class="pm-hint">
                    <FluentIcon name="info" :size="12" aria-hidden="true" />
                    <span>直接送至打印机，不再弹出系统打印窗口</span>
                  </p>
                </template>
                <p v-else class="pm-hint">
                  <FluentIcon name="info" :size="12" aria-hidden="true" />
                  <span>浏览器将调用系统打印：选针式打印机，纸张 241 × 93 mm，边距选「无」</span>
                </p>
              </div>
            </div>
          </fieldset>
        </div>

        <footer class="pm-footer">
          <label v-if="!ephemeral" :for="rememberId" class="pm-remember">
            <input
              :id="rememberId"
              v-model="draft.skipDialog"
              type="checkbox"
              class="pm-check"
              :disabled="busy"
            >
            <span>下次直接用此方式，不再询问</span>
          </label>
          <span class="pm-gap" />
          <Button
            type="button"
            size="small"
            severity="secondary"
            outlined
            class="pm-btn"
            :disabled="busy"
            @click="closeCallback"
          >
            取消
          </Button>
          <Button
            type="submit"
            size="small"
            class="pm-btn pm-btn-primary"
            :loading="busy"
            autofocus
          >
            <FluentIcon v-if="!busy" :name="confirmIcon" :size="14" aria-hidden="true" />
            <span>{{ confirmLabel }}</span>
          </Button>
        </footer>
      </form>
    </template>
  </Dialog>
</template>

<style scoped>
.pm-shell {
  display: flex;
  flex-direction: column;
  border-radius: inherit;
  overflow: hidden;
  background: var(--fui-neutral-bg-1);
}

/* ── Header ── */
.pm-header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 16px 20px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
}

.pm-header-icon {
  flex: none;
  width: 28px;
  height: 28px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--fui-radius-md);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
}

.pm-title {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  line-height: 22px;
  color: var(--fui-text-1);
}

.pm-close {
  flex: none;
  width: 28px;
  height: 28px;
  margin: 0 -4px 0 0;
  padding: 0;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

.pm-close:hover {
  background: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}

.pm-close:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

/* ── Body & Option Cards ── */
.pm-body {
  padding: 16px 20px 20px;
}

.pm-group {
  margin: 0;
  padding: 0;
  border: none;
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.pm-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: 0;
  padding: 0;
  border: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}

.pm-card {
  position: relative;
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  transition: border-color 140ms ease, background-color 140ms ease;
}

.pm-card:hover:not(.is-disabled):not(.is-active) {
  border-color: var(--fui-stroke-1);
  background: var(--fui-neutral-bg-2);
}

.pm-card.is-active {
  border-color: var(--fui-brand);
  background: color-mix(in srgb, var(--fui-brand-subtle) 42%, var(--fui-neutral-bg-1));
}

.pm-card.is-disabled {
  background: var(--fui-neutral-bg-2);
  opacity: 0.6;
}

.pm-card:has(.pm-sr-only:focus-visible) {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

.pm-card-trigger {
  display: grid;
  grid-template-columns: 32px minmax(0, 1fr) 16px;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  cursor: pointer;
}

.pm-card.is-disabled .pm-card-trigger {
  cursor: not-allowed;
}

.pm-icon {
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--fui-stroke-subtle);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2);
  color: var(--fui-text-2);
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
}

.pm-card.is-active .pm-icon {
  border-color: var(--fui-brand-border);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-brand);
}

.pm-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.pm-card-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.pm-card-title {
  font-size: var(--fui-fs-base);
  font-weight: 600;
  line-height: 20px;
  color: var(--fui-text-1);
}

.pm-badge {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-3);
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  color: var(--fui-text-3);
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
}

.pm-card.is-active .pm-badge {
  border-color: var(--fui-brand-border);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-brand);
}

.pm-card-desc {
  font-size: var(--fui-fs-sm);
  line-height: 18px;
  color: var(--fui-text-3);
}

.pm-radio {
  width: 16px;
  height: 16px;
  box-sizing: border-box;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-1);
  transition: border-color 140ms ease, border-width 140ms ease;
}

.pm-card.is-active .pm-radio {
  border: 5px solid var(--fui-brand);
}

/* ── Dot-matrix printer inset ── */
.pm-extra {
  margin: 0 16px 12px;
  padding-top: 12px;
  border-top: 1px solid var(--fui-brand-border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.pm-printer-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.pm-printer-label {
  flex: none;
  font-size: var(--fui-fs-sm);
  font-weight: 500;
  color: var(--fui-text-2);
}

.pm-select {
  flex: 1;
  min-width: 0;
}

.pm-hint {
  margin: 0;
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: var(--fui-fs-xs);
  line-height: 16px;
  color: var(--fui-text-3);
}

.pm-hint svg {
  flex: none;
  margin-top: 2px;
}

/* ── Footer ── */
.pm-footer {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 20px;
  border-top: 1px solid var(--fui-stroke-subtle);
  background: var(--fui-neutral-bg-2);
}

.pm-gap {
  flex: 1;
}

.pm-remember {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-block-size: 32px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
  cursor: pointer;
  user-select: none;
  transition: color 120ms ease;
}

.pm-remember:hover {
  color: var(--fui-text-1);
}

/* Custom-styled native checkbox preserving native keyboard/a11y semantics */
.pm-check {
  --print-mode-check-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='%23000' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='3.2 8.4 6.5 11.6 12.8 4.6'/%3E%3C/svg%3E");
  appearance: none;
  flex: none;
  width: 16px;
  height: 16px;
  margin: 0;
  display: inline-grid;
  place-content: center;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease;
}

.pm-check::before {
  content: '';
  width: 11px;
  height: 11px;
  background-color: var(--fui-on-brand);
  mask: var(--print-mode-check-mask) no-repeat center / contain;
  scale: 0;
}

@media (prefers-reduced-motion: no-preference) {
  .pm-check::before {
    transition: scale 120ms ease;
  }
}

.pm-check:hover:not(:disabled):not(:checked) {
  border-color: var(--fui-brand);
}

.pm-check:checked {
  border-color: var(--fui-brand);
  background: var(--fui-brand);
}

.pm-check:checked::before {
  scale: 1;
}

.pm-check:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: 2px;
}

.pm-check:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

@media (forced-colors: active) {
  .pm-check::before {
    background-color: CanvasText;
  }
}

@media (prefers-reduced-motion: reduce) {
  .pm-close,
  .pm-card,
  .pm-icon,
  .pm-badge,
  .pm-radio,
  .pm-remember,
  .pm-check {
    transition: none;
  }
}

.pm-btn {
  min-width: 72px;
  justify-content: center;
}

.pm-btn-primary {
  min-width: 96px;
}

.tnum {
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
}
</style>
