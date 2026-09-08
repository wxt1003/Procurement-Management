# 规格换算表 · 改造备忘

日期：2026-09-06 初版 / 2026-09-07 第二轮修订 / 2026-09-07 第三轮（对照代码核实后补充） / 2026-09-07 阶段 1 已实现 / 2026-09-07 第四轮（实测存量数据后收窄范围） / 2026-09-07 阶段 2、3、4a 已实现，阶段 5 已规划待做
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

### 2026-09-07 第三轮结论（对照代码后定案）

11. **单据侧的换算按 `goods_id` 解析，不按 `spec` 文本解析**。详见 4.3。
12. **解析分工：后端只在已有 JOIN 上多带一列 `g.spec_id`，「跟随默认」的回落放在前端做**。详见 4.3。
13. **除不尽：显示用混合单位、计费向上取整，两套口径分开**。100 片 ÷ 3片/箱 显示成 `33箱1片`，
    上车费按 `34 箱` 算。**永远不出现「33.3 箱」这种写法，也不存在四舍五入。** 详见 4.2。
14. **重量当前只展示，不参与任何计算**（运费、装车都不算）。后期需求会用到，所以字段照存，但这一轮不接线。
15. **`purchase_records` 补 `spec_unit` 快照列**，阶段 1 一起做。历史单据的规格单位从此冻结，
    不再跟着商品档案变。**注意这跟 5.1「不做回填」不冲突**：不回填的是 `goods.spec_id`，
    快照列本身必须回填，否则历史行会全空。详见 4.3.1。

### 2026-09-07 第四轮结论（查了存量数据之后）

盘点见 3.4。这一轮**砍掉了两个原定功能**，阶段 2 的范围因此变小。

16. **「拆分规格」不做成功能。** 默认继承覆盖约 99%，剩下的是个例：用户遇到某个编号箱规不一样时，
    到商品档案里把它单独绑到另一条规格上就行。**明确不做按供货商的批量拆分**——一次改一个编号，够了。
17. **「合并同义规格」不做成功能。** 实测 86 种 spec 文本里**没有任何**大小写 / 空格 / `x` 的变体，
    全部统一用 `*`；原来担心的同义脏数据不存在。真正脏的是个别数字录错（如 `200*000`、`3000*600`），
    那是**商品档案的 spec 文本写错了**，改那一两个商品即可，不是「把两条规格记录合并」。
18. **按片录入是常态，不是边缘场景。** 3083 个商品里 3060 个、359 条采购记录里 336 条，单位都是「片」，
    「箱」只有 3 条。所以 4.2.1 的除不尽规则走的是主路径，不是特例。连带影响见第九节阶段 4a / 4b。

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

注意：`purchase_records` 没有 `spec_unit` 列，取值时靠 `LEFT JOIN goods g ON g.id = pr.goods_id` 现取（`backend/db.ts` 的 `getPurchaseOrder`、`getPurchases`）。这意味着**改了商品档案的 `spec_unit`，历史单据的显示会跟着变**。
—— 已定案（结论 15）：阶段 1 补快照列，见 4.3.1。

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

### 3.4 存量数据盘点（2026-09-07 实测，本地 `procurement.db`）

范围决策全部建立在这些数字上，后面要改范围前请先重新查一遍。

| 事实 | 数字 |
|---|---|
| 商品条数 | 3083 |
| 不同 `spec` 文本 | 86 种 |
| 大小写 / 空格 / `x` 变体 | **0 个**，全部统一用 `*` |
| 商品单位 | 片 3060、平方 10、箱 3、条 3、其余零星 |
| 采购记录单位 | 片 336、平方 8、条 4、个 4、箱 3（共 359 条） |
| 采购记录数量 | 359 条**全部是整数** |
| 尺寸的编号跨度 | `600*1200` 648 个编号跨 65 个供货商；`600*600` 373 个跨 35 个；`300*600` 485 个跨 21 个 |
| 编号重复 | 同一 code 最多出现 3 次，跨 3 个供货商（印证第二节结论 7） |

三个直接结论：

1. **「合并同义规格」没有需求**（变体数为 0）→ 结论 17。
2. **单位几乎全是「片」** → 结论 18：除不尽是主路径；也说明 `goods.unit` 这一列当前不承担换算，
   换算的基准单位仍然是箱（结论 8），只是录入端一直用片。
3. **一个尺寸横跨几十个供货商**，所以同尺寸多箱规是必然的，但**发现它是渐进的**——
   这正是默认继承（5.1）比一次性回填合适的原因。

另外有一批商品**天然没有换算关系**，降级路径必须覆盖它们，不是边缘情况：

- 非瓷砖商品：`20kg` 德高瓷砖胶（按桶）、`5kg` 德高背胶（按包）；
- 小件配件：腰线、压条、转角、外墙砖（`25*300`、`30*30`、`45*95`、`60*24` 等），
  尺寸是真的，只是不一定有「箱」的概念。

少数看着像录错的（**待人工确认，不要自动改**）：`200*000`（MZ2274/雅设，疑为 `200*1000`）、
`3000*600`（3920/陶美，疑为 `300*600`）、`40*800`（4814/唯美，疑为 `400*800`）。
各只影响 1 个商品，在商品档案里手改即可。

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

### 4.1.1 建表时的四个坑（已对照代码核实）

1. **`goods.spec_id` 必须在 `backend/schema.ts:452` 的 `COLUMN_MIGRATIONS` 数组里加一行**：
   `{ table: 'goods', column: 'spec_id', definition: 'INTEGER NOT NULL DEFAULT 0' }`。
   `CREATE TABLE IF NOT EXISTS` 对**存量库不生效** —— `goods.spec_unit` 当初就是靠这个数组加的（`schema.ts:492`）。
   漏了的症状：新建库一切正常，用户在用的那个库没有这列，要到运行时才炸。
2. **新索引不能叫 `idx_goods_spec_id`**。这个名字已经被占了，而且指的是**另一回事** —— `schema.ts:509` 的
   `idx_goods_spec_id ON goods(spec, id DESC)` 建在 `spec` 文本上，不是 `spec_id` 列。
   `CREATE INDEX IF NOT EXISTS` 遇到重名会**一声不响地跳过**。新列的索引请叫 `idx_goods_spec_ref`。
3. **`pieces_per_box` / `weight_per_box` 的 `DEFAULT 0` 和 `idx_spec_profile_triple` 唯一索引互相打架**：
   同一尺寸下建不出第二条 `(0, 0)` 的空壳记录。因此**新建规格必须一步填完换算再提交**，
   不能走「先建空壳、后补数字」的交互（阶段 2 的「拆分规格」尤其要注意）。或者在插入时强制两个字段 > 0。
4. **「设为默认」的 API 必须在一个事务里先清旧默认、再置新默认**。`idx_spec_profile_default` 是部分唯一索引，
   先置新再清旧会在中间态直接抛错。

建表 SQL 进 `CREATE_API_TABLES_SQL`（`schema.ts:157`），索引进 `CREATE_API_INDEXES_SQL`（`schema.ts:497`），两处是分开的。

### 4.2 换算函数集中一处

必须只有一个实现，前后端共用同一套口径。**已于阶段 3 落地：`src/domain/specConversion.ts`**。

```ts
toBoxDisplay(qty, fromUnit, profile)  // { boxes: 33, remainder: 1, remainderUnit: '片', exact: false } | null
toBoxBillable(qty, fromUnit, profile) // 34 | null —— 向上取整
weightOf(qty, fromUnit, profile)      // kg | null —— 按实际数量等比例，不按计费箱数
boxesToPieces(boxes, profile)         // 片数 | null
formatBoxBreakdown(breakdown)         // '33箱1片' / '25箱' / '0箱'
formatWeight(kg)                      // '281.3kg'
```

**不变式**：`toBoxBillable = boxes + (除不尽 ? 1 : 0)`，也就是 `Math.ceil(qty / piecesPerBox)`。
实现上 `toBoxBillable` 直接调 `toBoxDisplay` 再进位，**两者必然同源**，不可能出现
显示 `33箱1片` 而计费按 33 箱的错位。单测里用 0~60 × 三种箱规穷举锁死了这条。

**后端不需要移植**：`backend/db.ts:16` 已有 `import ... from '../src/utils/money'` 的先例，
而 `specConversion.ts` 只 `import type` 了 `src/types`（该文件是纯类型、零运行时导出），
所以阶段 5 直接 `import` 这一份即可，天然满足「只有一个实现」。

**与原设计的两处出入**（都是实现时改好的，不是漏做）：

1. 原草案的 `fromBox(boxes, toUnit, profile)` 拆成了 `boxesToPieces` 和 `weightOf` 两个具名函数。
   一个函数按字符串参数返回「片数或重量」不好读，也容易传错。
2. `weightOf` 收的是**录入数量和录入单位**（不是箱数），因为调用方手里就是单据行的 qty。
   重量按实际数量等比例算：100 片 ÷ 3片/箱 × 27kg = 900kg，**不是**计费的 34 箱 × 27 = 918kg——
   取整是计费规则，不是物理事实。

### 4.2.1 除不尽的处理规则（2026-09-07 定案，原第八节问题 1）

采购单基本都是**整箱开单**。真出现除不尽，只有两种可能，都值得让人看见：

- 编号和规格的对应关系不对（换算资料录错了）；
- 厂家这次允许不足整箱。

因此规则是：

| 场景 | 口径 | 例子（100 片，3片/箱） |
|---|---|---|
| **显示** | 混合单位 `X箱Y片`，余数用录入单位表示 | `33箱1片` |
| **上车费计费** | **向上取整成整箱**，不足一箱按一箱 | `34 箱` × 费率 |
| **禁止** | 小数箱写法 | ~~`33.3 箱`~~ —— 用户看不懂 |

**这里不存在四舍五入。** `33箱1片` 计费按 34 箱，`33箱2片` 也按 34 箱。取整只发生在计费这一步，
显示侧和录入侧的 `qty` 一律保持原样（还是 100 片），不因为计费取整而被改写。

**UI 提示**：这条规则会让用户看到「数量 33箱1片，上车费按 34 箱收」。看起来对不上，
所以费用列要能说明取整依据（tooltip 或副文本写「不足一箱按一箱」），否则会被当成算错。

### 4.2.2 重量（2026-09-07 定案，原第八节问题 2）

**当前只展示，不参与任何计算**——不算运费、不算装车、不进任何金额。字段照存，后期需求会用到。
展示精度暂按保留 1 位小数（纯展示，随时可改；一旦将来要参与计算，取整规则必须重新拍板）。

`profile` 为空（无规格资料）时所有函数必须返回「不可换算」（`null`），由调用方走降级分支，**不许抛错**。

### 4.3 单据侧

单据表**不引用 `spec_id`**，继续存文本快照。理由：单据是历史事实，规格档案后来改了不能倒灌历史。如果将来要在单据上按重量统计，再考虑给 `purchase_records` 补 `spec_snapshot_json` 一类的快照列，而不是引用。

**但「不存」不等于「不解析」。** 阶段 4a 要在采购列表上显示「≈ N 片 / M kg」，就得先定按什么解析。两条路给出的数字不一样：

| 解析口径 | 结果 |
|---|---|
| 按 `pr.spec` 文本找 `size_text` | 拿到的永远是该尺寸的**默认规格** |
| 按 `pr.goods_id` 找 `goods.spec_id` | 拿到的是**那个编号实际绑定的规格** |

某编号显式绑定了 `5片/箱` 而该尺寸默认是 `4片/箱` 时，走文本就会显示错的数字。

**定案（结论 11）：`goods_id` 优先，`goods_id = 0` 时才退回 `pr.spec` 文本 → 该尺寸默认规格 → 仍找不到就「不可换算」。**

理由不只是更准，而是**这就是现有代码已经在做的事**：`backend/db.ts:3273`、`3707`、`5153` 三处查询早就在写
`SELECT pr.*, g.spec_unit AS spec_unit ... LEFT JOIN goods g ON g.id = pr.goods_id`。
换句话说「改了商品档案、历史单据显示跟着变」这个副作用**今天就已经存在**（就是 3.1 末尾提到的那个隐患），
不是选了 goods_id 口径才引入的新风险。它和第八节问题 3（要不要补 `spec_unit` 快照列）是同一个决定，应该一起拍。

**定案（结论 12）——解析分工：**

- **后端**：在上述三条**已有的** JOIN 上多带一列 `g.spec_id` 原样返回，**不做默认回落**（不为此新增 JOIN，也不 join `goods_spec_profiles`）。
- **前端**：全量缓存 `goods_spec_profiles`（条数少，`loadGoodsMeta` 已经在做同类的一次性拉取），
  `spec_id > 0` 直接按 id 查；`spec_id = 0` 时用行上的 `pr.spec` 文本按 `size_text` 找默认。

不要做成「纯前端解析」：那需要前端自己完成 `goods_id → spec_id` 这一跳，而**前端手里没有全量 goods** ——
`GoodsView.vue:70` 走的是 `getGoodsPaged`，采购行只带 `goodsId`（`src/types/index.ts:40`）。
纯前端会退化成逐行反查商品，比后端多带一列贵得多。
这样切的好处是：默认继承的语义只有前端一处实现，后端不必为回落写 join。

### 4.3.1 `purchase_records.spec_unit` 快照列（2026-09-07 定案，原第八节问题 1）

**补这一列。** 目的是把「规格单位」变成下单当时的事实，跟 `spec` 文本同性质，不再随商品档案漂移。

**加列**：`COLUMN_MIGRATIONS` 里加 `{ table: 'purchase_records', column: 'spec_unit', definition: "TEXT NOT NULL DEFAULT ''" }`，
同时写进建表 SQL（`schema.ts:268` 那张表）。

**取值来源**：由**后端在写入时从 `goods_id` 反查**（`SELECT spec_unit FROM goods WHERE id = ?`），
不走前端传参 —— `PurchaseInput`（`models.ts:221`）和采购单明细当前都不带 `specUnit`，加了反而多一个可以传错的入口。
`goods_id = 0`（手填编号查不到商品）时存空串，这跟今天 LEFT JOIN 取到 NULL 的表现一致，不是新的降级路径。

**四个写入点**（漏一个就会出现"新单据规格单位为空"）：

| 位置 | 说明 |
|---|---|
| `db.ts:3467` `createPurchase` | 直发进货 INSERT |
| `db.ts:3527` `updatePurchase` | 动态字段 map；**`goodsId` 或 `spec` 变化时要重新反查** |
| `db.ts:3827` `insertPurchaseOrderItem` | 采购单明细 INSERT（新建单、编辑时新增行都走这里） |
| `db.ts:3886` `updatePurchaseOrder` 里的 UPDATE | 编辑已有明细行 |

**三个读取点**：`db.ts:3273`、`3707`、`5153` 把 `g.spec_unit AS spec_unit` 换成 `pr.spec_unit`。
**JOIN 本身不要删** —— 结论 12 还要靠它带 `g.spec_id` 出来。

**一次性回填**（`runApiMigrations` 里加一个 `backfillPurchaseSpecUnit`，形态照 `backfillAccountEntrySyncKeys`）：

```sql
UPDATE purchase_records
SET spec_unit = (SELECT spec_unit FROM goods WHERE goods.id = purchase_records.goods_id)
WHERE spec_unit = '' AND goods_id > 0;
```

`WHERE spec_unit = ''` 是硬要求，理由和第十节那条 `spec_id` 回填规则一样：**回填只填空值，永不覆盖已有快照**。

两点要认下来：

1. 回填是把**今天**的 `goods.spec_unit` 冻到历史行上，这是能拿到的最好近似——系统里没有任何地方记录了下单当时的值。
   换句话说，历史行的规格单位在回填这一刻定型，如果商品档案里现在就是错的，错的会被冻住。
   （实际风险很低：这一列基本全是 `mm`。且迁移前 `backupDatabaseFileForMigration` 会自动备份。）
2. 回填后显示结果与今天**完全一致**，所以这一步对用户不可见，是纯粹的口径固化。

**为什么 `spec_unit` 冻结、换算却按 `goods_id` 现算（4.3），两者不矛盾**：
`spec_unit` 是单据的一部分（跟 `spec` 一样是下单事实）；换算显示在阶段 4a 只是「≈」性质的辅助信息，
而一旦参与计价，金额已经以 `fee_amount` 落库冻住了（结论 2）。真要在单据上冻结整套换算，
那是 4.3 提到的 `spec_snapshot_json`，不在这一轮。

---

## 五、迁移策略

### 5.1 默认继承，不做一次性回填

**不写迁移脚本刷 `goods.spec_id`。**（本节只管 `goods.spec_id`。`purchase_records.spec_unit`
是快照列，必须回填，规则见 4.3.1，不适用本节。）`spec_id` 的语义是：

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
  —— 第四轮补充：既然拆分是个例（结论 16），这个清单也不必做成独立页面，
  在规格管理页里对「该尺寸有 ≥2 条规格」的行给个提示即可。

### 5.3 其余原则

1. **纯增量**：建新表 + 加列，不动任何现有列。
2. **降级可用**：解析不到规格、或换算字段为 0 时，UI 退回现在的行为（只能按主单位录入），不能报错、不能挡住开单。这条是硬要求，规格资料补全要几周，业务不能停。注意 `goods_id = 0`（编号查不到商品，`usePurchaseEntry` 的 `goodsLookupMiss` 分支）是常规路径不是边缘情况，降级必须覆盖它。
3. **批量改挂不做**（2026-09-07 第四轮改判，原文说它是"必备功能"）。原来的理由是"几千个编号一个个点不现实"，
   但那是把默认继承想漏了：绝大多数编号永远停在 `spec_id = 0` 跟随默认，根本不需要点。
   需要显式绑定的是个例，在商品档案里单个改就行。**不做按供货商的批量改挂**——业务方明确否决。
4. **合并和拆分都不做**（同上，见结论 16/17）。
   - 合并：实测没有同义变体（3.4），需求不存在。个别数字录错的，改那个商品的 spec 文本。
   - 拆分：就是「新建一条规格」＋「把个别编号绑上去」，两个已有动作的组合，不需要独立功能。
   - 唯一保留的原则：**不要自动 fuzzy 处理任何规格文本，交给人工确认。**
5. **不要自动猜换算关系**。规格表从空表开始由人工建，宁可没有换算，也不要有错的换算 —— 错的换算会安静地算错钱。

---

## 六、与已落地的费用功能的接口

采购单费用已于 2026-09-06 实现（`backend/db.ts` 采购单区、`PurchaseOrderFormModal.vue`、`PurchaseOrderTable.vue`、`PurchaseOrderPaymentDialog.vue`、`PurchaseOrderMetrics.vue`）。规格改造要接上的点只有两个：

| 接口 | 现状 | 规格表落地后要做的 |
|---|---|---|
| `purchase_records.fee_unit` | 恒等于行的 `unit`，`fee_amount = qty × fee_rate` | 当 `fee_unit ≠ unit` 时，计费数量 = 换算后的数量（如按片下单、按箱收上车费：`fee_amount = toBoxBillable(qty, unit, profile) × fee_rate`，向上取整，见 4.2.1）。**只影响新开的单**，历史行的 `fee_amount` 已落库，不许重算 |
| 上车费默认值 | 无，手填（同一张单第二行起沿用上一行费率） | 默认值挂到 `goods_spec_profiles`（或 `suppliers`）上，录入行识别到商品后自动带出 |

金额口径已经拆成 `totalAmount`（货款）/ `feeAmount` / `payableAmount`（应付），结清判定走应付。规格改造不要动这套口径。

---

## 七、对各模块的影响清单

| 模块 | 影响 | 风险 |
|---|---|---|
| **商品档案**（`GoodsFormModal` / `GoodsView`） | 规格从自由输入改成选择器 + "新建规格"；选项要显示三元组复合标签；新建规格时要能填换算。现在 `form.spec` 是字符串、`doSave()` 只校验非空（`GoodsFormModal.vue:176`） | 中。就地新增规格的交互是现在建档主路径，不能变慢 |
| **采购录入里的「快速新增商品」** | **阶段 1 实测发现的第三、第四个规格产生入口**，最初盘点完全没有：`usePurchaseEntry.ts` 的 `onQuickAddSave` 和 `PurchaseOrderFormModal.vue` 的 `onQuickAddSave` 都直接 `createGoods`，`spec` 是自由文本。这两处在录单流程中间，用户正赶着开单，最不可能停下来配换算 | 中高。阶段 2 切规格选择器时必须一起切，否则会持续产生无规格的编号 |
| **商品 CSV 导入**（`GoodsView.vue:225` `importFile`） | **第二个规格产生入口**，逐行 `createGoods` 只写 `spec` 文本。尺寸能对上已有规格时靠默认继承还能用，但写法不规范或是新尺寸时就是无规格，而且导入过程没有任何提示。至少要在导入结果里报出「N 条未匹配到规格」 | 中。容易漏，最初盘点时没有列出 |
| **规格换算管理** | ✅ 已完成：**独立页面** `SpecProfileView.vue`（路由 `/spec-profiles`，侧边栏「基础档案」）。合并 / 拆分 / 批量改挂已于第四轮砍掉（结论 16/17）。最初做成设置页的卡片，被撑高后返工，见 9.2.1 | — |
| **`GoodsPickerModal`**（编号命中多条商品） | 唯一性是「供货商 + 编号」，编号重复很常见。选错行不再只是选错供货商，而是**选错换算 → 金额错**。选择器必须把供货商和换算一起显示 | 中高。涉及钱 |
| **测试运行器**（`scripts/run-account-consistency-tests.mjs`） | 是一份手写的测试文件白名单，新建 `specConversion.test.ts` 必须同时往数组里加一行 | 低但致命。忘了的话 `npm test` 全绿而那套换算用例一次都没跑过 |
| **清库 / 重置数据** | **三处**：① `backend/db.ts:4937` 的 `DELETE FROM ...` 列表；② 紧接着的 `DELETE FROM sqlite_sequence WHERE name IN (...)`（新表是 `AUTOINCREMENT`，不加进去重置后 id 不从 1 开始）；③ `scripts/clear_catalog_tables.py:23` 的 `TABLES['goods']` | 低。各一行。备忘录第一轮写的"两处"漏了 sqlite_sequence。忘了的症状是"重置数据后规格表还在"或"重置后 id 接着往下排" |
| **`dataSync`** | `DataSyncTopic` 是固定枚举（`src/services/dataSync.ts`）。规格 CRUD 复用 `'goods'` topic 即可零成本带上；若新增 topic 则要同步改 `PurchaseWorkspace.vue:319` 的 `useDataSyncRefresh([...])` | 低。可以后期补，最坏是多客户端下规格下拉不刷新 |
| **直发进货录入**（`usePurchaseEntry` / `PurchaseEntryPanel`） | 数量输入要支持切单位（箱/片/重量），带出换算结果 | 高。这是最高频的录入路径，任何回归都会立刻被感知 |
| **采购单**（`PurchaseOrderFormModal` / `PurchaseOrderTable`） | 同上，外加上车费按箱计费的接线 | 高。费用金额涉及钱 |
| **报价单**（`QuoteEditorView` / `QuotePrintSheet`） | 报价按片/按㎡是行业常态，换算带出后要能选打印口径 | 中高。PDF 列定义 `QuotePdfColumn` 可能要加"换算量"列 |
| **复制/导出**（`usePurchaseCopyExport`） | 导出列可能要加箱数/重量 | 低 |
| **规格显示**（`purchasePresentation.formatPurchaseSpec`） | 保持不变，换算是新函数，不要塞进这个格式化函数 | 低 |
| **`getGoodsSpecs()` 的 6 个调用方** | 签名不能直接改，新增接口并存 | 中。一次性换签名会同时动 4 个模块 |

---

## 八、待定问题（需要业务方拍板，别自己猜）

第一轮的计价单位、面积、换算挂谁已于 2026-09-07 定案（第二节结论 6/8/10）；
第二轮剩下的**除不尽**、**重量用途**、**`spec_unit` 快照**已于第三轮定案（第二节结论 13/14/15，
规则见 4.2.1 / 4.2.2 / 4.3.1）；**合并 / 拆分的语义**于第四轮直接消解——两个功能都不做了（结论 16/17）。

阶段 1~4a 全部落地，**下面这几条都只影响阶段 5**，不阻塞当前进度：

1. **上车费现在到底是怎么填的**（阶段 5 之前要问业务）：上车费按箱收 1 元/箱，但录入单位是「片」，
   今天的公式 `qty(片) × feeRate` 会把 100 片（= 25 箱）算成 100 元而不是 25 元。
   是一直折算成「每片多少钱」在填，还是本来就填错了？真实数据只有 2 条试数据，看不出来。详见 11.1。
2. **上车费默认值挂 `goods_spec_profiles` 还是 `suppliers`**（阶段 5 之前要定，倾向 `suppliers`，
   因为上车费的定价方是供货商而不是规格）。详见 11.5。这条可以从阶段 5 里拆出去单独做，不阻塞计费口径修正。
3. **数量精度**（纪律性要求，不需要拍板）：既然不允许小数箱，`qty` 就还是按录入单位存的整数（实测 359 条采购记录全是整数，见 3.4），
   最难缠的那类问题不会出现。仍要守住的是：`qty × price` 必须显式走 `src/utils/money.ts` 的
   `moneyToCents` / `roundMoney`。money.ts 只做了金额的分化，**没有数量侧的精度工具**。

---

## 九、建议的阶段划分

阶段 0（表结构取决于换算挂谁）已完成，见第二节补充结论。

1. **阶段 1 · 数据层 —— 已于 2026-09-07 完成**（坑见 4.1.1）：
   - [x] `goods_spec_profiles` 建表 SQL 进 `CREATE_API_TABLES_SQL`
   - [x] 两个唯一索引进 `CREATE_API_INDEXES_SQL`
   - [x] `goods.spec_id` 同时写进建表 SQL 和 `COLUMN_MIGRATIONS`
   - [x] 新列索引命名 `idx_goods_spec_ref`
   - [x] `/api/spec-profiles` CRUD + `POST /:id/default`（设默认走事务：先清旧后置新）
   - [x] TS 类型 + `getSpecProfiles()` / `createSpecProfile()` / `updateSpecProfile()` /
     `setDefaultSpecProfile()` / `deleteSpecProfile()`（新接口并存，`getGoodsSpecs()` 一个字没动）
   - [x] `purchase_records.spec_unit` 快照列：建表 SQL + `COLUMN_MIGRATIONS` + 4 个写入点 + 3 个读取点 + 一次性回填
   - [x] 清库三处，含 `sqlite_sequence`
   - [x] 规格 CRUD 复用 `'goods'` 这个 `DataSyncTopic`（`server.ts` 的 topic 推导按前缀匹配，
     `/api/spec-profiles` 不以 `/api/goods` 开头，得单独加一行）

   **清单之外实际还做了 6 件事**，都写在这里免得下一轮重复踩：

   1. `CURRENT_SCHEMA_VERSION` 提到 `20260907`。不提的话 `openAppDatabase` 认为版本没变，
      **迁移前的自动备份不会触发**——而这一轮有个不可逆的回填，备份必须有。
   2. 三处读取点顺手把 `g.spec_id AS goods_spec_id` 带出来了（结论 12 的后端那一半），
      `rowToPurchase` 透出为 `goodsSpecId`。否则那三个 `LEFT JOIN goods` 会变成没人用的死代码，早晚被人清掉。
   3. **该尺寸的第一条规格自动成为默认**。否则新建一条规格后，挂在这个尺寸下 `spec_id = 0` 的编号
      会集体解析不到规格——建了资料反而更糟。改尺寸文本挪到一个没有默认的尺寸下时同理补默认。
   4. **删除规格时把 `goods.spec_id` 显式绑定的行重置为 0**（退回跟随默认），不留悬空引用；
      删掉的若是默认，同尺寸剩下的第一条自动顶上。
   5. **`piecesPerBox` 强制 > 0，`weightPerBox` 允许为 0**。这是 4.1.1 第 3 条给的两个选项里更宽的那个：
      片/箱是换算的核心必须一次填完（也避开了 `(0,0)` 空壳撞唯一索引），重量当前只展示（结论 14），可以留空慢慢补。
   6. 前端 `Goods.specId` 是**可选字段**（`specId?: number`）。后端永远返回它，写入侧不传即 0。
      设成必填会连带改 5 个构造 Goods 字面量的地方，那些属于阶段 2 的范围。

   **`goods.spec_id` 没有回填脚本**（默认继承，见 5.1）；唯一的回填是 `purchase_records.spec_unit` 快照（见 4.3.1），
   两者别搞混。这一阶段没碰任何前端消费点——快照列换源前后显示结果一致。

   **测试**：`backend/spec-profile.test.ts`（建表/加列/CRUD/默认唯一/删除释放绑定/快照四个写入点/存量库迁移与回填只填空值）
   和 `backend/spec-profile-api.test.ts`（路由，含 `/:id/default` 的排序）；两个都已加进
   `run-account-consistency-tests.mjs` 的白名单。`npm test` 全绿，`vue-tsc` 无错。
2. **阶段 2 · 设置页规格管理 + 商品侧接线 —— 已于 2026-09-07 完成**：
   - [x] **独立页面** `src/views/SpecProfileView.vue`，路由 `/spec-profiles`，
     侧边栏「基础档案 → 规格换算」（紧跟商品资料库）。列表、新增 / 编辑换算、设默认、删除、搜索。
     **没有合并、没有拆分、没有批量改挂**（结论 16/17）。
     —— 最初做成了设置页里的一张卡片，数据一多卡片被撑高，2026-09-07 返工成独立页面，见 9.2.1。
   - [x] `src/domain/specProfile.ts`：解析（`resolveSpecProfile`）与展示（`formatSpecProfileLabel` /
     `formatSpecConversion`）。**这里只挑规格、只写标签，不做任何换算**——换算是阶段 3 的独立一套。
   - [x] `GoodsFormModal` 加换算提示与「单独指定」下拉。**四个入口一次覆盖**：
     商品档案、报价单、采购单、直发录入的「快速新增商品」用的都是这一个弹窗。
   - [x] CSV 导入报出「N 条未匹配到规格换算」。
   - [x] 商品列表规格列显示换算，跟随默认是灰的并带「（默认）」，显式绑定是正常色（5.2）。
   - [x] `src/domain/specProfile.test.ts`，已加进 `run-account-consistency-tests.mjs` 白名单。

   **实现时定下来的四件事**：

   1. **规格输入框保持原样，没有换成「选规格实体」的下拉。** 换掉会让每个新编号都变成显式绑定，
      跟 5.1「绝大多数编号停在 `spec_id = 0` 跟随默认」直接冲突，也会拖慢建档主路径。
      现在是：尺寸照常输入 / 选择，下面多一行灰色提示告诉你会用哪套换算；
      **只有该尺寸有 ≥2 条箱规时**才多出一个「单独指定」下拉，默认项永远是「跟随默认」。
   2. **换算资料由 `GoodsFormModal` 自己拉**，没有让四个父组件各接一遍 props。
   3. **改了尺寸文本就把 `specId` 归 0**。原先绑的那条多半属于别的尺寸，留着会安静地用错箱规。
   4. **规格 CRUD 的跨页刷新走 dataSync**（写 `/api/spec-profiles` 广播 `'goods'` topic），
      组件不额外往上抛事件，免得两套刷新机制并存。

   此时业务可以开始补资料。补资料的量级是**86 个尺寸**，不是 3083 个编号——后者靠默认继承。
3. **阶段 3 · 换算函数 + 单测 —— 已于 2026-09-07 完成**：
   - [x] `src/domain/specConversion.ts`（签名见 4.2）
   - [x] `src/domain/specConversion.test.ts`，已加进 `run-account-consistency-tests.mjs` 白名单
   - [x] 边界用例：除不尽（余 1 片 / 余 2 片都进位到同一个数，**没有四舍五入**）、
     缺资料降级（profile 为 null、片/箱为 0、`goods_id = 0` 都返回 `null` 不抛错）、
     0 值、负数与 NaN、不可换算的单位（平方 / 条 / 桶 / 包，实测数据里真的有）、
     浮点噪声（0.3 片/箱 时 `3 / 0.3` 不能算成 9 箱）、大数量、显示与计费同源的穷举。

   **实现时定下的三条**：

   1. **只有「片」和「箱」参与换算**，其余单位一律不可换算。实测 3083 个商品里除了片(3060)、
      平方(10)、箱(3) 之外还有条 / 支 / 个 / 桶 / 包，瓷砖胶按桶、背胶按包本来就没有「箱」的概念。
   2. **录入单位已经是「箱」时不需要规格资料**，原样返回。
   3. **重量缺资料返回 `null`，不拿 0 冒充**——0kg 和「还没录」是两回事，显示时要能区分。
4. **阶段 4a · 只读换算显示 —— 已于 2026-09-07 完成**。录入口径一个字没改，金额、`fee_unit` 一律没碰。
   - [x] `src/composables/useSpecProfiles.ts`：换算资料的模块级共享缓存（多组件同时挂载只发一次请求，
     写 `/api/spec-profiles` 后靠 `'goods'` topic 自动刷新）。
   - [x] `describeConversion(profiles, row)`（`specConversion.ts` 末尾）：解析 → 换算 → 成文一条龙，
     五个显示点走的都是它，不会各写各的。
   - [x] 五个显示点，按备忘录要求从低频只读做到高频录入：
     采购单明细 → 直发进货列表 → 详情抽屉 → 报价单编辑器 → **直发录入面板（最后）**。
   - [x] `describeConversion` 的单测补进 `specConversion.test.ts`。

   **四个实现决定**：

   1. **换算挂在「数量」旁边，不是「规格」旁边**（与本节原文的措辞有出入）。理由有两条：
      `X箱1片` 描述的是数量不是规格；而且直发列表的**规格列是默认关掉的可选列**
      （`optionalColumns.spec` 默认 `false`），挂那儿多数人根本看不到。
      只有报价单编辑器例外——那里的规格列是常驻只读列，挂规格下面更顺。
   2. **除不尽用警示色标出来**，并配 tooltip「可能是换算录错了，也可能是厂家允许不足整箱」。
      这就是 4a 存在的意义：让错换算在还不参与计价的时候自己跳出来。
   3. **不碰 `QuotePrintSheet`**。报价单打印稿是给客户看的对外文件，改它不属于「只读显示给业务核对」。
      换算只出现在编辑器里。要不要进打印稿是独立的业务决定（第七节里报价单那行的「选打印口径」）。
   4. **算不出来就什么都不显示**，不留「无换算」占位——规格资料要几周才补得齐，
      3083 个编号挂满占位符比没有更糟。

   **暂时没做**：`usePurchaseCopyExport` 的导出列没加箱数/重量（第七节里标的是「可能要」，风险低，
   等业务真提再说）。

   —— 这一步的作用是让默认继承带来的错换算在**还不参与计价**的时候暴露出来，业务看到「100 片 ≈ 25 箱」明显不对就会去复核。
   —— 结论 18 之后这一步的价值比原先估计的大：录入单位几乎全是「片」，所以一上线**所有单据**都会显示箱数，
   错换算暴露得又快又全。它也是本次改造第一个用户看得见的成果。
5. **阶段 4b · 按换算单位录入 —— 大概率不需要做**：原本设想的是"让用户能改成按箱录入"，
   但结论 18 表明业务本来就一直按片录，没有这个诉求。除非将来真的出现按箱开单的场景，否则跳过。
   （除不尽的口径已定，见 4.2.1，真要做也没有待定项。）
6. **阶段 5 · 费用接线 —— 已规划，尚未实现**（2026-09-07 写就）。
   这是整轮改造里换算**第一次碰钱**，做之前必须先让 4a 跑一段时间、业务把换算资料补齐并确认无误。
   详细方案见下面的第十一节。

---

### 9.2.1 规格换算管理页（2026-09-07 返工）

第一版做成了「设置 → 系统字段管理」里的一张卡片。**错在把主数据维护塞进了设置页**：
规格是要长期维护的主数据（86 个尺寸、3083 个编号），不是几个开关。卡片装不下，数据一多就被撑高。

改成独立页面，按 `SupplierView` / `GoodsView` 的页面骨架来：
`page-bar` 标题与统计条 + 工具栏 + `DataTable`，表格自己滚动，页面高度不再随数据变。

顺带加了两样卡片装不下、但补资料真正需要的东西：

1. **`GET /api/spec-profiles/coverage`**（`getSpecSizeCoverage`）：每个尺寸在商品档案里覆盖多少个编号、
   已经配了几条箱规。一条带相关子查询的 GROUP BY，条数是尺寸数量级，不必缓存。
2. **待配置队列**：页面顶部把「还没有换算资料的尺寸」按覆盖编号数降序列出来，点一下直接带着尺寸开录入框。
   —— 这张卡片已于 2026-09-08 并进表格本身（一行一个尺寸），见 9.2.2；下面这段讲的排序理由仍然成立。
   这是补资料的正确顺序——先录 `600*1200`（648 个编号）比先录只覆盖 1 个编号的尺寸收益大得多。
   统计条同时给出「已配置尺寸 N / 86」「已覆盖编号 N / 3083」，进度看得见。

表格里每行还显示该尺寸覆盖多少编号，以及「N 种箱规」的歧义标记——
5.2 说的「待复核清单」标在行上就够了，不必做成独立页面。
删除时的确认文案会带上「该尺寸下 N 个编号会退回跟随默认」。

### 9.2.2 两处 UI 细节返工（2026-09-08）

1. **商品列表的换算从「规格下面」挪到「规格后面」**（`GoodsView.vue`）。
   原来挂在编号列的第三行，结果是**配了换算的行比没配的高一截**，整列参差不齐——
   而资料要几周才补得齐，这期间列表会一直是花的。
   现在换算跟规格在**同一行**（`600*600 / mm · 4片/箱 · 28kg/箱`）：换算本来就是这个规格的参数，
   贴着规格看最省眼力；同一行也意味着编号列永远两行，**配没配换算行高都一样**。
   这一行整体 `nowrap + ellipsis`，宽度不够时先截换算不截规格（`.goods-spec` 不参与收缩），
   编号列 `min-width` 由 270px 提到 330px 装下这一行。
   —— 中途试过挂在单位列下面（单位列固定两行），行高问题一样能解决，但**换算离规格太远**，
   扫一眼对不上号，当天就改成了现在这版。
   顺带把「（默认）」标记反过来了：跟随默认是常态（3000+ 编号里绝大多数），
   标记常态等于满屏噪音，改成**只给「单独指定」加标记**，跟随默认用灰字表示。
   5.2 要求的「两者可区分」仍然满足，tooltip 两种都写清楚了。
2. **规格换算管理页改成「一行 = 一个尺寸」**（`SpecProfileView.vue`）。
   起因是问「要不要做成 TreeTable」，查完真实数据发现问题不在层级上：

   | 事实 | 数字（2026-09-08 实测） |
   |---|---|
   | `goods_spec_profiles` | 10 条 |
   | 配了换算的尺寸 | 8 个 |
   | 有 ≥2 种箱规的尺寸 | **2 个**（`600*1200`、`600*600`） |
   | `goods.spec` 的尺寸总数 | 90 个 → 还有 82 个没配 |
   | `goods.spec_id > 0`（显式绑定） | 0 个 |

   也就是说**表格里只有 10 行，页面主体其实是那 82 个待配置尺寸**，而它们进不了表格——
   因为表格列的是「箱规」，工作单元却是「尺寸」。页面被劈成「表格」和「表格外的卡片」两半，
   这才是真问题，层级不是。

   所以没有上 TreeTable（全项目首次使用、preset 只覆盖了 `datatable` 的密度、
   而且 6/8 个单箱规尺寸也得点开才看得到换算），改成：
   **一行一个尺寸（90 行，含未配置的）**，主行直接显示默认那条箱规的换算；
   **只有 ≥2 种箱规的尺寸才有展开箭头**，展开列出该尺寸的每条箱规（含默认那条，
   否则展开后跟主行对不上），设默认 / 编辑 / 删除都在展开区里。
   未配置的行显示「未配置 + 去录入」，点了带着尺寸开录入框。
   顶部那张待配置卡片（连同前一版刚做的折叠）随之删掉，换成工具栏上的
   「只看未配置 (N)」筛选——同一张表收窄视野，不再有表外数据。

   两个实现上要记住的点：
   - **尺寸全集要取并集**：`getSpecSizeCoverage` 是按 `goods.spec` 分组统计的，
     只包含商品档案在用的尺寸。若某条箱规的尺寸文本没有商品在用（录错字），
     只认 coverage 会让这条箱规整个从页面消失，既看不见也删不掉。
   - PrimeVue 的 `expandedRows` 在给了 `dataKey` 时是**对象 map**，判定用的是
     `!== undefined`，所以收起必须 `delete key`，置 `false` 收不起来。
     不需要 `<Column expander />`，展开行只看 `expandedRows` 状态。
3. **工具栏一律不做成卡片**（2026-09-08，全局，不限于规格页）。
   原来筛选栏是白底 + 描边 + 阴影的卡片，压在同样白底 + 描边 + 阴影的表格卡片上面，
   两个同级容器抢视觉权重。改成控件直接落在画布（`--fui-neutral-bg-3`）上，
   页面里只留表格这一个「面」，控件左边缘与表格卡片对齐。
   改过的 6 处：`GoodsView`、`SupplierView`、`QuoteView`、`LogView`、`TodoView`、`LedgerToolbar`
   （纯 CSS：去掉 border / background / box-shadow / padding，布局保持）。
   **`PurchaseFilterPanel` 没动**——它不是浮在上面的卡片，而是和表头、表格拼成一个连续面
   （`purchase-workspace.css` 里靠去圆角 + 去相邻边框拼接），本来就没有卡中卡的问题。
   以后新页面照这个来，别再给筛选栏加框。
4. **规格页的页头与配色并入 `GoodsView` / `SupplierView` 那一套**（2026-09-08）。
   页头改成通栏白条（`min-height: 52px`、`margin: 0 -20px` 抵消 workspace 内边距、底边线），
   标题 16px、副标题 11.5px 单行，统计不再是一个个小卡片，只用 `.stat-divider` 竖线分隔。
   工作区也跟着改成 `padding: 0 20px 24px` + `--fui-neutral-bg-3` 画布。
   顺手把这一页的旧色号换成 `--fui-*`：**`--color-text-muted` 全项目根本没有定义**
   （9 处都在吃 `#8a8378` 这个硬编码 fallback），所以这一页的次要文字既和别处不同色、
   也不会跟着暗色主题走；`--color-primary-soft` 映射到的是灰色而不是浅品牌色，
   「默认」徽标一直是灰底。这些都在这次一并修掉了。

---

## 十、不要做的事

- 不要把换算写进 `formatPurchaseSpec`，那是显示格式化函数。
- 不要重算任何历史单据的金额（`subtotal` / `fee_amount` / `pay_amount`）。
- 不要在阶段 1 就改 `getGoodsSpecs()` 的返回类型。
- 不要删 `goods_specs` 表，也不要在这一轮动 `quote_items` 的快照字段。
- 不要自动 fuzzy 合并同义规格，交给人工确认。
- 不要写覆盖式回填：任何刷 `goods.spec_id` 的 SQL 都必须带 `WHERE spec_id = 0`，人工绑定不可被冲掉。
- 不要给规格加 `name UNIQUE`：同一尺寸多条箱规是正常业务，不是脏数据。
- 不要把新列的索引命名成 `idx_goods_spec_id`，那个名字已经被 `goods(spec, id DESC)` 占了，重名会被静默跳过。
- 不要只把 `goods.spec_id` 写进建表 SQL 就以为完事，存量库靠的是 `COLUMN_MIGRATIONS`。
- 不要在单据侧按 `spec` 文本解析换算，要按 `goods_id`（见 4.3）。
- 不要把箱数显示成小数（`33.3 箱`），除不尽一律 `X箱Y片`（见 4.2.1）。
- 不要对计费箱数做四舍五入，只有向上取整这一条规则。
- 不要让重量参与任何金额计算，这一轮它只是展示。
- 阶段 5 不要因为「现在支持按箱计费了」就把存量行的 `fee_unit` 批量翻成「箱」——那等于重算历史金额（见 11.2）。
- 不要在补 `spec_unit` 快照时删掉那三处 `LEFT JOIN goods`，`g.spec_id` 还要靠它。
- `spec_unit` 的回填 SQL 必须带 `WHERE spec_unit = ''`，和 `spec_id` 那条同理：回填只填空值。
- 不要在换算资料没被业务复核前，让换算参与任何金额计算（阶段 4a 之后那道闸门就是干这个的）。
- 不要再把「合并规格」「拆分规格」「批量改挂编号」加回来，除非存量数据变了。
  这三个是 2026-09-07 查过真实数据后主动砍掉的，不是漏掉的（见 3.4 与结论 16/17）。
- 不要因为某个商品没有换算关系就当成数据错误：瓷砖胶按桶、背胶按包、腰线压条按条，本来就没有「箱」。降级路径要覆盖它们。

---

## 十一、阶段 5 实施方案（费用接线，待做）

写于 2026-09-07，阶段 1~4a 全部落地之后。开工前先重读第十节。

### 11.1 现状（已核对代码与真实数据）

| 事实 | 位置 / 数字 |
|---|---|
| 费用金额在**后端**算死落库 | `backend/db.ts:3992` `normalizePurchaseOrderItem`：`feeAmount: roundMoney(qty * feeRate)` |
| `fee_unit` 恒等于行的 `unit` | 同上，`const feeUnit = String(item.feeUnit ?? '').trim() \|\| unit` |
| 前端只做预览 | `PurchaseOrderFormModal.vue:88/93`，同样是 `qty × feeRate` |
| 真实数据里有上车费的行 | **只有 2 条**，都是 2026-09-06 落地当天的试数据；`fee_unit` 都是「片」，费率 1.0 / 0.5 |

**顺带发现一个当前口径的坑，阶段 5 之前要跟业务确认**：上车费按箱收 1 元/箱，但录入单位是「片」，
今天的公式 `qty(片) × feeRate` 会把 100 片（=25 箱）算成 100 元而不是 25 元。
除非业务一直是按「每片多少钱」折算着填费率。**这正是阶段 5 要修的东西**，但先问清楚他们现在怎么填的。

### 11.2 计费公式

```
计费数量 = (fee_unit === unit) ? qty : toBoxBillable(qty, unit, profile)
fee_amount = roundMoney(计费数量 × fee_rate)
```

`toBoxBillable` 向上取整，不足一箱按一箱，**没有四舍五入**（4.2.1）。

**`fee_unit === unit` 这个判断就是历史数据的护栏**：存量行的 `fee_unit` 全都等于 `unit`，
所以它们永远走老分支，结果与今天逐字节相同。这正是结论 3 当初预留 `fee_unit` 的用意。

⚠️ **护栏有个缺口**：`updatePurchaseOrder` 每次保存都会对保留的明细行重算 `feeAmount`
（`db.ts:3886` 那段 UPDATE）。所以只要 UI 在编辑老单时把 `fee_unit` 悄悄改成「箱」，
老单的费用就会被改写。**UI 必须只在用户显式操作时才改一行的 `fee_unit`，不许因为「现在支持按箱了」就批量翻转。**

### 11.3 后端要能自己解析规格

`fee_amount` 是落库事实，只能由后端算（不能让前端把金额传上来）。所以后端需要解析「这一行用哪条规格」。

**这不与结论 12 冲突**：结论 12 说的是**读取路径的展示解析**放前端（前端有缓存、后端不必为回落写 join）；
写入路径要动钱，必须后端说了算。两边用的是**同一份实现**：

```ts
// backend/db.ts 里可以直接这样 import——已有 `../src/utils/money` 的先例，
// 且 specProfile.ts / specConversion.ts 都只 import type，零运行时依赖
import { resolveSpecProfile } from '../src/domain/specProfile'
import { toBoxBillable } from '../src/domain/specConversion'
```

后端解析步骤（与前端口径一致，见 4.3）：
1. 按 `item.goodsId` 查 `goods.spec_id`；
2. `spec_id > 0` → 取那一条；`= 0` → 按 `item.spec` 文本找 `size_text` 相同且 `is_default = 1` 的那条；
3. 都找不到 → `profile = null`。

规格表条数很少，`normalizePurchaseOrderItem` 里每单查一次全表即可，不必做缓存。

### 11.4 算不出来时怎么办（唯一一处不走降级）

`fee_unit = 箱` 但解析不到规格 / 片每箱为 0 时，`toBoxBillable` 返回 `null`。

**这一处必须报错拒绝保存**，提示类似「编号 X 的上车费按箱计费，但尺寸 600*600 还没有换算资料」。
不许退回按 `qty` 计费——那会差出一个 `片/箱` 的倍数，是安静地算错钱。

这看起来违反 5.3.2「降级可用、不能挡住开单」，其实不冲突：
**`fee_unit = 箱` 是用户显式选择的结果**，默认永远是 `fee_unit = unit`（走老口径、永不报错）。
没主动切过的人一个都不会被挡住。

### 11.5 上车费默认值挂哪（**需要业务方拍板，别自己猜**）

结论 4 已经排除了挂 `goods`（几千个编号会变成重复维护）。剩下两个候选：

| 方案 | 好处 | 坏处 |
|---|---|---|
| 挂 `goods_spec_profiles`（加一列 `fee_rate_per_box`） | 费率跟箱规走，不同尺寸不同价很自然 | 同一尺寸不同供货商价格不同时表达不了 |
| 挂 `suppliers`（加一列 `fee_rate_per_box`） | 上车费是装车工钱，本来就是供货商定的；一个供货商一个价，维护量最小 | 同一供货商不同尺寸不同价时表达不了 |

**倾向 `suppliers`**，因为上车费的定价方是供货商而不是规格。但真实数据只有 2 条试数据，
判断不了业务实际怎么定价，**必须问过再做**。

在此之前的现状已经够用：同一张单第二行起自动沿用上一行费率（`PurchaseOrderFormModal.vue:119`），
录一张单只需要填一次。默认值这件事**可以从阶段 5 里拆出去单独做**，不阻塞计费口径的修正。

### 11.6 UI 上要说清楚的一件事

用户会看到「数量 33箱1片、上车费按 34 箱收」，看起来对不上。
费用列必须能说明取整依据（tooltip 或副文本写「不足一箱按一箱」），否则会被当成算错。
这条 4.2.1 里已经写过，实现时别漏。

### 11.7 落地清单

- [ ] 先问清 11.1 的现状问题和 11.5 的默认值归属
- [ ] `normalizePurchaseOrderItem` 接入 `resolveSpecProfile` + `toBoxBillable`
- [ ] 前端预览（`PurchaseOrderFormModal.vue:88/93`）改用同一个 `toBoxBillable`，别再写一遍 `qty × feeRate`
- [ ] UI 上让用户能把某一行的上车费单位切成「箱」，并且**只在显式操作时**改 `fee_unit`
- [ ] `fee_unit = 箱` 且解析不到规格时拒绝保存并给出可操作的提示
- [ ] 费用列加取整说明（11.6）
- [ ] 单测：老行（`fee_unit === unit`）金额逐字节不变；新行按 `Math.ceil` 计费；
      解析不到时抛校验错误而不是算成 0；编辑老单不改写历史金额
- [ ] 记得把新测试文件加进 `run-account-consistency-tests.mjs` 白名单

---
