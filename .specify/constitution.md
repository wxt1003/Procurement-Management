<!--
SYNC IMPACT REPORT
==================
Version Change: 1.0.0 -> 2.0.0 (MAJOR: Established Hard Governance for Visual-Only Modern Warm ERP Migration)
Ratification Date: 2026-08-14
Last Amended: 2026-08-15
Summary: Codified strict Visual Replacement Development Guide & Principles for DESIGN system migration.
- Principle I (Zero Logic Mutation): Hard prohibition on modifying any business logic, data flow, reactive state, or event handlers.
- Principle II (Zero Structural Distortion): Hard prohibition on breaking DOM structure, grid containers, or responsive layouts.
- Principle III (Strict Token-Driven Warm Aesthetics): Standardized Modern Warm ERP palette (Warm Orange, Deep Ink, Off-White Canvas, Hairline borders, 4-tier semantic states).
- Principle IV (Tabular-Nums & Local Fonts Mandate): Mandatory local PingFang SC fonts from fonts/ directory and tabular monospace financial alignments.
- Principle V (Incremental Compatibility & Minimal Scoping): Two-phase migration method (global primevue/tokens layer + scoped component cleanup).
- Enforced 4-Tier Verification Quality Gates (TypeScript 0-error, Business regression test 100%, Visual checklist, Build verification).
- Preserved foundational financial safety & R1-R8 domain rules.
-->

# Procurement Management System Constitution
## 现代暖色调 ERP 视觉替换专项开发指南与准则 (Visual-Only Migration Guide & Constitution)

> **适用范围**：本准则适用于将 `DESIGN/` 目录下 **Modern Warm ERP（Zapier / Notion 现代温润高生产力美学）** 视觉设计规范全量应用到项目的工程实践。
> **核心宗旨**：**只改视觉表现，不改布局框架，零动业务逻辑**。
> 本宪法为所有 AI 智能体（Agent）与开发者在进行视觉升级、组件换肤、样式重构及代码审查时的**最高准则与强制底线**。

---

## 🏛️ 核心原则 (Core Principles)

### I. 业务与交互逻辑绝对零变动 (Zero Logic Mutation - Non-Negotiable)
- **禁止修改任何业务代码与数据流**：严禁修改任何 TypeScript 业务逻辑、函数实现、接口请求（API Services）、状态管理、Vue 响应式状态（`ref`、`reactive`、`computed`）、计算属性公式及数据格式化工具（`formatMoney`、`money.ts`）。
- **禁止变动事件与绑定关系**：严禁改动模板中的 `v-model` 双向绑定、事件监听处理（`@click`、`@submit`、`@change`、`@keydown`）、条件渲染（`v-if` / `v-show`）、循环列表（`v-for` 键值与遍历项）以及生命周期钩子（`onMounted`、`watch`）。
- **禁止重构组件接口**：严禁增删、重命名或重构组件的 `props`、`emits`、`slots` 定义，确保组件内外通信契约 100% 保持稳定。

### II. 页面骨架与布局网格零破坏 (Zero Structural & Layout Distortion)
- **保持现有 DOM 结构与层级**：严禁随意增删、嵌套或打散现有的 DOM 容器节点。页面主体架构（Sidebar + TopNav + Toolbar + FilterCard + Table/List + DetailPane + Pagination）骨架必须完全保留。
- **保持 Flex/Grid 布局流向**：容器的布局机制（Grid 栅格列数、Flex 伸缩比例、对齐方式、Sticky 悬浮定位）必须维持原状，严禁因换肤引发页面跳动、元素错位、内容被截断或滚动条异常。
- **保持响应式行为**：所有媒体查询（`@media`）断点规则及移动端/小屏折叠自适应逻辑必须得到完整继承。

### III. 严格基于 Token 的暖色调色彩系统 (Strict Token-Driven Warm Aesthetics)
- **全面摒弃硬编码色值**：所有颜色必须引用 `DESIGN/variables.css` 或 `src/styles/tokens.css` 中的 CSS 变量，严禁在 `<style>` 或行内写死未经定义的野生 HEX / RGB 颜色。
- **操作色与状态色天然隔离**：
  - **主操作色（Primary Action）**：全站统一采用活力暖橙（`--color-primary: #ff4f00`，Hover: `#e04500`，Active: `#c73d00`，Soft: `#fff3ec`），用于统领所有交互焦点、主要 CTA 按钮、选中状态与关键指标高亮。彻底替换原有的冷蓝色系（`#2f68b2`、`#3b5998`、`#0057c2`）。
  - **温润底色（Canvas & Surfaces）**：页面底色统一采用暖米白（`--color-canvas: #f8f6f0`），卡片采用纯白（`--color-canvas-card: #ffffff`），表头与次级面板采用暖柔色（`--color-canvas-soft: #f4efe9`），输入框内嵌采用暖灰色（`--color-canvas-inset: #ede7df`）。
  - **咖啡墨字（Inks & Typography）**：主标题采用深咖啡黑（`--color-ink: #201515`），正文采用暖灰（`--color-body: #605d52`），辅助说明采用中灰（`--color-body-mid: #939084`）。
  - **极细发丝线（Hairline Borders）**：边框采用 1px 暖调发丝线（`--color-mute: #d8d3c5`、`--color-border-subtle: #eae5d9`），消除生硬粗重的冷灰边框（`#cbd5e1`）。
  - **四层级业务状态色（4-Tier Semantic Status）**：状态展示必须严格使用 4 层级 Token（背景、边框、文字、实色），严禁状态色与主操作色混淆：
    - *Success (已入库/已付清/正常)*: `--status-success-bg` (#eef9f2) / `border` (#b8e6cb) / `text` (#137333) / `solid` (#16a34a)
    - *Warning (未入库/待核对/部分入库)*: `--status-warning-bg` (#fef8eb) / `border` (#f9e2af) / `text` (#b06000) / `solid` (#d97706)
    - *Danger (欠款/未付款/退货/超额)*: `--status-danger-bg` (#fdf1f0) / `border` (#f8c8c5) / `text` (#c5221f) / `solid` (#dc2626)
    - *Info (提示/信息/辅助)*: `--status-info-bg` (#f0f4f9) / `border` (#cddbe8) / `text` (#29557b) / `solid` (#3b719f)

### IV. 财务等宽与本地字体铁律 (Tabular-Nums & Local Fonts Mandate)
- **严格加载本地字体**：必须通过本地 `@font-face` 声明加载项目根目录 `fonts/` 文件夹下的 **PingFang SC**（Regular、Medium、Semibold、Light）字体包，严禁引入任何外部 CDN 异步字体，确保离线与 Electron 环境下零字体抖动（FOIT/FOUT）。
- **金额与单号等宽排印**：所有金额（`¥...`）、订单号、单据编号、商品编码、数量、规格、日期时间字段必须统一配置 `--font-mono` 并开启 `font-variant-numeric: tabular-nums`，确保数据表格与卡片中数字垂直对齐严谨无抖动。

### V. 渐进式兼容与两阶段推进 (Incremental Two-Step Strategy)
- **底层优先（80/20 法则）**：优先通过全局 PrimeVue 主题预设（`src/primevue.ts`）、全局 CSS 变量映射（`src/styles/tokens.css`）和全局框架（`AppSidebar.vue`、`TopNav`）注入新规范，一处修改即让全站 70% 视觉自动生效。
- **页面精修保护类名**：修改单页面样式时，保留原有 class 命名，仅更新其内部 CSS 属性及变量指向；严禁进行大范围、不可控的全局正则盲目查找替换。

---

## 🎨 视觉设计规范对照表 (Visual Design Token Reference)

### 1. 核心色彩变量对照 (Color System)

| 语义分类 | 旧系统变量 (tokens.css) | 新规范标准变量 (variables.css) | 色值变化 | 适用场景 |
| :--- | :--- | :--- | :--- | :--- |
| **主要操作色** | `--pm-color-primary` | `--color-primary` | 🔵 `#2f68b2` → 🟠 `#ff4f00` | 主按钮、选中高亮、焦点环、激活图标 |
| **操作悬停** | `--pm-color-primary-hover` | `--color-primary-hover` | `#24579a` → `#e04500` | 按钮/链接 Hover 状态 |
| **操作激活** | `--pm-color-primary-active` | `--color-primary-active` | `#1f477d` → `#c73d00` | 按钮 Active/按下状态 |
| **浅色主背景** | `--pm-color-primary-soft` | `--color-primary-soft` | `#eaf1fb` → `#fff3ec` | 选中行背景、高亮 Tag 背景、微指示卡片 |
| **页面大底色** | `--pm-color-page` | `--color-canvas` | `#f5f7fb` → `#f8f6f0` | 整个 App 背景、工作区大底色 |
| **卡片/容器** | `--pm-color-surface` | `--color-canvas-card` | `#ffffff` → `#ffffff` | 纯白卡片、表格容器、浮动弹窗 |
| **次级/表头背景** | `--pm-color-surface-subtle` | `--color-canvas-soft` | `#f8fafc` → `#f4efe9` | 表格 Thead 表头、灰色面板、次级侧栏 |
| **输入框内嵌色** | *(缺失)* | `--color-canvas-inset` | *(新增)* → `#ede7df` | 搜索框、单选/复选框未选中底色 |
| **主标题/强调文字** | `--pm-color-heading` | `--color-ink` | `#0f172a` → `#201515` | 大标题、卡片 Title、粗体数字 |
| **正文默认文本** | `--pm-color-body` | `--color-body` | `#334155` → `#605d52` | 表格内容、表单 Label、通用文本 |
| **次要说明文本** | `--pm-color-muted` | `--color-body-mid` | `#64748b` → `#939084` | 占位符、小字提示、副标题 |
| **发丝线边框** | `--pm-color-border` | `--color-mute` | `#e2e8f0` → `#d8d3c5` | 卡片边框、表格分割线、面板外框 |
| **极细浅分割线** | `--pm-color-border-strong` | `--color-border-subtle` | `#cbd5e1` → `#eae5d9` | 行内细分割线、表头下边框 |

---

### 2. 核心 UI 组件视觉规范 (Component Visual Rules)

#### ① 按钮 (Button)
- **Primary Button**：`background: var(--color-primary); color: #fff; border: none; border-radius: var(--radius-md);`，高度 `32px` 或 `36px`。Hover 时平滑过渡到 `--color-primary-hover`。
- **Secondary Button**：`background: #fff; border: 1px solid var(--color-mute); color: var(--color-body);`。Hover 时背景为 `--color-canvas-soft`。
- **Danger Button**：`background: var(--status-danger-bg); border: 1px solid var(--status-danger-border); color: var(--status-danger-text);`。

#### ② 输入框与表单控件 (Input / Select / DatePicker)
- **默认外观**：高度 `28px` / `32px`，边框 `1px solid var(--color-mute)`，圆角 `var(--radius-md: 6px)`，字体 `12px/13px`。
- **Focus 状态**：`border-color: var(--color-primary); box-shadow: 0 0 0 2px rgba(255, 79, 0, 0.15);`。
- **Error 状态**：`border-color: var(--status-danger-solid); box-shadow: 0 0 0 2px rgba(220, 38, 38, 0.15);`。

#### ③ 表格 (DataTable)
- **表头 (Thead)**：背景采用 `--color-canvas-soft`（`#f4efe9`），文字颜色 `--color-body-mid`，字号 `11px`，字重 `650`，边框 `1px solid var(--color-mute)`。
- **表格行 (Tbody Tr)**：交替悬停背景 `background: #faf7f2`。选中行背景 `background: var(--color-primary-soft)`。
- **数据单元格 (Td)**：文字颜色 `--color-body`，内边距 `8px 12px`。金额与数值列靠右对齐并使用 `--font-mono` + `tabular-nums`。

#### ④ 业务状态标签 (Status Badges & Pills)
- 采用微胶囊圆角（`border-radius: var(--radius-sm: 4px)` 或 `var(--radius-pill: 9999px)`）。
- 内边距 `2px 8px`，字号 `11px`，字重 `600`。
- 必须严格应用对应的 4 层级状态变量（如 `.status-success { background: var(--status-success-bg); border: 1px solid var(--status-success-border); color: var(--status-success-text); }`）。

#### ⑤ 模态框与弹窗 (Dialog & Modal)
- 圆角 `var(--radius-xl: 12px)`，边框 `1px solid var(--color-mute)`，背景纯白，阴影采用 `--shadow-popover`。
- 头部 Header：带有柔和的下边框，主标题文字 `--color-ink`；底部 Footer 按钮右对齐。

---

## 📋 模块视觉替换实施清单 (Per-Module Execution Checklist)

当为导航栏下的任意一个功能页面（如商品管理、进货记录、每日流水、地址账本等）进行视觉替换时，必须按以下标准清单逐项核验：

- [ ] **1. 背景与表面校准**：移除页面内残留的 `#f5f7fb`、`#faf9ff`，替换为 `var(--color-canvas)` 与 `var(--color-canvas-card)`。
- [ ] **2. 边框发丝线升级**：检查卡片、面板、表格的边框，将深冷灰色统一替换为 `var(--color-mute)`（`#d8d3c5`）与 `var(--color-border-subtle)`（`#eae5d9`）。
- [ ] **3. 主操作色统一**：检查所有主按钮、激活 Tab、选中项、开关（Switch）、单选框（Radio）及高亮图标，确认无遗留的蓝色（`#2f68b2` / `#0057c2` / `#3b5998`），全量更新为 `--color-primary`（`#ff4f00`）。
- [ ] **4. 状态标签 4 层级改造**：核对页面内所有业务状态标签（已入库/未入库/已付款/欠款/正常/异常），确认符合 4 层级语义色规范。
- [ ] **5. 财务与单号等宽排印**：对所有金额、价格、数量、单号、日期列应用 `--font-mono` 与 `tabular-nums`，确保垂直视觉对齐。
- [ ] **6. PrimeVue 组件覆写**：检查 `DataTable`、`Select`、`DatePicker`、`Menu`、`Dialog` 的 scoped 覆盖样式，确保无破坏性的 `!important` 污染。
- [ ] **7. 零逻辑变动二次确认**：确认未改动任何 `<script>` 内的代码逻辑与数据处理。

---

## 🔒 基础业务与数据安全底线继承 (Preserved Domain Rules)

视觉替换工程必须严格遵守系统既有的底层数据与业务安全底线（[R1~R8 决策记录](file:///I:/Procurement%20Management/optimization%20docs/accountview/账户流水与定金业务规则决策记录.md)）：

1. **全链路整数分底线**：任何与金额相关的样式调整，严禁触碰或改变底层整数“分”（`INTEGER`）与格式化转换逻辑。
2. **复合业务事务原子性**：禁止因为调整视觉弹窗而改动后端单事务接口调用方式。
3. **历史数据零篡改**：严禁在视觉迁移过程中触碰或修改 SQLite 生产数据库（`procurement.db`）中的数据。
4. **编辑态草稿绝对保护**：弹窗填写的样式美化不得破坏 `draft` 独立草稿机制与深拷贝隔离。

---

## 🚦 质量门禁与验证工作流 (Quality Gates & Verification Workflow)

任何模块的视觉代码修改在提交交付前，必须无条件通过以下 4 道质量门禁：

```
[视觉代码变更]
      │
      ├──> ① 静态类型门禁：npx vue-tsc --noEmit (必须 0 错误)
      │
      ├──> ② 业务逻辑回归门禁：npm test & npm run audit:account-consistency (100% 通过)
      │
      ├──> ③ 视觉走查门禁：检查 Warm 配色、本地字体、发丝线、等宽金额、4层状态色
      │
      └──> ④ 生产打包门禁：npm run build (打包成功无告警)
```

1. **Gate 1 - 静态类型检查**：运行 `npx vue-tsc --noEmit`，确保模板修改没有引发任何类型或引用错误。
2. **Gate 2 - 业务逻辑回归**：运行 `npm test` 及 `npm run audit:account-consistency`，确保账户流水、定金对账与业务单测 100% 通过。
3. **Gate 3 - 视觉走查验收**：
   - 全局主操作色为暖橙（`#ff4f00`），无冷蓝残留；
   - 界面底色为温润暖米白（`#f8f6f0`），卡片与边框发丝线细腻；
   - 金额与数字等宽对齐无跳动；
   - 本地 PingFang SC 正常渲染。
4. **Gate 4 - 生产打包验证**：运行 `npm run build`，确保 Vite 资源编译与 Electron 打包完全成功。

---

## 📜 治理与修订 (Governance)

1. **最高效力**：本准则在视觉替换专项期间具有最高约束力。所有视觉变更均须与本指南严格对齐。
2. **极简与克制**：遵循“Less, but better”原则，禁止在项目中引入未经讨论的复杂动效、高饱和度发光边框或非标 UI 控件。
3. **版本演进记录**：
   - **v2.0.0 (2026-08-15)**: 升级为现代暖色调 ERP（Modern Warm ERP）视觉替换专项宪法，确立“零业务改动、零布局破坏、全量 Token 化”五大核心原则与四道质量防线。
   - **v1.0.0 (2026-08-14)**: 建立初始系统宪法，确立全链路整数分、事务原子性、历史数据安全与 R1~R8 业务规则。

---

**Version**: 2.0.0 | **Ratified**: 2026-08-14 | **Last Amended**: 2026-08-15
