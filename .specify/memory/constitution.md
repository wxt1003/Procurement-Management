<!--
SYNC IMPACT REPORT
==================
Version Change: 2.0.0 -> 3.0.0 (MAJOR: Transitioned to Frappe Books Desktop Productivity Design System & 3-Tier Container Architecture)
Ratification Date: 2026-08-14
Last Amended: 2026-08-16
Summary: Codified complete Frappe Books UI/UX Design System & 进销存开发规范 into Project Constitution.
- Replaced previous Modern Warm ERP (orange/warm beige) with Frappe Books Desktop Productivity Design System (Neutral Gray 25-900, Ink #1E293B, Primary Black #171717, State-driven semantic colors).
- Principle I (Zero Logic Mutation): Hard prohibition on modifying TypeScript business logic, SQLite data, integer cent arithmetic, API services, or state management.
- Principle II (Zero Structural & Layout Distortion): Preserving DOM container hierarchy, responsive layouts, and grid alignments.
- Principle III (Frappe Books Token-Driven Neutral & Semantic System): Standardized Gray 25 to Gray 900 neutral hierarchy, primary black (#171717 / #1E293B) buttons, semantic status pills (Draft/Submitted/Pending/Completed/Rejected).
- Principle IV (Local PingFang SC & Tabular-Nums Financial Mandate): Mandatory local PingFang SC fonts from fonts/ directory for Chinese, Inter for Latin, JetBrains Mono for monospace numbers (`font-variant-numeric: tabular-nums` + mandatory right-aligned amounts/quantities).
- Principle V (3-Tier Interactive Container Governance): Strict separation between Drawer (Document overview / 360 profile), Modal (Contextual actions / Make Payment / Register / Quick Create / Ctrl+K), and Edit Row (Child table secondary attributes).
- Principle VI (Document Lifecycle & Progressive Disclosure): Draft -> Save -> Submit state flow, 5~8 high-frequency main columns, deep fields in Drawer/Edit Row.
- Enforced 4-Tier Verification Quality Gates (TypeScript 0-error, Business consistency regression tests 100%, Frappe Books visual checklist, Production build verification).
-->

# Procurement Management System Constitution
## 进销存系统 Frappe Books 生产力设计规范重做准则与宪法 (v3.0.0)

> **适用范围**：本宪法适用于将 `DESIGN/UI - UX Design Spec.md` 中定义的 **Frappe Books 紧凑型桌面生产力软件设计系统** 全量落地到进销存系统各模块（采购管理、应收应付账本、供应商协同、物料档案、资金流水等）的工程实践。
> **核心宗旨**：**低干扰、高信息密度、状态驱动、渐进披露、零动业务逻辑、零破坏数据流**。
> 本宪法为所有 AI 智能体（Agent）与开发者在进行全站视觉重构、组件换肤、容器选型及代码审查时的**最高准则与强制底线**。

---

## 🏛️ 核心原则 (Core Principles)

### I. 业务与数据逻辑绝对零变动 (Zero Logic Mutation - Non-Negotiable)
- **严禁修改任何业务逻辑与数据流**：禁止修改任何 TypeScript 业务逻辑、数据库操作（`better-sqlite3` / `procurement.db`）、接口服务（API Services）、状态管理、Vue 响应式状态（`ref`、`reactive`、`computed`）、计算属性公式及数据格式化底层（`formatMoney`、`money.ts`）。
- **严禁变动事件与模板绑定**：保留模板中的 `v-model` 双向绑定、事件监听处理（`@click`、`@submit`、`@change`、`@keydown`）、条件渲染（`v-if` / `v-show`）、循环列表（`v-for`）以及生命周期钩子（`onMounted`、`watch`）。
- **保持组件通信契约稳定**：严禁随意增删、重命名或破坏现有组件的 `props`、`emits`、`slots` 定义。

### II. 页面骨架与交互动线零破坏 (Zero Structural & Layout Distortion)
- **保持现有核心 DOM 结构与层级**：页面主体架构（Sidebar + TopBar + WorkspaceToolbar + MainDataGrid + Drawer/Modal + Pagination）骨架必须保持清晰稳定。
- **保持 Flex/Grid 布局流向与自适应**：容器布局机制（Grid 栅格列数、Flex 伸缩比例、对齐方式、Sticky 悬浮定位）必须规范对齐，严禁因样式修改引发页面跳动、元素错位、内容被截断或意外滚动条。

### III. Frappe Books 中性色与状态驱动色彩体系 (Neutral Hierarchy & State-Driven Colors)
- **中性色占界面的绝大部分**：全面采用 `Gray 25` 至 `Gray 900` 建立细腻的表面层级（`--surface`、`--surface-subtle`、`--surface-hover`、`--surface-active`、`--border`、`--border-strong`）。
- **颜色严格用于表达业务状态，禁止作为背景装饰**：
  - **主操作按钮（Primary Button）**：采用极简黑色/深灰（Light 模式 `--primary-bg: #171717`，Dark 模式 `#EDEDED`）。
  - **业务状态标签（Status Pills）必须严格映射业务语义**：
    - *草稿 (Draft)*：中性灰色/黄色（`Gray 100/700` 或 `--yellow-50` / `--yellow-600`）
    - *已提交/已保存 (Submitted / Saved)*：信息蓝（`--blue-50: #EEF7FF` / `--blue-600: #1E8AE6`）
    - *审批中/未结清/临期 (Pending / Outstanding)*：预警橙（`--orange-50: #FFF6EE` / `--orange-600: #CC5A09`）
    - *已完成/已付款/已结清 (Completed / Paid)*：成功绿（`--green-50: #EEF9F3` / `--green-600: #429E71`）
    - *已驳回/已作废/逾期 (Rejected / Cancelled / Overdue)*：危险红（`--red-50: #FFF1F1` / `--red-600: #C72525`）

### IV. 本地苹方中文与等宽财务数值排印铁律 (Local PingFang SC & Tabular-Nums Mandate)
- **中文必须使用 `fonts/` 本地苹方字体**：通过本地 `@font-face` 声明加载项目 `fonts/` 目录下的 **PingFang SC**（Regular 400、Medium 500、Semibold 600/700、Light 300、Ultralight、Thin）字体包，确保全平台（Windows/Mac/Linux 客户端）中文清晰锐利。
- **西文字符使用 Inter**：英文、符号与 UI 标签采用 `Inter, sans-serif`。
- **金额与数值强制等宽且右对齐**：
  - 所有金额（`¥...`）、单价、库存数量、订单单号、批次号必须使用 `--font-mono`（`JetBrains Mono`）并开启 `font-variant-numeric: tabular-nums`。
  - **对齐规则**：金额与数量一律**强制右对齐**，保证表格内小数点与千分位上下绝对对齐，彻底消除数字视觉抖动；文本左对齐；状态/复选框居中。
  - **精度规范**：金额保留 2 位小数加千分位（`¥128,450.00`），单价允许 2~4 位，离散计数数量为整数，散装/称重数量保留 2~4 位。

### V. 三级交互容器与渐进披露治理 (3-Tier Interactive Containers & Progressive Disclosure)
严禁在系统中随意混用弹窗与抽屉，必须严格按场景分工：

```
                           进销存交互容器决策树
                                    │
       ┌────────────────────────────┴────────────────────────────┐
       ▼                                                         ▼
【查阅单据全貌 / 多Tab数据】                                【聚焦单一动作 / 短表单录入】
       │                                                         │
       ▼                                                         ▼
【侧滑抽屉 (Drawer)】                                       【居中弹窗 (Modal)】
• 采购/销售/调拨单详情                                       • 新建简易物料 / 供应商
• 包含多行物料子表 (Child Table)                            • 录入付款 (Make Payment)
• 包含审批流与操作日志时间线                                 • 审批驳回输入原因
• 客户/供应商全景档案                                       • 二次确认 (Confirm Dialog)
```

1. **侧滑抽屉 (Drawer / Slide-over)**：
   - 用于**单据全景详情查看**（含基础属性、物料子表、审批流时间线）与**客户/供应商 360° 档案**。
   - 特点：全高大容量（宽 `580px`），保持左侧主列表上下文可见。
2. **居中弹窗 (Modal / Dialog)**：
   - 用于**情境化专项操作**（「新建采购单」、「录入付款凭证 Make Payment」、「全局命令面板 Ctrl+K」、「二次确认框」）。
   - 特点：聚焦阻断式，宽 `480px` ~ `640px`，圆角 `8px`，填完即关。
3. **行内微编辑弹窗 (Edit Row Modal)**：
   - 用于**开单子表中某一行物料次要字段的微调**（如补充录入批次号 Batch No、保质期、规格型号、分项税率）。

### VI. 标准 32px 紧凑控件与敏捷动效 (32px Control Height & Agile Motion)
- **统一 32px 控件高度**：所有 Button、InputText、Select、DatePicker 高度严格控制在 **`32px`**，导航行高度 **`40px`**。
- **克制圆角与极轻投影**：控件圆角 `4–6px`，弹窗/抽屉/卡片 `8px`；投影采用轻柔发丝阴影（`0 2px 4px rgba(0,0,0,0.05)`）。
- **极速敏捷动效**：交互过渡时间严格控制在 **`100ms ~ 150ms`**，杜绝慢速拖沓、弹跳（Bounce）等阻碍高频开单录入的装饰性动画。

---

## 🎨 核心设计变量对照表 (Design Tokens Reference)

### 1. 颜色体系对照 (Color Tokens)

| 语义变量 | CSS 变量名 | 色值 / 规范 | 适用场景 |
| :--- | :--- | :--- | :--- |
| **主操作色** | `--primary-bg` / `--primary-fg` | Light: `#171717` (`#fff`) / Dark: `#EDEDED` (`#17`) | 主按钮、选中指示条、主要 CTA |
| **页面大底色** | `--bg-app` | Light: `#F8F8F8` (`Gray 50`) / Dark: `#171717` | 整个 App 背景底色 |
| **工作台主卡片** | `--surface` | Light: `#FFFFFF` / Dark: `#1C1C1C` (`Gray 890`) | 工作区容器、表格主体、弹窗背景 |
| **次级背景** | `--surface-subtle` | Light: `#FBFBFB` (`Gray 25`) / Dark: `#212121` | 表头 Thead、侧边栏、抽屉 Header |
| **悬浮背景** | `--surface-hover` | Light: `#F3F3F3` (`Gray 100`) / Dark: `#282828` | 表格行 Hover、按钮 Hover |
| **激活背景** | `--surface-active` | Light: `#EDEDED` (`Gray 200`) / Dark: `#383838` | 表格选中行、导航激活态 |
| **常规边框** | `--border` | Light: `#EDEDED` (`Gray 200`) / Dark: `#282828` | 卡片外框、表格分割线 |
| **强调边框** | `--border-strong` | Light: `#E2E2E2` (`Gray 300`) / Dark: `#383838` | 输入框边框、弹窗外边框 |
| **聚焦边框** | `--border-focus` | Light: `#525252` (`Gray 700`) / Dark: `#C7C7C7` | 控件 Focus 边框 |
| **主标题与正文** | `--text` | Light: `#282828` (`Gray 850`) / Dark: `#F3F3F3` | 页面标题、单据编号、正文内容 |
| **次级文字** | `--text-muted` | Light: `#7C7C7C` (`Gray 600`) / Dark: `#BDBDBD` | 表单 Label、表头文本、副标题 |
| **微弱文字** | `--text-faint` | Light: `#999999` (`Gray 500`) / Dark: `#8E8E8E` | 占位符、备注说明、辅助小字 |

---

### 2. 状态语义色彩对照 (Semantic Status Tokens)

| 业务状态 | 背景色变量 | 前景色变量 | 典型业务场景 |
| :--- | :--- | :--- | :--- |
| **草稿 (Draft)** | `var(--gray-100)` | `var(--gray-700)` | 新建未提交草稿、暂存单据 |
| **已提交 / 已保存 (Submitted / Saved)** | `var(--blue-50)` (`#EEF7FF`) | `var(--blue-600)` (`#1E8AE6`) | 采购/销售单已提交审核、单据锁定 |
| **审批中 / 待跟进 / 临期 (Pending / Warning)** | `var(--orange-50)` (`#FFF6EE`) | `var(--orange-600)` (`#CC5A09`) | 待负责人签批、7天内到期欠款、部分入库 |
| **已完成 / 已结清 (Completed / Paid)** | `var(--green-50)` (`#EEF9F3`) | `var(--green-600)` (`#429E71`) | 审批通过、已全额付款、货款结清 |
| **已驳回 / 已作废 / 严重逾期 (Rejected / Overdue)** | `var(--red-50)` (`#FFF1F1`) | `var(--red-600)` (`#C72525`) | 审核不通过、作废单据、逾期欠款 |

---

### 3. 排版与字号规范 (Typography & Scale)

| Token | 字号 | 行高 | 适用场景 |
| :--- | :--- | :--- | :--- |
| **`text-11`** | `11px` | `1.3` | 表头 Label (Uppercase)、状态胶囊文字、辅助小标签 |
| **`text-12`** | `12px` | `1.4` | 按钮文字、输入框文本、副标题、次要属性 |
| **`text-13`** | `13px` | `1.45` | **系统正文基准字号**、表格数据行、表单 Label |
| **`text-14`** | `14px` | `1.4` | 卡片二级标题、抽屉分组标题 |
| **`text-18`** | `18px` | `1.3` | 弹窗标题、模块主标题 |
| **`text-20`** | `20px` | `1.25` | **页面主标题 (Page Head Title)**、KPI 核心数值 |

---

## 📋 模块重做实施检查清单 (Execution Checklist)

在重做或迁移任何一个业务模块（如采购管理、往来台账、客户管理、库存报表）时，必须逐项核对本清单：

- [ ] **1. 中文字体与等宽数字检查**：确认中文字符由本地 `fonts/PingFangSC-*.woff2` 渲染；所有金额、数量、单号列右对齐并带有 `font-variant-numeric: tabular-nums`。
- [ ] **2. 32px 控件高度统一**：检查所有 `Button`、`InputText`、`Select`、`DatePicker`，确认高度均为 `32px`，消除高矮不一。
- [ ] **3. 色彩脱敏与状态语义**：移除所有无语义的装饰性彩色，确保状态胶囊准确对应（草稿灰/黄、已提交蓝、待审橙、完成绿、驳回红）。
- [ ] **4. 表格 80/20 渐进披露**：主表格只保留 5~8 列高频字段；次要字段收纳至 Drawer（查看全景）或 Edit Row Modal（行微调）。
- [ ] **5. 三级容器选型对齐**：查看单据全貌使用 **Drawer 抽屉**，专项动作（付款/新建/驳回）使用 **Modal 弹窗**。
- [ ] **6. 深色模式 (Dark Mode) 支持**：验证在 `.dark` 模式下文字可读、表面层级（`Gray 900 / 875 / 850 / 800`）分明无刺眼反差。
- [ ] **7. 零业务逻辑改动确认**：确认未改动任何 `<script>` 内的金额分转换（`cents`）、单据状态流转及数据库存取逻辑。

---

## 🔒 基础业务与数据安全底线继承 (Preserved Domain Rules)

视觉重做工程必须严格遵守系统既有的底层数据与业务安全底线（[R1~R8 决策记录](file:///I:/Procurement%20Management/optimization%20docs/accountview/账户流水与定金业务规则决策记录.md)）：

1. **全链路整数分底线**：任何与金额相关的样式调整，严禁触碰或改变底层整数“分”（`INTEGER`）与格式化转换逻辑。
2. **复合业务事务原子性**：禁止因为调整视觉弹窗而改动后端单事务接口调用方式。
3. **历史数据零篡改**：严禁在视觉迁移过程中触碰或修改 SQLite 生产数据库（`procurement.db`）中的数据。
4. **编辑态草稿绝对保护**：弹窗填写的样式美化不得破坏 `draft` 独立草稿机制与深拷贝隔离。

---

## 🚦 质量门禁与验证工作流 (Quality Gates & Verification Workflow)

任何模块的代码修改在提交交付前，必须无条件通过以下 4 道质量门禁：

```
[重做代码变更]
      │
      ├──> ① 静态类型门禁：npx vue-tsc --noEmit (必须 0 错误)
      │
      ├──> ② 业务逻辑回归门禁：npm test & npm run audit:account-consistency (100% 通过)
      │
      ├──> ③ Frappe Books 视觉门禁：本地苹方字体、等宽金额右对齐、32px 控件、三级容器、Dark Mode
      │
      └──> ④ 生产打包门禁：npm run build (打包成功无告警)
```

1. **Gate 1 - 静态类型检查**：运行 `npx vue-tsc --noEmit`，确保模板修改没有引发任何类型或引用错误。
2. **Gate 2 - 业务逻辑回归**：运行 `npm test` 及 `npm run audit:account-consistency`，确保账户流水、定金对账与业务单测 100% 通过。
3. **Gate 3 - 视觉走查验收**：
   - 界面底色为简洁灰白（`#F8F8F8` / `#FFFFFF`），中性色占绝大部分；
   - 金额与数字等宽且右对齐无跳动；
   - 按钮与输入框高度统一为 `32px`；
   - 查单据出 Drawer，情境动作出 Modal。
4. **Gate 4 - 生产打包验证**：运行 `npm run build`，确保 Vite 资源编译与 Electron 打包完全成功。

---

## 📜 治理与修订 (Governance)

1. **最高效力**：本准则在进销存系统视觉重做期间具有最高约束力。所有组件库改造、样式编写及页面实现均须与本宪法严格对齐。
2. **版本演进记录**：
   - **v3.0.0 (2026-08-16)**: 全面升级为 Frappe Books 紧凑型桌面生产力设计系统，确立“中性色阶、状态语义驱动、本地苹方中文、等宽数值排印、三级交互容器、32px 紧凑控件”六大核心宪法与四道质量防线。
   - **v2.0.0 (2026-08-15)**: 建立现代暖色调 ERP 视觉替换专项指南。
   - **v1.0.0 (2026-08-14)**: 建立初始系统宪法，确立全链路整数分、事务原子性、历史数据安全与 R1~R8 业务规则。

---

**Version**: 3.0.0 | **Ratified**: 2026-08-14 | **Last Amended**: 2026-08-16
