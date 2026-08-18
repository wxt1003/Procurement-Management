# 中文 ERP / 进销存后台字体设计规范 V1.0

适用场景：ERP、进销存、财务系统、采购系统、库存管理、数据管理后台等高信息密度桌面端 Web / Electron 应用。

本规范针对 **Frappe Books / Modern Desktop SaaS Admin 风格** 制定，确立以 **苹方（PingFang SC）** 为中文主字体、**JetBrains Mono** 为西文/数字主字体的现代高清晰度排版体系，重点解决：

- 中文与英文、数字字体不统一
- Windows 环境下中文小字号发虚与发糊
- 粗体过重、笔画交叉粘连
- 表格信息密集但层级不清晰
- 金额、日期、单号对不齐
- 缺失原生字重导致的浏览器伪粗体污染

---

## 1. 字体体系与技术选型

### 1.1 核心字体组合（最终定案）

* **中文字体**：**苹方（PingFang SC）**
  * 采用项目本地 `src/assets/fonts/PingFangSC-*.woff2` 字体包，包含真正原生设计的 4 档字重（Light 300、Regular 400、Medium 500、Semibold 600/700）。
  * 具备 86%～88% 黄金字面率与适度收敛的中宫，汉字重心挺拔、骨架舒展，在 12px～14px 密集表格中拥有绝佳的呼吸感和耐看度。
* **西文、数字与代码**：**JetBrains Mono**
  * 采用项目本地 `src/assets/fonts/JetBrainsMono-*.woff2` 字体包（400 / 600 / 700）。
  * 原生等宽特性（Tabular Figures）确保表格金额、单号、日期、数量等严格垂直对齐。
* **系统兜底字体栈**：
  * `"Microsoft YaHei UI" → "Microsoft YaHei" → sans-serif`

### 1.2 最终字体栈定义

```css
/* UI 全局基础字体栈 */
--font-ui: "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;

/* 数字、金额、日期、编号及代码字体栈 */
--font-number: "JetBrains Mono", "PingFang SC", monospace;
--font-mono: "JetBrains Mono", "PingFang SC", monospace;
```

### 1.3 本地 @font-face 引入声明

```css
/* ─── Local JetBrains Mono Font Declarations ─── */
@font-face {
  font-family: 'JetBrains Mono';
  src: url('/src/assets/fonts/JetBrainsMono-400.woff2') format('woff2');
  font-weight: 400;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: 'JetBrains Mono';
  src: url('/src/assets/fonts/JetBrainsMono-600.woff2') format('woff2');
  font-weight: 500 600;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: 'JetBrains Mono';
  src: url('/src/assets/fonts/JetBrainsMono-700.woff2') format('woff2');
  font-weight: 700;
  font-style: normal;
  font-display: swap;
}

/* ─── Local PingFang SC Font Declarations ─── */
@font-face {
  font-family: 'PingFang SC';
  src: url('/src/assets/fonts/PingFangSC-Light.woff2') format('woff2');
  font-weight: 300;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: 'PingFang SC';
  src: url('/src/assets/fonts/PingFangSC-Regular.woff2') format('woff2');
  font-weight: 400;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: 'PingFang SC';
  src: url('/src/assets/fonts/PingFangSC-Medium.woff2') format('woff2');
  font-weight: 500;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: 'PingFang SC';
  src: url('/src/assets/fonts/PingFangSC-Semibold.woff2') format('woff2');
  font-weight: 600 700;
  font-style: normal;
  font-display: swap;
}
```

---

## 2. 字重规范

整个系统严格限制使用 **4 个字重**，杜绝随意加粗。

| 字重 | Weight | 适用场景 | 对应字体文件 |
|---|---:|---|---|
| Light | 300 | 仅极特殊大字号弱化场景 | `PingFangSC-Light.woff2` |
| Regular | 400 | 正文、表格内容、输入框、普通描述 | `PingFangSC-Regular.woff2` / `JetBrainsMono-400.woff2` |
| Medium | 500 | 表头、按钮、标签、筛选器、次级强调 | `PingFangSC-Medium.woff2` |
| Semibold | 600 | 模块标题、供应商名称、关键数据、KPI数值 | `PingFangSC-Semibold.woff2` / `JetBrainsMono-600.woff2` |

### 🚫 禁止规则
- **严禁使用 `font-weight: 800` 或 `font-weight: 900`**；
- 中文字体极度忌讳滥用 `700+`，会造成笔画转折处挤压粘连、发脏发黑；
- 强调信息一律使用 **`font-weight: 600`** 配合颜色对比实现。

---

## 3. 字号与排版阶梯体系

采用以下严格的固定字号与行高体系：

| Token | 字号 | 推荐行高 | 用途 |
|---|---:|---:|---|
| XS | 11px | 16px | 标签 Badge、辅助提示、极微状态 |
| SM | 12px | 18px | 表头 th、Breadcrumb、Form Label、辅助说明 |
| BASE | 13px | 20px | 系统核心正文、菜单、输入框、常规单元格 |
| MD | 14px | 22px | 进货明细大表格正文、模块标题、重要按钮 |
| LG | 16px | 24px | 页面标题、一级模态弹窗标题 |
| XL | 18px / 20px | 26px / 28px | KPI 次级数据、金额突出 |
| 2XL | 22px / 24px | 30px / 32px | KPI 核心汇总数值 |

---

## 4. 核心排版原则

### 4.1 默认正文以 13px / 14px 为主
- 普通界面默认正文使用 `13px`；
- 进货记录等核心高频业务明细大表格，单元格正文推荐使用 `14px`（行高 `22px`），确保长时间阅读舒适度；
- 切勿将全站正文粗暴设置为 12px（小字号连续阅读极易视觉疲劳）。

### 4.2 字间距（Letter Spacing）原则
- 中文正文：`letter-spacing: 0`（苹方本身字面比例优秀，无需额外加宽）；
- 页面大标题（16px+）：`letter-spacing: -0.01em`；
- 等宽数字与金额（JetBrains Mono）：`letter-spacing: 0`。

---

## 5. 组件级排版规范

### 5.1 页面标题与模块标题
```css
/* 页面主标题 */
.page-title {
  font-family: var(--font-ui);
  font-size: 16px;
  line-height: 24px;
  font-weight: 600;
  color: var(--text-primary);
}

/* 模块小标题 */
.section-title {
  font-family: var(--font-ui);
  font-size: 14px;
  line-height: 22px;
  font-weight: 600;
  color: var(--text-primary);
}
```

### 5.2 KPI 指标卡片
```css
/* KPI 指标名称 */
.kpi-label {
  font-size: 12px;
  line-height: 18px;
  font-weight: 500;
  color: var(--text-secondary);
}

/* KPI 核心数值（等宽数字） */
.kpi-value {
  font-family: var(--font-number);
  font-size: 20px;
  line-height: 28px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--text-primary);
}
```

### 5.3 核心数据表格（Table）
```css
/* 表头 */
.table-header, th {
  font-size: 12px;
  line-height: 18px;
  font-weight: 500;
  color: var(--text-secondary);
  background-color: var(--surface-subtle);
  letter-spacing: 0.3px;
}

/* 普通单元格（正文） */
.table-cell, td {
  font-size: 13px; /* 或进货大表 14px */
  line-height: 20px;
  font-weight: 400;
  color: var(--text-primary);
}

/* 重点供应商 / 商品名称 */
.table-primary {
  font-weight: 600;
  color: var(--text-primary);
}

/* 日期与编号（等宽西文） */
.table-date, .product-code {
  font-family: var(--font-number);
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
}

/* 金额与数量（右对齐 + 等宽） */
.amount, .quantity, .num-cell {
  font-family: var(--font-number);
  font-variant-numeric: tabular-nums;
  text-align: right;
  font-weight: 600;
}
```

### 5.4 表单控件与按钮
```css
/* 表单标签 */
.form-label {
  font-size: 12px;
  line-height: 18px;
  font-weight: 500;
  color: var(--text-secondary);
}

/* 输入框内容 */
.input, .select {
  font-size: 13px;
  line-height: 20px;
  font-weight: 400;
}

/* 输入框占位符 */
.input::placeholder {
  font-size: 13px;
  font-weight: 400;
  color: var(--text-tertiary);
}

/* 操作按钮 */
.button {
  font-size: 13px;
  line-height: 20px;
  font-weight: 500;
}
.button.primary {
  font-weight: 600;
}
```

### 5.5 状态胶囊与标签（Badge / Tag）
```css
.badge, .status-pill {
  font-size: 11px;
  line-height: 16px;
  font-weight: 500;
  padding: 1px 6px;
  border-radius: 9999px;
}
```

---

## 6. 四级文字色彩层级

| 层级 | Token | 推荐色值 (Light) | 推荐色值 (Dark) | 适用范围 |
|---|---|---|---|---|
| **Primary** | `--text-primary` | `#1F2329` / `#272835` | `#F3F3F3` | 页面标题、供应商、核心金额、输入文本 |
| **Secondary** | `--text-secondary` | `#4E5969` / `#525866` | `#BDBDBD` | 表头、日期、规格、Breadcrumb、Form Label |
| **Tertiary** | `--text-tertiary` | `#86909C` / `#868C98` | `#8E8E8E` | 占位符、页码、辅助提示、次要说明 |
| **Disabled** | `--text-disabled` | `#C9CDD4` / `#AEB2BA` | `#525252` | 禁用按钮、禁用状态文字 |

---

## 7. 全局基础 CSS 规范配置

```css
:root {
  /* 字体族 */
  --font-ui: "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --font-mono: "JetBrains Mono", "PingFang SC", monospace;
  --font-number: "JetBrains Mono", "PingFang SC", monospace;

  /* 字号 */
  --font-size-xs: 11px;
  --font-size-sm: 12px;
  --font-size-base: 13px;
  --font-size-md: 14px;
  --font-size-lg: 16px;
  --font-size-xl: 18px;
  --font-size-2xl: 22px;

  /* 字重 */
  --font-weight-regular: 400;
  --font-weight-medium: 500;
  --font-weight-semibold: 600;

  /* 行高 */
  --line-height-xs: 16px;
  --line-height-sm: 18px;
  --line-height-base: 20px;
  --line-height-md: 22px;
  --line-height-lg: 24px;
}

/* 全局渲染优化 */
html,
body {
  font-family: var(--font-ui);
  font-size: var(--font-size-base);
  line-height: var(--line-height-base);
  font-weight: var(--font-weight-regular);
  color: var(--text-primary);

  /* 严格禁止浏览器伪粗体/伪斜体合成 */
  font-synthesis: none;
  -webkit-font-synthesis: none;

  /* 启用高级排版优化与平滑抗锯齿 */
  text-rendering: optimizeLegibility;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

/* 数字与代码等宽全局类 */
.numeric,
.tnum,
.code-text {
  font-family: var(--font-number);
  font-variant-numeric: tabular-nums;
}
```

---

## 8. 必须恪守的 8 条铁律

1. **中文主选苹方（PingFang SC），西文与数字主选 JetBrains Mono。**
2. **正文基准字号为 13px（大业务表格为 14px），不随意出现非标字号。**
3. **字重体系严格限制在 400 / 500 / 600，严禁出现 800/900，杜绝滥用 700。**
4. **所有金额、数量、日期、编号统一使用 JetBrains Mono 并开启 `tabular-nums`。**
5. **表格中所有的数值、金额一律强制 `text-align: right`（右对齐）。**
6. **全局声明 `font-synthesis: none`，杜绝算法伪粗体污染。**
7. **通过「字号 + 字重(600) + 颜色层级」建立视觉秩序，而不是单靠粗暴加粗。**
8. **输入框 Placeholder 与实际输入文字保持字号完全一致（13px），避免输入跳动。**