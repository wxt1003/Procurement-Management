<script setup lang="ts">
// ─── Fluent 2（Microsoft Web 设计 token）纯 CSS 仿真预览 ───────────────────
// 无 Vue 组件库 —— 用 Fluent 2 公开 token 值(浅色)直接塑造控件观感，
// 图标复用项目内 Fluent System Icons(FluentIcon)。
// 注意：本面板为“token 层仿真”，非官方组件；交互细节(focus ring/hover)按规范近似。
import { SAMPLE_ROWS, STATUS_META, money } from './sample-data'

const rows = SAMPLE_ROWS

const STATUS_PILL_CLASS: Record<string, string> = {
  received: 's-received',
  shipping: 's-shipping',
  pending: 's-pending',
  draft: 's-draft',
  void: 's-void',
}
</script>

<template>
  <div class="f2-root">
    <!-- 页面头部 -->
    <div class="f2-toolbar">
      <div class="f2-title-block">
        <div class="f2-title">采购订单</div>
        <div class="f2-subtitle">共 6 笔 · 最近 7 天</div>
      </div>
      <div class="f2-actions">
        <button type="button" class="f2-btn f2-btn-outline" @click.prevent>
          <FluentIcon name="arrow-upload" :size="15" />
          <span>导入</span>
        </button>
        <button type="button" class="f2-btn f2-btn-primary" @click.prevent>
          <FluentIcon name="add" :size="15" filled />
          <span>新建采购单</span>
        </button>
      </div>
    </div>

    <!-- 筛选行 -->
    <div class="f2-filterbar">
      <div class="f2-search">
        <FluentIcon name="search" :size="15" class="f2-search-icon" />
        <input class="f2-input" type="text" placeholder="搜索单号 / 供应商" />
      </div>
      <button type="button" class="f2-select" @click.prevent>
        <span class="f2-select-text is-placeholder">全部状态</span>
        <FluentIcon name="chevron-down" :size="14" class="f2-select-chev" />
      </button>
      <input class="f2-input f2-date" type="date" aria-label="采购日期" />
      <span class="f2-spacer" />
      <span class="f2-hint">Fluent 2 Web token 仿真(light)</span>
    </div>

    <!-- 表格卡片 -->
    <div class="f2-card">
      <table class="f2-table">
        <thead>
          <tr>
            <th class="t-left">采购单号</th>
            <th class="t-left">供应商</th>
            <th class="t-left">日期</th>
            <th class="t-right">金额</th>
            <th class="t-center">状态</th>
            <th class="t-center">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.no">
            <td class="f2-no t-left">{{ row.no }}</td>
            <td class="t-left">{{ row.supplier }}</td>
            <td class="f2-muted t-left">{{ row.date }}</td>
            <td class="f2-num t-right">{{ money(row.amount) }}</td>
            <td class="t-center">
              <span class="f2-pill" :class="STATUS_PILL_CLASS[row.status]">
                {{ STATUS_META[row.status].label }}
              </span>
            </td>
            <td class="t-center">
              <div class="f2-row-actions">
                <button type="button" class="f2-iconbtn" aria-label="查看" @click.prevent>
                  <FluentIcon name="eye" :size="15" />
                </button>
                <button type="button" class="f2-iconbtn" aria-label="编辑" @click.prevent>
                  <FluentIcon name="edit" :size="15" />
                </button>
                <button type="button" class="f2-iconbtn f2-danger" aria-label="删除" @click.prevent>
                  <FluentIcon name="delete" :size="15" />
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <p class="f2-notes">
      · 控件 4px 圆角、32px 高、描边分层、状态胶囊为 Fluent 2 典型语法；<br />
      · 仿真取自 @fluentui 公开 token 的浅色取值，用于观感对比，非像素级还原。
    </p>
  </div>
</template>

<style scoped>
/* ═══ Fluent 2 · light 主题 token 近似值 ════════════════════════════════ */
.f2-root {
  /* 中性 */
  --f2-canvas: #f5f5f5;
  --f2-surface: #ffffff;
  --f2-surface-hover: #f3f2f1;
  --f2-surface-active: #edebe9;
  --f2-text-1: #1b1a19;
  --f2-text-2: #484644;
  --f2-text-3: #605e5c;
  --f2-text-disabled: #a19f9d;
  --f2-stroke-1: #d1d1d1;
  --f2-stroke-2: #e0e0e0;
  --f2-stroke-3: #f0f0f0;
  --f2-hairline: #ededed;
  /* 品牌 */
  --f2-brand: #0f6cbd;
  --f2-brand-hover: #115ea3;
  --f2-brand-pressed: #0c3b5e;
  --f2-brand-ring: rgba(15, 108, 189, 0.35);
  /* 语义 */
  --f2-success-bg: #dff6dd;  --f2-success-fg: #0f7b0f;
  --f2-info-bg: #deecf9;     --f2-info-fg: #004578;
  --f2-warn-bg: #fff4ce;     --f2-warn-fg: #8a5d00;
  --f2-neutral-bg: #f0f0f0;  --f2-neutral-fg: #484644;
  --f2-danger-bg: #fde7e9;   --f2-danger-fg: #a4262c;
  --f2-danger-soft: #fef2f2; --f2-danger-fg2: #c42b1c;

  background: var(--f2-canvas);
  color: var(--f2-text-1);
  font-size: 14px;
  line-height: 20px;
  padding: 18px;
  min-height: 100%;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

/* ── 页面头 ── */
.f2-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.f2-title { font-size: 20px; font-weight: 600; color: var(--f2-text-1); }
.f2-subtitle { font-size: 12.5px; color: var(--f2-text-3); margin-top: 2px; }
.f2-actions { display: flex; gap: 8px; align-items: center; }
.f2-hint { font-size: 11.5px; color: var(--f2-text-disabled); white-space: nowrap; }

/* ── 按钮（Fluent：32 高、4px 圆角、600 字重）── */
.f2-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  height: 32px; padding: 0 18px;
  font-size: 14px; font-weight: 600; line-height: 20px;
  border-radius: 4px;
  cursor: pointer; white-space: nowrap;
  transition: background-color 100ms ease, border-color 100ms ease, box-shadow 100ms ease;
  font-family: inherit;
}
.f2-btn-primary {
  background: var(--f2-brand); border: 1px solid var(--f2-brand); color: #fff;
}
.f2-btn-primary:hover { background: var(--f2-brand-hover); border-color: var(--f2-brand-hover); }
.f2-btn-primary:active { background: var(--f2-brand-pressed); border-color: var(--f2-brand-pressed); }
.f2-btn-outline {
  background: var(--f2-surface); border: 1px solid var(--f2-stroke-1); color: var(--f2-text-1);
}
.f2-btn-outline:hover { background: var(--f2-surface-hover); }
.f2-btn-outline:active { background: var(--f2-surface-active); }
.f2-btn:focus-visible,
.f2-iconbtn:focus-visible,
.f2-select:focus-visible,
.f2-input:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px var(--f2-brand-ring);
}

/* ── 筛选行 ── */
.f2-filterbar { display: flex; align-items: center; gap: 10px; }
.f2-search { position: relative; flex: 0 1 300px; }
.f2-search-icon { position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: var(--f2-text-3); pointer-events: none; }
.f2-search .f2-input { width: 100%; padding-left: 32px; }
.f2-input {
  height: 32px; padding: 0 10px;
  font-size: 14px; font-weight: 400; color: var(--f2-text-1);
  background: var(--f2-surface);
  border: 1px solid var(--f2-stroke-1);
  border-radius: 4px;
  font-family: inherit;
}
.f2-input::placeholder { color: var(--f2-text-disabled); }
.f2-input:hover { border-color: var(--f2-text-3); }
.f2-input:focus {
  border-color: var(--f2-brand);
  box-shadow: 0 0 0 2px var(--f2-brand-ring);
  outline: none;
}
.f2-date { width: 150px; }
.f2-spacer { flex: 1; }

/* ── Select 触发器（仿真）── */
.f2-select {
  display: inline-flex; align-items: center; justify-content: space-between; gap: 16px;
  height: 32px; min-width: 150px; padding: 0 10px;
  font-size: 14px; font-family: inherit;
  background: var(--f2-surface);
  border: 1px solid var(--f2-stroke-1);
  border-radius: 4px; color: var(--f2-text-1);
  cursor: pointer;
}
.f2-select:hover { border-color: var(--f2-text-3); }
.f2-select:focus { border-color: var(--f2-brand); box-shadow: 0 0 0 2px var(--f2-brand-ring); outline: none; }
.f2-select-text.is-placeholder { color: var(--f2-text-disabled); }
.f2-select-chev { color: var(--f2-text-3); }

/* ── 表格卡片 ── */
.f2-card {
  background: var(--f2-surface);
  border: 1px solid var(--f2-stroke-2);
  border-radius: 8px;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
  overflow: hidden;
}
.f2-table { width: 100%; min-width: 760px; border-collapse: collapse; }
.f2-table th {
  background: var(--f2-surface);
  color: var(--f2-text-3);
  font-size: 12px; font-weight: 600; line-height: 18px;
  letter-spacing: 0.2px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--f2-stroke-2);
  white-space: nowrap;
}
.f2-table td {
  padding: 11px 16px;
  font-size: 13.5px; color: var(--f2-text-1);
  border-bottom: 1px solid var(--f2-hairline);
  vertical-align: middle; white-space: nowrap;
}
.f2-table tbody tr:last-child td { border-bottom: 0; }
.f2-table tbody tr { transition: background-color 100ms ease; }
.f2-table tbody tr:hover { background: var(--f2-surface-hover); }
.t-left { text-align: left; }
.t-right { text-align: right; }
.t-center { text-align: center; }
.f2-no { font-weight: 600; color: var(--f2-text-1); }
.f2-muted { color: var(--f2-text-3); }
.f2-num { font-variant-numeric: tabular-nums; white-space: nowrap; }
.f2-notes { font-size: 11.5px; color: var(--f2-text-disabled); line-height: 18px; margin-top: auto; }

/* ── 行内图标按钮（ghost）── */
.f2-row-actions { display: inline-flex; gap: 2px; }
.f2-iconbtn {
  display: inline-flex; align-items: center; justify-content: center;
  width: 28px; height: 28px; border-radius: 4px;
  border: 0; background: transparent; color: var(--f2-text-3);
  cursor: pointer;
  transition: background-color 100ms ease, color 100ms ease;
}
.f2-iconbtn:hover { background: var(--f2-surface-hover); color: var(--f2-text-1); }
.f2-iconbtn.f2-danger:hover { background: var(--f2-danger-soft); color: var(--f2-danger-fg2); }

/* ── 状态胶囊（Fluent 语义色，无边框）── */
.f2-pill {
  display: inline-flex; align-items: center; gap: 6px;
  height: 22px; padding: 0 8px;
  border-radius: 9999px;
  font-size: 12px; font-weight: 600; line-height: 22px;
  white-space: nowrap;
}
.f2-pill::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: currentColor; opacity: 0.85; }
.s-received { background: var(--f2-success-bg); color: var(--f2-success-fg); }
.s-shipping { background: var(--f2-info-bg); color: var(--f2-info-fg); }
.s-pending  { background: var(--f2-warn-bg); color: var(--f2-warn-fg); }
.s-draft    { background: var(--f2-neutral-bg); color: var(--f2-neutral-fg); }
.s-void     { background: var(--f2-danger-bg); color: var(--f2-danger-fg); }
</style>
