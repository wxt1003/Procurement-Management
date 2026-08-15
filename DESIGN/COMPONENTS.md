# 组件库规范文档

> **设计系统**：Modern Warm ERP Design System  
> **基础 Token**：DESIGN/variables.css  
> **视觉参考**：DESIGN/purchase-demo.html  
> **适用框架**：Vue 3 + TypeScript

---

## 📋 目录

1. [按钮组件 (Button)](#按钮组件-button)
2. [输入框组件 (Input)](#输入框组件-input)
3. [选择器组件 (Select)](#选择器组件-select)
4. [表格组件 (Table)](#表格组件-table)
5. [卡片组件 (Card)](#卡片组件-card)
6. [模态框组件 (Modal)](#模态框组件-modal)
7. [徽章组件 (Badge)](#徽章组件-badge)
8. [标签页组件 (Tabs)](#标签页组件-tabs)
9. [表单组件 (Form)](#表单组件-form)
10. [KPI 卡片组件 (KPI Card)](#kpi-卡片组件-kpi-card)

---

## 按钮组件 (Button)

### 主要按钮 (Primary)

**用途**：主要操作（保存、确认、提交、新增）

**视觉规范**：
- 背景色：`--color-primary` (#ff4f00)
- 文字色：`--color-on-primary` (#ffffff)
- 高度：36px（标准）/ 32px（紧凑）
- 内边距：`--spacing-sm` `--spacing-lg`（8px 16px）
- 圆角：`--radius-md` (6px)
- 字体：`--text-body-md` (13px)、font-weight: 600
- 阴影：无（扁平设计）
- 过渡：background-color 200ms ease-in-out

**交互状态**：
```css
.btn-primary {
  background-color: var(--color-primary);
  color: var(--color-on-primary);
  border: none;
  border-radius: var(--radius-md);
  padding: var(--spacing-sm) var(--spacing-lg);
  font-size: var(--text-body-md);
  font-weight: 600;
  line-height: var(--leading-body-md);
  cursor: pointer;
  transition: background-color 200ms ease-in-out;
}

.btn-primary:hover {
  background-color: var(--color-primary-hover);  /* #e04500 */
}

.btn-primary:active {
  background-color: var(--color-primary-active);  /* #c73d00 */
}

.btn-primary:disabled {
  background-color: var(--color-ink-faint);  /* #b8b4a8 */
  cursor: not-allowed;
  opacity: 0.6;
}
```

**Vue 组件示例**：
```vue
<template>
  <button class="btn btn-primary" :disabled="disabled" @click="handleClick">
    <i v-if="icon" :class="`ti ti-${icon}`"></i>
    <span>{{ label }}</span>
  </button>
</template>

<script setup lang="ts">
defineProps<{
  label: string
  icon?: string
  disabled?: boolean
}>()

const emit = defineEmits<{
  click: []
}>()

const handleClick = () => {
  emit('click')
}
</script>

<style scoped>
.btn {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-xs);
  border-radius: var(--radius-md);
  padding: var(--spacing-sm) var(--spacing-lg);
  font-size: var(--text-body-md);
  font-weight: 600;
  line-height: var(--leading-body-md);
  cursor: pointer;
  transition: background-color 200ms ease-in-out;
  border: none;
}

.btn-primary {
  background-color: var(--color-primary);
  color: var(--color-on-primary);
}

.btn-primary:hover:not(:disabled) {
  background-color: var(--color-primary-hover);
}

.btn-primary:active:not(:disabled) {
  background-color: var(--color-primary-active);
}

.btn:disabled {
  background-color: var(--color-ink-faint);
  cursor: not-allowed;
  opacity: 0.6;
}
</style>
```

---

### 次要按钮 (Secondary)

**用途**：次要操作（取消、返回、关闭）

**视觉规范**：
- 背景色：`--color-canvas-soft` (#f4efe9)
- 文字色：`--color-ink-soft` (#302b27)
- 边框：1px solid `--color-mute` (#d8d3c5)
- 其他：同主要按钮

**CSS**：
```css
.btn-secondary {
  background-color: var(--color-canvas-soft);
  color: var(--color-ink-soft);
  border: 1px solid var(--color-mute);
}

.btn-secondary:hover {
  background-color: var(--color-canvas-inset);  /* #ede7df */
  border-color: var(--color-border-strong);  /* #c4bea0 */
}

.btn-secondary:active {
  background-color: var(--color-mute);
}
```

---

### 危险按钮 (Danger)

**用途**：危险操作（删除、作废、清空）

**视觉规范**：
- 背景色：`--status-danger-solid` (#dc2626)
- 文字色：#ffffff
- 其他：同主要按钮

**CSS**：
```css
.btn-danger {
  background-color: var(--status-danger-solid);
  color: #ffffff;
  border: none;
}

.btn-danger:hover {
  background-color: #b91c1c;  /* 更深的红 */
}

.btn-danger:active {
  background-color: #991b1b;
}
```

---

### 文字按钮 (Text)

**用途**：轻量级操作（查看详情、展开/收起）

**视觉规范**：
- 背景色：透明
- 文字色：`--color-primary`
- 无边框、无内边距

**CSS**：
```css
.btn-text {
  background-color: transparent;
  color: var(--color-primary);
  border: none;
  padding: 0;
  font-weight: 500;
}

.btn-text:hover {
  color: var(--color-primary-hover);
  text-decoration: underline;
}
```

---

### 图标按钮 (Icon Only)

**用途**：工具栏操作（编辑、删除、刷新）

**视觉规范**：
- 尺寸：32px × 32px（正方形）
- 背景色：透明 / `--color-canvas-soft`（悬停）
- 图标尺寸：20px
- 圆角：`--radius-sm` (4px)

**CSS**：
```css
.btn-icon {
  width: 32px;
  height: 32px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background-color: transparent;
  border: none;
  border-radius: var(--radius-sm);
  color: var(--color-body);
  cursor: pointer;
  transition: background-color 150ms ease-in-out;
}

.btn-icon:hover {
  background-color: var(--color-canvas-soft);
  color: var(--color-ink);
}

.btn-icon i {
  font-size: 20px;
}
```

---

## 输入框组件 (Input)

### 文本输入框 (Text Input)

**用途**：单行文本输入（姓名、备注、搜索）

**视觉规范**：
- 高度：36px（标准）/ 32px（紧凑）
- 内边距：`--spacing-sm` `--spacing-md`（8px 12px）
- 背景色：`--color-canvas-card` (#ffffff)
- 边框：1px solid `--color-mute` (#d8d3c5)
- 圆角：`--radius-md` (6px)
- 文字色：`--color-ink-soft` (#302b27)
- 占位符色：`--color-ink-faint` (#b8b4a8)
- 字体：`--text-body-md` (13px)

**交互状态**：
```css
.input-text {
  width: 100%;
  height: 36px;
  padding: var(--spacing-sm) var(--spacing-md);
  background-color: var(--color-canvas-card);
  border: 1px solid var(--color-mute);
  border-radius: var(--radius-md);
  color: var(--color-ink-soft);
  font-size: var(--text-body-md);
  font-family: var(--font-sans);
  line-height: var(--leading-body-md);
  transition: border-color 200ms ease-in-out, box-shadow 200ms ease-in-out;
}

.input-text::placeholder {
  color: var(--color-ink-faint);
}

.input-text:hover {
  border-color: var(--color-border-strong);  /* #c4bea0 */
}

.input-text:focus {
  outline: none;
  border-color: var(--color-primary);
  box-shadow: var(--shadow-focus);  /* 0 0 0 2px rgba(255, 79, 0, 0.22) */
}

.input-text:disabled {
  background-color: var(--color-canvas-soft);
  color: var(--color-ink-faint);
  cursor: not-allowed;
}

/* 错误状态 */
.input-text.is-invalid {
  border-color: var(--status-danger-border);  /* #f8c8c5 */
  background-color: var(--status-danger-bg);  /* #fdf1f0 */
}

.input-text.is-invalid:focus {
  border-color: var(--status-danger-solid);
  box-shadow: 0 0 0 2px rgba(220, 38, 38, 0.15);
}
```

**Vue 组件示例**：
```vue
<template>
  <div class="input-wrapper">
    <label v-if="label" class="input-label">{{ label }}</label>
    <input
      :type="type"
      :value="modelValue"
      :placeholder="placeholder"
      :disabled="disabled"
      :class="['input-text', { 'is-invalid': error }]"
      @input="handleInput"
      @blur="handleBlur"
    />
    <span v-if="error" class="input-error">{{ error }}</span>
  </div>
</template>

<script setup lang="ts">
defineProps<{
  modelValue: string | number
  type?: 'text' | 'number' | 'email' | 'password'
  label?: string
  placeholder?: string
  disabled?: boolean
  error?: string
}>()

const emit = defineEmits<{
  'update:modelValue': [value: string | number]
  blur: []
}>()

const handleInput = (e: Event) => {
  const target = e.target as HTMLInputElement
  emit('update:modelValue', target.value)
}

const handleBlur = () => {
  emit('blur')
}
</script>

<style scoped>
.input-wrapper {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
}

.input-label {
  font-size: var(--text-body-sm);
  font-weight: 600;
  color: var(--color-ink-soft);
}

.input-text {
  width: 100%;
  height: 36px;
  padding: var(--spacing-sm) var(--spacing-md);
  background-color: var(--color-canvas-card);
  border: 1px solid var(--color-mute);
  border-radius: var(--radius-md);
  color: var(--color-ink-soft);
  font-size: var(--text-body-md);
  font-family: var(--font-sans);
  transition: border-color 200ms ease-in-out, box-shadow 200ms ease-in-out;
}

.input-text::placeholder {
  color: var(--color-ink-faint);
}

.input-text:hover:not(:disabled) {
  border-color: var(--color-border-strong);
}

.input-text:focus {
  outline: none;
  border-color: var(--color-primary);
  box-shadow: var(--shadow-focus);
}

.input-text:disabled {
  background-color: var(--color-canvas-soft);
  color: var(--color-ink-faint);
  cursor: not-allowed;
}

.input-text.is-invalid {
  border-color: var(--status-danger-border);
  background-color: var(--status-danger-bg);
}

.input-text.is-invalid:focus {
  border-color: var(--status-danger-solid);
  box-shadow: 0 0 0 2px rgba(220, 38, 38, 0.15);
}

.input-error {
  font-size: var(--text-caption);
  color: var(--status-danger-text);
  margin-top: -2px;
}
</style>
```

---

### 数字输入框 (Number Input)

**特殊要求**：
- 使用等宽字体：`--font-mono`
- 右对齐：text-align: right
- 支持千分位格式化（显示用）

**CSS 扩展**：
```css
.input-number {
  font-family: var(--font-mono);
  text-align: right;
  font-feature-settings: 'tnum' 1;  /* 等宽数字 */
  font-variant-numeric: tabular-nums;
}
```

---

### 搜索输入框 (Search Input)

**特点**：左侧搜索图标、右侧清除按钮

**HTML 结构**：
```html
<div class="input-search-wrapper">
  <i class="ti ti-search input-search-icon"></i>
  <input type="text" class="input-text input-search" placeholder="搜索...">
  <button class="input-search-clear">
    <i class="ti ti-x"></i>
  </button>
</div>
```

**CSS**：
```css
.input-search-wrapper {
  position: relative;
  display: flex;
  align-items: center;
}

.input-search {
  padding-left: 36px;  /* 为图标留空间 */
  padding-right: 36px;  /* 为清除按钮留空间 */
}

.input-search-icon {
  position: absolute;
  left: 12px;
  color: var(--color-body-mid);
  font-size: 18px;
  pointer-events: none;
}

.input-search-clear {
  position: absolute;
  right: 8px;
  width: 20px;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: none;
  border-radius: 50%;
  color: var(--color-body-mid);
  cursor: pointer;
  opacity: 0;
  transition: opacity 150ms ease-in-out;
}

.input-search-wrapper:hover .input-search-clear,
.input-search:focus ~ .input-search-clear {
  opacity: 1;
}

.input-search-clear:hover {
  background-color: var(--color-canvas-soft);
  color: var(--color-ink);
}
```

---

## 选择器组件 (Select)

### 下拉选择器 (Dropdown Select)

**用途**：单选、多选

**视觉规范**：
- 基础样式同输入框
- 右侧下拉箭头图标：`ti-chevron-down`
- 下拉面板：
  - 背景：`--color-canvas-card`
  - 边框：1px solid `--color-mute`
  - 阴影：`--shadow-popover`
  - 圆角：`--radius-md`
  - 最大高度：240px（滚动）

**CSS**：
```css
.select-trigger {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  height: 36px;
  padding: var(--spacing-sm) var(--spacing-md);
  background-color: var(--color-canvas-card);
  border: 1px solid var(--color-mute);
  border-radius: var(--radius-md);
  color: var(--color-ink-soft);
  font-size: var(--text-body-md);
  cursor: pointer;
  transition: border-color 200ms ease-in-out;
}

.select-trigger:hover {
  border-color: var(--color-border-strong);
}

.select-trigger.is-open {
  border-color: var(--color-primary);
  box-shadow: var(--shadow-focus);
}

.select-arrow {
  color: var(--color-body-mid);
  font-size: 16px;
  transition: transform 200ms ease-in-out;
}

.select-trigger.is-open .select-arrow {
  transform: rotate(180deg);
}

.select-dropdown {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  z-index: 1000;
  background-color: var(--color-canvas-card);
  border: 1px solid var(--color-mute);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-popover);
  max-height: 240px;
  overflow-y: auto;
}

.select-option {
  padding: var(--spacing-sm) var(--spacing-md);
  font-size: var(--text-body-md);
  color: var(--color-ink-soft);
  cursor: pointer;
  transition: background-color 150ms ease-in-out;
}

.select-option:hover {
  background-color: var(--color-canvas-soft);
}

.select-option.is-selected {
  background-color: var(--color-primary-soft);
  color: var(--color-primary);
  font-weight: 600;
}
```

---

## 表格组件 (Table)

### 数据表格 (Data Table)

**用途**：列表展示（采购记录、商品列表）

**视觉规范**：
- 表格背景：`--color-canvas-card` (#ffffff)
- 表头背景：`--color-canvas-soft` (#f4efe9)
- 边框：1px solid `--color-border-subtle` (#eae5d9)
- 圆角：`--radius-lg` (8px)
- 单元格内边距：`--spacing-sm` `--spacing-md`（8px 12px）
- 斑马纹：偶数行 `--color-canvas` (#f8f6f0)
- 悬停：`--color-canvas-soft` (#f4efe9)

**CSS**：
```css
.table-wrapper {
  background-color: var(--color-canvas-card);
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-lg);
  overflow: hidden;
}

.data-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--text-body-md);
}

.data-table thead {
  background-color: var(--color-canvas-soft);
}

.data-table th {
  padding: var(--spacing-sm) var(--spacing-md);
  text-align: left;
  font-size: var(--text-body-sm);
  font-weight: 700;
  color: var(--color-ink-soft);
  letter-spacing: var(--tracking-body-sm);
  text-transform: uppercase;
  border-bottom: 1px solid var(--color-border-subtle);
}

.data-table td {
  padding: var(--spacing-sm) var(--spacing-md);
  color: var(--color-body);
  border-bottom: 1px solid var(--color-border-subtle);
}

.data-table tbody tr:nth-child(even) {
  background-color: var(--color-canvas);
}

.data-table tbody tr:hover {
  background-color: var(--color-canvas-soft);
}

.data-table tbody tr:last-child td {
  border-bottom: none;
}

/* 数字列右对齐 */
.data-table td.col-number {
  text-align: right;
  font-family: var(--font-mono);
  font-feature-settings: 'tnum' 1;
  font-variant-numeric: tabular-nums;
}

/* 操作列居中 */
.data-table td.col-actions {
  text-align: center;
}
```

**Vue 组件示例**：
```vue
<template>
  <div class="table-wrapper">
    <table class="data-table">
      <thead>
        <tr>
          <th v-for="column in columns" :key="column.key">
            {{ column.label }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in data" :key="row.id">
          <td
            v-for="column in columns"
            :key="column.key"
            :class="{
              'col-number': column.type === 'number',
              'col-actions': column.type === 'actions'
            }"
          >
            <slot :name="`cell-${column.key}`" :row="row">
              {{ row[column.key] }}
            </slot>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<script setup lang="ts">
defineProps<{
  columns: Array<{
    key: string
    label: string
    type?: 'text' | 'number' | 'actions'
  }>
  data: Array<Record<string, any>>
}>()
</script>
```

---

## 卡片组件 (Card)

### 基础卡片 (Base Card)

**用途**：内容容器、表单分组

**视觉规范**：
- 背景：`--color-canvas-card` (#ffffff)
- 边框：1px solid `--color-border-subtle` (#eae5d9)
- 圆角：`--radius-lg` (8px)
- 内边距：`--spacing-lg` (16px) / `--spacing-xl` (24px)
- 阴影：`--shadow-card`（可选）

**CSS**：
```css
.card {
  background-color: var(--color-canvas-card);
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-lg);
  padding: var(--spacing-xl);
  box-shadow: var(--shadow-card);
}

.card-header {
  margin-bottom: var(--spacing-lg);
  padding-bottom: var(--spacing-md);
  border-bottom: 1px solid var(--color-border-subtle);
}

.card-title {
  font-size: var(--text-heading-md);
  font-weight: 700;
  color: var(--color-ink);
  line-height: var(--leading-heading-md);
}

.card-body {
  color: var(--color-body);
}

.card-footer {
  margin-top: var(--spacing-lg);
  padding-top: var(--spacing-md);
  border-top: 1px solid var(--color-border-subtle);
  display: flex;
  justify-content: flex-end;
  gap: var(--spacing-sm);
}
```

---

## 模态框组件 (Modal)

### 对话框 (Dialog)

**用途**：确认操作、表单弹窗

**视觉规范**：
- 遮罩：rgba(32, 21, 21, 0.4)
- 对话框背景：`--color-canvas-card`
- 最大宽度：540px（小）/ 720px（中）/ 960px（大）
- 圆角：`--radius-xl` (12px)
- 阴影：`--shadow-popover`
- 内边距：`--spacing-xl` (24px)

**CSS**：
```css
.modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 9998;
  background-color: rgba(32, 21, 21, 0.4);
  display: flex;
  align-items: center;
  justify-content: center;
  animation: fadeIn 200ms ease-in-out;
}

.modal-dialog {
  position: relative;
  z-index: 9999;
  background-color: var(--color-canvas-card);
  border-radius: var(--radius-xl);
  box-shadow: var(--shadow-popover);
  max-width: 720px;
  width: 90%;
  max-height: 90vh;
  overflow: auto;
  animation: slideUp 250ms ease-out;
}

.modal-header {
  padding: var(--spacing-xl);
  border-bottom: 1px solid var(--color-border-subtle);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.modal-title {
  font-size: var(--text-heading-lg);
  font-weight: 700;
  color: var(--color-ink);
}

.modal-close {
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  border: none;
  border-radius: var(--radius-sm);
  color: var(--color-body-mid);
  cursor: pointer;
}

.modal-close:hover {
  background-color: var(--color-canvas-soft);
  color: var(--color-ink);
}

.modal-body {
  padding: var(--spacing-xl);
}

.modal-footer {
  padding: var(--spacing-xl);
  border-top: 1px solid var(--color-border-subtle);
  display: flex;
  justify-content: flex-end;
  gap: var(--spacing-sm);
}

@keyframes fadeIn {
  from { opacity: 0; }
  to { opacity: 1; }
}

@keyframes slideUp {
  from {
    opacity: 0;
    transform: translateY(20px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
```

---

## 徽章组件 (Badge)

### 状态徽章 (Status Badge)

**用途**：状态标识（已付款、未入库、待审核）

**视觉规范**：
- 内边距：`--spacing-xxs` `--spacing-sm`（2px 8px）
- 圆角：`--radius-pill` (9999px)
- 字体：`--text-caption` (11px)、font-weight: 600
- 使用语义色系统

**CSS**：
```css
.badge {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-xxs);
  padding: var(--spacing-xxs) var(--spacing-sm);
  border-radius: var(--radius-pill);
  font-size: var(--text-caption);
  font-weight: 600;
  line-height: var(--leading-caption);
  letter-spacing: var(--tracking-caption);
}

.badge-success {
  background-color: var(--status-success-bg);
  border: 1px solid var(--status-success-border);
  color: var(--status-success-text);
}

.badge-warning {
  background-color: var(--status-warning-bg);
  border: 1px solid var(--status-warning-border);
  color: var(--status-warning-text);
}

.badge-danger {
  background-color: var(--status-danger-bg);
  border: 1px solid var(--status-danger-border);
  color: var(--status-danger-text);
}

.badge-info {
  background-color: var(--status-info-bg);
  border: 1px solid var(--status-info-border);
  color: var(--status-info-text);
}
```

**使用示例**：
```html
<span class="badge badge-success">✓ 已付款</span>
<span class="badge badge-warning">⚠ 部分入库</span>
<span class="badge badge-danger">✗ 未付款</span>
<span class="badge badge-info">ℹ 待审核</span>
```

---

## 标签页组件 (Tabs)

### 线性标签页 (Line Tabs)

**用途**：内容分组切换

**视觉规范**：
- 标签高度：40px
- 标签间距：`--spacing-xl` (24px)
- 激活指示器：2px 高、`--color-primary`
- 字体：`--text-body-md` (13px)、激活时 font-weight: 600

**CSS**：
```css
.tabs-wrapper {
  border-bottom: 1px solid var(--color-border-subtle);
}

.tabs-list {
  display: flex;
  gap: var(--spacing-xl);
  list-style: none;
  padding: 0;
  margin: 0;
}

.tab-item {
  position: relative;
  padding: var(--spacing-md) 0;
  font-size: var(--text-body-md);
  color: var(--color-body-mid);
  cursor: pointer;
  transition: color 200ms ease-in-out;
}

.tab-item:hover {
  color: var(--color-ink-soft);
}

.tab-item.is-active {
  color: var(--color-primary);
  font-weight: 600;
}

.tab-item.is-active::after {
  content: '';
  position: absolute;
  bottom: -1px;
  left: 0;
  right: 0;
  height: 2px;
  background-color: var(--color-primary);
}
```

---

## 表单组件 (Form)

### 表单布局 (Form Layout)

**视觉规范**：
- 标签宽度：120px（左对齐模式）
- 标签与输入间距：`--spacing-md` (12px)
- 表单项间距：`--spacing-lg` (16px)
- 必填标识：红色星号（*）

**CSS**：
```css
.form-group {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
  margin-bottom: var(--spacing-lg);
}

.form-label {
  font-size: var(--text-body-sm);
  font-weight: 600;
  color: var(--color-ink-soft);
}

.form-label.is-required::after {
  content: ' *';
  color: var(--status-danger-text);
}

.form-control {
  /* 输入框样式（已在 Input 部分定义）*/
}

.form-error {
  font-size: var(--text-caption);
  color: var(--status-danger-text);
}

.form-help {
  font-size: var(--text-caption);
  color: var(--color-body-mid);
}

/* 横向布局 */
.form-group.is-horizontal {
  flex-direction: row;
  align-items: center;
}

.form-group.is-horizontal .form-label {
  width: 120px;
  flex-shrink: 0;
}
```

---

## KPI 卡片组件 (KPI Card)

### 指标卡片 (Metric Card)

**用途**：关键指标展示（今日采购额、未付款金额）

**视觉规范**：
- 最小宽度：180px
- 内边距：`--spacing-lg` (16px)
- 背景：`--color-canvas-card`
- 边框：1px solid `--color-border-subtle`
- 左侧色条：3px、对应状态色
- 数值字体：`--font-mono`、20-26px、font-weight: 700-800
- 标签字体：`--text-caption`、`--color-body-mid`

**CSS**：
```css
.kpi-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
  min-width: 180px;
  padding: var(--spacing-lg);
  background-color: var(--color-canvas-card);
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-md);
  overflow: hidden;
}

.kpi-card::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 3px;
  background-color: var(--color-primary);
}

.kpi-card.status-success::before {
  background-color: var(--status-success-solid);
}

.kpi-card.status-warning::before {
  background-color: var(--status-warning-solid);
}

.kpi-card.status-danger::before {
  background-color: var(--status-danger-solid);
}

.kpi-label {
  font-size: var(--text-caption);
  font-weight: 600;
  color: var(--color-body-mid);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.kpi-value {
  font-family: var(--font-mono);
  font-size: 24px;
  font-weight: 800;
  color: var(--color-ink);
  line-height: 1.2;
  font-feature-settings: 'tnum' 1;
  font-variant-numeric: tabular-nums;
}

.kpi-trend {
  font-size: var(--text-caption);
  color: var(--color-body-mid);
}

.kpi-trend.is-up {
  color: var(--status-success-text);
}

.kpi-trend.is-down {
  color: var(--status-danger-text);
}
```

**HTML 示例**：
```html
<div class="kpi-card status-success">
  <div class="kpi-label">今日采购额</div>
  <div class="kpi-value">¥ 45,280.00</div>
  <div class="kpi-trend is-up">↑ 12% vs 昨日</div>
</div>
```

---

## 📐 布局规范

### 间距系统使用指南

| Token | 尺寸 | 典型用途 |
|-------|------|---------|
| `--spacing-xxs` | 2px | Badge 内边距 |
| `--spacing-xs` | 4px | 图标与文字间距 |
| `--spacing-sm` | 8px | 按钮/输入框内边距（垂直）|
| `--spacing-md` | 12px | 按钮/输入框内边距（水平）、表单项内部间距 |
| `--spacing-lg` | 16px | 卡片内边距、表单项间距 |
| `--spacing-xl` | 24px | 卡片内边距（宽松）、Section 间距 |
| `--spacing-xxl` | 32px | 页面 Section 大间距 |
| `--spacing-huge` | 48px | 页面顶部/底部留白 |

### 圆角系统使用指南

| Token | 尺寸 | 典型用途 |
|-------|------|---------|
| `--radius-xs` | 3px | 小元素（Checkbox、Tag）|
| `--radius-sm` | 4px | 图标按钮 |
| `--radius-md` | 6px | 按钮、输入框 |
| `--radius-lg` | 8px | 卡片、表格容器 |
| `--radius-xl` | 12px | 模态框、大面板 |
| `--radius-pill` | 9999px | Badge、Pill 按钮 |

---

## ✅ 组件开发检查清单

每个新组件需确认：

- [ ] 使用设计 token（无硬编码值）
- [ ] 完整的交互状态（hover/active/focus/disabled）
- [ ] 可访问性（keyboard navigation、ARIA 属性）
- [ ] 响应式适配（移动端/平板/桌面）
- [ ] TypeScript 类型定义完整
- [ ] Props 验证和默认值
- [ ] 事件 emits 清晰定义
- [ ] Slots 支持自定义内容
- [ ] 视觉与 purchase-demo.html 一致

---

## 📚 参考资源

1. **DESIGN/purchase-demo.html** - 完整的组件实现参考
2. **DESIGN/variables.css** - Token 定义
3. **DESIGN/MIGRATION.md** - 迁移指南
4. **Tabler Icons** - 图标库（https://tabler.io/icons）

---

**下一步**：创建 RESPONSIVE.md 响应式规范文档
