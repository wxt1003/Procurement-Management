# Feature Specification: Modern Warm ERP 视觉设计系统全量替换 (Visual-Only Migration)

> **Feature ID**: `001-visual-warm-theme`  
> **Target Version**: `2.0.0`  
> **Status**: Ready for Implementation  
> **Governing Constitution**: [`.specify/constitution.md`](file:///I:/Procurement%20Management/.specify/constitution.md)

---

## 1. 概述与目标 (Executive Summary)

本功能旨在将项目既有的冷蓝色/中性灰视觉风格（`src/styles/tokens.css`、各类 scoped CSS 及写死色值），全量升级为 `DESIGN/` 目录下权威定义的 **Modern Warm ERP（Zapier / Notion 现代温润高生产力美学）** 视觉设计系统。

### 核心约束（红线底线）
1. **只改视觉表现**：仅修改 CSS、样式变量引用、PrimeVue 主题预设与视觉类名；
2. **零动业务逻辑**：严禁修改任何 TypeScript 业务逻辑、API 调用、响应式状态、计算属性及事件绑定；
3. **零破坏布局排版**：严格保持既有 DOM 结构与 Flex/Grid 栅格布局，不破坏各断点下的响应式行为。

---

## 2. 用户故事与优先级 (User Stories & Priorities)

### [US1] 全局主题预设与 Token 基础底座注入 (Priority: P1 - MVP) 🎯
**目标**：通过修改 PrimeVue 4 主题预设和全局 CSS 变量层，以最小成本让全站 70% 的基础组件与页面底色自动生效暖色调。
- **作为** 前端系统与所有业务模块，
- **我需要** 全局 PrimeVue 主题预设变为活力暖橙（`#ff4f00`）与暖米白阶梯（`#f8f6f0`、`#ffffff`、`#f4efe9`、`#d8d3c5`），且本地 PingFang SC 字体与 CSS 兼容变量映射生效，
- **以便于** 全站所有原生按钮、输入框、下拉框、表格与弹窗默认即具备暖色调质感。

#### 验收标准 (Acceptance Criteria):
1. `src/primevue.ts` 成功加载暖橙色 Palette（50~950）与暖灰阶 Surface 色板。
2. `src/styles/tokens.css` 成功桥接新旧变量（`--pm-color-primary` 映射到 `--color-primary` 等）。
3. 本地 `fonts/` 下 PingFang SC 通过 `@font-face` 正常加载，无外部 CDN 依赖。

---

### [US2] 全局外壳框架与公共组件换肤 (Priority: P1)
**目标**：完成应用整体外壳（App.vue、侧边栏、顶部导航栏、Toast 提示、公共微组件）的视觉升级。
- **作为** 系统使用者，
- **我需要** 左侧导航菜单、顶部功能栏、窗口控制栏、分页条、KPI 卡片、搜索框与状态徽章均采用暖色调质感，
- **以便于** 在整个系统使用流程中感受统一温润的视觉基底。

#### 验收标准 (Acceptance Criteria):
1. `App.vue` 背景色为 `--color-canvas`（`#f8f6f0`），Toast 提示与同步状态采用新阴影与暖边框。
2. `AppSidebar.vue` 侧边栏高亮激活项使用活力暖橙（`#ff4f00`）。
3. `ProcurementTopNav.vue`、`DebtTopNav.vue`、`Pagination.vue` 全面替换冷蓝边框与激活底色。
4. `KpiCard.vue`、`SearchBox.vue`、`StatusPill.vue` 升级为 4 层级状态规范与发丝线。

---

### [US3] 基础单表管理页面视觉替换 (Priority: P2)
**目标**：完成单表 CRUD 页面（商品管理、供应商管理、操作日志、用户管理、登录/初始化）的纯视觉换肤。
- **作为** 采购与仓管管理员，
- **我需要** 商品列表、供应商列表、日志列表与用户管理表格具有温润表头、等宽数字与高品质发丝线边框，
- **以便于** 清晰高效地查阅与录入基础资料。

#### 验收标准 (Acceptance Criteria):
1. `GoodsView.vue` 与 `GoodsFormModal.vue` 彻底移除冷蓝（`#2f68b2`、`#f0f4ff`），表头与行 Hover 变为暖柔色。
2. `SupplierView.vue` 与 `SupplierFormModal.vue` 样式变量化，无写死深灰边框。
3. `LogView.vue` 与 `UserManagementView.vue` 升级完成。
4. `LoginView.vue` 与 `SetupView.vue` 登录与初始化页面升级为暖色卡片。

---

### [US4] 中等复合管理模块视觉替换 (Priority: P2)
**目标**：完成带有多 Tab、日历网格或卡片群的复合管理页面（待办、考勤、客户档案、系统设置）视觉换肤。
- **作为** 业务操作员与主管，
- **我需要** 待办任务优先级、打卡日历网格（正常/迟到/早退/请假）与设置卡片群均符合 4 层级语义色，
- **以便于** 一目了然区分各项事务与出勤状态。

#### 验收标准 (Acceptance Criteria):
1. `TodoView.vue` 任务项优先级高亮、拖拽态、分类 Tab 升级为暖色。
2. `AttendanceView.vue` 出勤日历网格状态色完全对齐 `--status-success-*`、`--status-warning-*`、`--status-danger-*`。
3. `CustomerView.vue`、`CustomerLedgersView.vue` 与 `CustomerFormModal.vue` 视觉统一。
4. `SettingsView.vue` 设置分组卡片与开关控件样式统一。

---

### [US5] 核心重度业务工作台与单据编辑器视觉替换 (Priority: P3)
**目标**：精细化重构进货记录、每日流水、地址账本与客户报价单等重度工作台界面的样式表。
- **作为** 财务对账与采购业务核心人员，
- **我需要** 进货录入面板、每日资金流水对账、地址欠款账本与报价单编辑器的所有金额、小计、状态徽章与快捷键提示均采用暖色调与严格等宽排印，
- **以便于** 长时间高强度对账录入不伤眼、金额上下严谨等宽对齐。

#### 验收标准 (Acceptance Criteria):
1. `PurchaseWorkspace.vue`、`purchase-workspace.css` 及 7 个采购子组件视觉全量换肤。
2. `AccountWorkspace.vue`、`account-workspace.css` 及 10 个流水子组件视觉全量换肤。
3. `DebtLedgerView.vue` 与 14 个账本子组件视觉全量换肤。
4. `QuoteView.vue` 与 `QuoteEditorView.vue` 报价单表格、明细公式行与导出预览样式全量换肤。
5. 所有金额列（`¥...`）必须开启 `--font-mono` + `font-variant-numeric: tabular-nums`。

---

### [US6] 全量质量门禁与构建验证 (Priority: P3)
**目标**：执行严格的四道质量防线，确保零编译错误、零业务逻辑退化、零打包故障。
- **作为** 系统维护团队，
- **我需要** 全量通过类型检查、业务一致性测试、数据审计与生产打包，
- **以便于** 确保视觉升级百分之百安全可靠上线。

#### 验收标准 (Acceptance Criteria):
1. `npx vue-tsc --noEmit` 0 错误。
2. `npm test` 与 `npm run audit:account-consistency` 100% 通过。
3. 全模块人工/自动化视觉走查通过。
4. `npm run build` 成功生成生产产物。
