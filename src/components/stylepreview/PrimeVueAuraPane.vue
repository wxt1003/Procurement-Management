<script setup lang="ts">
// ─── PrimeVue 4 · Aura（纯净预设）真组件预览 ────────────────────────────────
// 真实组件：Button / InputText / Select / DataTable / Tag。
// 像素级还原方式：
//   1) 页面挂载时根字号切到 16px（Aura token 以 rem 定义，基准就是 16px）；
//   2) 下方 <style> 仅抵消 app-override.css 等应用级全局覆盖（作用域限 .sp-pv-pane），
//      数值一律取自 Aura 真实 token（var(--p-*) + 已解析的浅色值兜底），
//      其余未冲突的样式仍由 PrimeVue 运行时注入的原生 CSS 绘制。
// 打开“全部状态”下拉看到的浮层完全由 PrimeVue token 原生驱动。
import { ref } from 'vue'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import DataTable from 'primevue/datatable'
import Column from 'primevue/column'
import Tag from 'primevue/tag'
import { SAMPLE_ROWS, STATUS_OPTIONS, STATUS_META, money } from './sample-data'

const rows = SAMPLE_ROWS
const statusFilter = ref<string | null>(null)

const TAG_SEVERITY: Record<string, 'secondary' | 'success' | 'info' | 'warn' | 'danger'> = {
  received: 'success',
  shipping: 'info',
  pending: 'warn',
  draft: 'secondary',
  void: 'danger',
}
</script>

<template>
  <div class="sp-pv-pane">
    <!-- 页面头部 -->
    <div class="pv-toolbar">
      <div class="pv-title-block">
        <div class="pv-title">采购订单</div>
        <div class="pv-subtitle">共 6 笔 · 最近 7 天</div>
      </div>
      <div class="pv-actions">
        <Button
          severity="secondary"
          variant="outlined"
          label="导入"
        >
          <template #icon><FluentIcon name="arrow-upload" :size="14" /></template>
        </Button>
        <Button label="新建采购单">
          <template #icon><FluentIcon name="add" :size="14" /></template>
        </Button>
      </div>
    </div>

    <!-- 筛选行 -->
    <div class="pv-filterbar">
      <div class="pv-search">
        <FluentIcon name="search" :size="14" class="pv-search-icon" />
        <InputText placeholder="搜索单号 / 供应商" class="pv-search-input" />
      </div>
      <Select
        v-model="statusFilter"
        :options="STATUS_OPTIONS"
        option-label="label"
        option-value="value"
        placeholder="全部状态"
        class="pv-status"
      />
      <InputText type="date" class="pv-date" aria-label="采购日期" />
      <span class="pv-spacer" />
      <span class="pv-hint">真实 PrimeVue 4 组件 · Aura(light) 原味</span>
    </div>

    <!-- 表格卡片 -->
    <div class="pv-card">
      <DataTable :value="rows" table-style="min-width: 760px" data-key="no" :row-hover="true">
        <Column field="no" header="采购单号" :style="{ width: '22%' }">
          <template #body="{ data }">
            <span class="pv-no">{{ data.no }}</span>
          </template>
        </Column>
        <Column field="supplier" header="供应商" :style="{ width: '28%' }" />
        <Column field="date" header="日期" :style="{ width: '14%' }" />
        <Column field="amount" header="金额" :style="{ width: '18%' }" header-class="pv-right" body-class="pv-right">
          <template #body="{ data }">
            <span class="pv-num">{{ money(data.amount) }}</span>
          </template>
        </Column>
        <Column field="status" header="状态" :style="{ width: '10%' }" header-class="pv-center" body-class="pv-center">
          <template #body="{ data }">
            <Tag
              :value="STATUS_META[data.status as keyof typeof STATUS_META].label"
              :severity="TAG_SEVERITY[data.status as string]"
            />
          </template>
        </Column>
        <Column header="操作" :style="{ width: '8%' }" header-class="pv-center" body-class="pv-center">
          <template #body>
            <div class="pv-row-actions">
              <Button variant="text" size="small" aria-label="查看">
                <template #icon><FluentIcon name="eye" :size="14" /></template>
              </Button>
              <Button variant="text" size="small" aria-label="编辑">
                <template #icon><FluentIcon name="edit" :size="14" /></template>
              </Button>
              <Button variant="text" size="small" class="pv-act-danger" aria-label="删除">
                <template #icon><FluentIcon name="delete" :size="14" /></template>
              </Button>
            </div>
          </template>
        </Column>
      </DataTable>
    </div>

    <p class="pv-notes">
      · 数值来自 Aura 浅色 token：16px 控件基准、6px 圆角、slate 中性、Fluent Blue 主色。<br />
      · “全部状态”下拉浮层 = PrimeVue 运行时原生 Aura（无任何覆盖）。Tag = Aura 原生（600/14px、语义色）。
    </p>
  </div>
</template>

<style>
/* ═══ Aura(light) token 驱动的覆盖层 ═══════════════════════════════════════
   仅限 .sp-pv-pane 内生效：撤销 app-override.css 等全局 CSS 对 PrimeVue
   组件的硬编码，让组件回到由 Aura token 驱动的原生观感。
   值 = var(--p-*)（PrimeVue 运行时变量）+ 已解析 Aura 浅色值兜底。
   带 !important 仅为压过应用全局规则，作用域受限，安全。 */

.sp-pv-pane {
  background: #f1f5f9;              /* Aura 演示常见的 slate-100 画布 */
  color: var(--p-datatable-row-color, #334155);
  font-size: 16px;                  /* 与根字号一致（Aura 组件 1rem = 16px） */
  line-height: 1.4;
  padding: 20px;
  min-height: 100%;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* ── 样例页外壳（非组件，排版用）── */
.pv-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 14px; }
.pv-title { font-size: 22px; font-weight: 700; color: var(--p-datatable-row-color, #0f172a); }
.pv-subtitle { font-size: 13px; color: var(--p-select-placeholder-color, #64748b); margin-top: 3px; }
.pv-actions { display: flex; gap: 8px; align-items: center; }
.pv-filterbar { display: flex; align-items: center; gap: 12px; }
.pv-hint { font-size: 12px; color: #94a3b8; white-space: nowrap; }
.pv-spacer { flex: 1; }
.pv-search { position: relative; flex: 0 1 300px; }
.pv-search-icon {
  position: absolute; left: 12px; top: 50%; transform: translateY(-50%);
  font-size: 14px; color: var(--p-inputtext-icon-color, #64748b);
  z-index: 1; pointer-events: none;
}
.pv-search .pv-search-input { width: 100%; padding-left: 36px !important; }
.pv-status { min-width: 168px; }
.pv-date { width: 168px; }
.pv-no { font-weight: 500; }
.pv-num { font-variant-numeric: tabular-nums; white-space: nowrap; }
.pv-row-actions { display: inline-flex; gap: 4px; align-items: center; }
.pv-notes { font-size: 12px; color: #94a3b8; line-height: 19px; margin-top: auto; }

/* ── 表格容器（样例布局，非组件本体）── */
.pv-card {
  background: #ffffff;
  border: 1px solid var(--p-content-border-color, #e2e8f0);
  border-radius: var(--p-content-border-radius, 6px);
  overflow: hidden;
}

/* ═══ Buttons ── Aura 原生值（撤销 app 的 height/padding/配色/字号钉死）═══ */
.sp-pv-pane .p-button {
  height: auto !important;
  padding: var(--p-button-padding-y, 8px) var(--p-button-padding-x, 12px) !important;
  border: 1px solid var(--p-button-primary-border-color, #0f6cbd) !important;
  border-radius: var(--p-button-border-radius, 6px) !important;
  font-size: 1rem !important;
  line-height: normal !important;
  font-weight: normal !important;
  gap: var(--p-button-gap, 8px) !important;
  box-shadow: none !important;
  white-space: nowrap !important;
  color: var(--p-button-primary-color, #ffffff) !important;
  background: var(--p-button-primary-background, #0f6cbd) !important;
  transition: background 0.2s, color 0.2s, border-color 0.2s, box-shadow 0.2s !important;
  outline-color: transparent;
}
.sp-pv-pane .p-button:enabled:hover {
  background: var(--p-button-primary-hover-background, #115ea3) !important;
  border-color: var(--p-button-primary-hover-border-color, #115ea3) !important;
  color: var(--p-button-primary-hover-color, #ffffff) !important;
}
.sp-pv-pane .p-button:enabled:active {
  background: var(--p-button-primary-active-background, #0c3b5e) !important;
  border-color: var(--p-button-primary-active-border-color, #0c3b5e) !important;
  color: var(--p-button-primary-active-color, #ffffff) !important;
}

/* severity=secondary（Aura：surface 填充） */
.sp-pv-pane .p-button.p-button-secondary {
  background: var(--p-button-secondary-background, #f1f5f9) !important;
  border-color: var(--p-button-secondary-border-color, #f1f5f9) !important;
  color: var(--p-button-secondary-color, #475569) !important;
}
.sp-pv-pane .p-button.p-button-secondary:enabled:hover {
  background: var(--p-button-secondary-hover-background, #e2e8f0) !important;
  border-color: var(--p-button-secondary-hover-border-color, #e2e8f0) !important;
  color: var(--p-button-secondary-hover-color, #334155) !important;
}

/* variant=outlined（Aura：透明底 + 描边） */
.sp-pv-pane .p-button.p-button-outlined {
  background: var(--p-button-outlined-background, #ffffff) !important;
  border-color: var(--p-button-outlined-border-color, #cbd5e1) !important;
  color: var(--p-button-outlined-color, #334155) !important;
}
.sp-pv-pane .p-button.p-button-outlined:enabled:hover {
  background: var(--p-button-outlined-hover-background, #f8fafc) !important;
  border-color: var(--p-button-outlined-hover-border-color, #94a3b8) !important;
  color: var(--p-button-outlined-hover-color, #1e293b) !important;
}
/* 示例里“导入”同时是 secondary+outlined：让 outlined 胜出 */
.sp-pv-pane .p-button.p-button-secondary.p-button-outlined {
  background: var(--p-button-outlined-background, #ffffff) !important;
  border-color: var(--p-button-outlined-border-color, #cbd5e1) !important;
  color: var(--p-button-outlined-color, #334155) !important;
}
.sp-pv-pane .p-button.p-button-secondary.p-button-outlined:enabled:hover {
  background: var(--p-button-outlined-hover-background, #f8fafc) !important;
  border-color: var(--p-button-outlined-hover-border-color, #94a3b8) !important;
  color: var(--p-button-outlined-hover-color, #1e293b) !important;
}

/* variant=text（行内图标按钮） */
.sp-pv-pane .p-button.p-button-text {
  background: transparent !important;
  border-color: transparent !important;
  color: var(--p-button-text-primary-color, #475569) !important;
}
.sp-pv-pane .p-button.p-button-text:enabled:hover {
  background: var(--p-button-text-primary-hover-background, #f1f5f9) !important;
  color: var(--p-button-text-primary-hover-color, #334155) !important;
}
.sp-pv-pane .p-button.p-button-text.pv-act-danger:enabled:hover {
  background: #fef2f2 !important;
  color: #dc2626 !important;
}

/* size=small + icon-only（Aura：2rem/2.5rem 方钮） */
.sp-pv-pane .p-button.p-button-sm {
  font-size: var(--p-button-sm-font-size, 0.875rem) !important;
  padding: var(--p-button-sm-padding-y, 6px) var(--p-button-sm-padding-x, 10px) !important;
}
.sp-pv-pane .p-button.p-button-icon-only {
  width: var(--p-button-icon-only-width, 2.5rem) !important;
  padding-inline: 0 !important;
  gap: 0 !important;
}
.sp-pv-pane .p-button.p-button-sm.p-button-icon-only {
  width: var(--p-button-sm-icon-only-width, 2rem) !important;
}

/* ═══ InputText ── Aura 原生（撤销 app 的 34px/13px/边框色钉死）═══ */
.sp-pv-pane .p-inputtext {
  height: auto !important;
  padding: var(--p-inputtext-padding-y, 8px) var(--p-inputtext-padding-x, 12px) !important;
  font-size: 1rem !important;
  font-weight: normal !important;
  line-height: normal !important;
  color: var(--p-inputtext-color, #334155) !important;
  background: var(--p-inputtext-background, #ffffff) !important;
  border: 1px solid var(--p-inputtext-border-color, #cbd5e1) !important;
  border-radius: var(--p-inputtext-border-radius, 6px) !important;
  box-shadow: var(--p-inputtext-shadow, 0 1px 2px 0 rgba(18, 18, 23, 0.05)) !important;
  appearance: none;
}
.sp-pv-pane .p-inputtext::placeholder {
  color: var(--p-inputtext-placeholder-color, #64748b) !important;
  opacity: 1;
}
.sp-pv-pane .p-inputtext:enabled:hover {
  border-color: var(--p-inputtext-hover-border-color, #94a3b8) !important;
}
/* Aura focus = 仅边框变主色（focus ring 宽度为 0） */
.sp-pv-pane .p-inputtext:enabled:focus {
  border-color: var(--p-inputtext-focus-border-color, #0f6cbd) !important;
  box-shadow: var(--p-inputtext-focus-ring-shadow, none) !important;
  outline: none !important;
}

/* ═══ Select 触发器（Aura 原生；浮层本身无全局覆盖 → 已原生）═══ */
.sp-pv-pane .p-select {
  height: auto !important;
  padding: var(--p-select-padding-y, 8px) var(--p-select-padding-x, 12px) !important;
  font-size: 1rem !important;
  font-weight: normal !important;
  line-height: normal !important;
  color: var(--p-select-color, #334155) !important;
  background: var(--p-select-background, #ffffff) !important;
  border: 1px solid var(--p-select-border-color, #cbd5e1) !important;
  border-radius: var(--p-select-border-radius, 6px) !important;
  box-shadow: var(--p-select-shadow, 0 1px 2px 0 rgba(18, 18, 23, 0.05)) !important;
  outline-color: transparent;
}
.sp-pv-pane .p-select:not(.p-disabled):hover {
  border-color: var(--p-select-hover-border-color, #94a3b8) !important;
}
.sp-pv-pane .p-select:focus-within {
  border-color: var(--p-select-focus-border-color, #0f6cbd) !important;
  box-shadow: var(--p-select-focus-ring-shadow, none) !important;
  outline: none !important;
}
.sp-pv-pane .p-select .p-select-label {
  padding: 0 !important;
  font-size: 1rem !important;
  color: var(--p-select-color, #334155) !important;
}
.sp-pv-pane .p-select .p-select-label.p-placeholder,
.sp-pv-pane .p-select .p-select-placeholder {
  color: var(--p-select-placeholder-color, #64748b) !important;
}
.sp-pv-pane .p-select .p-select-dropdown {
  color: var(--p-select-dropdown-color, #64748b) !important;
  width: 1.25rem !important;
}

/* ═══ DataTable ── Aura 原生（撤销 app 的灰头/13px/每行硬线观感）═══ */
.sp-pv-pane .p-datatable {
  font-size: 16px;
  color: var(--p-datatable-row-color, #334155);
}
.sp-pv-pane .p-datatable .p-datatable-thead > tr > th {
  padding: var(--p-datatable-header-cell-padding, 12px 16px) !important;
  background: var(--p-datatable-header-cell-background, #ffffff) !important;
  color: var(--p-datatable-header-cell-color, #334155) !important;
  font-size: inherit !important;
  font-weight: normal !important;
  line-height: normal !important;
  letter-spacing: 0 !important;
  border-bottom: 1px solid var(--p-datatable-header-cell-border-color, #e2e8f0) !important;
  white-space: normal !important;
  text-align: start;
}
.sp-pv-pane .p-datatable .p-datatable-column-title { font-weight: 600 !important; }
.sp-pv-pane .p-datatable .p-datatable-tbody > tr {
  background: var(--p-datatable-row-background, #ffffff) !important;
  color: var(--p-datatable-row-color, #334155) !important;
}
.sp-pv-pane .p-datatable .p-datatable-tbody > tr > td {
  padding: var(--p-datatable-body-cell-padding, 12px 16px) !important;
  background: transparent;
  font-size: inherit !important;
  font-weight: normal !important;
  line-height: normal !important;
  color: inherit !important;
  border-bottom: 1px solid var(--p-datatable-body-cell-border-color, #e2e8f0) !important;
  vertical-align: middle;
  white-space: normal !important;
  text-align: start;
}
.sp-pv-pane .p-datatable .p-datatable-tbody > tr:last-child > td {
  border-bottom: 0 !important;
}
/* hover / selected（app 用 !important 钉死 → 这里同权重覆盖回 token 值） */
.sp-pv-pane .p-datatable .p-datatable-tbody > tr:hover > td,
.sp-pv-pane .p-datatable.p-datatable-hoverable .p-datatable-tbody > tr:not(.p-datatable-row-selected):hover {
  background: var(--p-datatable-row-hover-background, #f1f5f9) !important;
}
.sp-pv-pane .p-datatable .p-datatable-tbody > tr.p-datatable-row-selected > td {
  background: var(--p-datatable-row-selected-background, #eff6fc) !important;
}

/* 对齐辅助 */
.sp-pv-pane .p-datatable .p-datatable-thead > tr > th.pv-right,
.sp-pv-pane .p-datatable .p-datatable-tbody > tr > td.pv-right { text-align: right !important; }
.sp-pv-pane .p-datatable .p-datatable-thead > tr > th.pv-center,
.sp-pv-pane .p-datatable .p-datatable-tbody > tr > td.pv-center { text-align: center !important; }

/* Tag：Aura 原生（不加任何覆盖，交给 PrimeVue token） */
</style>
