# 规格换算表 · 改造备忘

日期：2026-09-06 初版 / 2026-09-07 第二轮修订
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

### 2026-09-07 补充结论

6. **规格实体 = (尺寸, 片/箱, kg/箱) 三元组**，不是尺寸本身。同一个尺寸可以有多条规格：
   `600×600 · 4片/箱 · 28kg/箱` 和 `600×600 · 5片/箱 · 30kg/箱` 是两条独立记录。
   ∴ 第四节原来的 `name TEXT UNIQUE` 作废。
7. **编号（`goods`）唯一性是「供货商 + 编号」**。不同供货商各有自己的编号体系，汇总到本系统后编号会重复，重复不代表同款。换算关系挂在 `goods` 行上（通过 `spec_id`），不挂编号文本。
8. **换算的基准单位固定是「箱」**，不需要 `base_unit` 字段。录入单位由 `goods.unit` 决定。
9. **不做一次性回填，改用「默认继承」**：`goods.spec_id = 0` 表示跟随该尺寸的默认规格，`> 0` 表示人工显式绑定并永远覆盖默认。详见第五节。
10. **面积不存**。有尺寸和片/箱就能算，且当前业务没提这个需求。第八节原问题 4 作废。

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

## 四、目标模型

### 4.1 规格实体表

规格是 (尺寸, 片/箱, kg/箱) 三元组，同一尺寸可有多条：

```sql
CREATE TABLE goods_spec_profiles (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  size_text       TEXT    NOT NULL,            -- 600x600，与现在的 goods.spec 文本对齐
  spec_unit       TEXT    NOT NULL DEFAULT '', -- mm
  pieces_per_box  REAL    NOT NULL DEFAULT 0,  -- 1 箱 = N 片
  weight_per_box  REAL    NOT NULL DEFAULT 0,  -- 1 箱 = M kg
  is_default      INTEGER NOT NULL DEFAULT 0,  -- 该尺寸的默认规格
  remark          TEXT    NOT NULL DEFAULT ''
);

-- 同一尺寸下不允许出现完全相同的换算
CREATE UNIQUE INDEX idx_spec_profile_triple
  ON goods_spec_profiles(size_text, pieces_per_box, weight_per_box);
-- 每个尺寸最多一条默认（SQLite 部分唯一索引）
CREATE UNIQUE INDEX idx_spec_profile_default
  ON goods_spec_profiles(size_text) WHERE is_default = 1;
```

没有 `name UNIQUE`（同尺寸多条），没有 `base_unit`（箱就是基准），没有 `area_per_box`（可由尺寸 × 片数算出）。

- `goods` 加 `spec_id INTEGER NOT NULL DEFAULT 0`，**同时保留 `spec` / `spec_unit` 文本**。`spec_id` 的语义见 5.1，不是简单的「未归类」。
- 老的 `goods_specs` 表**先不要删**：它是字典，新表是实体，过渡期可以并存，等所有写入点切到新表再废弃。

**规格没有唯一可读名**，所以所有下拉、列表、选择器都必须显示复合标签 `600×600 · 4片/箱 · 28kg/箱`，只显示尺寸的话用户无法区分该选哪条。

### 4.2 换算函数集中一处

必须只有一个实现，前后端共用同一套口径（前端 `src/domain/` 下新建 `specConversion.ts`，后端如果也要算就走同一份逻辑的移植，并写测试锁住）：

```
toBox(qty, fromUnit, profile) -> 箱数
fromBox(boxes, toUnit, profile) -> 片数 / 重量
```

规则要明确：**除不尽怎么办**（100 片 ÷ 每箱 7 片 = 14.28 箱 —— 是进位成整箱、还是允许小数箱？这直接影响金额），以及**四舍五入在哪一步做**。这是最容易埋 bug 的地方，见第八节问题 1。

`profile` 为空（无规格资料）时所有函数必须返回「不可换算」，由调用方走降级分支，**不许抛错**。

### 4.3 单据侧

单据表**不引用 `spec_id`**，继续存文本快照。理由：单据是历史事实，规格档案后来改了不能倒灌历史。如果将来要在单据上按重量统计，再考虑给 `purchase_records` 补 `spec_snapshot_json` 一类的快照列，而不是引用。

---

## 五、迁移策略

### 5.1 默认继承，不做一次性回填

**不写迁移脚本刷 `goods.spec_id`。** `spec_id` 的语义是：

| 值 | 含义 | 解析方式 |
|---|---|---|
| `0` | 跟随该尺寸的默认规格 | 按 `goods.spec` 文本找 `size_text` 相同且 `is_default = 1` 的那条 |
| `> 0` | 人工显式绑定 | 直接取该条，**永远覆盖默认** |

这样做的理由：一次性回填是快照，用户改了默认还得再刷一次，而且第二次刷很容易冲掉这期间人工确认过的绑定。惰性继承没有迁移脚本、改默认立刻全局生效、人工绑定天然不受影响；尺寸文本脏（`600X600`）匹配不上默认时自然落到「无规格」→ 走降级，不会算错。

如果后来确实要让 `spec_id` 落实到每一行（比如为了避免文本 join），那条回填 SQL 必须带 `WHERE spec_id = 0`，**绝不覆盖非 0 的行**。

### 5.2 "跟随默认" vs "已确认" 必须可见

`spec_id` 的 0 / 非 0 本身就是这个标记，要在 UI 上体现：

- 商品列表规格列区别显示：`600×600 · 4片/箱（默认）` 灰色 vs 显式绑定的正常色。
- **待复核清单只列真正有歧义的**：某尺寸只有一条规格时，默认继承一定对，不需要人看；只有当某尺寸存在 ≥2 条规格时，「还有 N 个编号在跟随默认」才需要人工逐个确认。这能把复核量从「几千个编号」压到「有多种箱规的那几个尺寸」。

### 5.3 其余原则

1. **纯增量**：建新表 + 加列，不动任何现有列。
2. **降级可用**：解析不到规格、或换算字段为 0 时，UI 退回现在的行为（只能按主单位录入），不能报错、不能挡住开单。这条是硬要求，规格资料补全要几周，业务不能停。注意 `goods_id = 0`（编号查不到商品，`usePurchaseEntry` 的 `goodsLookupMiss` 分支）是常规路径不是边缘情况，降级必须覆盖它。
3. **批量改挂是必备功能**，不是优化项：几千个编号一个个点不现实。商品列表要能按 spec 文本筛出来、多选、批量设为某条规格。放在阶段 2 一起做，否则设置页交付了业务也没法开始补资料。
4. **合并和拆分都要有**：存量脏数据（`600X600`、`600*600`、带空格）需要"合并到已有规格"；反过来，发现某尺寸其实有两种箱规时需要"拆成两条并重新分配编号"。**都不要自动 fuzzy 处理，交给人工确认。**
5. **不要自动猜换算关系**。规格表从空表开始由人工建，宁可没有换算，也不要有错的换算 —— 错的换算会安静地算错钱。

---

## 六、与已落地的费用功能的接口

采购单费用已于 2026-09-06 实现（`backend/db.ts` 采购单区、`PurchaseOrderFormModal.vue`、`PurchaseOrderTable.vue`、`PurchaseOrderPaymentDialog.vue`、`PurchaseOrderMetrics.vue`）。规格改造要接上的点只有两个：

| 接口 | 现状 | 规格表落地后要做的 |
|---|---|---|
| `purchase_records.fee_unit` | 恒等于行的 `unit`，`fee_amount = qty × fee_rate` | 当 `fee_unit ≠ unit` 时，计费数量 = 换算后的数量（如按片下单、按箱收上车费：`fee_amount = toBox(qty, unit, profile) × fee_rate`）。**只影响新开的单**，历史行的 `fee_amount` 已落库，不许重算 |
| 上车费默认值 | 无，手填（同一张单第二行起沿用上一行费率） | 默认值挂到 `goods_spec_profiles`（或 `suppliers`）上，录入行识别到商品后自动带出 |

金额口径已经拆成 `totalAmount`（货款）/ `feeAmount` / `payableAmount`（应付），结清判定走应付。规格改造不要动这套口径。

---

## 七、对各模块的影响清单

| 模块 | 影响 | 风险 |
|---|---|---|
| **商品档案**（`GoodsFormModal` / `GoodsView`） | 规格从自由输入改成选择器 + "新建规格"；选项要显示三元组复合标签；新建规格时要能填换算。现在 `form.spec` 是字符串、`doSave()` 只校验非空（`GoodsFormModal.vue:176`） | 中。就地新增规格的交互是现在建档主路径，不能变慢 |
| **商品 CSV 导入**（`GoodsView.vue:225` `importFile`） | **第二个规格产生入口**，逐行 `createGoods` 只写 `spec` 文本。尺寸能对上已有规格时靠默认继承还能用，但写法不规范或是新尺寸时就是无规格，而且导入过程没有任何提示。至少要在导入结果里报出「N 条未匹配到规格」 | 中。容易漏，最初盘点时没有列出 |
| **设置页** | 需要新增「规格管理」页：列表 + 换算字段编辑 + 设默认 + 合并同义规格 + 拆分规格 + 批量改挂编号 | 中高。现在根本没有这个页面，是纯新增，且功能比最初设想多 |
| **`GoodsPickerModal`**（编号命中多条商品） | 唯一性是「供货商 + 编号」，编号重复很常见。选错行不再只是选错供货商，而是**选错换算 → 金额错**。选择器必须把供货商和换算一起显示 | 中高。涉及钱 |
| **测试运行器**（`scripts/run-account-consistency-tests.mjs`） | 是一份手写的测试文件白名单，新建 `specConversion.test.ts` 必须同时往数组里加一行 | 低但致命。忘了的话 `npm test` 全绿而那套换算用例一次都没跑过 |
| **清库 / 重置数据** | `backend/db.ts:4937` 与 `scripts/clear_catalog_tables.py:23`（`TABLES['goods']`）两处都要加上新表 | 低。各一行。忘了的症状是"重置数据后规格表还在" |
| **`dataSync`** | `DataSyncTopic` 是固定枚举（`src/services/dataSync.ts`）。规格 CRUD 复用 `'goods'` topic 即可零成本带上；若新增 topic 则要同步改 `PurchaseWorkspace.vue:319` 的 `useDataSyncRefresh([...])` | 低。可以后期补，最坏是多客户端下规格下拉不刷新 |
| **直发进货录入**（`usePurchaseEntry` / `PurchaseEntryPanel`） | 数量输入要支持切单位（箱/片/重量），带出换算结果 | 高。这是最高频的录入路径，任何回归都会立刻被感知 |
| **采购单**（`PurchaseOrderFormModal` / `PurchaseOrderTable`） | 同上，外加上车费按箱计费的接线 | 高。费用金额涉及钱 |
| **报价单**（`QuoteEditorView` / `QuotePrintSheet`） | 报价按片/按㎡是行业常态，换算带出后要能选打印口径 | 中高。PDF 列定义 `QuotePdfColumn` 可能要加"换算量"列 |
| **复制/导出**（`usePurchaseCopyExport`） | 导出列可能要加箱数/重量 | 低 |
| **规格显示**（`purchasePresentation.formatPurchaseSpec`） | 保持不变，换算是新函数，不要塞进这个格式化函数 | 低 |
| **`getGoodsSpecs()` 的 6 个调用方** | 签名不能直接改，新增接口并存 | 中。一次性换签名会同时动 4 个模块 |

---

## 八、待定问题（需要业务方拍板，别自己猜）

原问题 2（计价单位）、4（面积）、5（换算挂谁）已于 2026-09-07 定案，见第二节补充结论 6/8/10。剩余：

1. **除不尽怎么处理**：按片采购但箱数除不尽时，是进位成整箱、允许小数箱、还是禁止这样下单？金额按哪个数算？
   —— 范围已收窄：只在「按片录入 + 上车费按箱收」时出现。阶段 4a 只做只读显示的话，这个决策可以推到阶段 4b 再要答案。
2. **重量的用途**：只是展示，还是要参与运费/装车计算？如果参与，精度和取整规则要一起定。
3. **`purchase_records` 没有 `spec_unit` 快照**（现在 JOIN 商品表现取，改了商品档案历史单据显示会跟着变），要不要借这次补上快照列。
4. **数量精度**：一旦允许小数箱，qty 保留几位要定死，且 `qty × price` 必须显式走 `src/utils/money.ts` 的 `moneyToCents` / `roundMoney`。money.ts 只做了金额的分化，**没有数量侧的精度工具**。不定死会出现「明细相加 ≠ 合计」这类最难解释的差一分钱问题。

---

## 九、建议的阶段划分

阶段 0（表结构取决于换算挂谁）已完成，见第二节补充结论。

1. **阶段 1 · 数据层**：建 `goods_spec_profiles` + 两个唯一索引、`goods.spec_id`、新 API（`/api/spec-profiles` CRUD + 设默认）。**没有回填脚本**（默认继承，见 5.1）。旧字典接口 `getGoodsSpecs()` 保持不变。顺手把清库两处加上新表。
2. **阶段 2 · 设置页规格管理 + 商品侧接线**：能看、能编换算、能设默认、能合并、能拆分、能批量改挂编号；商品档案和 CSV 导入切到规格选择器。此时业务可以开始补资料。
3. **阶段 3 · 换算函数 + 单测**：`specConversion.ts` + 边界用例（除不尽、缺资料降级、0 值、`goods_id = 0`）。**记得把测试文件加进 `run-account-consistency-tests.mjs` 的白名单数组。**
4. **阶段 4a · 只读换算显示**：录入口径完全不变，仅在规格旁显示「≈ N 片 / M kg」。不碰金额、不碰 `fee_unit`。顺序上先做报价单和采购单列表这类低频/只读界面，**最高频的直发录入放最后**。
   —— 这一步的作用是让默认继承带来的错换算在**还不参与计价**的时候暴露出来，业务看到「100 片 ≈ 25 箱」明显不对就会去复核。
5. **阶段 4b · 按换算单位录入**：等有歧义的尺寸复核完，再开放切单位录入。此时需要第八节问题 1 的答案。
6. **阶段 5 · 费用接线**：`fee_unit` 跨单位计费 + 上车费默认值。

---

## 十、不要做的事

- 不要把换算写进 `formatPurchaseSpec`，那是显示格式化函数。
- 不要重算任何历史单据的金额（`subtotal` / `fee_amount` / `pay_amount`）。
- 不要在阶段 1 就改 `getGoodsSpecs()` 的返回类型。
- 不要删 `goods_specs` 表，也不要在这一轮动 `quote_items` 的快照字段。
- 不要自动 fuzzy 合并同义规格，交给人工确认。
- 不要写覆盖式回填：任何刷 `goods.spec_id` 的 SQL 都必须带 `WHERE spec_id = 0`，人工绑定不可被冲掉。
- 不要给规格加 `name UNIQUE`：同一尺寸多条箱规是正常业务，不是脏数据。
- 不要在换算资料没被业务复核前，让换算参与任何金额计算（阶段 4a 与 4b 之间那道闸门就是干这个的）。
