# 规格换算表 · 改造备忘

日期：2026-09-06
分支：`feature-inventory`
用途：交给下一个 AI 做**开发计划**用的背景资料。这份文档只讲清楚「现状是什么、要改成什么、会碰到哪些地方、哪些还没定」，不是实施方案本身。

---

## 一、要解决的业务问题

瓷砖行业里，**规格决定换算关系**：一个规格对应「1 箱 = N 片 = M 重量（可能还有面积）」。

现在系统里规格只是一串自由文本（`600x600`），换算关系全在人脑子里：

- 采购按箱下单，但供货商报价、客户询价经常按**片**说话，得手工换算；
- 上车费按**箱**收（1 箱 1 元），如果哪天允许按片下单，费用就算不出来；
- 库存、送货、对账想按重量核，没有数据支撑。

目标：把规格做成**带换算关系的实体**，某个编号选定规格后，录 100 片能自动带出箱数和重量，采购/报价/销售复用同一套换算。

---

## 二、已经拍板的决策（2026-09-06 讨论结论）

1. **先做采购单费用，再做规格表** —— 费用功能已于本日落地（见第六节），规格表排在它后面。
2. **费用金额落库为事实**，不靠 `qty × rate` 现算。目的就是为了规格改造上线后，历史单据的金额不会被新口径重算。
3. **`purchase_records.fee_unit` 是给规格换算预留的口子**，当前恒等于行的 `unit`，没有任何换算逻辑。
4. **上车费的默认值不要挂在 `goods` 上**。上车费本质按箱收，跟着规格走（或供货商一口价）；挂到几千个商品编号上会变成重复维护。等规格表实体化后再补默认值来源。
5. **单据表里的 `spec` 文本一律不动**，它是下单当时的快照。规格实体化只在「主数据」层做。

---

## 三、现状盘点

### 3.1 数据库

| 位置 | 现状 |
|---|---|
| `backend/schema.ts:242` | `goods_specs (name TEXT PRIMARY KEY)` —— 纯字典表，只有名字，没有 id、没有换算 |
| `backend/schema.ts:238` | `goods_units (name TEXT PRIMARY KEY)` —— 同上，单位字典 |
| `backend/schema.ts:256` | `goods.spec` / `goods.spec_unit` —— 自由文本 |
| `backend/schema.ts:268` | `purchase_records.spec` —— 下单快照（直发进货 + 采购单明细共用这张表） |
| `backend/schema.ts:431` | `quote_items.specification` / `spec_unit` / `unit` —— 报价单快照 |
| `backend/schema.ts:505,509` | `idx_goods_spec`、`idx_goods_spec_id` 建在 `goods(spec)` 文本上 |

注意：`purchase_records` 没有 `spec_unit` 列，取值时靠 `LEFT JOIN goods g ON g.id = pr.goods_id` 现取（`backend/db.ts` 的 `getPurchaseOrder`、`getPurchases`）。这意味着**改了商品档案的 `spec_unit`，历史单据的显示会跟着变** —— 规格实体化时这个隐患要一起处理（要么补快照列，要么明确接受）。

### 3.2 后端读写点

- 字典 CRUD：`getGoodsSpecs` / `addGoodsSpec` / `deleteGoodsSpec`（`backend/db.ts:1642` 起），`goods_units` 同构。
- **自动登记**：`createGoods` / `updateGoods`（`backend/db.ts:1739`、`1793`）在保存商品时 `INSERT OR IGNORE INTO goods_specs`，也就是说字典是被商品资料"喂"出来的，从来没有人工维护过 —— 存量数据里大概率有大量拼写不一致的同义规格。
- 路由：`/api/goods-specs` GET/POST/DELETE（`backend/server.ts:1298`），`/api/goods-units` 同构。
- 重置数据：`backend/db.ts:4937` 的清库语句里有 `DELETE FROM goods_specs`，新表要一起加进去。

### 3.3 前端消费点

| 文件 | 用法 |
|---|---|
| `src/services/goodsService.ts:37` | `getGoodsSpecs()` 返回 `string[]` —— **所有下游都假设规格是字符串数组** |
| `src/components/goods/GoodsFormModal.vue:184` | 商品建档时可就地 `addGoodsSpec` 新增规格 |
| `src/views/GoodsView.vue:153` | 商品列表的规格筛选/下拉 |
| `src/composables/purchase/usePurchaseEntry.ts:412` | 直发进货录入，`loadGoodsMeta` 一次性拉 units + specs |
| `src/components/purchase/PurchaseOrderFormModal.vue` | 采购单弹窗，`goodsSpecs` 由 `PurchaseWorkspace` 透传 |
| `src/views/QuoteEditorView.vue:239,250` | 报价单编辑器，`reloadGoodsSpecs` |
| `src/domain/purchasePresentation.ts:96` | `formatPurchaseSpec(spec, specUnit)` —— 把 `600x600` + `mm` 拼成显示文本，**规格显示的唯一出口，换算函数应该放在它旁边** |
| `src/components/purchase/PurchaseRecordsTable.vue`、`PurchaseDetailDrawer.vue`、`PurchaseEntryPanel.vue`、`quote/QuotePrintSheet.vue` | 只读显示，跟着 `formatPurchaseSpec` 走 |
| `src/composables/purchase/usePurchaseCopyExport.ts` | 复制/导出 Excel 时的规格列 |

**关键约束**：`getGoodsSpecs(): Promise<string[]>` 这个签名一改，上面 6 个消费点全要动。建议新增 `getSpecProfiles()` 之类的新接口，让旧的字符串接口在过渡期继续可用，而不是一次性换掉。

---

## 四、目标模型（建议，未定稿）

### 4.1 规格实体表

```sql
CREATE TABLE goods_spec_profiles (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT NOT NULL UNIQUE,   -- 600x600，跟现在的 goods_specs.name 对齐
  spec_unit       TEXT NOT NULL DEFAULT '',  -- mm
  base_unit       TEXT NOT NULL DEFAULT '',  -- 计价/开单主单位，通常「箱」
  pieces_per_box  REAL NOT NULL DEFAULT 0,   -- 1 箱 = N 片
  weight_per_box  REAL NOT NULL DEFAULT 0,   -- 1 箱 = M kg
  area_per_box    REAL NOT NULL DEFAULT 0,   -- 1 箱 = ? ㎡（待确认要不要）
  remark          TEXT NOT NULL DEFAULT ''
);
```

- `goods` 加 `spec_id INTEGER NOT NULL DEFAULT 0`，**同时保留 `spec` / `spec_unit` 文本**（`spec_id = 0` 表示还没归类）。
- 老的 `goods_specs` 表**先不要删**：它是字典，新表是实体，过渡期可以并存，等所有写入点切到新表再废弃。

### 4.2 换算函数集中一处

必须只有一个实现，前后端共用同一套口径（前端 `src/domain/` 下新建 `specConversion.ts`，后端如果也要算就走同一份逻辑的移植，并写测试锁住）：

```
toBase(qty, fromUnit, profile) -> 箱数
fromBase(boxes, toUnit, profile) -> 片数 / 重量
```

规则要明确：**除不尽怎么办**（100 片 ÷ 每箱 7 片 = 14.28 箱 —— 是进位成整箱、还是允许小数箱？这直接影响金额），以及**四舍五入在哪一步做**。这是最容易埋 bug 的地方，见第七节待定问题。

### 4.3 单据侧

单据表**不引用 `spec_id`**，继续存文本快照。理由：单据是历史事实，规格档案后来改了不能倒灌历史。如果将来要在单据上按重量统计，再考虑给 `purchase_records` 补 `spec_snapshot_json` 一类的快照列，而不是引用。

---

## 五、迁移策略

1. **纯增量**：建新表 + 加列，不动任何现有列。
2. **回填**：`INSERT INTO goods_spec_profiles (name) SELECT DISTINCT spec FROM goods WHERE spec <> ''`，换算字段留 0；再按 `name` 精确匹配回写 `goods.spec_id`。
3. **未归类可见**：`spec_id = 0` 或换算字段为 0 的规格，要在设置页/商品页有一个"待完善"的入口，让人工逐个补 —— **不要试图自动猜换算关系**。
4. **降级可用**：换算字段为 0 时，UI 退回现在的行为（只能按主单位录入），不能报错、不能挡住开单。这条是硬要求，规格资料补全要几周，业务不能停。
5. 存量脏数据（`600X600`、`600*600`、带空格）需要人工合并，做一个"合并到已有规格"的操作即可，不要自动 fuzzy 合并。

---

## 六、与已落地的费用功能的接口

采购单费用已于本日实现（`backend/db.ts` 采购单区、`PurchaseOrderFormModal.vue`、`PurchaseOrderTable.vue`、`PurchaseOrderPaymentDialog.vue`、`PurchaseOrderMetrics.vue`）。规格改造要接上的点只有两个：

| 接口 | 现状 | 规格表落地后要做的 |
|---|---|---|
| `purchase_records.fee_unit` | 恒等于行的 `unit`，`fee_amount = qty × fee_rate` | 当 `fee_unit ≠ unit` 时，计费数量 = 换算后的数量（如按片下单、按箱收上车费：`fee_amount = toBase(qty, unit, profile) × fee_rate`）。**只影响新开的单**，历史行的 `fee_amount` 已落库，不许重算 |
| 上车费默认值 | 无，手填（同一张单第二行起沿用上一行费率） | 默认值挂到 `goods_spec_profiles`（或 `suppliers`）上，录入行识别到商品后自动带出 |

金额口径已经拆成 `totalAmount`（货款）/ `feeAmount` / `payableAmount`（应付），结清判定走应付。规格改造不要动这套口径。

---

## 七、对各模块的影响清单

| 模块 | 影响 | 风险 |
|---|---|---|
| **商品档案**（`GoodsFormModal` / `GoodsView`） | 规格从自由输入改成选择器 + "新建规格"；新建规格时要能填换算 | 中。就地新增规格的交互是现在建档主路径，不能变慢 |
| **设置页** | 需要新增「规格管理」页：列表 + 换算字段编辑 + 合并同义规格 | 中。现在根本没有这个页面，是纯新增 |
| **直发进货录入**（`usePurchaseEntry` / `PurchaseEntryPanel`） | 数量输入要支持切单位（箱/片/重量），带出换算结果 | 高。这是最高频的录入路径，任何回归都会立刻被感知 |
| **采购单**（`PurchaseOrderFormModal` / `PurchaseOrderTable`） | 同上，外加上车费按箱计费的接线 | 高。费用金额涉及钱 |
| **报价单**（`QuoteEditorView` / `QuotePrintSheet`） | 报价按片/按㎡是行业常态，换算带出后要能选打印口径 | 中高。PDF 列定义 `QuotePdfColumn` 可能要加"换算量"列 |
| **复制/导出**（`usePurchaseCopyExport`） | 导出列可能要加箱数/重量 | 低 |
| **规格显示**（`purchasePresentation.formatPurchaseSpec`） | 保持不变，换算是新函数，不要塞进这个格式化函数 | 低 |
| **`getGoodsSpecs()` 的 6 个调用方** | 签名不能直接改，新增接口并存 | 中。一次性换签名会同时动 4 个模块 |

---

## 八、待定问题（需要业务方拍板，别自己猜）

1. **除不尽怎么处理**：按片采购但箱数除不尽时，是进位成整箱、允许小数箱、还是禁止这样下单？金额按哪个数算？
2. **计价单位是否固定为箱**：会不会有商品本来就按片计价？如果会，`base_unit` 要按商品而不是按规格定。
3. **重量的用途**：只是展示，还是要参与运费/装车计算？如果参与，精度和取整规则要一起定。
4. **面积（㎡）要不要**：瓷砖报价常按㎡，要的话 `area_per_box` 现在就加进表里，比事后加列便宜。
5. **同一个规格名在不同品牌下换算不同**（如 `600x600` 有的一箱 4 片有的 3 片）—— 如果存在，换算关系就不能挂在规格名上，得挂在「品牌 + 规格」或直接挂商品。**这个问题会推翻第四节的表结构，必须最先确认。**
6. **`purchase_records` 没有 `spec_unit` 快照**（现在 JOIN 商品表现取），要不要借这次补上快照列。

---

## 九、建议的阶段划分

1. **阶段 0 · 确认第八节的问题 5**（换算挂规格还是挂商品）—— 表结构取决于它。
2. **阶段 1 · 数据层**：建 `goods_spec_profiles`、`goods.spec_id`、回填、新 API（`/api/spec-profiles` CRUD）。旧字典接口保持不变。
3. **阶段 2 · 设置页规格管理**：能看、能编换算、能合并同义规格。此时业务可以开始补资料。
4. **阶段 3 · 换算函数 + 单测**：`specConversion.ts` + 边界用例（除不尽、缺资料降级、0 值）。
5. **阶段 4 · 录入侧接线**：直发进货 → 采购单 → 报价单，一个一个来，每个都要保留"资料不全时退回旧行为"的分支。
6. **阶段 5 · 费用接线**：`fee_unit` 跨单位计费 + 上车费默认值。

---

## 十、不要做的事

- 不要把换算写进 `formatPurchaseSpec`，那是显示格式化函数。
- 不要重算任何历史单据的金额（`subtotal` / `fee_amount` / `pay_amount`）。
- 不要在阶段 1 就改 `getGoodsSpecs()` 的返回类型。
- 不要删 `goods_specs` 表，也不要在这一轮动 `quote_items` 的快照字段。
- 不要自动 fuzzy 合并同义规格，交给人工确认。
