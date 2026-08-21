# Microsoft Fluent 2 设计规范完整指南 (Fluent 2 Design Specification)

> **版本**：Fluent 2.0  
> **适用平台**：Web / Windows / Desktop Applications (Electron + Vue 3)  
> **文档位置**：`DESIGN/FLUENT2_SPECIFICATION.md`

---

## 目录
1. [设计理念与核心原则 (Core Principles)](#1-设计理念与核心原则)
2. [设计变量体系 (Design Tokens)](#2-设计变量体系)
   - [2.1 颜色系统 (Color System)](#21-颜色系统)
   - [2.2 字阶与排版体系 (Typography)](#22-字阶与排版体系)
   - [2.3 投影与层级 (Elevation & Shadows)](#24-圆角阶梯-corner-radius)
   - [2.4 圆角阶梯 (Corner Radius)](#24-圆角阶梯)
   - [2.5 间距与尺寸 (Spacing & Sizing)](#25-间距与尺寸)
   - [2.6 描边与边框 (Stroke Ramp)](#26-描边与边框)
3. [交互状态与微交互 (Interaction & States)](#3-交互状态与微交互)
   - [3.1 标准状态机](#31-标准状态机)
   - [3.2 焦点环规范 (Focus-Visible Dual Ring)](#32-焦点环规范)
   - [3.3 减弱动态偏好 (Reduced Motion)](#33-减弱动态偏好)
4. [核心组件设计规范 (Component Specifications)](#4-核心组件设计规范)
   - [4.1 按钮 (Button)](#41-按钮-button)
   - [4.2 文本输入框 (Input / Text Field)](#42-文本输入框-input--text-field)
   - [4.3 下拉选择框 (Select / Dropdown)](#43-下拉选择框-select--dropdown)
   - [4.4 数值与金额输入框 (InputNumber)](#44-数值与金额输入框-inputnumber)
   - [4.5 弹窗与对话框 (Dialog / Modal)](#45-弹窗与对话框-dialog--modal)
   - [4.6 数据表格 (DataGrid / Table)](#46-数据表格-datagrid--table)
   - [4.7 状态胶囊与标签 (Status Pill / Badge / Tag)](#47-状态胶囊与标签-status-pill--badge--tag)
   - [4.8 卡片容器 (Card Container)](#48-卡片容器-card-container)
   - [4.9 分段控制器与标签页 (Segmented Control / Tabs)](#49-分段控制器与标签页-segmented-control--tabs)
5. [无障碍与键盘导航 (Accessibility & A11y)](#5-无障碍与键盘导航)
6. [Vue 3 + PrimeVue 实现最佳实践](#6-vue-3--primevue-实现最佳实践)
7. [标准 CSS 变量清单 (CSS Variables Cheatsheet)](#7-标准-css-变量清单)

---

## 1. 设计理念与核心原则

Microsoft Fluent 2 是微软新一代跨平台设计系统，旨在打造直观、自然、高效、可访问的现代化体验。

| 核心原则 | 释义与落地要求 |
| :--- | :--- |
| **Cohesive (凝聚统一)** | 跨端、跨页面体验高度一致，使用相同的 Token 变量名、排版比例与状态反馈。 |
| **Accessible (人人可用)** | 默认满足 WCAG 2.1 AA/AAA 对比度标准，提供双层焦点环、屏幕阅读器语义和减弱动画支持。 |
| **Intentional (克制意图)** | 颜色与投影用于传达信息层级而非单纯装饰；减少视觉噪音，强调数据与操作内容。 |
| **Adaptive (自适应多模态)** | 完美兼顾浅色 (Light) 与暗黑 (Dark) 主题，支持响应式断点与高密度 (Dense) 工作台模式。 |
| **Fluent (流畅自然)** | 微交互平滑（120ms~200ms），控件在聚焦、输入、悬停时保持尺寸与基准线稳定。 |

---

## 2. 设计变量体系

### 2.1 颜色系统

Fluent 2 将颜色分为 **Brand（品牌色）**、**Neutral（中性色阶）**、**Status（状态语义色）** 与 **Shared（共享分类色）**。

#### 品牌色系 (Brand Ramp)
- 默认 Windows / Microsoft Blue 蓝系（可根据品牌主题切换）：

| Token 名称 | 浅色模式 (Light) | 深色模式 (Dark) | 用途 |
| :--- | :--- | :--- | :--- |
| `--fui-brand` | `#0F6CBD` | `#115EA3` | 主按钮、高亮选中、主色边框 |
| `--fui-brand-hover` | `#115EA3` | `#0F6CBD` | 悬停高亮 |
| `--fui-brand-pressed` | `#0C3B5E` | `#0C3B5E` | 按压激活态 |
| `--fui-brand-subtle` | `#EBF3FC` | `#0E2942` | 次级浅底、选中行浅蓝底色 |
| `--fui-brand-subtle-hover`| `#CFE4FA` | `#12385C` | 浅底悬停态 |
| `--fui-brand-border` | `#B4D6FA` | `#1E4976` | 浅蓝边框 |
| `--fui-brand-foreground` | `#0F6CBD` | `#479EF5` | 纯色文本/图标 |
| `--fui-on-brand` | `#FFFFFF` | `#FFFFFF` | 纯色品牌背景上的文本色 |

#### 中性色阶体系 (Neutral Hierarchy)
- Fluent 2 采用阶梯式背景与分层文字对比：

| Token 名称 | 浅色模式 (Light) | 深色模式 (Dark) | 用途 |
| :--- | :--- | :--- | :--- |
| `--fui-neutral-bg-1` | `#FFFFFF` | `#242424` | 基础卡片、弹窗背景、主容器背景 |
| `--fui-neutral-bg-2` | `#FAFAFA` | `#1F1F1F` | 次级卡片、悬浮面板底色 |
| `--fui-neutral-bg-3` | `#F5F5F5` | `#141414` | 页面最外层底色、弹窗内容区底色 |
| `--fui-neutral-bg-4` | `#F0F0F0` | `#0C0C0C` | 表格表头底色、深底容器 |
| `--fui-neutral-bg-5` | `#EBEBEB` | `#2E2E2E` | 分割块底色 |
| `--fui-neutral-hover` | `rgba(0, 0, 0, 0.04)` | `rgba(255, 255, 255, 0.06)` | 中性按钮/列表行悬停 |
| `--fui-neutral-pressed` | `rgba(0, 0, 0, 0.07)` | `rgba(255, 255, 255, 0.09)` | 中性按钮/列表行按压 |
| `--fui-neutral-selected`| `#EBF3FC` | `#0E2942` | 表格行/菜单选中底色 |
| `--fui-text-1` | `#242424` | `#FFFFFF` | 主标题、正文文本、关键输入值 (高对比) |
| `--fui-text-2` | `#424242` | `#D6D6D6` | 表单 Label、副标题、次级内容 |
| `--fui-text-3` | `#616161` | `#ADADAD` | 辅助说明、Placeholder、元数据 |
| `--fui-text-disabled` | `#A6A6A6` | `#5C5C5C` | 禁用文本、无权限文本 |
| `--fui-stroke-1` | `#D1D1D1` | `#525252` | 默认输入框/按钮描边 (强边框) |
| `--fui-stroke-2` | `#E0E0E0` | `#3D3D3D` | 卡片外边框、弹窗边框、表格横线 |
| `--fui-stroke-subtle` | `#F0F0F0` | `#292929` | 内部微弱分割线 |
| `--fui-dialog-overlay` | `rgba(0, 0, 0, 0.32)` | `rgba(0, 0, 0, 0.54)` | 模态遮罩层背景 |

#### 状态语义色 (Semantic Status Colors)
| 状态 | Background (`--fui-status-*-bg`) | Foreground (`--fui-status-*-fg`) | Stroke (`--fui-status-*-stroke`) |
| :--- | :--- | :--- | :--- |
| **Success (成功/已付款/正常)** | `#DFF6DD` (深色: `#0B2912`) | `#0E700E` (深色: `#54B054`) | `#B1E5AF` (深色: `#1B5E28`) |
| **Warning (警告/待核销/部分付)** | `#FFF4CE` (深色: `#2B2004`) | `#835B00` (深色: `#FCE183`) | `#FFE17B` (深色: `#6B531D`) |
| **Danger (危险/欠款/驳回/已作废)** | `#FDF3F4` (深色: `#381316`) | `#BC1010` (深色: `#F8727E`) | `#F8B6BC` (深色: `#782229`) |
| **Info (提示/审核中/常规处理)** | `#EFF6FC` (深色: `#0A243D`) | `#0F6CBD` (深色: `#6EB3F7`) | `#B8D9F8` (深色: `#164877`) |

---

### 2.2 字阶与排版体系

Fluent 2 对 Web & Desktop 应用推荐使用系统的标准西文及中文优化字体栈：
```css
--fui-font-base: var(--font-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, sans-serif);
--fui-font-number: var(--font-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif);
```

#### 字阶比例阶梯 (Type Ramp)

| 字阶名称 | 字号 (Font Size) | 行高 (Line Height) | 字重 (Font Weight) | 应用场景 |
| :--- | :--- | :--- | :--- | :--- |
| **Caption 2** | `10px` | `14px` | Regular (400) | 极小标签、徽标角标、时间戳微注 |
| **Caption 1** | `12px` | `16px` | Regular / Semibold (600) | 表单 Label、表格表头、辅助说明、状态胶囊 |
| **Body 2 (Standard Compact)** | `13px` | `18px` | Regular (400) / Semibold (600) | 密集型桌面端输入框内容、Placeholder、表格单元格 |
| **Body 1 (Standard)** | `14px` | `20px` | Regular (400) / Semibold (600) | 常规正文文本、标准列表主标题、标准输入框 |
| **Subtitle 2** | `16px` | `22px` | Semibold (600) | 弹窗标题 (Dialog Title)、区块小标题 |
| **Subtitle 1** | `20px` | `26px` | Semibold (600) | 页面工作区主标题 (Workspace Header) |
| **Title 3** | `24px` | `32px` | Semibold (600) | 看板大标题、仪表盘核心数字 |
| **Title 2** | `28px` | `36px` | Bold (700) | 概览大屏数值 |
| **Title 1** | `32px` | `40px` | Bold (700) | 大屏核心主指标 |

#### ⚠️ 输入控件文字规范（核心规则）
1. **Placeholder 与 Value 字号必须 100% 相同**：
   - 严禁出现 `Value: 14px` 但 `Placeholder: 12px` 的情况。
   - 必须统一为 `13px`（密集型）或 `14px`（标准型）。
2. **通过颜色区分状态，不用字号区分**：
   - Value 文本色：`var(--fui-text-1)`
   - Placeholder 文本色：`var(--fui-text-3)`
   - Label 文本色：`var(--fui-text-2)`
3. **数字与金额**：
   - 必须使用 `font-variant-numeric: tabular-nums;` 确保等宽对齐，防止数字跳动。

---

### 2.3 投影与层级 (Elevation & Shadows)

Fluent 2 使用由近及远的自然柔和双层阴影系统（Ambience + Key light）：

```css
:root {
  /* 基础卡片 (Elevation 2) */
  --fui-shadow-card: 0 0 2px rgba(0, 0, 0, 0.12), 0 1px 2px rgba(0, 0, 0, 0.14);
  /* 下拉浮层、上下文菜单 (Elevation 8) */
  --fui-shadow-flyout: 0 0 2px rgba(0, 0, 0, 0.12), 0 4px 8px rgba(0, 0, 0, 0.14);
  /* 模态对话框、全局抽屉 (Elevation 28) */
  --fui-shadow-dialog: 0 0 8px rgba(0, 0, 0, 0.12), 0 16px 32px rgba(0, 0, 0, 0.16);
  /* 顶级浮动通知、全屏遮罩弹层 (Elevation 64) */
  --fui-shadow-toast: 0 0 8px rgba(0, 0, 0, 0.12), 0 32px 64px rgba(0, 0, 0, 0.20);
}

.dark, [data-theme="dark"] {
  --fui-shadow-card: 0 0 2px rgba(0, 0, 0, 0.28), 0 1px 2px rgba(0, 0, 0, 0.32);
  --fui-shadow-flyout: 0 0 2px rgba(0, 0, 0, 0.28), 0 4px 8px rgba(0, 0, 0, 0.32);
  --fui-shadow-dialog: 0 0 8px rgba(0, 0, 0, 0.28), 0 16px 32px rgba(0, 0, 0, 0.36);
  --fui-shadow-toast: 0 0 8px rgba(0, 0, 0, 0.32), 0 32px 64px rgba(0, 0, 0, 0.44);
}
```

---

### 2.4 圆角阶梯 (Corner Radius)

Fluent 2 规范圆角系统严禁随意设置非标数值（如 3px, 5px, 6px, 7px）：

| Token 名称 | 数值 | 适用组件 |
| :--- | :--- | :--- |
| `--fui-radius-none` | `0px` | 直角网格单元、全屏分栏边缘 |
| `--fui-radius-sm` | `2px` | 极小复选框、进度条内轨道、滚动条滑块 |
| `--fui-radius-md` | `4px` | **标准按钮、输入框、下拉框、状态胶囊、菜单项** |
| `--fui-radius-lg` | `8px` | **内容卡片容器、对话框 (Dialog)、浮动面板、Toast** |
| `--fui-radius-xl` | `12px` | 大号外层卡片容器、引导卡片 |
| `--fui-radius-full` | `9999px` | 圆形头像、搜索胶囊栏、计数徽标 (Badge) |

---

### 2.5 间距与尺寸 (Spacing & Sizing)

| Token 名称 | 尺寸 | 应用场景 |
| :--- | :--- | :--- |
| `spacing-xxs` | `2px` | 图标与文字极微间距、微型内边距 |
| `spacing-xs` | `4px` | 控件内部元素间距、Label 与 Input 垂直间距 |
| `spacing-s` | `8px` | 按钮组水平间隙、表单字段紧凑间隙、状态胶囊内边距 |
| `spacing-m` | `12px` | 表单行垂直间距、卡片内部元素间隙 |
| `spacing-l` | `16px` | 卡片内边距 (Padding)、工作区模块间距 |
| `spacing-xl` | `20px` | 弹窗内边距、主内容区 Padding |
| `spacing-xxl` | `24px` | 顶级板块间距 |

---

## 3. 交互状态与微交互

### 3.1 标准状态机

每个可交互控件必须支持完整的 6 种状态：

1. **Rest (常规)**：默认外观，边框为 `--fui-stroke-1`，背景为 `--fui-neutral-bg-1`。
2. **Hover (悬停)**：背景微变 `--fui-neutral-hover`，边框变深为 `--fui-text-3`。
3. **Pressed / Active (按压)**：背景为 `--fui-neutral-pressed`，缩放或颜色加深。
4. **Focused (获得焦点)**：触发双层高对比焦点环。
5. **Disabled (禁用)**：透明度 `0.4 ~ 0.5`，`cursor: not-allowed`，文本为 `--fui-text-disabled`。
6. **Loading (加载中)**：显示 Fluent Spinner 旋转动画，保留控件尺寸，禁用点击。

---

### 3.2 焦点环规范 (Focus-Visible Dual Ring)

Fluent 2 规范严格要求使用**双层高对比焦点指示器**，确保在任何深浅背景上都能清晰可见：

```css
/* Fluent 2 标准焦点环定义 */
:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1, #000000) !important;
  outline-offset: 1px !important;
  box-shadow: 0 0 0 3px var(--fui-stroke-focus-2, #FFFFFF) !important;
}

/* 深色模式自动反转 */
.dark :focus-visible,
[data-theme="dark"] :focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1, #FFFFFF) !important;
  box-shadow: 0 0 0 3px var(--fui-stroke-focus-2, #000000) !important;
}
```

---

### 3.3 减弱动态偏好 (Reduced Motion)

为满足无障碍标准，所有 CSS 动画与过渡必须包含系统级减弱动态规则：

```css
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
```

---

## 4. 核心组件设计规范

### 4.1 按钮 (Button)

#### 尺寸规范
- **Compact (紧凑型)**：高度 `24px`，字体 `12px`，内边距 `0 8px`，圆角 `4px`。
- **Standard (标准型)**：高度 `32px`，字体 `13px/14px`，内边距 `0 14px`，圆角 `4px`。
- **Large (大型)**：高度 `40px`，字体 `14px`，内边距 `0 20px`，圆角 `6px/8px`。

#### 变体分类 (Variants)
1. **Primary (主按钮)**：
   ```css
   background: var(--fui-brand);
   border: 1px solid var(--fui-brand);
   color: var(--fui-on-brand);
   font-weight: 600;
   ```
2. **Secondary / Standard (次级中性按钮)**：
   ```css
   background: var(--fui-neutral-bg-1);
   border: 1px solid var(--fui-stroke-1);
   color: var(--fui-text-1);
   font-weight: 600;
   ```
3. **Subtle / Ghost (幽灵按钮)**：
   ```css
   background: transparent;
   border: 1px solid transparent;
   color: var(--fui-text-1);
   ```

---

### 4.2 文本输入框 (Input / Text Field)

```css
/* 标准 Fluent 2 文本输入框 */
.f-input {
  width: 100%;
  height: 32px;
  padding: 0 9px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font-size: 13px;
  font-weight: 400;
  outline: none;
  transition: border-color 0.12s ease;
}

.f-input:hover {
  border-color: var(--fui-text-3);
}

.f-input:focus {
  border-color: var(--fui-brand);
}

.f-input::placeholder {
  color: var(--fui-text-3);
  font-size: 13px; /* 严格与输入字号一致 */
  font-weight: 400;
}
```

---

### 4.3 下拉选择框 (Select / Dropdown)

- 高度：`32px`
- 边框：`1px solid var(--fui-stroke-1)`
- 文本与未选中 Placeholder：`font-size: 13px; font-weight: 400;`
- 右侧下拉图标：`var(--fui-text-3)`，点击时旋转或平滑过渡。
- 展开浮层：`border-radius: var(--fui-radius-md); box-shadow: var(--fui-shadow-flyout);`

---

### 4.4 数值与金额输入框 (InputNumber)

- 高度：`32px`
- 排版：`font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; font-weight: 600;`
- Placeholder：`font-size: 13px; font-weight: 400; color: var(--fui-text-3);`
- 千分位支持：如 `12,345.67`，保留 2 位小数。

---

### 4.5 弹窗与对话框 (Dialog / Modal)

- **推荐宽度**：
  - 小型确认框 (Confirm)：`400px`
  - 标准表单框 (Form Dialog)：`520px ~ 560px`
  - 复杂表格选取框 (Picker Modal)：`720px ~ 880px`
- **结构规范**：
  - **Header**：`padding: 14px 20px 12px; border-bottom: 1px solid var(--fui-stroke-2); background: var(--fui-neutral-bg-1);`
  - **Content**：`padding: 16px 20px; background: var(--fui-neutral-bg-3);`
  - **Footer**：`padding: 12px 20px; border-top: 1px solid var(--fui-stroke-2); background: var(--fui-neutral-bg-1);`
  - **圆角与投影**：`border-radius: var(--fui-radius-lg); box-shadow: var(--fui-shadow-dialog);`

---

### 4.6 数据表格 (DataGrid / Table)

- **表头 (Header Row)**：
  - 高度 `32px`，底色 `var(--fui-neutral-bg-4)`，文字 `font-size: 12px; font-weight: 600; color: var(--fui-text-2);`
- **数据行 (Data Row)**：
  - 高度 `36px ~ 40px` (密集型 `32px`)，底色 `var(--fui-neutral-bg-1)`
  - 悬停底色：`var(--fui-neutral-hover)`
  - 选中底色：`var(--fui-neutral-selected)`
  - 下边框：`1px solid var(--fui-stroke-2)`
  - 金额/数字列：右对齐 + `tabular-nums`
- **横向与纵向滚动**：
  - 容器添加 `tabindex="0" role="region" aria-label="数据列表"` 确保键盘可滚动。

---

### 4.7 状态胶囊与标签 (Status Pill / Badge / Tag)

```css
.fui-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 8px;
  border-radius: var(--fui-radius-full);
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
}

/* 成功态 */
.fui-status-pill--success {
  background: var(--fui-status-success-bg);
  color: var(--fui-status-success-fg);
  border: 1px solid var(--fui-status-success-stroke);
}
```

---

## 5. 无障碍与键盘导航 (Accessibility & A11y)

| 检查项目 | 标准要求 |
| :--- | :--- |
| **表单 Label 关联** | 每一个 `<label>` 必须具有 `for="id"`，控件必须配置 `id` 或 PrimeVue `inputId`。 |
| **地标角色 (Landmark)** | 页面主容器必须具有 `role="main"`，侧边栏为 `role="complementary"` 或 `role="navigation"`。 |
| **动态状态播报** | 异步加载、错误提示使用 `role="status"` / `role="alert"` + `aria-live="polite"` / `assertive`。 |
| **列表与卡片** | 拖拽看板或任务容器必须配置 `role="list"` 与 `role="listitem"`。 |
| **键盘无障碍** | 所有可点击元素（包括自定义卡片与 Pill）均支持 Tab 键导航 + Enter/Space 激活。 |

---

## 6. Vue 3 + PrimeVue 实现最佳实践

### 1. Label 与 PrimeVue 控件的绑定语法

```html
<!-- InputText -->
<label class="f-label" for="user-order-no">订单号 <span class="req">*</span></label>
<InputText id="user-order-no" v-model="orderNo" class="f-input" />

<!-- InputNumber (必须使用 inputId) -->
<label class="f-label" for="user-amount">金额 <span class="req">*</span></label>
<InputNumber inputId="user-amount" v-model="amount" class="f-input-number" />

<!-- Select (必须使用 inputId) -->
<label class="f-label" for="user-status">状态 <span class="req">*</span></label>
<Select inputId="user-status" v-model="status" class="f-select" />

<!-- DatePicker (必须使用 inputId) -->
<label class="f-label" for="user-date">单据日期</label>
<DatePicker inputId="user-date" v-model="docDate" class="f-datepicker" />
```

---

## 7. 标准 CSS 变量清单 (CSS Variables Cheatsheet)

以下代码可直接用于项目的全局样式库或组件根部：

```css
:root {
  /* Brand Ramp */
  --fui-brand: #0F6CBD;
  --fui-brand-hover: #115EA3;
  --fui-brand-pressed: #0C3B5E;
  --fui-brand-subtle: #EBF3FC;
  --fui-brand-subtle-hover: #CFE4FA;
  --fui-brand-border: #B4D6FA;
  --fui-brand-foreground: #0F6CBD;
  --fui-on-brand: #FFFFFF;

  /* Neutral Backgrounds */
  --fui-neutral-bg-1: #FFFFFF;
  --fui-neutral-bg-2: #FAFAFA;
  --fui-neutral-bg-3: #F5F5F5;
  --fui-neutral-bg-4: #F0F0F0;
  --fui-neutral-bg-5: #EBEBEB;
  --fui-neutral-hover: rgba(0, 0, 0, 0.04);
  --fui-neutral-pressed: rgba(0, 0, 0, 0.07);
  --fui-neutral-selected: #EBF3FC;

  /* Text & Foreground */
  --fui-text-1: #242424;
  --fui-text-2: #424242;
  --fui-text-3: #616161;
  --fui-text-disabled: #A6A6A6;

  /* Strokes & Borders */
  --fui-stroke-1: #D1D1D1;
  --fui-stroke-2: #E0E0E0;
  --fui-stroke-subtle: #F0F0F0;
  --fui-stroke-focus-1: #000000;
  --fui-stroke-focus-2: #FFFFFF;
  --fui-dialog-overlay: rgba(0, 0, 0, 0.32);

  /* Status Colors */
  --fui-status-success-bg: #DFF6DD;
  --fui-status-success-fg: #0E700E;
  --fui-status-success-stroke: #B1E5AF;

  --fui-status-warning-bg: #FFF4CE;
  --fui-status-warning-fg: #835B00;
  --fui-status-warning-stroke: #FFE17B;

  --fui-status-danger-bg: #FDF3F4;
  --fui-status-danger-fg: #BC1010;
  --fui-status-danger-stroke: #F8B6BC;

  --fui-status-info-bg: #EFF6FC;
  --fui-status-info-fg: #0F6CBD;
  --fui-status-info-stroke: #B8D9F8;

  /* Radii */
  --fui-radius-none: 0px;
  --fui-radius-sm: 2px;
  --fui-radius-md: 4px;
  --fui-radius-lg: 8px;
  --fui-radius-xl: 12px;
  --fui-radius-full: 9999px;

  /* Elevation */
  --fui-shadow-card: 0 0 2px rgba(0, 0, 0, 0.12), 0 1px 2px rgba(0, 0, 0, 0.14);
  --fui-shadow-flyout: 0 0 2px rgba(0, 0, 0, 0.12), 0 4px 8px rgba(0, 0, 0, 0.14);
  --fui-shadow-dialog: 0 0 8px rgba(0, 0, 0, 0.12), 0 16px 32px rgba(0, 0, 0, 0.16);

  /* Fonts */
  --fui-font-base: var(--font-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, sans-serif);
  --fui-font-number: var(--font-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif);
}

/* Dark Theme */
.dark,
[data-theme="dark"] {
  --fui-brand: #115EA3;
  --fui-brand-hover: #0F6CBD;
  --fui-brand-pressed: #0C3B5E;
  --fui-brand-subtle: #0E2942;
  --fui-brand-subtle-hover: #12385C;
  --fui-brand-border: #1E4976;
  --fui-brand-foreground: #479EF5;
  --fui-on-brand: #FFFFFF;

  --fui-neutral-bg-1: #242424;
  --fui-neutral-bg-2: #1F1F1F;
  --fui-neutral-bg-3: #141414;
  --fui-neutral-bg-4: #0C0C0C;
  --fui-neutral-bg-5: #2E2E2E;
  --fui-neutral-hover: rgba(255, 255, 255, 0.06);
  --fui-neutral-pressed: rgba(255, 255, 255, 0.09);
  --fui-neutral-selected: #0E2942;

  --fui-text-1: #FFFFFF;
  --fui-text-2: #D6D6D6;
  --fui-text-3: #ADADAD;
  --fui-text-disabled: #5C5C5C;

  --fui-stroke-1: #525252;
  --fui-stroke-2: #3D3D3D;
  --fui-stroke-subtle: #292929;
  --fui-stroke-focus-1: #FFFFFF;
  --fui-stroke-focus-2: #000000;
  --fui-dialog-overlay: rgba(0, 0, 0, 0.54);

  --fui-status-success-bg: #0B2912;
  --fui-status-success-fg: #54B054;
  --fui-status-success-stroke: #1B5E28;

  --fui-status-warning-bg: #2B2004;
  --fui-status-warning-fg: #FCE183;
  --fui-status-warning-stroke: #6B531D;

  --fui-status-danger-bg: #381316;
  --fui-status-danger-fg: #F8727E;
  --fui-status-danger-stroke: #782229;

  --fui-status-info-bg: #0A243D;
  --fui-status-info-fg: #6EB3F7;
  --fui-status-info-stroke: #164877;

  --fui-shadow-card: 0 0 2px rgba(0, 0, 0, 0.28), 0 1px 2px rgba(0, 0, 0, 0.32);
  --fui-shadow-flyout: 0 0 2px rgba(0, 0, 0, 0.28), 0 4px 8px rgba(0, 0, 0, 0.32);
  --fui-shadow-dialog: 0 0 8px rgba(0, 0, 0, 0.28), 0 16px 32px rgba(0, 0, 0, 0.36);
}
```
