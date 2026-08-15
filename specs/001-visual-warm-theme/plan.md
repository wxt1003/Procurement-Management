# Implementation Plan: Modern Warm ERP 视觉设计系统全量替换

> **Feature**: `001-visual-warm-theme`  
> **Type**: Visual-Only Design System Migration  
> **Governing Constitution**: [`.specify/constitution.md`](file:///I:/Procurement%20Management/.specify/constitution.md)

---

## 1. 技术栈与架构基准 (Technical Stack & Standards)

- **UI 基础框架**: Vue 3.4 + TypeScript 5.2 + PrimeVue 4.5 (`@primevue/themes`)
- **设计规范基准**: `DESIGN/DESIGN.md`, `DESIGN/variables.css`, `DESIGN/tokens.json`, `DESIGN/COMPONENTS.md`
- **本地字体系统**: 项目根目录 `fonts/` 下 PingFang SC 系列（Regular, Medium, Semibold, Light）
- **等宽财务字体**: `--font-mono: 'JetBrains Mono', Consolas, ui-monospace, monospace;` + `font-variant-numeric: tabular-nums`
- **桌面容器**: Electron 30 + SQLite (better-sqlite3)

---

## 2. 改造影响文件清单与结构映射 (File Structure Mapping)

```
I:/Procurement Management/
├── src/
│   ├── primevue.ts                          # [US1] PrimeVue 4 主题预设 (Warm Orange & Soft Surfaces)
│   ├── style.css                            # [US1] 全局基础重置与排版
│   ├── styles/
│   │   ├── tokens.css                       # [US1] 全局 CSS 变量桥接层 (指向 DESIGN/variables.css)
│   │   ├── purchase-workspace.css           # [US5] 进货工作台样式精修 (1400+ 行)
│   │   └── account-workspace.css            # [US5] 每日流水工作台样式精修 (3000+ 行)
│   ├── App.vue                              # [US2] 全局底色与 Toast/Dialog 样式
│   ├── components/
│   │   ├── layout/                          # [US2] AppSidebar, ProcurementTopNav, DebtTopNav, Pagination
│   │   ├── common/                          # [US2] KpiCard, SearchBox, StatusPill, BaseEntityDialog
│   │   ├── goods/                           # [US3] GoodsFormModal
│   │   ├── supplier/                        # [US3] SupplierFormModal
│   │   ├── user/                            # [US3] UserFormModal
│   │   ├── attendance/                      # [US4] Attendance subcomponents
│   │   ├── debt/                            # [US4/US5] 14 Ledger & Customer subcomponents
│   │   ├── purchase/                        # [US5] 7 Purchase subcomponents
│   │   └── account/                         # [US5] 10 Account subcomponents
│   └── views/
│       ├── LoginView.vue & SetupView.vue    # [US3]
│       ├── GoodsView.vue & SupplierView.vue # [US3]
│       ├── LogView.vue & UserManagementView.vue # [US3]
│       ├── TodoView.vue & AttendanceView.vue    # [US4]
│       ├── SettingsView.vue                 # [US4]
│       ├── QuoteView.vue & QuoteEditorView.vue # [US5]
│       └── debt/CustomerView.vue & LedgerView.vue # [US4/US5]
```

---

## 3. 分阶段实施策略 (Implementation Strategy)

```mermaid
graph TD
    P1[Phase 1: 全局底层注入 US1] --> P2[Phase 2: 外壳与公共组件 US2]
    P2 --> P3[Phase 3: 单表管理页面 US3]
    P3 --> P4[Phase 4: 复合管理模块 US4]
    P4 --> P5[Phase 5: 核心重度工作台 US5]
    P5 --> P6[Phase 6: 四道质量防线与打包 US6]
```

1. **Step 1: 全局底层（80/20 杠杆点）**
   - 在 `src/primevue.ts` 重写 `SHARED_OVERRIDES`，注入 Warm Orange `#ff4f00` 调色板与 Surface 暖灰阶；
   - 在 `src/styles/tokens.css` 映射旧变量到 `DESIGN/variables.css`，加载本地 `@font-face`。
2. **Step 2: 外壳与公共组件**
   - 改造 `App.vue`、`AppSidebar.vue`、`ProcurementTopNav.vue`、`DebtTopNav.vue`、`KpiCard.vue`、`StatusPill.vue`。
3. **Step 3: 基础单表页面精修**
   - 逐一消除 `GoodsView.vue`、`SupplierView.vue`、`LogView.vue`、`UserManagementView.vue` 中的硬编码色值。
4. **Step 4: 复合模块精修**
   - 调整 `TodoView.vue`、`AttendanceView.vue`（打卡状态日历）、`SettingsView.vue`、`CustomerView.vue`。
5. **Step 5: 核心重度工作台精修**
   - 精修 `purchase-workspace.css` 与 `PurchaseWorkspace.vue`；
   - 精修 `account-workspace.css` 与 `AccountWorkspace.vue`；
   - 精修 `DebtLedgerView.vue` 与 `QuoteEditorView.vue`。
6. **Step 6: 门禁与验证**
   - 运行 `npx vue-tsc --noEmit`、`npm test`、`npm run audit:account-consistency` 与 `npm run build`。
