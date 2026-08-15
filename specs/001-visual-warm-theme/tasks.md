---
description: "Tasks list for Modern Warm ERP Visual-Only Design System Migration"
---

# Tasks: Modern Warm ERP 视觉设计系统全量替换 (Visual-Only Migration)

**Input**: Design documents from `specs/001-visual-warm-theme/` (`spec.md`, `plan.md`) & `DESIGN/` (`DESIGN.md`, `variables.css`, `COMPONENTS.md`)  
**Governing Constitution**: [`.specify/constitution.md`](file:///I:/Procurement%20Management/.specify/constitution.md)  
**Format**: `[ID] [P?] [Story] Description`

---

## 🎯 任务依赖与执行全景图 (Dependency Graph)

```mermaid
graph TD
    Phase1[Phase 1: Setup & Token Prep] --> Phase2[Phase 2: Global Foundations US1]
    Phase2 --> Phase3[Phase 3: Shell & Common Components US2]
    Phase3 --> Phase4[Phase 4: Simple CRUD Views US3]
    Phase3 --> Phase5[Phase 5: Medium Composite Views US4]
    Phase3 --> Phase6[Phase 6: Heavy Workspaces & Editor US5]
    Phase4 --> Phase7[Phase 7: Quality Gates & Verification US6]
    Phase5 --> Phase7
    Phase6 --> Phase7
```

---

## Phase 1: Setup & 基础设施环境准备 (Shared Infrastructure)

**Purpose**: 确保本地字体完整、设计 Token 链接就绪与构建环境检查。

- [X] T001 验证项目根目录 `fonts/` 文件夹下 PingFang SC 字体包（Regular, Medium, Semibold, Light）完整性
- [X] T002 [P] 运行基线类型检查 `npx vue-tsc --noEmit` 确保初始状态 0 Errors
- [X] T003 [P] 运行基线业务单测 `npm test` 与 `npm run audit:account-consistency` 确保初始状态 100% Pass

---

## Phase 2: Foundational - 全局主题与 Token 底座注入 (User Story 1 - Priority: P1) 🎯 MVP

**Goal**: 注入 PrimeVue 4 暖色预设与全局 CSS 变量映射，使全站 70% 基础组件与背景色自动变为暖色调。  
**Independent Test**: 启动 `npm run dev`，任意打开一个页面，确认基础按钮变为橙色（`#ff4f00`），页面底色为暖米白（`#f8f6f0`），无控制台报错。

- [X] T004 [US1] 改造 `src/primevue.ts`：将 PrimeVue 4 `SHARED_OVERRIDES` 调色板重写为 Zapier/Notion 暖橙色系（`500: '#ff4f00'`, `600: '#e04500'`, `700: '#c73d00'`）及 Warm Surface 灰阶（`0: '#ffffff'`, `50: '#f8f6f0'`, `100: '#f4efe9'`, `200: '#ede7df'`, `300: '#d8d3c5'`）
- [X] T005 [US1] 改造 `src/styles/tokens.css`：引入本地 `@font-face` 字体声明与 `DESIGN/variables.css` 核心 Token，建立 `--pm-color-*` 到 `--color-*` 的向后兼容映射层
- [X] T006 [US1] 改造 `src/style.css`：统一全局 `html, body` 字体栈（`--font-sans`）、全局底色（`var(--color-canvas)`）、文字主色（`var(--color-ink)`）与等宽财务字体（`--font-mono` + `tabular-nums`）

**Checkpoint**: 此时全站原生 PrimeVue 控件（Button, InputText, Select, DataTable, Tag）与全局背景已自动切换至 Modern Warm ERP 视觉底座。

---

## Phase 3: 全局外壳框架与公共微组件换肤 (User Story 2 - Priority: P1)

**Goal**: 完成应用外壳骨架（App.vue、侧边栏、顶部导航、Toast 提示）与全局高频公共组件的视觉升级。  
**Independent Test**: 在主界面切换各个导航，侧边栏高亮项显示暖橙微光，顶部 TopNav 边框变发丝线，触发 Toast 提示展示新阴影与暖色边框。

- [X] T007 [P] [US2] 改造 `src/App.vue`：更新 `.shell` 与 `.main` 背景色、Toast 容器（`--toast-accent` 暖橙与 4 层状态色）、离线与同步状态胶囊样式
- [X] T008 [P] [US2] 改造 `src/components/layout/AppSidebar.vue`：升级深色侧边栏背景（`--color-canvas-night`）、活动菜单项高亮色（`--color-primary`）、系统标题与折叠图标样式
- [X] T009 [P] [US2] 改造 `src/components/layout/ProcurementTopNav.vue` 与 `DebtTopNav.vue`：升级导航 Tab 选中态暖橙下划线/背景、Badge 气泡与发丝线边框
- [X] T010 [P] [US2] 改造 `src/components/layout/WinBar.vue` 与 `Pagination.vue`：升级窗口控制栏图标 Hover 状态与分页条（页码按钮、每页条数选择器）视觉
- [X] T011 [P] [US2] 改造公共组件 `src/components/common/KpiCard.vue`：升级为暖白卡片、发丝线边框、等宽数值（`tabular-nums`）与微图标徽章
- [X] T012 [P] [US2] 改造公共组件 `src/components/common/SearchBox.vue` 与 `StatusPill.vue`：升级搜索输入框内嵌背景（`--color-canvas-inset`）、焦点光圈与 4 层级状态药丸样式
- [X] T013 [P] [US2] 改造公共组件 `src/components/common/BaseEntityDialog.vue`：升级弹窗 Header 发丝线下划线、Footer 暖橙主按钮与次按钮微边框

**Checkpoint**: 整个系统的外壳骨架与公共复用组件已全面符合现代温润高生产力美学。

---

## Phase 4: 基础单表管理页面视觉替换 (User Story 3 - Priority: P2)

**Goal**: 完成商品管理、供应商管理、操作日志、用户管理及登录/初始化界面的纯视觉换肤。  
**Independent Test**: 打开商品管理与供应商管理，确认表格 Thead 为暖柔色（`#f4efe9`），价格列等宽靠右，新增编辑弹窗为暖白色发丝线风格。

- [X] T014 [P] [US3] 改造 `src/views/GoodsView.vue`：移除 scoped CSS 中残留的冷蓝（`#2f68b2`、`#cbd8fa`、`#f0f4ff`），升级概览 KPI、快捷操作卡片、筛选栏与表格 Hover 高亮
- [X] T015 [P] [US3] 改造 `src/components/goods/GoodsFormModal.vue`：升级商品新增/编辑表单输入框、必填项星号（`--status-danger-solid`）、下拉选择框与单位/规格选择器
- [X] T016 [P] [US3] 改造 `src/views/SupplierView.vue`：替换供应商概览卡片、联系人信息网格、供应商分类标签与表格操作按钮
- [X] T017 [P] [US3] 改造 `src/components/supplier/SupplierFormModal.vue`：升级供应商表单弹窗视觉样式
- [X] T018 [P] [US3] 改造 `src/views/LogView.vue`：升级操作日志时间线/表格、操作类型语义徽章（增/删/改/查）与日志详情抽屉/卡片
- [X] T019 [P] [US3] 改造 `src/views/UserManagementView.vue` 及用户弹窗：升级用户角色 Tag、状态开关与权限列表卡片
- [X] T020 [P] [US3] 改造 `src/views/LoginView.vue` 与 `SetupView.vue`：升级登录卡片暖色阴影、系统初始化向导步骤条与提交按钮

**Checkpoint**: 所有单表管理与鉴权初始化界面改造完毕，无任何冷色硬编码残留。

---

## Phase 5: 中等复合管理模块视觉替换 (User Story 4 - Priority: P2)

**Goal**: 完成待办事项、考勤管理、客户档案与系统设置模块的视觉换肤。  
**Independent Test**: 打开待办事项与考勤管理，检查任务优先级标签、打卡日历格（正常/迟到/早退/请假）与设置卡片群，视觉层次分明且符合 4 级语义规范。

- [X] T021 [P] [US4] 改造 `src/views/TodoView.vue`：升级待办事项分类 Tab、任务优先级（高/中/低）4 层级色彩指示条、勾选完成动画与新增任务卡片
- [X] T022 [P] [US4] 改造 `src/views/AttendanceView.vue`：升级考勤概览 KPI、员工排班日历单元格、打卡状态指示器（正常 `--status-success-*`、迟到 `--status-warning-*`、旷工/早退 `--status-danger-*`）
- [X] T023 [P] [US4] 改造 `src/components/attendance/` 下子组件：升级打卡明细弹窗、补卡申请表单与月度考勤汇总表
- [X] T024 [P] [US4] 改造 `src/views/debt/CustomerView.vue` 与 `CustomerLedgersView.vue`：升级客户档案卡片、信用额度指示条、欠款总额等宽高亮与账本列表项
- [X] T025 [P] [US4] 改造 `src/components/debt/CustomerFormModal.vue`：升级客户资料编辑弹窗视觉
- [X] T026 [P] [US4] 改造 `src/views/SettingsView.vue`：升级系统配置分组卡片、网络/同步状态面板、打印模板设置项与重置操作警示区

**Checkpoint**: 复合业务与考勤设置界面全部完成温润暖色系升级。

---

## Phase 6: 核心重度业务工作台与单据编辑器视觉替换 (User Story 5 - Priority: P3)

**Goal**: 精细化重构进货记录、每日流水、地址账本与报价单编辑器等核心高频录入界面的样式。  
**Independent Test**: 在进货记录与每日流水中进行行内录入，检查输入框焦点光圈、金额小计强调框、对账核销徽章与快捷键提示条，确认财务数字绝对等宽对齐。

- [X] T027 [US5] 改造 `src/styles/purchase-workspace.css`：全面清除 1400+ 行 CSS 中的硬编码蓝色（`#3b5998`、`#2b5797`、`#eef4ff`、`#0057c2`），替换为 `--color-primary`、`--color-canvas-soft`、`--color-mute`
- [X] T028 [US5] 改造 `src/components/PurchaseWorkspace.vue` 及采购子组件（`PurchaseEntryPanel.vue`、`PurchaseRecordsTable.vue`、`PurchaseSummaryMetrics.vue`、`PurchasePaymentDialog.vue`、`GoodsPickerModal.vue` 等 7 个组件）
- [X] T029 [US5] 改造 `src/styles/account-workspace.css`：全面清除 3000+ 行 CSS 中的冷色硬编码，统一结账状态色（平账 `--status-success-*`、未平 `--status-danger-*`）
- [X] T030 [US5] 改造 `src/components/AccountWorkspace.vue` 及流水子组件（`AccountLedgerPanel.vue`、`AccountDepositPanel.vue`、`AccountSettlementEditor.vue`、`AccountSummaryMetrics.vue`、`AccountDepositDialogs.vue` 等 10 个组件）
- [X] T031 [US5] 改造 `src/views/debt/LedgerView.vue` 及地址账本子组件（`LedgerListPanel.vue`、`LedgerTransactionPanel.vue`、`LedgerDetailOverview.vue`、`DebtTxFormModal.vue`、`LedgerToolbar.vue` 等 14 个组件）
- [X] T032 [US5] 改造 `src/views/QuoteView.vue` 与 `src/views/QuoteEditorView.vue`：升级报价单列表卡片、单据编辑器明细表格、折扣率/总计计算条与单据打印预览样式

**Checkpoint**: 所有核心工作台与单据编辑器全部焕新为 Modern Warm ERP 现代温润美学，数据对账清晰等宽。

---

## Phase 7: 质量门禁与全量验证 (User Story 6 - Priority: P3)

**Goal**: 执行严格的四道质量防线，确保零编译报错、零业务退化、零打包故障。

- [X] T033 [US6] 运行静态类型安全门禁：执行 `npx vue-tsc --noEmit`，确保无任何 TypeScript / 模板语法错误（**必须 0 Errors**）
- [X] T034 [US6] 运行业务一致性单测门禁：执行 `npm test`，确保所有业务计算与模型测试 **100% 通过**
- [X] T035 [US6] 运行数据审计一致性门禁：执行 `npm run audit:account-consistency`，确保账户流水一致性指标为 **0 Anomaly**
- [X] T036 [US6] 执行全系统视觉走查（Visual Inspection Checklist）：
  - 确认主操作色统一为暖橙（`#ff4f00`），无冷蓝残留；
  - 确认页面大底色为暖米白（`#f8f6f0`），卡片与边框为发丝线；
  - 确认所有金额、单号列 `tabular-nums` 生效且垂直对齐；
  - 确认本地 PingFang SC 正常渲染。
- [X] T037 [US6] 运行生产打包编译门禁：执行 `npm run build`，确保 Vite 资源编译与 Electron 打包完全成功

---

## ⚡ 并行执行指引 (Parallel Execution Guidance)

* **并行组 A (Phase 3)**: `T007` (App.vue), `T008` (AppSidebar), `T009` (TopNavs), `T010` (WinBar/Pagination), `T011~T013` (Common Components) 涉及独立文件，可完全并行开发。
* **并行组 B (Phase 4)**: `T014~T015` (Goods), `T016~T017` (Supplier), `T018` (Log), `T019` (User), `T020` (Login/Setup) 各业务视图互不干扰，可完全并行推进。
* **并行组 C (Phase 5)**: `T021` (Todo), `T022~T023` (Attendance), `T024~T025` (Customer), `T026` (Settings) 可完全并行推进。
* **串行注意 (Phase 6)**: `T027` (purchase-workspace.css) 建议在 `T028` 之前完成；`T029` (account-workspace.css) 建议在 `T030` 之前完成。
