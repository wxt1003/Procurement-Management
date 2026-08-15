# 现代主流 ERP · 暖色调设计系统规范 (Modern Warm ERP Design System)

> 基于 **Zapier / Notion 现代温润高生产力美学** 提炼的企业级进销存、采购与财务对账设计系统。
> 本规范提供全局统一的色彩系统、**本地字体规范（必须使用项目根目录 fonts/ 字体）**、层级字阶、间距网格、发丝线边框、状态语义以及高频 UI 组件样式规范，**可直接作为前端开发中解决配色、字号、字间距、字体引入、组件样式的权威基准**。

---

## 1. 核心设计原则 (Design Philosophy)

1. **严格使用项目根目录 `fonts/` 本地字体 (Local Typography Mandate)**：
   - 必须使用根目录 `fonts/` 文件夹下的 **PingFang SC** 高品质中文字体包（`woff2` 格式），包含完整字重（Regular、Medium、Semibold、Light、Thin、Ultralight）。
   - 禁止在生产环境中依赖外部 CDN 异步加载中文字体，确保离线与内网环境下快速渲染、无字体抖动（FOIT/FOUT）。
2. **操作色与状态色天然隔离 (Action vs. Status Separation)**：
   - **主操作色（Primary Action）**：采用活力暖橙（`#ff4f00`），统领所有交互焦点、主操作按钮（CTA）、表单提交、快捷键提示与高亮指标。
   - **业务状态色（Business Status）**：采用森林绿（`#137333` 已入库/已付清）、警示黄（`#b06000` 未入库/待核对）、报警红（`#c5221f` 欠款/超额/退货），严禁与主操作混淆。
3. **温润护眼底色 (Warm Cream Canvas)**：
   - 采用暖米白（`#f8f6f0`）与纯白卡片（`#ffffff`），搭配深咖啡墨字（`#201515`），降低全天连续高强度录入与盯盘的用眼疲劳。
4. **严谨的财务对齐 (Tabular-Nums & Technical Density)**：
   - 所有金额、单号、规格、数量必须使用等宽对齐字体（`JetBrains Mono` / `Consolas`）并开启 `font-variant-numeric: tabular-nums`，确保数据列上下严谨对齐。
5. **轻量发丝线与微拟物沉淀 (Hairline & Subtlety)**：
   - 告别笨重粗边框与大阴影，以 1px 暖调发丝边框（`#d8d3c5`、`#eae5d9`）与极其细腻的微阴影构建层级。

---

## 2. 字体引入与排印规范 (Typography & Fonts)

### 2.1 根目录 `fonts/` 字体文件与 `@font-face` 声明规范

系统必须通过本地 CSS `@font-face` 引入根目录 `fonts/` 下的字体文件：

```css
/* ─── 必须引入根目录 fonts 文件夹下的 PingFang SC 本地字体 ─── */
@font-face {
  font-family: 'PingFang SC';
  src: url('../../fonts/PingFangSC-Regular.woff2') format('woff2');
  font-weight: 400;
  font-style: normal;
  font-display: swap;
}

@font-face {
  font-family: 'PingFang SC';
  src: url('../../fonts/PingFangSC-Medium.woff2') format('woff2');
  font-weight: 500;
  font-style: normal;
  font-display: swap;
}

@font-face {
  font-family: 'PingFang SC';
  src: url('../../fonts/PingFangSC-Semibold.woff2') format('woff2');
  font-weight: 600 700;
  font-style: normal;
  font-display: swap;
}

@font-face {
  font-family: 'PingFang SC';
  src: url('../../fonts/PingFangSC-Light.woff2') format('woff2');
  font-weight: 300;
  font-style: normal;
  font-display: swap;
}

/* 兼容项目历史声明方式 */
@font-face {
  font-family: 'PingFangSC-Medium';
  src: url('../../fonts/PingFangSC-Medium.woff2') format('woff2');
  font-weight: normal;
  font-style: normal;
  font-display: swap;
}

@font-face {
  font-family: 'PingFangSC-Semibold';
  src: url('../../fonts/PingFangSC-Semibold.woff2') format('woff2');
  font-weight: normal;
  font-style: normal;
  font-display: swap;
}
```

### 2.2 字体族变量 (Font Family Variables)

- **UI 主字体（默认中西文）**：
  `--font-sans: 'PingFang SC', 'PingFangSC-Medium', 'PingFangSC-Semibold', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Microsoft YaHei UI', 'Microsoft YaHei', sans-serif;`
  `--font-primary: var(--font-sans);`
- **标题/重点加粗字体**：
  `--pm-font-display: 'PingFangSC-Semibold', 'PingFang SC', var(--font-sans);`
- **等宽数字与单号字体（金额、单号、规格、数量）**：
  `--font-mono: 'JetBrains Mono', Consolas, ui-monospace, Menlo, Monaco, monospace;`
  `--font-family-2: var(--font-mono);`

---

### 2.3 字阶与行高规范表 (Type Scale)

| 级别 (Token) | 字号 (Font Size) | 行高 (Line Height) | 字间距 (Letter Spacing) | 字重 (Font Weight) | 字体引用 | 典型应用场景 |
|---|---|---|---|---|---|---|
| `--text-display-lg` | `26px` | `1.2` (31px) | `-0.025em` | 800 (ExtraBold) | `--font-mono` / `--pm-font-display` | 弹窗实付大金额展示、核心看板统计数字 |
| `--text-heading-lg` | `20px` | `1.25` (25px) | `-0.02em` | 700 (Bold) | `--pm-font-display` | KPI 指标主数值、页面一级标题 |
| `--text-heading-md` | `16px` | `1.35` (22px) | `-0.015em` | 700 (Bold) | `--pm-font-display` | 弹窗标题、模块主标题、小计核心总额 |
| `--text-heading-sm` | `14px` | `1.4` (20px) | `-0.01em` | 600 (SemiBold) | `'PingFangSC-Semibold'` | 卡片标题、面板头部、表单主标签 |
| `--text-body-md` | `13px` | `1.5` (20px) | `-0.01em` | 400 / 500 | `'PingFang SC'` | **ERP 基础字号**：表格内容、输入框文字、下拉选项 |
| `--text-body-sm` | `12px` | `1.45` (17px) | `-0.005em` | 500 (Medium) | `'PingFangSC-Medium'` | 辅助信息、表单字段标签、工具栏按钮 |
| `--text-caption` | `11px` | `1.4` (15px) | `0` | 500 / 600 | `'PingFang SC'` | 状态胶囊、表头名称、KPI 说明、备注副文本 |
| `--text-micro` | `10px` | `1.35` (14px) | `0.02em` | 600 (SemiBold) | `'PingFangSC-Semibold'` | 供货商类别小标签、快捷键 `<kbd>`、微型标记 |
| `--text-code` | `12.5px` | `1.5` (19px) | `0` | 600 / 700 | `--font-mono` | 单号 `PJ-001`、规格参数、金额数字 |

> **关键规则**：所有数值字段类名增加 `.tnum`，并全局配置：
> ```css
> .tnum {
>   font-feature-settings: 'tnum' 1, 'kern' 1;
>   font-variant-numeric: tabular-nums;
> }
> ```

---

## 3. 全局色彩令牌 (Color Tokens)

| 分类 | 令牌名称 (CSS Variable) | 色值 (HEX) | 角色与开发使用场景 |
|---|---|---|---|
| **主交互色** | `--color-primary` | `#ff4f00` | 主操作按钮 (CTA)、聚焦光标、核心指标高亮 |
| | `--color-primary-hover` | `#e04500` | 主按钮悬停状态 (Hover) |
| | `--color-primary-active` | `#c73d00` | 主按钮点击按下状态 (Active) |
| | `--color-primary-soft` | `#fff3ec` | 橙色浅底、聚焦浅光晕、选中行浅底 |
| | `--color-on-primary` | `#ffffff` | 主色背景上的文字颜色 |
| **文字与墨色** | `--color-ink` | `#201515` | 一级文字、大标题、表头主文案、核心金额 |
| | `--color-ink-soft` | `#302b27` | 二级文字、面板标题、重要字段标签 |
| | `--color-body` | `#605d52` | 正文常规文字、数据行通用文本、表头说明 |
| | `--color-body-mid` | `#939084` | 次级次要文字、辅助描述、小计单位 |
| | `--color-ink-faint` | `#b8b4a8` | 占位符提示 (Placeholder)、禁用态文字 |
| **背景画板** | `--color-canvas` | `#f8f6f0` | 全局页面背景底色 (Warm Canvas) |
| | `--color-canvas-card` | `#ffffff` | 浮起卡片表面、数据表格行底色、弹窗背景 |
| | `--color-canvas-soft` | `#f4efe9` | 表头底色、分段容器浅底、工具栏底色 |
| | `--color-canvas-inset` | `#ede7df` | 嵌入式输入区、暗色衬底 |
| **发丝线边框** | `--color-mute` | `#d8d3c5` | 标准 1px 容器边框、主分割线 (Hairline) |
| | `--color-border-subtle` | `#eae5d9` | 卡片内部分割线、表格细行线、标签边框 |
| | `--color-border-strong` | `#c4bea0` | 悬停边框、聚焦边框、深层次外框 |
| **成功 / 已入库** | `--status-success-bg` | `#eef9f2` | “已入库”、“已结清”、“正常”状态胶囊底色 |
| | `--status-success-border`| `#b8e6cb` | 成功状态边框线 |
| | `--status-success-text` | `#137333` | 成功状态文字颜色 |
| | `--status-success-solid`| `#16a34a` | 成功实色徽标、圆点 |
| **警示 / 待处理** | `--status-warning-bg` | `#fef8eb` | “未入库”、“部分入库”、“待核对”胶囊底色 |
| | `--status-warning-border`| `#f9e2af` | 警示状态边框线 |
| | `--status-warning-text` | `#b06000` | 警示状态文字颜色 |
| | `--status-warning-solid`| `#d97706` | 警示实色徽标、圆点 |
| **危险 / 未付款** | `--status-danger-bg` | `#fdf1f0` | “未付款”、“欠款超额”、“退货异常”底色 |
| | `--status-danger-border` | `#f8c8c5` | 危险状态边框线 |
| | `--status-danger-text` | `#c5221f` | 危险状态文字颜色、删除按钮文字 |
| | `--status-danger-solid` | `#dc2626` | 危险实色徽标、退货强调色标 |
| **信息 / 链接** | `--status-info-bg` | `#eff6fe` | 提示条、选中项底色 |
| | `--status-info-border` | `#c3ddfd` | 信息状态边框线 |
| | `--status-info-text` | `#1a73e8` | 信息链接、操作提示文字 |

---

## 4. 间距、圆角与阴影 (Spacing, Radius & Shadows)

#### 间距尺度 (Spacing Scale)
- `--spacing-xxs`: `2px`
- `--spacing-xs`: `4px`
- `--spacing-sm`: `8px`
- `--spacing-md`: `12px` (标准组件间距)
- `--spacing-lg`: `16px` (面板/卡片内边距)
- `--spacing-xl`: `24px` (区块间距)
- `--spacing-xxl`: `32px`

#### 圆角尺度 (Border Radius)
- `--radius-xs`: `3px` (小按键、微型标签、`<kbd>`)
- `--radius-sm`: `4px` (复选框、表格操作小按钮)
- `--radius-md`: `6px` (**标准控件圆角**：输入框、普通按钮、下拉菜单)
- `--radius-lg`: `8px` (**标准面板圆角**：卡片容器、表格外框、弹窗)
- `--radius-xl`: `12px` (模态框外框)
- `--radius-pill`: `9999px` (状态胶囊、筛选药丸标签)

#### 阴影体系 (Box Shadows)
- `--shadow-card`: `0 1px 3px rgba(32, 21, 21, 0.05), 0 1px 2px rgba(32, 21, 21, 0.02)`
- `--shadow-popover`: `0 4px 20px rgba(32, 21, 21, 0.12), 0 1px 4px rgba(32, 21, 21, 0.06)`
- `--shadow-focus`: `0 0 0 2px rgba(255, 79, 0, 0.22)`

---

## 5. 标准组件规范 (Component Specifications)

### 5.1 按钮规范 (Buttons)

```css
/* 基础按钮共性 */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 34px;
  padding: 0 14px;
  border-radius: var(--radius-md);
  font-family: var(--font-sans);
  font-size: var(--text-body-md);
  font-weight: 600;
  cursor: pointer;
  user-select: none;
  transition: all 0.14s ease;
  white-space: nowrap;
}
```

1. **主操作按钮 (`.btn-primary`)**：
   - 背景：`var(--color-primary)` (`#ff4f00`)
   - 边框：`1px solid var(--color-primary-hover)`
   - 文字：`var(--color-on-primary)` (`#ffffff`)
   - Hover：背景 `#e04500`
   - Active：背景 `#c73d00`
2. **次级轮廓按钮 (`.btn-secondary`)**：
   - 背景：`var(--color-canvas-card)` (`#ffffff`)
   - 边框：`1px solid var(--color-mute)` (`#d8d3c5`)
   - 文字：`var(--color-ink)` (`#201515`)
   - Hover：背景 `var(--color-canvas-soft)` (`#f4efe9`), 边框 `var(--color-border-strong)`
3. **危险/删除按钮 (`.btn-danger`)**：
   - 背景：`var(--status-danger-bg)` (`#fdf1f0`)
   - 边框：`1px solid var(--status-danger-border)` (`#f8c8c5`)
   - 文字：`var(--status-danger-text)` (`#c5221f`)
4. **小型按钮 (`.btn-sm`)**：
   - 高度：`28px`，内边距 `0 10px`，字号 `11.5px`。

---

### 5.2 表单输入控件 (Inputs & Selects)

1. **标准输入框 (`.base-input`)**：
   - 高度：`34px`
   - 背景：`#ffffff`
   - 边框：`1px solid var(--color-mute)` (`#d8d3c5`)
   - 圆角：`var(--radius-md)` (`6px`)
   - 内边距：`0 10px`
   - 字体：`var(--font-sans)`
   - 占位符颜色：`var(--color-ink-faint)` (`#b8b4a8`)
   - **聚焦态（Focus）**：`border-color: #ff4f00; box-shadow: 0 0 0 2px rgba(255, 79, 0, 0.22);`
2. **单号复合输入框 (`.entry-code-wrap`)**：
   - 外层包裹带 1px 边框，内嵌 input + 快捷“查询”按钮 + 快捷“新增”按钮。
   - 输入框使用 `var(--font-mono)` 等宽字体。
   - 聚焦时外层边框响应主色高亮。

---

### 5.3 数据表格规范 (Data Tables)

1. **表头 (`thead th`)**：
   - 高度：`38px`
   - 背景：`var(--color-canvas-soft)` (`#f4efe9`)
   - 下边框：`1px solid var(--color-mute)` (`#d8d3c5`)
   - 文字：`var(--color-body)` (`#605d52`)，字号 `11.5px`，字重 `700`
2. **数据行 (`tbody tr`)**：
   - 默认高度：`48px`
   - 背景：`#ffffff`
   - 下边框：`1px solid var(--color-border-subtle)` (`#eae5d9`)
   - 悬停（Hover）：背景 `var(--color-canvas)` (`#f9f6f1`)
   - 选中行（Selected）：背景 `var(--color-primary-soft)` (`#fff5ee`)
   - 退货行（Return）：左侧带 3px 实色红线 `var(--status-danger-solid)` (`#dc2626`)，数量与金额显示负数红。
3. **表格底栏汇总行 (`tfoot td`)**：
   - 高度：`38px`
   - 背景：`var(--color-canvas-soft)` (`#f4efe9`)
   - 顶边框：`1px solid var(--color-mute)` (`#d8d3c5`)

---

### 5.4 状态胶囊与标签 (Status Badges)

```css
.status-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 24px;
  padding: 0 10px;
  border-radius: var(--radius-pill);
  font-family: var(--font-sans);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  user-select: none;
  transition: all 0.12s ease;
}
```

- **未入库**：背景 `#fef8eb`，边框 `#f9e2af`，文字 `#b06000`
- **已入库**：背景 `#eef9f2`，边框 `#b8e6cb`，文字 `#137333`
- **部分入库**：背景 `#eff6fe`，边框 `#bfdbfe`，文字 `#1a73e8`
- **未付款**：背景 `#fdf1f0`，边框 `#f8c8c5`，文字 `#c5221f`
- **已付款卡片**：背景 `#eef9f2`，边框 `#b8e6cb`，显示实付金额与付款方式。

---

## 6. 开发实践规则 (Do's & Don'ts)

### ✅ 正确做法 (Do)
1. **必须使用本地 `fonts/` 文件夹下的字体**：项目样式文件或组件必须确保通过 `@font-face` 引入并使用 `PingFang SC`（`woff2` 格式）。
2. **始终使用 Token 变量**：在 CSS/Vue 组件中引用 `var(--color-primary)`、`var(--color-ink)`、`var(--font-sans)` 等标准变量，严禁硬编码随意十六进制色或非规范字体。
3. **严格保持字阶与行高**：表头一律 11.5px 700 加粗，正文数据一律 12.5px/13px，金额与单号一律启用 `JetBrains Mono` / `Consolas` + `.tnum`。
4. **保持状态色专一**：绿色仅用于成功状态（已入库/已付），主操作一律用暖橙色。
5. **快捷键提示标准化**：快捷键一律使用 `<kbd>F1</kbd>` 格式，字号 9.5px~10px，带 1px 细边框和微浅底。

### ❌ 错误做法 (Don't)
1. **禁止引用外部 CDN 中文字体**：严禁在样式中通过 `@import url(google-fonts/...)` 引入远程中文字体文件。
2. **禁止使用冷纯黑或刺眼冷白**：禁止使用 `#000000`（用 `--color-ink: #201515` 替代）或全局冷灰色 `#f0f2f5`（用 `--color-canvas: #f8f6f0` 替代）。
3. **禁止将操作按钮设为绿色**：避免与入库状态混淆。
4. **禁止丢弃等宽对齐**：表格内的金额 `¥12,450.00` 禁止使用非等宽字体，避免数字对不齐。
5. **禁止过度圆角与大投影**：除胶囊标签外，容器与卡片圆角严格控制在 6px~8px，严禁夸张的大圆角与弥散阴影。
