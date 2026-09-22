# Implementation Plan: 进销存模块（库存内核 + 采购入库审核 + 销售出库）

> **Feature**: `002-inventory`
> **Type**: New Business Module（新增业务域，非视觉改造）
> **Governing Constitution**: [`.specify/memory/constitution.md`](file:///I:/Procurement%20Management/.specify/memory/constitution.md)
> **执行方式**: 全程由 Claude 完成开发；业务决策、验收、盘点建账由用户完成
> **创建日期**: 2026-09-21

---

## 1. 目标与边界

### 1.1 目标

在现有系统内新建一套**标准进销存**，替代外部进销存软件（来肯云商）的库存与开单职能。

### 1.2 明确不做（Out of Scope）

| 不做 | 原因 |
|---|---|
| 来肯云商数据迁移 / 接口对接 | 用户明确要求忽略其影响；期初库存靠盘点建账 |
| 多仓库调拨 | 当前单仓（渝北店），YAGNI |
| 完整 RBAC（角色管理界面、权限矩阵、继承） | 系统共 2 个用户，过度设计 |
| 批次启用开关（enable_batch） | 色号即批次，全局启用，无需开关 |
| 单位换算参与库存计算 | 换算规则会变，历史库存必须稳定 |
| 会员 / 积分 / 促销 | 业务不需要 |
| 移动加权成本核算 | 推迟至 M6；但流水表从第一天预留成本字段，避免日后回填 |

### 1.3 复用的现有主数据

| 主数据 | 表 | 现状 | 本模块需补 |
|---|---|---|---|
| 商品 | `goods` | 3161 条（**仅 344 条有过进货记录**，89% 为死档） | 售价走 `goods_prices` 价格表，不加列 |
| 供应商 | `suppliers` | 136 条 | 无 |
| 客户 | `debt_customers` | 105 条 | 无 |
| 地址账本 | `debt_ledgers` | 109 条 | 无 |
| 色号（批次） | `purchase_records.color_code` | 已存在，全链路 UI 已铺（录入/明细/列表/详情/导出） | 默认值 `DF` |

---

## 2. 核心建模决策（已定稿）

### D1 · 色号即批次，默认 `DF`，不建独立档案表

- 库存维度 = `(goods_id, color_code, warehouse_id)`
- `color_code TEXT NOT NULL DEFAULT 'DF'` + `CHECK (TRIM(color_code) <> '')`
- **不建 `goods_batches` 档案表**。色号清单由库存结存与流水自然派生；入库时可自由录入新色号，开单时从有结存的色号中选择。
- 现有 520 条进货记录中仅 9 条填了色号，其余 511 条在本模块语义下等同 `DF`。

> **为什么用哨兵值而不是允许为空**：SQLite 的 UNIQUE 索引中 NULL 互不相等，允许空会让 `(goods_id, color_code, warehouse_id)` 唯一约束在无色号行上失效，同一编号可插入无限条「无色号」结存。哨兵值让字段永远非空，该问题不存在。

> **运营风险（需可见性，非技术问题）**：`DF` 是混池。若大量货图省事进 `DF`，批次管理名存实亡。库存台账需常驻「DF 池占比」指标。

### D2 · 所有进货都入库（方案 C）

进货记录上的「工地地址」**不是**送货地址，而是「这批货是哪个客户要的」的线索。因此：

- 不区分直发 / 备货，**所有采购单统一走入库审核流**
- 入库后由销售出库单出库，形成完整闭环
- 代价（实测负载）：503 条直发型记录按「日期 × 供应商」分成 **341 组**，分布在 **71 天**里 → 角色 B **每天约审 5 组 / 7 行**，其中 **73% 的组只有 1 行**（248/341），最大一组 9 行。这是真实的新增工作量，但比逐单审核的直觉估计轻。

### D3 · 采购入库两步走 + 职责分离

> **角色不是固定的人，是权限的投影**（见 D6）。下图的「A / B」只是叙述方便：
> A = 任何能录进货记录的账号，B = 任何持有 `stock.inbound.approve` 的账号。

```
  角色 A（现有进货管理）            角色 B（进销存模块）
 ┌──────────────────┐            ┌─────────────────────┐
 │ 录入采购单        │            │  待入库队列          │
 │ 编号/数量/供应商  │ ──提交──▶  │  逐行核对实收量      │
 │ 工地地址(谁要的)  │            │  指定色号 + 仓库     │
 └──────────────────┘            │   [通过]   [驳回]    │
         │                       └─────┬───────┬───────┘
    可撤回(未审核前)                    ▼       ▼
                              写入库流水   退回 A 修改
                              库存 +N     （带驳回原因）
```

**硬规则**：采购单的发起人不得审核自己的单。在**后端**校验，不靠前端藏按钮——否则职责分离只是形式。

**审核动作是「过账」，不是「打勾」**：角色 B 必须录入 ①实收数量（可 ≠ 开单量）②色号 ③仓库。三者齐备才生成库存流水。所以审核界面是录入表单，不是确认按钮。

### D4 · 库存以流水为准，结存为冗余

- `stock_movements` 是唯一真相，`stock_balances` 是汇总冗余
- 每次过账后重算该 `(goods_id, color_code, warehouse_id)` 的 SUM 并回写
- 照抄现有 `purchase_records.picked_qty` 的回写模式（`backend/db/purchaseOrder.ts:433`），该模式已在生产验证

### D5 · 销售出库单：先选客户，再选客户名下地址

- 两层级联：`debt_customers`（105）→ `debt_ledgers`（109）
- 复用 `src/components/frappe/FbSearchSelect.vue`（带副标题的搜索下拉）

### D6 · 权限：薄权限表，非完整 RBAC；**角色由权限决定，不硬编码**

```sql
CREATE TABLE user_permissions (
  user_id        INTEGER NOT NULL,
  permission_key TEXT    NOT NULL,
  granted_at     TEXT    NOT NULL,
  PRIMARY KEY (user_id, permission_key)
);
```

**权限点是行数据，不是表结构** —— 这是本设计最重要的性质：加一个权限点 = 插一行，**不需要数据库迁移、不用抬 `CURRENT_SCHEMA_VERSION`**。若改用 `users` 表加布尔列，每加一个权限就是一次迁移。

#### 权限点清单（命名空间区分两类）

| key | 类型 | 含义 |
|---|---|---|
| `stock.inbound.approve` | 动作 | 审核采购入库，过账影响库存 |
| `stock.outbound.create` | 动作 | 开销售出库单 |
| `stock.count.approve` | 动作 | 审核盘点单、建账 |
| `stock.adjust` | 动作 | 手工调整库存，绕过单据 |
| `view.cost` | **数据可见** | 查看成本价 / 进价 |

#### 三类权限的扩展成本（回答"以后加权限麻烦吗"）

| 类型 | 例子 | 加一个新点的成本 |
|---|---|---|
| **动作权限** `xxx.yyy.zzz` | 审核入库、开单 | **极低**：加常量 + 勾选框 + 一行 `assertPermission()` |
| **数据可见权限** `view.*` | 看成本价、看毛利 | **中**：在数据出口统一脱敏 + 前端隐藏列 |
| 数据范围权限 | 只看自己的单、只看某仓库 | **高**：要改每个查询的 WHERE。**本期不做（YAGNI）** |

#### `view.cost` 必须在 M0 预埋，不能推迟

`cost_cents` 字段 M0 就建（见 D7），M2 入库即开始写值。若等 M6 做毛利时才加可见性控制，届时已有 4 个里程碑的接口在返回该字段，要回头逐个改。

**实现方式——在数据出口统一脱敏，而不是每个接口各写一遍：**

- 后端：每个 db 模块的行映射函数（如 `mapStockMovement`）末尾调一次 `maskByPermission(row, ctx)`，无 `view.cost` 则把 `costCents` / `costPrice` 置 `null`
- 前端：列定义带 `requiresPermission: 'view.cost'` 标记，表格渲染时自动隐藏该列
- 以后加「能否看毛利」= 加一个 `view.profit` 常量 + 脱敏函数多一行 + 列标记，不动任何表

**不要用 `is_system_admin` 冒充业务权限**——那会导致「要审核就得给超管」，附带获得改用户、删数据的能力，是权限放大。

#### 角色由权限决定，不是固定的人

系统里**不存在写死的「角色 A / 角色 B」**。审核员 = 任何持有 `stock.inbound.approve` 的账号。新增用户 C 并授予该权限，他立即成为审核员，无需改代码。

由此产生两条必须处理的推论：

1. **「提交人 ≠ 审核人」的校验与角色无关**，只比对 `submitted_by` 和当前登录用户 id。
2. **持有审核权的账号少于 2 个时，入库流程会卡死**（唯一审核员自己提交的单没人能审）。因此：
   - 权限设置页在「持有 `stock.inbound.approve` 的账号 < 2」时常驻警告
   - 采购单提交时，若当前无其他人可审，提示「提交后需其他账号审核，当前无可用审核人」
3. **权限变更即时生效**，不要求重新登录——会话中的权限不做长缓存，每次校验回查。

### D7 · 成本字段从第一天预留

`stock_movements.cost_cents INTEGER NOT NULL DEFAULT 0`（整数分，遵守项目全链路整数分底线）。入库时记录进价，出库暂不参与计算。M6 做毛利时无需回填历史流水。

---

## 3. 数据模型

### 3.1 库存内核

```sql
CREATE TABLE stock_movements (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  date           TEXT    NOT NULL,
  type           TEXT    NOT NULL,
  goods_id       INTEGER NOT NULL,
  code           TEXT    NOT NULL DEFAULT '',   -- 快照，不 JOIN 现取
  spec           TEXT    NOT NULL DEFAULT '',
  color_code     TEXT    NOT NULL DEFAULT 'DF',
  unit           TEXT    NOT NULL DEFAULT '',
  warehouse_id   INTEGER NOT NULL DEFAULT 1,
  qty            REAL    NOT NULL DEFAULT 0,    -- 入正出负
  cost_cents     INTEGER NOT NULL DEFAULT 0,    -- 预留，见 D7
  source_type    TEXT    NOT NULL DEFAULT '',
  source_line_id INTEGER NOT NULL DEFAULT 0,    -- 指向明细行，非单头
  operator_id    INTEGER NOT NULL DEFAULT 0,
  remark         TEXT    NOT NULL DEFAULT '',
  created_at     TEXT    NOT NULL,
  CHECK (date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  CHECK (TRIM(color_code) <> ''),
  CHECK (qty <> 0),
  CHECK (type IN ('OPENING','PURCHASE_IN','SALES_OUT','SALES_RETURN_IN',
                  'PURCHASE_RETURN_OUT','COUNT_ADJUST','MANUAL_ADJUST'))
);

-- 幂等：同一明细行只能过账一次
CREATE UNIQUE INDEX idx_stock_mv_source ON stock_movements(source_type, source_line_id)
  WHERE source_type <> '';

CREATE TABLE stock_balances (
  goods_id     INTEGER NOT NULL,
  color_code   TEXT    NOT NULL DEFAULT 'DF',
  warehouse_id INTEGER NOT NULL DEFAULT 1,
  qty          REAL    NOT NULL DEFAULT 0,
  updated_at   TEXT    NOT NULL,
  PRIMARY KEY (goods_id, color_code, warehouse_id)
);

CREATE TABLE warehouses (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT    NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  is_active  INTEGER NOT NULL DEFAULT 1,
  created_at TEXT    NOT NULL,
  CHECK (TRIM(name) <> ''), CHECK (is_default IN (0,1)), CHECK (is_active IN (0,1))
);
```

### 3.2 单据表（M2~M4 逐步建立）

- `stock_inbound_orders` + `stock_inbound_items`（采购入库单）
- `sales_orders` + `sales_order_items`（销售出库单，沿用 `XSCKD-YYYYMMDD-NNNN` 号段）
- `stock_count_orders` + `stock_count_items`（盘点单）
- 退货复用上述两组表，以 `type` 区分（`XSTHD` 号段）

### 3.3 对现有表的改动

| 表 | 加列 | 用途 |
|---|---|---|
| `purchase_records` | `received_qty REAL NOT NULL DEFAULT 0` | 已入库汇总，回写模式同 `picked_qty` |
| `purchase_records` | `submit_status INTEGER NOT NULL DEFAULT 0` | 0草稿 1待审 2已入库 3已驳回 |
| `purchase_records` | `intended_ledger_id INTEGER` | 「谁要的货」，见下方 §4 |
| `debt_customers` | `price_tier TEXT` | 指向 `price_tiers.code`；`NULL` = 未指定，走成交价（见 D8） |

> 售价**不加在 `goods` 上**——改用 `goods_prices(goods_id, tier, price)` 价格表，档数可增（见 D8）。
> `goods.price` 是**进价**，保留不动。原计划的 `goods.retail_price` / `price_a` / `price_b` 均已取消。


> `stock_status`（0/1/2）在切换日后改由审核结果驱动，**不再允许手工点击切换**。切换日之前的 520 条历史记录冻结，不进审核流，不产生库存流水。

---

## 4. 额外价值点：采购 → 入库 → 销售 的信息传递链

进货记录的 `address` 字段已经记录了「这批货是哪个客户要的」。将其升级为 `intended_ledger_id`（关联 `debt_ledgers`）后，入库完成、开销售单时可自动带出客户与地址——这正是最初「不用手动录入客户信息」诉求的落点。

**实测可行性**：447 条有地址的进货记录中，**147 条能精确匹配到现有地址账本（33%）**。因此：

- 自动带出按 33% 命中率设计，不能假设总能匹配
- 未匹配的走「模糊建议 + 人工绑定一次，此后永久生效」
- 绑定结果写回 `intended_ledger_id`，不依赖字符串再匹配

---

## 5. 里程碑

| # | 里程碑 | 交付后系统能做什么 | 可独立验收 |
|---|---|---|---|
| **M0** | 地基：权限 + 仓库 + 库存内核骨架 | 能区分角色；新表就绪（只读） | ✅ |
| **M1** | 盘点建账 + 库存台账 | 能盘点、能查库存、能追溯流水 | ✅ |
| **M2** | 采购入库审核流 | 库存能进（A 提交 → B 审核 → 过账） | ✅ |
| **M3** | 销售出库单 | **库存能出 —— 业务闭环** | ✅ |
| **M4** | 退货（采退/销退）+ 红冲 | 异常可处理 | ✅ |
| **M5** | 单据打印 | 客户能拿到单据 | ✅ |
| **M6** | 进销存报表 + 对账脚本 + 成本 | 能对账、能看毛利 | ✅ |

> **实话**：M3 之前系统无法独立运行（库存只进不出）。M0~M2 有阶段性价值（能盘点、能查库存、能规范入库），但真正闭环在 M3 结束。中途若要暂停，**M2 结束是唯一合理的暂停点**。

---

## 6. 每个里程碑的固定落地动作（9 处）

1. `backend/schema.ts` — 建表 SQL + 索引 + `COLUMN_MIGRATIONS` + 抬 `CURRENT_SCHEMA_VERSION`
2. `backend/db/stock*.ts` — 新模块，守住 `backend/db.ts` 顶部声明的无环依赖（`goods ← purchase ← stock`）
3. `backend/db.ts` — 加转发导出（该文件只转发不实现）
4. `backend/models.ts` — Input / Filters 类型
5. `backend/server.ts` — 路由 + `topics.add('stock')`
6. `src/services/dataSync.ts` — `DataSyncTopic` 加 `'stock'`
7. `src/services/stockService.ts` + `src/types/index.ts`
8. `src/views/` + `src/router/index.ts` + `src/components/layout/ProcurementTopNav.vue`
9. `backend/stock*.test.ts` — 每个模块都有配套测试，不破例

---

## 7. 质量门禁（每个里程碑交付前，宪法 §质量门禁）

```
① npx vue-tsc --noEmit                    必须 0 错误
② npm test && npm run audit:account-consistency   必须 100% 通过
③ 视觉走查：本地苹方、等宽金额右对齐、32px 控件、三级容器、Dark Mode
④ npm run build                           打包成功无告警
```

---

## 8. 风险

| 风险 | 严重度 | 缓解 |
|---|---|---|
| 角色 B 每日审核成为瓶颈（实测 5 组 / 7 行） | 中 | 队列按「日期 × 供应商」分组 = 一车货；整组一键通过；默认值全预填（实收量=开单量、色号=DF、仓库=主仓）。常态操作压到「扫一眼 → 点通过」 |
| `DF` 混池导致批次管理名存实亡 | 中 | 台账常驻「DF 池占比」指标；超阈值提醒 |
| 地址自动匹配仅 33% 命中 | 中 | 设计上不依赖自动匹配；人工绑定一次永久生效 |
| 盘点建账工作量 | 低 | 实际仅需处理 ~344 个有进货记录的编号，非 3161 条 |
| 超卖（先开单后补货） | **待定** | 见 §9 待决策 |

---

## 9. 决策定稿（2026-09-21 全部确认）

| # | 决策点 | 结论 |
|---|---|---|
| **M2 队列布局** | 三方案选型 | ✅ **方案 A · 分组表格 + 行内录入 + 整组一键通过** |
| **Q1** | 盘点录入方式 | ✅ **两种都做**：Excel 批量导入（期初 344 行主力）+ 手工逐条（日常盘点） |
| **Q2** | 销售单价来源 | ✅ **客户价位 A/B 优先，未指定则取最近成交价**，见 D8 |
| **Q3** | 负库存策略 | ✅ **全局开关**，作用于所有编号，**不按客户区分**，见 D9 |
| **Q4** | 历史记录处理 | ✅ **切换日之前的 520 条一次性置为「历史冻结」**。切换日 = M2 上线日，届时跑一次幂等脚本，无需提前指定 |
| **Q5** | 角色分配 | ✅ **不固定**，由权限决定。见 D6「角色由权限决定」 |

### D8 · 单价：客户价位优先，未指定则取最近成交价

> **2026-09-22 定稿**：价位改用**价格表**（可任意档数），不是原计划的
> `price_a` / `price_b` 两个定长字段。加一档只是插数据，不动表结构。
> 代价是多一张字典表和一套维护界面——M3 多约半天。

**两套定价机制并存，按客户分流：**

```
客户档案上指定了价位？
   │
   ├─ 是（A / B / …）─▶ ① goods_prices 里该 (编号, 价位) 的价
   │                        ↓ 没维护这一档
   │                   ② 该客户 × 该编号 最近成交价
   │                        ↓ 无
   │                   ③ 该编号全局最近成交价
   │                        ↓ 无
   │                   ④ 留空手填
   │
   └─ 否（散客）─────▶ 直接从 ② 开始
```

#### 两张表

```sql
-- 价位字典。档数可增，加一档 = 插一行，不动表结构。
-- 显示名落在这里而不是 app_settings：后者只能硬编码固定几个键，档数一变就不够用。
CREATE TABLE price_tiers (
  code       TEXT PRIMARY KEY,          -- 'A' / 'B' / 'C' …
  label      TEXT NOT NULL,             -- 「经销价」/「零售价」，开单员看的是这个
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active  INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

-- 商品在各价位上的售价。没有行 = 该档未维护，取价时落回成交价链。
-- 用「没有行」表达未维护，而不是存 0——0 是个合法价格，两者必须区分开。
CREATE TABLE goods_prices (
  goods_id   INTEGER NOT NULL,
  tier       TEXT    NOT NULL,
  price      REAL    NOT NULL DEFAULT 0,
  updated_at TEXT    NOT NULL,
  PRIMARY KEY (goods_id, tier),
  FOREIGN KEY (goods_id) REFERENCES goods(id) ON DELETE CASCADE,
  FOREIGN KEY (tier) REFERENCES price_tiers(code),
  CHECK (price >= 0)
);
```

| 承载 | 字段 | 说明 |
|---|---|---|
| 客户 `debt_customers` | `price_tier TEXT` | 指向 `price_tiers.code`；`NULL` = 未指定，走成交价 |

种子预置 `A`（「单价A」）、`B`（「单价B」）两档，保持开箱即用；用户可改名、可加档。

**取价粒度为 (客户, 编号)**，色号不参与——色号是批次，不影响定价。

#### 四条必须落实的规则

1. **该档没有行 = 未维护，落回成交价链。** 3161 个编号不可能全部维护所有档位。
   **不要用 `price = 0` 表达未维护**——0 是合法价格（赠品、样品），两者混在一起就分不开了。
2. **指定价位的客户，其成交记录不参与「最近成交价」的计算。** 否则一次手工改价会污染价位体系，两套机制互相侵蚀，跑半年后谁也说不清价是哪来的。
3. **允许开单时手改，但只影响本单。** 改价写进单据与操作日志，不回写 `goods_prices`。
4. **取价必须显示来源，不做静默预填。** 单价框旁显示 `经销价 ¥4.20` 或 `上次 ¥4.60 · 09-08 · 唐老师`，一眼能看出这个价从哪来、多久了。

#### 上线初期的取价现实

未指定价位的客户会直接落到第 ④ 层——成交价历史只能来自本模块自己产生的销售单
（现有 `account_entries` 只有金额无明细，`quote_items` 仅 5 张），M3 刚上线时**无任何历史价，需跑一两周才有数据**。
指定了价位且维护了该档价的客户不受此影响，这也是优先推进价位维护的理由。

### D9 · 负库存策略：全局开关，作用于所有编号

> **口径澄清（2026-09-21）**：规则是「**不允许出现负库存**」，不是「不允许超卖」。
> 前者范围更大——负库存可由多种操作产生，不止销售开单。**不按客户区分**，设置一旦开启对全部编号生效。

```
系统设置 › 进销存 › 库存校验
  ○ 不允许负库存   任何会使结存变负的过账一律拒绝
  ● 警告放行       红底标出 + 二次确认，允许产生负库存（默认）
  ○ 不校验         不推荐
```

全局策略存 `app_settings`，键 `stock_negative_policy`。**不在客户档案上做覆盖**。

#### 校验必须下沉到过账统一入口，不能散在各单据里

会让结存变负的操作有四类，散着写必然漏：

| 操作 | 是否可能致负 |
|---|---|
| 销售出库 | ✅ 库存不足仍开单 |
| 采购退货出库 | ✅ 退货量 > 当前结存（那批货已卖掉） |
| **红冲一张采购入库单** | ✅ **最易被忽略**——货已卖出后再冲销入库单 |
| 盘点调整 | ❌ 实盘数不会是负数 |

因此校验放在 `postStockMovement()` 这一层：**任何使 `(goods_id, color_code, warehouse_id)` 结存变负的过账，统一按策略拒绝或告警**。
好处是新增单据类型自动继承校验、策略变更只改一处。

该设置同时决定对账脚本里「负库存」一项是**硬失败**还是**警告**（见 M6）。

---

## 10. 分工

| 谁 | 做什么 |
|---|---|
| **Claude** | 全部开发：建表、后端、前端、测试、门禁自检、提交 |
| **用户** | 业务决策（§9 的 Q1~Q5）、每个里程碑的功能验收、M1 之后的实物盘点建账、切换日决定 |

### Git 工作流

- 每个里程碑一个 feature 分支：`feature/inventory-m0` … `feature/inventory-m6`
- 每个任务一个 commit，消息描述性（不用 "fix" / "update"）
- 里程碑结束跑完 4 道门禁 → 用户验收 → 合并 → 进入下一里程碑
- **开工前置**：当前工作区有未提交改动（`src/components.d.ts`、`src/components/frappe/FbSearchSelect.vue`、`src/views/SupplierView.vue`），需先提交或暂存

---

## 11. 界面原型

全部界面原型已完成，见 [`prototypes/index.html`](./prototypes/index.html)（浏览器直接打开）。

- 样式全部引用项目真实令牌 `src/styles/fluent-tokens.css`，不含硬编码色值——**原型即像素级准确，实现时是搬运而非翻译**
- 数据取自 `procurement.db` 真实记录（商品编号、色号、供应商、客户地址均为实际值）
- 每屏内嵌设计说明卡：蓝色 = 实现要点，橙色 = 风险，灰色 = 备选方案
- 多方案并列处（M2 审核队列 3 方案、M1 盘点录入 2 方案）标注了推荐项，需用户拍板

| 文件 | 覆盖界面 |
|---|---|
| `m0-permissions.html` | 用户管理权限列、权限编辑弹窗 |
| `m1-stock.html` | 库存台账、流水下钻抽屉、盘点单列表、盘点录入 ×2 方案 |
| `m2-inbound.html` | 待入库队列 ×3 方案、驳回弹窗、提交入库、入库单列表 + 详情抽屉 |
| `m3-sales.html` | 销售单列表、开单页、色号选择器 ×2 场景、客户→地址级联、详情抽屉 |
| `m4-returns.html` | 销售退货、采购退货、红冲确认、退货 vs 红冲选择指引 |
| `m5-print.html` | 销售出库单打印、采购入库单打印、打印设置 |
| `m6-reports.html` | 进销存汇总、预警看板、对账结果 |

---

## 12. 任务清单

见 [`tasks.md`](./tasks.md)。该文件是跨会话续接的唯一状态源——每完成一项打勾，下次会话读它即可恢复上下文。
