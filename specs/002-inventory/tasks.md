---
description: "Tasks list for 进销存模块（库存内核 + 采购入库审核 + 销售出库）"
---

# Tasks: 进销存模块

**Input**: [`plan.md`](./plan.md)
**Governing Constitution**: [`.specify/memory/constitution.md`](file:///I:/Procurement%20Management/.specify/memory/constitution.md)
**执行方式**: 全程由 Claude 开发。本文件是**跨会话续接的唯一状态源**——每完成一项打勾，下次会话读本文件恢复上下文。

**图例**: `[ ]` 未开始 · `[~]` 进行中 · `[x]` 已完成 · `[!]` 被阻塞（需用户决策）
`[P]` = 可与同组其他任务并行

---

## 依赖全景

```mermaid
graph TD
    M0[M0 地基: 权限+仓库+库存内核] --> M1[M1 盘点建账+库存台账]
    M1 --> M2[M2 采购入库审核流]
    M2 --> M3[M3 销售出库单 ★闭环]
    M3 --> M4[M4 退货+红冲]
    M3 --> M5[M5 单据打印]
    M4 --> M6[M6 报表+对账+成本]
    M5 --> M6
```

---

## MP · 界面原型 ✅ 已完成

> **交付物**：[`prototypes/index.html`](./prototypes/index.html) —— 浏览器直接打开。
> 样式引用真实令牌 `src/styles/fluent-tokens.css`，数据取自 `procurement.db` 真实记录。

- [x] **TP.1** 共享外壳样式 `prototypes/shared.css`（32px 控件、tabular-nums 右对齐、状态胶囊、抽屉/弹窗、暗色）
- [x] **TP.2** `m0-permissions.html` — 用户管理权限列、权限编辑弹窗
- [x] **TP.3** `m1-stock.html` — 库存台账、流水下钻抽屉、盘点单列表、盘点录入 ×2 方案
- [x] **TP.4** `m2-inbound.html` — 待入库队列 ×3 方案、驳回、提交入库、入库单列表 + 详情抽屉
- [x] **TP.5** `m3-sales.html` — 销售单列表、开单页、色号选择器 ×2 场景、客户→地址级联、详情抽屉
- [x] **TP.6** `m4-returns.html` — 销售退货、采购退货、红冲确认、退货 vs 红冲指引
- [x] **TP.7** `m5-print.html` — 销售出库单打印、采购入库单打印、打印设置
- [x] **TP.8** `m6-reports.html` — 进销存汇总、预警看板、对账结果
- [x] **TP.9** 用户走查原型，多方案选型与 Q1~Q5 **全部定稿**（2026-09-21，见下）
- [x] **TP.10** 按定稿回改原型：`m0-permissions.html` 加 `view.cost` 权限点、权限扩展成本说明、审核人数警告；`m2-inbound.html` 标注方案 A 已采用 + 权限驱动的职责分离；`m1-stock.html` 两方案均标为采用；`m3-sales.html` 的 Q2/Q3 改为定稿方案

### 原型阶段得到的数据订正

| 原估计 | 实测 | 影响 |
|---|---|---|
| 角色 B 每天审 8~9 张单 | **5 组 / 7 行**（341 组 ÷ 71 天），73% 的组只有 1 行 | 队列改为按「日期 × 供应商」分组，主路径是「整组一键通过」而非逐单打开 |
| — | 地址精确匹配账本仅 **147/447 = 33%** | 自动带客户不能作为唯一路径，必须有人工绑定兜底 |
| — | 3161 商品档案中仅 **344** 有进货记录 | 库存台账默认「仅显示有结存」；低库存预警默认关闭 |

---

## M0 · 地基：权限 + 仓库 + 库存内核骨架 ✅ 已完成

> **交付后**：权限体系可用；库存表就绪但只读。系统行为无其他可见变化。
> **无阻塞项，可立即开工。**

- [x] **T0.1** 开工准备：提交或暂存当前未提交改动（`src/components.d.ts`、`src/components/frappe/FbSearchSelect.vue`、`src/views/SupplierView.vue`）；创建分支 `feature/inventory-m0`
- [x] **T0.2** `backend/schema.ts`：新建 `warehouses`、`stock_movements`、`stock_balances`、`user_permissions` 四表 + 索引 + `COLUMN_MIGRATIONS` 条目 + 抬 `CURRENT_SCHEMA_VERSION`
- [x] **T0.3** `backend/db/seed.ts`：种子默认仓库（`渝北仓库`，`is_default=1`）
- [x] **T0.4** `backend/db/stock.ts`：只读查询层——结存列表（支持编号/品牌/规格/色号筛选）、流水列表、DF 池占比统计。**本阶段不开放任何写入口**
- [x] **T0.5** `backend/db/permission.ts`：权限点常量枚举（5 个，含 `view.cost`）、读写用户权限、`assertPermission()` 校验 helper
- [x] **T0.6** **`maskCostFields()` / `maskCostFieldsAll()` 数据脱敏 helper**：无 `view.cost` 时把行上的 `costCents` / `costPrice` / `price` 置 `null`。在各 db 模块的 `mapRow` 出口统一调用，**不在各接口分散实现**。返回副本不就地改原对象（调用方可能还要拿它写库）
- [x] **T0.7** 权限变更即时生效：会话不长缓存权限，每次校验回查
- [x] **T0.8** `backend/db.ts` 加转发导出；`backend/models.ts` 加 `StockFilters` / `StockMovementFilters` / `UserPermissionInput`
- [x] **T0.9** `backend/server.ts`：`GET /api/stock/balances`、`GET /api/stock/movements`、`GET|PUT /api/users/:id/permissions`；`topics.add('stock')`
- [x] **T0.10** `src/services/dataSync.ts` 的 `DataSyncTopic` 加 `'stock'`；新建 `src/services/stockService.ts`；`src/types/index.ts` 加类型
- [x] **T0.11** `src/views/UserManagementView.vue`：权限列 + 权限编辑弹窗（5 个权限点，按「库存操作 / 销售操作 / 数据可见」分组）
- [x] **T0.12** **审核人数警告**：持有 `stock.inbound.approve` 的启用账号 < 2 时，权限设置页常驻提示「入库流程将无法完成」
- [x] **T0.14** `backend/stock-permission.test.ts`：建表幂等、色号非空/零数量/未知类型的 CHECK、过账幂等唯一索引、结存与统计、一致性审计（含「有流水无结存行」）、权限授予/撤销/整体替换、`assertPermission` 403 路径、禁用账号失权、审核人数统计、**`view.cost` 脱敏生效且不污染原对象**、权限清单自洽
- [x] **T0.15** 门禁自检：`vue-tsc --noEmit` ✅ 0 错误 · `npm test` ✅ 全通过 · `npm run build` ✅ 打包成功 · `audit:account-consistency` ⚠ 见下
- [x] **T0.16** 用户验收 → 合并（M0 随 M1 一并合入 main，权限体系自 2026-09-21 起在用）

> **T0.13 移至 M1**：前端列权限标记机制（列定义支持 `requiresPermission`，渲染时自动隐藏）在 M0 无处落地——M0 没有任何界面渲染成本列，库存台账是 M1 才建。后端脱敏（T0.6）已完成，前端这一半随台账一起做。
>
> **`audit:account-consistency` 退出码 2 的说明**：`debtDepositStatusMismatches: 4`，是 2026-08-12~13 的**存量数据**问题（欠款流水引用的定金仍是 `PENDING_DEDUCTION`），早于本次改动一个多月，与 M0 无关。M0 未触碰定金/欠款模块。按宪法「历史数据零篡改」不做处理，需要单独决定如何修复。
> 该脚本是复制 `procurement.db` 到临时库再跑的，**生产库未被改动**（`schema_version` 仍为 20260916，新表尚未创建——只有应用真正启动时才会迁移）。

---

## M1 · 盘点建账 + 库存台账 ✅ 已完成

> **交付后**：能盘点建账、能查库存、能追溯流水。这是期初库存的唯一来源。
> **Q1 已定**：Excel 导入与手工逐条**两种都做**。

- [x] **T1.1** ~~确认 Q1~~ 已定稿
- [x] **T1.2** `backend/schema.ts`：`stock_count_orders` + `stock_count_items` 建表 + 索引 + 抬版本号
- [x] **T1.3** **`postStockMovement()` 统一过账入口**（`backend/db/stock.ts`）：所有单据的库存变动都经此一处——写流水 + 回写 `stock_balances`。**后续所有单据类型共用，不得各写各的**
- [x] **T1.3b** **负库存策略校验挂在 `postStockMovement()` 内**：任何使 `(goods_id, color_code, warehouse_id)` 结存变负的过账，按全局策略拒绝 / 告警 / 放行。这样 M3 销售出库、M4 采购退货与**红冲入库单**自动继承校验，不会漏（见 plan §D9）
- [x] **T1.3c** 系统设置加「负库存策略」（`app_settings` 键 `stock_negative_policy`：不允许负库存 / 警告放行 / 不校验，默认警告放行）。**全局生效，不按客户区分**
- [x] **T1.4** 过账幂等：同一明细行只能过账一次（依赖 `idx_stock_mv_source` 唯一索引）
- [x] **T1.4b** `backend/db/stockCount.ts`：建盘点单、录入明细、提交过账（`OPENING` / `COUNT_ADJUST`）、作废
- [x] **T1.5** `backend/server.ts` 路由 + `src/services/stockCountService.ts` + 类型
- [x] **T1.6** `src/views/StockView.vue`（库存台账）：结存列表、编号/品牌/规格/色号筛选、**默认只看有结存的**（3161 条档案里仅 344 条有进货记录，全量展示会是三千行零）
- [x] **T1.7** 台账顶部指标条：总编号数、总结存量、**DF 池占比**（见 plan §2 D1 运营风险）
- [x] **T1.8** `[P]` 流水下钻抽屉：点结存行 → 侧滑显示该 `(编号,色号)` 的全部流水（遵守宪法 §V 三级容器：查阅用 Drawer）
- [x] **T1.9a** 盘点录入 · **Excel 批量导入**（期初 344 行主力）：列 `编号/色号/实盘数量`，色号留空归 `DF`；复用现有 `readDelimitedRows`（`src/utils/excel.ts`，`SupplierView`/`GoodsView` 已在用）
- [x] **T1.9b** 导入预检：匹配成功 / 编号不存在 / 数量非法 / 重复行 / 色号留空 五类分别计数并列出样本，**不匹配的不静默丢弃**
  > 实际实现是「列出来 + 说明这些行不会被导入」，**没有做「就地建档」的内联动作**——
  > 建档要填品牌/规格/单位/供应商，塞进导入预检弹窗会让这个界面变成第二个商品档案页。
  > 用户需先去商品资料库建档再重新导入。若实际用起来嫌绕，M2 再补内联建档。
- [x] **T1.9c** 盘点录入 · **手工逐条**（日常盘点）：编号回车识别，**账面数实时带出并当场算差异**
- [x] **T1.9d** 前端按权限隐藏成本列（**从 M0 移入**）：`usePermissions()` 组合式函数 + 列上 `v-if="canViewCost"`。后端脱敏已在 M0 完成（`maskCostFields`），这是前端那一半
  > **没有做通用的 `requiresPermission` 列定义机制**——全项目目前只有「最近进价」一列需要按权限隐藏，
  > 为一列造一套声明式框架是过度设计。等 M6 成本/毛利列多起来再抽。
- [x] **T1.10** `src/router/index.ts` 加 `/stock`、`/stock-counts` 路由 + `src/config/navigation.ts` 加「库存台账」入口
  > 计划里写的 `ProcurementTopNav.vue` 是个**已经不再被渲染的旧组件**（`App.vue` 用的是 `AppSidebar`，
  > 数据源是 `config/navigation.ts`）。后续里程碑加导航项都改到 `navigation.ts`。
- [x] **T1.11** `backend/stock-count.test.ts` + **`backend/stock-api.test.ts`**：过账正确性、重复过账被拒、结存 = 流水 SUM、负库存三策略、账面数快照语义、整单回滚、导入预检四类问题、路由顺序、权限 403、`view.cost` 在 HTTP 边界脱敏
- [x] **T1.12** 门禁自检：`vue-tsc` ✅ 0 错误 · `npm test` ✅ 全通过 · `npm run build` ✅ 打包成功（仅剩既有的 chunk 体积告警）
- [x] **T1.13** 用户验收 → 合并（2026-09-21）→ **用户线下执行实物盘点建账（待办）**
  > 验收中发现手工录入缺「编号回车识别」，已补（commit 694144d）：回车模糊搜 → 唯一命中带出规格/单位/账面数、多候选开选择器、未命中就地红框提示；识别前不允许加入明细。

---

## M2 · 采购入库审核流（两步走核心） ✅ 已完成

> **交付后**：库存能进。提交采购单 → 持 `stock.inbound.approve` 的他人审核过账 → 库存增加。
> **布局已定：方案 A** · 分组表格 + 行内录入 + 整组一键通过。
> **Q4 已定**：切换日之前的 520 条一次性历史冻结；切换日 = M2 上线当日，无需提前指定。

- [x] **T2.1** ~~确认 Q4~~ 已定稿
- [x] **T2.2** `backend/schema.ts`：`purchase_records` 加列 `received_qty` / `submit_status` / `submitted_by` / `submitted_at` / `reject_reason` / `intended_ledger_id`；新建 `stock_inbound_orders` + `stock_inbound_items`（后者带 `CHECK (received_qty = ordered_qty OR TRIM(diff_reason) <> '')`，差异原因在表上就锁死）；抬版本号至 `20260923`
- [x] **T2.3** 历史数据处理：切换日之前的 520 条记录一次性置为「历史冻结」（不进审核流、不产生库存流水），幂等可重跑
- [x] **T2.4** `backend/db/stockInbound.ts`：待审队列查询、**审核过账**（写 `PURCHASE_IN` 流水 + **累加** `received_qty` + 更新 `stock_status`）、驳回（带原因）。可入库上限由 `inboundCapOf()` 统一裁决，见 T2.15
- [x] **T2.5** **职责分离后端校验**：比对 `submitted_by` 与当前登录 id，相同则 `403`。与角色无关，不靠前端藏按钮
- [x] **T2.5b** 提交时预检：若系统中无「其他持有审核权的启用账号」，提示「提交后无人可审」，但**不阻止提交**（阻止会让单子丢失）
- [x] **T2.6** 审核幂等：复用 `command_receipts`（`command_id` + `request_hash`），防网络抖动重复入库
- [x] **T2.7** 现有进货管理加「提交入库」动作 + 未审核前可撤回（改 `PurchaseWorkspace.vue` / `usePurchaseRecordActions.ts`）
- [x] **T2.8** `stock_status` 改由审核结果驱动，**移除手工点击切换**（现 `usePurchaseRecordActions.ts:45` 的 0→1→2 循环）
- [x] **T2.9** 待入库队列页面（角色 B）+ 审核表单：逐行录**实收数量 / 色号 / 仓库**。默认值预填（实收量=**本次可入库量**、色号=`DF`、仓库=主仓）以压缩每日操作负担（实测每天约 5 组 / 7 行）
- [x] **T2.10** `[P]` 批量通过：整单一次过账（同样受职责分离与幂等约束）
- [x] **T2.11** `intended_ledger_id` 地址绑定：进货录入时关联地址账本；447 条有地址记录中 147 条可精确匹配（33%），其余走模糊建议 + 人工绑定一次永久生效
- [x] **T2.12** `backend/stock-inbound.test.ts`：分组正确性、提交/撤回、**自审被拒且返 403**、差异原因必填、超量被拒、跨供应商混单被拒、过账后库存=实收量、结存=流水 SUM、不可重复过账、驳回与重新提交、要货客户精确/模糊匹配与解绑
- [x] **T2.13** 门禁自检：`vue-tsc` ✅ 0 错误 · `npm test` ✅ 全通过 · `npm run build` ✅ 打包成功（仅剩既有 chunk 体积告警）
- [x] **T2.15** **备货型采购单接入入库审核**（验收中发现的缺口，commit `5862938`）—— 见下方补记
- [x] **T2.16** 空队列与不可提交时的原因说明（验收中发现，commit `b004a18`）—— 见下方补记
- [x] **T2.14** 用户验收 → 合并（2026-09-22，随 M3 一并合入 main）
  > 待入库审核从 9/21 起实际使用至今，期间报出的两个问题（空队列无提示、备货型未接入审核）已在 T2.15 / T2.16 修复并复验。

### 验收中补做的两项

#### T2.15 备货型采购单接入入库审核（方案 B）

**问题**：M2 只做了直发型。备货型（`purchase_records.order_id` 非空）**整条线都不进库存**——向供应商开单 → 分批提货 → 货到仓库 → 库存一动不动。

三个证据：

| 位置 | 事实 |
|---|---|
| `PurchaseOrderTable.vue` | 零入库接线，只有「登记提货」 |
| `backend/db/purchase.ts:39` | `WHERE pr.order_id IS NULL` —— 备货型明细永远进不了直发列表，也就拿不到那个「提交入库」按钮 |
| `backend/db/purchaseOrder.ts` `createPurchasePickup` | 不调 `postStockMovement`，提货只回写 `picked_qty` |

当时盯着 503 条直发记录（占 97%）做，漏了 17 条备货型明细。**但备货型恰恰是真正进自己仓库的那部分，直发才是过路货。**

**选型**：方案 B「提货后再提交入库审核」，与直发型同一套两步走。
放弃方案 A「提货即入库」的理由：A 会让库存有两个来源（提货流水 + 入库单），M4 的退货/红冲和 M6 的对账脚本都要分别处理两种；B 保住了职责分离，所有库存增加只有**一个入口**。代价是多一步操作。

**核心抽象** `inboundCapOf()`（`backend/db/stockInbound.ts`）—— 可入库上限：

```
直发型（order_id IS NULL）= 开单量           货随单到，一次入完
备货型（order_id 非空）   = 已提货 − 已入库   只有提到手的货才能入库
```

> 这个口径只写一处，提交校验、过账校验、队列待入库量、统计全部从它取。
> **上限算错的后果是能入库的比实际到货的多**——库存凭空多出来，要到盘点才发现。

**随之而来的三处语义变化**（都是直发型没有的）：

1. **`received_qty` 改为累加**，不是覆盖。备货型一条明细分多次提货、多次入库；原来的覆盖写法第二次入库会把第一次抹掉。
2. **过账后状态分两种**：直发型一次入完即 `RECEIVED`（实收少于开单量是破损/少发，不会再补）；备货型没入满开单量则退回 `DRAFT`，等下批提货后可再提交——回草稿而不是留在待审，是因为这批货已经审完了。
3. **`stock_inbound_items.ordered_qty` 存「本次应入量」**，所以备货型的差异是「这批提的货少收了多少」，而不是跨多次提货的无意义数字。

**改动清单**：

- `backend/db/stockInbound.ts`：新增 `inboundCapOf()`；`submitPurchaseForInbound` 校验备货型必须已提货；`approveInbound` 上限/差异提示按类型区分、实收累加、状态分流；`rowToPendingLine` 带出 `orderId`/`pickedQty`，待入库量按新上限算；`getPendingInboundStats` 的 `pendingQty` 同步
- `backend/db/purchaseOrder.ts`：明细派生 `inboundableQty = 已提货 − 已入库`
- `src/components/purchase/PurchaseOrderTable.vue`：新增「入库」状态列 + 行内「提交入库 / 撤回」+ 明细头部整单提交；置灰时给**具体**原因（尚未提货 / 已全部入库 / 待审核中）
- `src/components/PurchaseWorkspace.vue`：`onSubmitInbound`/`onWithdrawInbound` 加 `reload` 参数，备货型刷 `loadOrders`（它会连带重拉展开中的明细）
- `src/styles/purchase-workspace.css`、`src/types/index.ts` 配套

**测试**（`backend/stock-inbound.test.ts` 第 13 段）：

```
没提货          → 提交被拒（'尚未提货'）
提 120 → 实收 200 → 被拒（'超过本次可入库量'，上限 120 而非开单量 300）
入 120          → 状态回「草稿」，received_qty = 120
没提新货再提交   → 被拒（'没有可入库的数量'）
提满 180 → 入库  → received_qty = 300（累加），状态「已入库」
结存 = 流水 SUM ✓
```

> 测试里的 `recordById` 改为**直查库**：`getPurchases` 过滤 `order_id IS NULL`，用它查不到备货型明细行。

#### T2.16 空队列与不可提交时的原因说明

**问题**：用户反馈「待入库审核里没有数据」。队列确实是空的（520 条存量记录全被冻结、仅 1 条草稿且从未提交），**行为是对的，但界面一个字都没解释**——在进货管理里勾选冻结记录时「提交入库」按钮静默不出现，看起来就像功能坏了。

**改动**：

- 勾选了但一条都提交不了时，显示带原因的提示片（历史冻结 / 已入库 / 退货行，分别说明）
- 空队列画出两步走流程，并说明冻结了多少条、切换日是哪天、为什么冻结；还有草稿可提交时给直接入口
- `getPendingInboundStats` 增加 `draftLines` / `legacyLines` / `cutoverDate`，让空状态讲事实而不是套话

> T2.16 里的「提交入库」按钮、草稿提示、`draftLines` 已随 T2.17 一并删除。

### 上线后的流程调整（2026-09-23，用户提出）

#### T2.17 去掉「提交入库」这一步 + 取消职责分离 + 已入库记录加锁

**用户的判断**：两个渠道（进货记录直发、采购单提货）进来的货**全部要入库**，「提交」没有选择空间，
只是多点一下；人手少，也没必要要求「提交人不得审核自己」。

**改动**：

- **没有提交这一步**。新增 `backend/db/inboundStatus.ts`，所有会改变可入库量的写入路径统一调
  `syncInboundStatus()`：新增/修改进货记录、登记/撤销提货（汇合点 `recalcPickedQty`）、改采购单明细。
  有可入库量就自动是待审核（1），没有就是 0。0 的含义从「草稿」变成「当前没有可入库的量」——
  备货型没提货 / 本批已审完等下一批，或退款行。
- **驳回后怎么回来**：被驳回的记录**改了关键字段**（编号、色号、数量、供应商、日期、单价）或重新登记/撤销提货，
  自动回到待审核并清掉驳回原因。只改付款、备注**不算**——否则标一下「已付款」就会让它原样回到队列。
- **取消职责分离**：持 `stock.inbound.approve` 即可审，包括自己录的单。`submitted_by` 列保留给历史单据，新单写 0。
  用户管理页「审核人不足 2 人」的警告改为「一个都没有」时才提示。
- **已入库的记录加锁**（用户反馈前端能删已入库记录，后端没拦）：
  · 进货记录：已入库后编号、规格、单位、色号、数量、供应商不能改，不能删；付款、备注、地址、单价照常可改。
    前端整行提交时没改的字段原样带上，所以**按值比较**而不是看字段是否出现；色号留空与 DF 视为同一值。
  · 备货型采购单：有行已入库时不能删整张单、不能换供应商；已入库行的编号/色号/单位不能改；
    撤销提货不能让已提量低于已入库量。开单量可以改大——已入满的行会重新打开，多订的部分提货后照常入库。
- **存量迁移** `autoQueuePurchaseDrafts`：一次性把改造前卡在 0 的记录按新规则判一遍，靠 `app_settings` 标记只跑一次
  （每次启动都扫会把备货型本批少收的量反复塞回队列）。排在 `freezeLegacyPurchaseRecords` 之后。
- 删除接口 `/api/stock-inbound/submit`、`/withdraw` 及 `countOtherApprovers`；前端删掉提交/撤回按钮。
  空队列提示改成解释「新流程不用提交」，`draftLines` 换成 `awaitingPickupLines`（备货型还在等提货的行数）。

**生产库上已经发生的事**：开发中用户的开发版应用在 09:41:53 热重启，把这个一次性迁移跑到了 `procurement.db` 上。
实际效果只有 549（SG1533，直发）0 → 1；545、546（采购单 #8）一片都没提货，按规则留在 0。标记已置，不会再跑。

**测试**：`backend/stock-inbound.test.ts` 按新流程重写（13 组），新增录入即进队列、改付款不解除驳回、
修正后自动回队列、已入库加锁（含整行原值提交不被误拦）、采购单删改限制、改大开单量后重新打开、
迁移只跑一次。

#### T2.18 短收当场结清（用户验收 T2.17 时发现）

**问题**：备货型提 140 收 138（破损）后，这一行永远停在「等下批提货」——提货早就提完了，不存在下一批。
差额 2 片一直挂在「已提 − 已入」里：记录永远到不了已入库，改一下采购单还会让这 2 片并不存在的货
重新冒进待入库队列。（此前我把它记成「只是多操作一步」，判断轻了。）

**用户的决定**：短收只在**入库单详情**里显示（已有「差异 + 原因」），进货记录和采购单上不加标识；
**钱只标记，线下处理**，不动任何金额。

**改动**：`purchase_records` 加内部列 `short_qty`（累计短收，界面不显示，schema 升到 `20260926`）。
审核时本批应收 − 实收的差额当场记进去；可入库量 = 应收上限 − 已入 − 短收；
备货型「已入 + 短收 ≥ 开单量」即了结为已入库。采购单明细的 `inboundableQty` 改为直接调 `inboundCapOf`，
不再另写一遍公式。一次性迁移 `backfillPurchaseShortQty` 从入库单明细（仅 `doc_type = 'IN'`）回填存量短收。

**生产库**：`short_qty` 列与版本升级已生效（升级前自动备份 `procurement-migration-v20260925-20260923-111333.db`）；
回填迁移写入时应用已关闭，**下次启动时执行**。预计 551 回填短收 2、550 回填 50，其余无短收。

---

## M3 · 销售出库单 ★业务闭环 ✅ 已完成（2026-09-22 验收通过）

> **交付后**：库存能出，进销存闭环成立。
> **Q2 已定**：客户价位优先，未指定则取最近成交价（见 plan §D8）。
> **价位存法已定**（2026-09-22）：**价格表**，档数可增，不是 `price_a`/`price_b` 两个定长字段。
> **Q3 已定**：负库存策略放系统设置，可配（见 plan §D9）。

- [x] **T3.1** ~~确认 Q2、Q3~~ 已定稿
- [x] **T3.2** `backend/schema.ts`：`sales_orders` + `sales_order_items`；**`price_tiers` 价位字典 + `goods_prices` 价格表**；`debt_customers` 加 `price_tier`；种子预置 A/B 两档；版本号 `20260924`
  > 售价不加在 `goods` 上。**「该档没有行」= 未维护**，不要用 `price = 0` 表达——0 是合法价格（赠品/样品），混在一起就分不开。
- [x] **T3.3** `backend/db/sales.ts`：建单 / 改单 / 删单 / **过账出库**（写 `SALES_OUT` 流水 + 回写结存）
  > 与 `purchaseOrder.ts` 的三处差别：①挂 `debt_ledgers` 地址账本而不是客户（欠款按地址记，客户由账本反查，**不信前端传的 `customerId`**，只拿来校验）；②单价带 `price_source` 落到行上；③过账走 `postStockMovement()`，负库存策略与幂等自动继承。
  > **已过账不可改/删/重复过账**，只能走 M4 退货或红冲。
- [x] **T3.4** 单号生成：`XSCKD-YYYYMMDD-NNNN`，**草稿不占号，过账那一刻才分配**（废弃的草稿不在号段里留坑）。生成时同时避开 `account_entries.subject` 里已用掉的号——两边共用一个号段，现网已有 477 个 XSCKD 号
- [x] **T3.5** 客户 → 地址两层级联选择（`SalesOrderFormModal.vue`，复用 `FbSearchSelect.vue`）：选了客户才能选地址；**只有一个地址时自动选中**；换客户会提示已录明细的单价不会自动重算
- [x] **T3.6** 商品 + 色号选择控件：编号回车搜 → 单色号直接选中 / 多色号列出来挑 / 未命中就地红框。**零结存的色号照样列出但标灰**——隐藏会让录单员以为这个色号从来没进过货
- [x] **T3.7a** 商品档案加**各价位售价**录入（`GoodsFormModal.vue` 按 `price_tiers` 动态渲染 + CSV 导入按档位显示名/标识认列）。**与 `view.cost` 无关，是售价不是成本**
  > 新建商品要等拿到 `goodsId` 才能写价，所以模态框把售价随 `save` 事件的第三个参数交给 `GoodsView`，由它在 `createGoods` 之后单独写。售价写失败不回滚商品本身——档案已经建好了，补填一次就行。
  > **列表列未做**：需要后端在 `getGoods` 里按行带出各档价，且商品列表已经很宽。表单里能看能改，先不加列。
- [x] **T3.7b** 客户档案加「价位」选择（下拉取自 `price_tiers` 启用项 + 「未指定」）
  > 后端：`DebtCustomerInput.priceTier` → `createDebtCustomer` / `updateDebtCustomer` 写 `debt_customers.price_tier`，并对着 `price_tiers` 校验（不存在或已停用直接拒绝——写进一个无效码，取价会静默落层，用户看不出「指定的价为什么没生效」）。
  > **`undefined` = 不改动，空串 = 显式清除**，两者必须分开：`CustomerView` 改手机号那条路径不传这个字段，兜底成空串会把客户的价位悄悄抹掉。已补回归测试。
- [x] **T3.7c** 系统设置加**价位维护**（`InventorySettingsPanel.vue`：增删改档位、就地改显示名、停用/启用，并显示各档被多少商品/客户引用）
  > 停用而不是删除：已被商品或客户引用的档位删掉会留下悬空引用。被引用时删除按钮直接禁用，后端也会拒。
  > 顺带补了 **M1 遗漏的「负库存策略」界面**——`getStockNegativePolicy` / `setStockNegativePolicy` 从 M1 起就有服务层，但全项目没有任何界面能改它，等于策略锁死在默认值上。M3 是它第一次真正生效（销售出库），所以一并补在同一个面板里。
- [x] **T3.7d** **取价逻辑**（`backend/db/pricing.ts` · `resolvePrice`）：客户有价位 → `goods_prices` 该 (编号, 价位) 的价；**没有行 = 未维护，落回成交价链**；无价位 → 该客户×编号最近价 → 全局最近价 → 留空手填。粒度 `(客户, 编号)`，色号不参与。**停用的档位退出取价链，但已有数据保持可查**
- [x] **T3.7e** **指定价位客户的成交记录不参与「最近成交价」计算**，避免两套定价机制互相污染（`lastDealPrice()` 全局口径里 `COALESCE(c.price_tier,'') = ''`）
- [x] **T3.7f** 取价**必须显示来源**：录入区一个 chip 写着这个价哪来的，明细表有独立的「价格来源」列，来源随行落库（`price_source` / `price_source_note`）。取不到价时**留空不填 0**——0 是合法售价（赠品），和「系统没查到」必须能分开
- [x] **T3.7g** 手改单价只影响本单：录入区改价或明细行内改价，来源立刻转 `MANUAL`，**不回写 `goods_prices`**。表单底部常驻一句说明
- [x] **T3.8** 销售单列表页（`SalesOrderView.vue`）+ 编辑弹窗（`SalesOrderFormModal.vue`）
  > 已过账/已作废的单用同一个弹窗只读打开，与 `StockCountView` 的做法一致。原计划的「单据全貌用 Drawer」没有另起一个 Drawer——同一张单在两种壳里显示两套布局，维护成本翻倍而信息量相同；**这一条偏离了宪法 §V 的字面要求，验收时请确认是否接受**。
  > 草稿列的单号显示「未分配」而不是留空——空单元格看着像数据丢了。
- [x] **T3.9** `[P]` `intended_ledger_id` 反向带出：待入库队列里凡是绑过「谁要的货」的行都多一个「开单」按钮，跳到 `/sales-orders?ledgerId=N` 直接开一张预填好客户+地址的草稿
  > 只传 `ledgerId`，客户由账本反查——与后端建单口径一致，不会出现挂错客户的单。
  > 本页 `keepAlive`，所以除了 `onMounted` 还 watch 了 `route.query`，否则第二次点「开单」不会有反应。
- [x] **T3.10** 与欠款的联动：过账成功后弹一次「同时记一笔欠款？」，**预填 + 人工确认，不自动写账**
  > 出库和欠款是两件事：赊销要记、现结不记，只有人知道是哪种。自动写会让现结的单平白多一笔欠款，而欠款账要拿去跟客户对账，错一笔就得人工翻。
  > 走地址账本的常规接口（`createDebtTransaction`），**不碰每日流水**——那边有整数分、单事务原子性和日 revision 并发控制。记账失败不影响已过账的出库单，提示里明说。
- [x] **T3.11** `backend/sales.test.ts`（15 组）+ `backend/sales-api.test.ts`（9 组），已接入 `npm test`
  > 单元层：草稿不占号、客户由账本反查、过账扣库存、超卖按策略处理（FORBID 拒绝并整单回滚 / WARN 放行并报转负行）、已过账不可改删、取价四层链、停用档位退出取价、价位客户不污染散客成交价、删草稿不在号段留坑。
  > API 层：路由顺序（`/stats`、`/goods`、`/resolve-price` 不被 `:id` 吃掉；`/api/goods/:id/prices` 不被 `PUT /api/goods/:id` 吃掉）、`stock.outbound.create` 后端实拦。
  > **过账时发现的真 bug**：`normalizeHead` 里 `readPositiveNumber(x) ?? Number(before ?? 0) ?? getDefault()` 的 `??` 链永远走不到第三段（`Number(undefined ?? 0)` 是 `0`，不是 nullish），`warehouse_id` 落成 0 直接撞外键。已改成 `||`。
- [x] **T3.12** 门禁自检：`vue-tsc --noEmit` ✅ 0 错误 · `npm test` ✅ 全通过（含新增 24 组）· `vite build` ✅ 打包成功（仅剩既有 chunk 体积告警）· `audit:account-consistency` ⚠ 仍是 `debtDepositStatusMismatches: 4`
  > 那 4 条是 2026-08-12~13 的存量问题，M0 起就在，M3 未触碰定金/欠款的历史数据。按宪法「历史数据零篡改」不处理。
- [x] **T3.13** 用户验收 → 合并（2026-09-22）

### 验收中发现并修复的一项

#### 销售单能挂到已归档账本上，过账后欠款记不进去（commit `bc553a1` / `e4e15e7`）

用户实测：点过账后提示记欠款，选了记账却记不进账本。

**根因是两个模块口径不一致**，不在弹窗也不在接口：`createDebtTransaction` 拒绝给
已归档账本记账，而 `sales.ts` 建单时根本不看账本状态。结果是库存已经扣了、欠款
记不上，而出库不可撤销——只能再开一张退货单。用户那张单挂的是 `id=108`
「测试地址ABCD」，状态 `ARCHIVED`。

修复分三层：
- **后端** `normalizeHead` 把已归档账本挡在**建单**这一步，和欠款模块同一个口径。
  防的是绕过界面直接调接口。
- **前端** `loadSelectableLedgers()` 在**加载时**就滤掉归档地址，三处加载点统一走它。
  唯一例外是打开已有单据时保留本单自己挂的账本——它可能是后来才归档的，滤掉
  会让历史单的送货地址整个空掉。
- **待入库队列反向带出**时若当初登记的地址已归档则不预填，直接说明原因。

**这条 bug 没被提前发现的直接原因是 T3.10 当时只写了代码没写测试。**已补
接口层覆盖（过账 → 记欠款 → 能在账本流水里查到）与建单拒绝归档账本的回归测试。

### 验收时确认接受的两处偏离

- **T3.8 没有另做 Drawer**：已过账/已作废的单用同一个编辑弹窗只读打开，与
  `StockCountView` 一致。计划里写的是「单据全貌用 Drawer」（宪法 §V），改为
  单壳只读——同一张单在两种壳里显示两套布局，维护成本翻倍而信息量相同。
- **T3.7a 的「列表列」未做**：商品列表显示各档售价需要后端在 `getGoods` 里按行
  带出价格，且该列表已经很宽。表单里能看能改，先不加列。

**遗留数据**：`XSCKD-20260922-0001`（¥450）与 `-0002`（¥2025），客户「测试零售客户」，
已过账、库存已扣、欠款未记。属测试数据，未处理；若要补账需先恢复该地址账本。

---

## M4 · 退货 + 红冲 ✅ 开发完成（待验收）

> **交付后**：异常可处理。开错的单能作废，发出去又退回来的货能入账。
> **形态按 TP.6 原型定稿**：退货沿用出库单形态换号段，红冲整单反向冲销。

- [x] **T4.1** 销售退货单（`XSTHD` 号段）：写 `SALES_RETURN_IN` 流水，库存回补
  > **必须从原单引用，不允许凭空开**——否则退货量、单价、色号都无从校验。
  > 退货量 ≤ 原单量 − 已退量（按**明细行**汇总，不是按单）；**色号必须退回原批次**、
  > 单价沿用原单价，换批次会让批次账乱掉、换单价退款额对不上。
  > 保存出来是草稿，仍走 `postSalesOrder()` 过账——负库存策略与幂等在那一条路径上。
- [x] **T4.2** 采购退货单（`CGTHD` 号段）：写 `PURCHASE_RETURN_OUT` 流水，库存扣减
  > 和入库单一样**没有草稿态**：建单即过账，由权限而不是二次审核约束。
  > 录入界面逐行摆出**当前结存**——退货量可以超过结存（那批货卖掉一部分了），
  > 但超了就会打负，得先说清楚而不是过账后才发现。
- [x] **T4.3** 红冲机制：不物理删除已过账单据，生成反向冲销单（`原单号-R`）并互相指向
  > 「已红冲」用 `reversed_by_id` 列表达而不是新增 status 值：SQLite 改不动 CHECK 约束，
  > 而且语义上原单确实仍是「已过账」——它发生过，只是被冲掉了。
  > **只能整单冲**。销售与采购共用 `ReversalConfirmModal.vue`，确认前摆出三件事：
  > 会生成哪张反向单、每行的库存变动、**关联的欠款不会自动撤销**（可能已被部分收款核销过）。
- [x] **T4.3b** **红冲采购入库单时的负库存拦截**：拦截由 `postStockMovement()` 统一校验自动覆盖（T1.3b），
  本里程碑只补测试与文案。已验证：货卖掉 100 片只剩 20，再红冲当初 120 片的入库单——
  严格模式下被拒**且整单回滚**（不留半张冲销单），警告模式下放行并把转负的行报回来。
  预检逐行给出 `balanceQty` 与 `willGoNegative`，弹窗整体转为警告态。
- [x] **T4.4** `backend/stock-return.test.ts`（19 组），已接入 `npm test`
  > 覆盖：退货引用约束、逐行限额与累计、全额退货后结存回到原值、退货单不能再退、
  > 红冲不可重复、草稿不该红冲、原因必填、两张单互相指向、原单永久只读、
  > 列表按 `doc_type` 分流、**统计口径（退货计负、红冲与被冲原单都不计）**、
  > 红冲被拒后整单回滚、**结存恒等于流水 SUM**。
- [x] **T4.5** 门禁自检：`vue-tsc` ✅ 0 错误 · `npm test` ✅ 36 个文件全通过 · `vite build` ✅ 成功 ·
  `audit:account-consistency` ⚠ 仍是 2026-08 的 4 条存量 `debtDepositStatusMismatches`
- [ ] **T4.6** 用户验收 → 合并
  > 验收重点：①对一张已过账的出库单开部分退货 → 过账 → 确认库存回补、可退量递减；
  > ②红冲另一张出库单 → 确认原单标「已红冲」且退货/红冲按钮消失、冲销单号是 `原单号-R`；
  > ③到「入库单台账」对一张入库单开采购退货 → 确认库存扣减；
  > ④把某编号的货卖掉大部分，再红冲它的入库单 → 确认预检标红、严格模式下被拒。

### M4 顺带补的一项

**入库单台账（`src/views/InboundOrderView.vue`）** —— 入库单从 M2 审核通过那一刻起就存在，
但此前**全项目没有任何界面能看到它们**（`getInboundOrders` 服务层从 M2 就有，没有视图消费）。
查一次入库记录只能去翻库存流水。采购退货必须引用原入库单，所以这个页面既补了 M2 的缺口，
也是 M4 采购侧的唯一入口。含三种单据分页签 + 明细抽屉。

### 新增权限点 `stock.reverse`

红冲影响面最大：整单反转 + 原单永久只读 + 不计入销售统计，给错人会让报表失真。
**没有并进 `stock.adjust`**。三个动作的权限分配：
销售退货过账 → `stock.inbound.approve`（货回库里）；
采购退货过账 → `stock.outbound.create`（货出库）；
红冲 → `stock.reverse`。
权限列表是后端驱动的（`getPermissionDefinitions` 读 `PERMISSION_DEFINITIONS`），
所以「红冲单据」自动出现在权限编辑弹窗里，前端零改动——这正是 M0 把权限点做成行数据的收益。

### 顺带堵上的一个号段隐患

`buildSalesNo` 原来只避开 `sales_orders` 与 `account_entries.subject`，**没避开
`debt_transactions.order_no`**。那边有唯一性校验（`assertUniqueDebtOrderNo`），撞上会让
「过账后记一笔欠款」被拒——而那时库存已经扣了，退不回去。与 M3 验收时那个已归档账本的
bug 是同一类：两个模块对同一份数据的口径不一致。

---

## M5 · 单据打印

- [ ] **T5.1** 销售出库单打印模板：复用 `src/services/quoteService.ts` 的 PDF 导出链路
- [ ] **T5.2** `[P]` 采购入库单打印模板
- [ ] **T5.3** 打印字段走查：单号、客户、地址、经手人、日期、明细（编号/规格/色号/单位/数量/单价/金额）、合计、备注
- [ ] **T5.4** 门禁自检 → 验收 → 合并

---

## M6 · 进销存报表 + 对账 + 成本

- [ ] **T6.1** 进销存汇总表：期初 + 本期入 − 本期出 = 期末，按编号/色号/时间段
- [ ] **T6.2** 对账脚本 `npm run audit:stock-consistency`：校验 `stock_balances` == `SUM(stock_movements)`，照抄 `scripts/audit-account-consistency.mjs` 的写法
- [ ] **T6.3** 负库存预警 + 呆滞品预警（长期无动销）
- [ ] **T6.4** 成本核算：启用 `stock_movements.cost_cents`（M0 已预留字段，无需回填历史），出库成本 + 毛利
- [ ] **T6.5** 门禁自检 → 验收 → 合并

---

## 决策清单（2026-09-21 全部定稿，无阻塞项）

| # | 决策 | 结论 |
|---|---|---|
| 队列布局 | M2 待入库队列 | ✅ 方案 A · 分组表格 + 行内录入 + 整组一键通过 |
| Q1 | 盘点录入方式 | ✅ 两种都做：Excel 导入（期初主力）+ 手工逐条（日常） |
| Q2 | 销售单价来源 | ✅ 客户价位 A/B 优先，未指定则取最近成交价（plan §D8） |
| Q3 | 负库存策略 | ✅ 全局开关，作用于所有编号，**不按客户区分**（plan §D9） |
| Q4 | 历史记录 | ✅ 切换日前 520 条一次性历史冻结；切换日 = M2 上线当日 |
| Q5 | 角色分配 | ✅ 不固定，由 `stock.inbound.approve` 权限决定（plan §D6） |
| 权限扩展 | 成本价可见性 | ✅ `view.cost` 在 M0 预埋，走统一脱敏出口（plan §D6） |

### 定稿带来的新增约束

- **上线初期没有成交价历史**（`account_entries` 只有金额无明细，`quote_items` 仅 5 张），M3 刚上线时取价必然落到「手填」，需跑一两周才有数据。**要提前告知录单员，否则会以为功能坏了。**
- **持审核权的账号必须 ≥ 2**，否则唯一审核员自己提交的单无人可审，入库流程卡死。M0 的 T0.12 常驻警告就是为这个。

---

## 每个里程碑的质量门禁

```
① npx vue-tsc --noEmit                              必须 0 错误
② npm test && npm run audit:account-consistency     必须 100% 通过
③ 视觉走查：本地苹方、等宽金额右对齐、32px 控件、三级容器、Dark Mode
④ npm run build                                     打包成功无告警
```
