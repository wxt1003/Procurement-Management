<script setup lang="ts">
/**
 * 销售业务确认框（过账、记 / 冲减欠款、作废、删除、未保存离开）。挂在 App.vue，只接 group = sales。
 *
 * 固定宽度，内容分块：标题 → 影响说明 → 提示条 → 底栏按钮。不列单据信息，点按钮的人正看着这张单。
 * 以前是一整段带换行的文字，字多时弹窗被撑得很宽，字少时按钮挤在一起。
 * 调用见 composables/useSalesConfirm.ts。
 */
import ConfirmDialog from 'primevue/confirmdialog'
import Button from 'primevue/button'
import SplitButton from 'primevue/splitbutton'
import { SALES_CONFIRM_GROUP, type SalesConfirmation, type SalesConfirmTone } from '../../composables/useSalesConfirm'
import type { IconName } from '../common/icons'

const ICONS: Record<SalesConfirmTone, IconName> = {
  primary: 'checkmark-circle',
  danger: 'warning',
  info: 'info',
}
</script>

<template>
  <ConfirmDialog :group="SALES_CONFIRM_GROUP" class="sales-confirm" :draggable="false">
    <template #container="{ message, acceptCallback, rejectCallback, closeCallback }">
      <template v-if="(message as SalesConfirmation).sales">
        <div class="sc-body">
          <span class="sc-icon" :class="`is-${(message as SalesConfirmation).sales.tone}`">
            <FluentIcon :name="ICONS[(message as SalesConfirmation).sales.tone]" :size="18" />
          </span>
          <div class="sc-main">
            <h3 class="sc-title">{{ (message as SalesConfirmation).sales.header }}</h3>
            <p v-if="(message as SalesConfirmation).sales.body" class="sc-text">{{ (message as SalesConfirmation).sales.body }}</p>
            <div v-if="(message as SalesConfirmation).sales.pay" class="sc-pay" :class="(message as SalesConfirmation).sales.pay!.paid ? 'is-paid' : 'is-unpaid'">
              <span v-if="(message as SalesConfirmation).sales.pay!.chip" class="sc-pay-chip">{{ (message as SalesConfirmation).sales.pay!.chip }}</span>
              <span>{{ (message as SalesConfirmation).sales.pay!.text }}</span>
            </div>
            <p v-if="(message as SalesConfirmation).sales.note" class="sc-note">
              <FluentIcon name="error-circle" :size="14" />
              <span>{{ (message as SalesConfirmation).sales.note }}</span>
            </p>
          </div>
        </div>
        <footer class="sc-footer">
          <!-- 危险操作默认聚焦「取消」，手快按回车不会误删；正常推进的默认聚焦确认，回车即可 -->
          <Button
            size="small" severity="secondary" outlined class="sc-btn"
            :autofocus="(message as SalesConfirmation).sales.tone === 'danger'"
            @click="rejectCallback"
          >
            {{ (message as SalesConfirmation).sales.rejectLabel }}
          </Button>
          <!-- 有次要动作时：主按钮做推荐的那一步（如保存并离开），次要动作（如不保存离开）收进下拉菜单 -->
          <SplitButton
            v-if="(message as SalesConfirmation).sales.menuAction"
            size="small" class="sc-split"
            :model="[{
              label: (message as SalesConfirmation).sales.menuAction!.label,
              command: () => { (message as SalesConfirmation).sales.menuAction!.onClick(); closeCallback() },
            }]"
            :button-props="{ autofocus: true }"
            :menu-button-props="{ 'aria-label': '更多离开方式', title: '更多离开方式' }"
            @click="acceptCallback"
          >
            {{ (message as SalesConfirmation).sales.acceptLabel }}
          </SplitButton>
          <Button
            v-else
            size="small" class="sc-btn"
            :autofocus="(message as SalesConfirmation).sales.tone !== 'danger'"
            :severity="(message as SalesConfirmation).sales.tone === 'danger' ? 'danger' : undefined"
            @click="acceptCallback"
          >
            {{ (message as SalesConfirmation).sales.acceptLabel }}
          </Button>
        </footer>
      </template>
    </template>
  </ConfirmDialog>
</template>

<!-- 弹窗挂到 body 下，scoped 样式够不着，这里用 sales-confirm / sc- 前缀的全局样式 -->
<style>
.sales-confirm.p-dialog {
  width: 440px;
  max-width: calc(100vw - 32px);
  border: none;
  border-radius: var(--fui-radius-lg);
  background: var(--fui-neutral-bg-1);
  box-shadow: var(--fui-shadow-dialog);
  overflow: hidden;
}

.sales-confirm .sc-body { padding: 24px 24px 20px; display: flex; align-items: flex-start; gap: 12px; }
.sales-confirm .sc-icon {
  width: 36px;
  height: 36px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
}
.sales-confirm .sc-icon.is-primary { background: var(--fui-brand-subtle); color: var(--fui-brand); }
.sales-confirm .sc-icon.is-info { background: var(--fui-brand-subtle); color: var(--fui-brand); }
.sales-confirm .sc-icon.is-danger { background: var(--fui-danger-bg); color: var(--fui-danger-fg); }

.sales-confirm .sc-main { min-width: 0; flex: 1; }
/* 标题行高 = 图标高度，文字和图标中线对齐 */
.sales-confirm .sc-title { margin: 0; font-size: var(--fui-fs-lg); font-weight: 600; line-height: 36px; color: var(--fui-text-1); }

/* 标题行高 36px 已经留了下方空白，说明文字紧跟着就好 */
.sales-confirm .sc-text {
  margin: 2px 0 0;
  font-size: var(--fui-fs-base);
  line-height: 1.7;
  color: var(--fui-text-2);
  white-space: pre-line;
  overflow-wrap: anywhere;
  word-break: break-word;
}
.sales-confirm .sc-pay {
  margin: 10px 0 0;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  border: 1px solid transparent;
  border-radius: var(--fui-radius-md);
  color: var(--fui-text-1);
  font-size: var(--fui-fs-sm);
  line-height: 1.7;
}
.sales-confirm .sc-pay.is-paid { background: var(--fui-success-bg); border-color: var(--fui-success-stroke); }
.sales-confirm .sc-pay.is-unpaid { background: var(--fui-warning-bg); border-color: var(--fui-warning-stroke); }
.sales-confirm .sc-pay-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 22px;
  padding: 0 10px;
  border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-1);
  font-size: var(--fui-fs-sm);
  font-weight: 600;
  white-space: nowrap;
}
.sales-confirm .sc-pay-chip::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.sales-confirm .sc-pay.is-paid .sc-pay-chip { color: var(--fui-success-fg); }
.sales-confirm .sc-pay.is-unpaid .sc-pay-chip { color: var(--fui-warning-fg); }
.sales-confirm .sc-note {
  margin: 12px 0 0;
  padding: 8px 10px;
  display: flex;
  align-items: flex-start;
  gap: 6px;
  border-radius: var(--fui-radius-md);
  background: var(--fui-warning-bg);
  color: var(--fui-warning-fg);
  font-size: var(--fui-fs-sm);
  line-height: 1.6;
}
.sales-confirm .sc-note svg { flex: none; margin-top: 4px; }
/* 几条提醒用换行分开（过账时缺货 + 库位不够） */
.sales-confirm .sc-note span { white-space: pre-line; }

.sales-confirm .sc-footer {
  padding: 12px 24px;
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  border-top: 1px solid var(--fui-stroke-subtle);
  background: var(--fui-neutral-bg-2);
}
.sales-confirm .sc-btn { min-width: 88px; justify-content: center; }
.sales-confirm .sc-split .p-splitbutton-button { min-width: 88px; justify-content: center; }
</style>
