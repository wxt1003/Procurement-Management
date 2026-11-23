<script setup lang="ts">
/**
 * 全站通用确认框（MessageBox），挂在 App.vue，承接所有未指定 group 的 confirm.require / useConfirmDialog 调用。
 *
 * 与 SalesConfirmDialog 统一视觉规范：
 * · 固定宽度 440px（窄屏自适应 calc(100vw - 32px)），杜绝长文本把弹窗横向撑爆；
 * · 正文支持自然换行与长词断行，超长内容内部滚动不挤出底栏按钮；
 * · 危险操作自动区分红色警示图标与按钮，且默认聚焦「取消」防误按回车。
 */
import ConfirmDialog from 'primevue/confirmdialog'
import Button from 'primevue/button'
import type { ConfirmationOptions } from 'primevue/confirmationoptions'

type ConfirmPayload = ConfirmationOptions & {
  acceptProps?: Record<string, unknown>
  rejectProps?: Record<string, unknown>
}

function isDanger(msg?: ConfirmPayload): boolean {
  if (!msg) return false
  const cls = String(msg.acceptClass ?? '')
  const propsCls = String(msg.acceptProps?.class ?? '')
  const severity = String(msg.acceptProps?.severity ?? '')
  return severity === 'danger' || /\bp-button-danger\b/.test(`${cls} ${propsCls}`)
}

function headerOf(msg?: ConfirmPayload): string {
  return msg?.header || '请确认'
}

function acceptLabelOf(msg?: ConfirmPayload): string {
  return String(msg?.acceptProps?.label ?? msg?.acceptLabel ?? '确定')
}

function rejectLabelOf(msg?: ConfirmPayload): string {
  const raw = msg?.rejectProps?.label ?? msg?.rejectLabel
  return raw === undefined ? '取消' : String(raw)
}

function showReject(msg?: ConfirmPayload): boolean {
  return rejectLabelOf(msg) !== ''
}

type ButtonSeverity = 'secondary' | 'success' | 'info' | 'warn' | 'help' | 'danger' | 'contrast'
const BUTTON_SEVERITIES = new Set<string>(['secondary', 'success', 'info', 'warn', 'help', 'danger', 'contrast'])

function acceptSeverityOf(msg?: ConfirmPayload): ButtonSeverity | undefined {
  if (isDanger(msg)) return 'danger'
  const raw = msg?.acceptProps?.severity
  return typeof raw === 'string' && BUTTON_SEVERITIES.has(raw) ? raw as ButtonSeverity : undefined
}

function focusTarget(msg?: ConfirmPayload): 'accept' | 'reject' | 'none' {
  if (msg?.defaultFocus === 'none') return 'none'
  if (msg?.defaultFocus === 'reject') return 'reject'
  if (msg?.defaultFocus === 'accept') return 'accept'
  return isDanger(msg) ? 'reject' : 'accept'
}
</script>

<template>
  <ConfirmDialog class="app-confirm" :draggable="false">
    <template #container="{ message, acceptCallback, rejectCallback }">
      <div class="ac-body">
        <span class="ac-icon" :class="isDanger(message) ? 'is-danger' : 'is-warn'" aria-hidden="true">
          <FluentIcon name="warning" :size="18" />
        </span>

        <div class="ac-main">
          <div class="ac-head-row">
            <h3 class="ac-title">{{ headerOf(message) }}</h3>
            <button
              type="button"
              class="ac-close"
              aria-label="关闭"
              title="关闭"
              @click="rejectCallback"
            >
              <FluentIcon name="dismiss" :size="16" />
            </button>
          </div>
          <div v-if="message?.message" class="ac-message">{{ message.message }}</div>
        </div>
      </div>

      <footer class="ac-footer">
        <Button
          v-if="showReject(message)"
          size="small"
          severity="secondary"
          outlined
          class="ac-btn"
          :autofocus="focusTarget(message) === 'reject'"
          @click="rejectCallback"
        >
          {{ rejectLabelOf(message) }}
        </Button>
        <Button
          size="small"
          class="ac-btn"
          :severity="acceptSeverityOf(message)"
          :autofocus="focusTarget(message) === 'accept'"
          @click="acceptCallback"
        >
          {{ acceptLabelOf(message) }}
        </Button>
      </footer>
    </template>
  </ConfirmDialog>
</template>

<!-- 弹窗挂到 body 下，scoped 样式够不着，这里用 app-confirm / ac- 前缀的全局样式 -->
<style>
.app-confirm.p-dialog {
  width: 440px;
  max-width: calc(100vw - 32px);
  border: 1px solid var(--fui-stroke-2);
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-dialog);
  overflow: hidden;
}

.app-confirm .ac-body {
  padding: 24px 24px 20px;
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.app-confirm .ac-icon {
  width: 36px;
  height: 36px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--fui-radius-full);
}

.app-confirm .ac-icon.is-warn {
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
}

.app-confirm .ac-icon.is-danger {
  background: var(--fui-danger-bg);
  color: var(--fui-danger-fg);
}

.app-confirm .ac-main {
  flex: 1;
  min-width: 0;
}

.app-confirm .ac-head-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.app-confirm .ac-title {
  margin: 0;
  padding-top: 6px;
  font-size: var(--fui-fs-lg);
  font-weight: 600;
  line-height: 24px;
  color: var(--fui-text-1);
  overflow-wrap: anywhere;
}

.app-confirm .ac-close {
  flex: none;
  width: 28px;
  height: 28px;
  margin-top: 4px;
  margin-right: -6px;
  padding: 0;
  border: none;
  border-radius: var(--fui-radius-md);
  background: transparent;
  color: var(--fui-text-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.app-confirm .ac-close:hover {
  background: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}

.app-confirm .ac-close:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1);
  outline-offset: -2px;
}

.app-confirm .ac-message {
  margin: 8px 0 0;
  padding-right: 4px;
  max-height: min(50vh, 320px);
  overflow-y: auto;
  font-size: var(--fui-fs-base);
  line-height: 1.65;
  color: var(--fui-text-2);
  white-space: pre-line;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.app-confirm .ac-footer {
  padding: 12px 24px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  border-top: 1px solid var(--fui-stroke-subtle);
  background: var(--fui-neutral-bg-2);
}

.app-confirm .ac-btn {
  min-width: 84px;
  justify-content: center;
}
</style>
