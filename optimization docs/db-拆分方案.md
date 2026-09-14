# backend/db.ts 拆分方案

> 目的：在开工「进销存」之前，把会被这个功能大幅改动的数据层拆开。
> 拆分前基线：`4fbecc4` / ver.0.3.81，`backend/db.ts` 7320 行、166 个导出函数、32 张表。

## 为什么是现在拆

判断标准只有一条：**这块代码，进销存做完之后会不会被大改？**

- 会被大改 → 现在不拆，等它膨胀了再拆，工作量翻倍
- 不会被碰 → 现在动纯粹是推迟功能上线，没有技术收益

`db.ts` 属于前者：进销存至少还要往里加 1500–3000 行（入库单、出库单、库存流水、库存报表），
不拆就会变成一个 1 万行的文件。而 `AttendanceView.vue`、`QuoteEditorView.vue` 这类大页面属于
后者，明确推迟到进销存做完再说。

## 三个前置事实（决定了方案形态）

1. **`db.ts` 没有任何模块级可变状态。** 顶层只有 20 个 `const`（SQL 片段、设置键名、正则），
   所有函数都以 `db` 为第一参数。拆分是纯代码搬运，不存在初始化顺序 / 单例 / 隐式状态陷阱。
2. **真正的工作量在原文件 5780–6900 行。** 那 1100 行是混在一起的 row mapper 与 normalizer
   （`rowToSupplier` / `rowToGoods` / `rowToQuote` / `rowToPurchase` / `rowToAccountEntry` /
   `rowToDebtTx` / `normalizeDebtTransactionInput` …）。按域切导出函数很容易，把这些私有函数
   各自送回家才是主要劳动。
3. **存在一处真实循环依赖**，必须先破：

   ```
   deposit ──(incrementAccountDayRevision)──> account
   account ──(getActiveDepositRecords / rowToDepositRecord / …)──> deposit
   account ──(recomputeDebtLedger)──> debt
   debt    ──(claim/releaseDepositFromDebtTransaction)──> deposit
   ```

   破法：`incrementAccountDayRevision` + `getAccountEntriesRevision`（共 14 行，只是给
   `account_day_revisions` 表计数，不含任何 account 业务）移入 `core.ts`，反向边即断。
   剩下按 `core → deposit → debt → reconcile → account` 是一条有向无环链。

## 目标结构

`backend/db.ts` **保留为纯 re-export 桶**（最终约 25 行），`server.ts` 与 15 个测试文件的
import 一行都不用改，也不依赖打包器的目录索引解析。

```
backend/db.ts              ← 桶
backend/db/
  core.ts          ~260   类型、错误构造、readXxx/requireXxx、金额换算、app_settings、
                          表结构探测、数据库世代号、账期 revision 计数器
  security.ts       ~50   系统安全码（pbkdf2）
  log.ts           ~155   operation_logs + writeLog
  observability.ts ~205   api_request_events / api_client_observations / data_change_events
  settings.ts      ~130   付款方式、期初余额、报价单抬头
  seed.ts           ~25   默认查找表种子（migrations 与 rebuildDatabase 共用）
  open.ts +
  migrations.ts   ~1100   openAppDatabase + 全部一次性迁移/backfill + 分转换
  supplier.ts      ~200
  goods.ts         ~300   含 units/specs 查表、lookupGoodsSpecUnit、writeGoodsUpdateLog
  specProfile.ts   ~430   规格实体 + renameSpecSize
  quote.ts         ~280
  purchase.ts      ~350   purchase_records + writePurchaseUpdateLog
  purchaseOrder.ts ~600   单头/明细/费用/提货/付款
  money/
    deposit.ts     ~280
    debt.ts        ~700   含 archiveDebtLedger（原先孤零零卡在 todo 与考勤之间）
    reconcile.ts   ~400   四个 reconcile* —— 唯一同时 import debt 与 deposit 的文件
    account.ts     ~700
  todo.ts          ~200
  attendance.ts    ~350
  identity.ts      ~420   organizations + users + user_sessions
  backup.ts        ~280   备份策略 + rebuildDatabase
```

`identity.ts` 这个命名是刻意的——不能叫 `auth.ts`，`backend/auth.ts` 已存在。

## 搬运顺序

按「被依赖的先走」排，每波一个提交，每波结束都能编译、能跑测试。

| 波次 | 模块 | 状态 |
|---|---|---|
| 0 | `core` `security` `log` `observability` `settings` | ✅ 已完成 |
| 1 | `identity` `attendance` `todo` `backup` `seed`（四个独立域，互不相干） | ✅ 已完成 |
| 2 | `supplier` `goods` `specProfile` `quote` | ✅ 已完成 |
| 3 | `purchase` `purchaseOrder` | ✅ 已完成 |
| 4 | `money/deposit` → `money/debt` → `money/accountEntry` → `money/reconcile` → `money/account` | ✅ 已完成 |
| 5 | `open` + `migrations` + `audit` | ✅ 已完成 |

## 第 0 波：已搬运内容

行号指**拆分前**的 `backend/db.ts`（7320 行版本）。共 25 段、724 行。

### core.ts
| 原行号 | 内容 |
|---|---|
| 119 | `AppDatabase` |
| 407–411 | `tableColumns` |
| 789–805 | `rotateDatabaseGeneration` `ensureDatabaseGeneration` `getDatabaseGeneration` |
| 1005–1023 | `parseJsonArray` `parseJsonObject` |
| 1084–1099 | `addColumnIfMissing` `tableExists` |
| 2579–2581 | `roundMoney` |
| 2730–2743 | `getAccountEntriesRevision` `incrementAccountDayRevision` ← 破环关键 |
| 3245–3249 | `assertDatabaseGeneration` |
| 3766–3779 | `createConflictError` `createValidationError` |
| 6596–6606 | `normalizeIsoDate` `normalizeOptionalIsoDate` |
| 6728–6833 | `readPositiveNumber` … `getSetting` |
| 6839–6853 | `setSetting` `safeParseJson` |
| 6885–6902 | `nowLocal` `escapeHtml` |

### security.ts
| 原行号 | 内容 |
|---|---|
| 5396 | `ATTENDANCE_SALARY_PASSWORD_SETTING` |
| 6302–6322 | `requireAttendanceSalaryPassword` `isSecurityCodeSet` `requireSecurityCode` |
| 6855–6866 | `hashPassword` `verifyPassword`（pbkdf2 版） |

### log.ts
| 原行号 | 内容 |
|---|---|
| 2583–2596 | `resolveOperatorName` |
| 2598–2707 | `getLogs` `appendLogActionFilter` `addLog` `clearLogs` |
| 6868–6883 | `writeLog` |

### observability.ts
| 原行号 | 内容 |
|---|---|
| 807–839 | `PersistedDataChangeEvent` `ApiRequestOutcome` `ApiRequestEventInput` |
| 841–1003 | `recordApiClientObservation` `recordApiRequestEvent` `getApiObservabilitySummary` `appendDataChangeEvent` `getLatestDataChangeSequence` `getDataChangeEventsAfter` `rowToDataChangeEvent` |

### settings.ts
| 原行号 | 内容 |
|---|---|
| 124–129 | `DEFAULT_QUOTE_COMPANY_INFO` |
| 1288–1374 | `getPaymentMethods` … `setQuoteCompanyInfo` |
| 5480–5493 | `addPaymentMethod` `deletePaymentMethod` |
| 6835–6837 | `hasPaymentInitialBalances` |

## 第 1 波：已搬运内容

行号指**第 0 波之后**的 `backend/db.ts`（6655 行版本）。共 10 段、1199 行。

比原计划多出一个 `seed.ts`：`rebuildDatabase` 要调 `seedDefaultLookupData`，而后者同时被
迁移代码（第 5 波）使用。若把它留在 `db.ts`，就会出现 `db.ts → backup.ts → db.ts` 的环。
拆成 11 行的独立文件后，`backup.ts` 与将来的 `migrations.ts` 各自单向依赖它。

### seed.ts
| 行号 | 内容 |
|---|---|
| 5306–5315 | `seedDefaultLookupData` |

### todo.ts
| 行号 | 内容 |
|---|---|
| 4727–4862 | `getTodoTasks` `createTodoTask` `updateTodoTask` `deleteTodoTask` `reorderTodoTasks` |
| 5620–5643 | `getTodoTask` `rowToTodoTask` |
| 6011–6058 | `normalizeTodoTaskInput` … `nextTodoSortOrder` |

### attendance.ts
| 行号 | 内容 |
|---|---|
| 4872–5029 | 员工/考勤/工资配置 CRUD + 工资口令三件套 |
| 5674–5733 | `getAttendanceEmployee` `getAttendanceRecord` `getAttendanceSalaryConfig` + 三个 rowTo* |
| 5808–5857 | 三个 normalize* + `normalizeAttendanceStatus` `normalizeAttendanceMonth` `previousAttendanceMonth` |

### backup.ts
| 行号 | 内容 |
|---|---|
| 183–206 | `DatabaseBackupResult` `DatabaseBackupConfig` |
| 5032–5304 | `getDatabaseRebuildStatus` `setDatabaseRebuildPassword` `rebuildDatabase` + BACKUP_* 常量 + 备份全套 |

### identity.ts
| 行号 | 内容 |
|---|---|
| 6239–6654 | organizations + users + user_sessions 全区 |

> `identity.ts` 里**不做口令哈希**：调用方 `backend/server.ts` 用 `backend/auth.ts` 的 scrypt
> 算好 `passwordHash` 再传进来。不要引入 `db/security.ts` 的 pbkdf2。

## 第 2 波：已搬运内容

行号指**第 1 波之后**的 `backend/db.ts`（5439 行版本）。共 10 段、1201 行。

这波开始动文件尾部那坨 mapper / normalizer。事前担心的 `goods ←→ specProfile` 强耦合
并不存在——**两者零互相引用**（商品表只存规格文本，换算规则查 `goods_spec_profiles`）。
本波唯一跨边是 `quote → goods`（`normalizeQuoteItem` 要查 `getGoodsRow`）。

> 教训：第一次测依赖时我把 goods 的区间划成 1390–2016，把整个 specProfile 区（1431–1858）
> 圈了进去，于是「goods 引用 specProfile 34 次」——全是 specProfile 自己引用自己。
> 跨域引用计数必须用互不重叠的精确区间来测。

### supplier.ts
| 行号 | 内容 |
|---|---|
| 1229–1388 | 供应商分类 + 供应商 CRUD |
| 4699–4748 | `normalizeSupplierBrands` `normalizeSupplierInput` `getSupplierRow` `rowToSupplier` |

### specProfile.ts
| 行号 | 内容 |
|---|---|
| 1431–1858 | 规格实体全区（含 `previewRenameSpecSize` / `renameSpecSize` 与安全码阈值） |

### goods.ts
| 行号 | 内容 |
|---|---|
| 1390–1428 | `goods_units` / `goods_specs` 查找表 |
| 1860–2016 | 商品 CRUD |
| 4750–4792 | `normalizeGoodsInput` `getGoodsRow` `rowToGoods` |
| 4860–4867 | `lookupGoodsSpecUnit`（写 purchase_records 时取 spec_unit 快照，第 3 波要用） |
| 5412–5431 | `writeGoodsUpdateLog` |

### quote.ts
| 行号 | 内容 |
|---|---|
| 2018–2248 | `QUOTE_STATUSES` `QUOTE_PDF_COLUMNS` + 报价单全区 |
| 4794–4858 | `rowToQuote` `rowToQuoteItem` |

## 第 3 波：已搬运内容

行号指**第 2 波之后**的 `backend/db.ts`（4233 行版本）。共 5 段、989 行。

两个意外的好结果：

- `purchase` 与 `purchaseOrder` 几乎不互相依赖，只有 `purchaseOrder → rowToPurchase` 一处；
- **两者都完全不引用 account / debt / deposit 的任何符号**。这印证了 `db.ts` 里那段
  被禁用的 `migrateDebtFromPurchaseRecords` 注释：进货记录不会自动生成欠款账本或欠款流水。
  也就是说采购侧与钱账侧目前是干净解耦的，进销存要把「入库 → 应付」接起来时，
  这条边是**新增**的，不是去改一条既有的隐式耦合。

### purchase.ts
| 行号 | 内容 |
|---|---|
| 2287–2577 | `getPurchases` `getPurchaseAddresses` `getDashboardStats` + 进货记录 CRUD |
| 3683–3728 | `getPurchaseRow` `rowToPurchase` |
| 4099–4124 | `normalizePurchaseInput` |
| 4190–4224 | `writePurchaseUpdateLog` |

### purchaseOrder.ts
| 行号 | 内容 |
|---|---|
| 2579–3169 | 备货型采购单全区：四段聚合 SQL 常量、单头 CRUD、明细、整单费用、提货流水、付款与改额、三个 rowTo* |

> 进销存要复用的就是这里的 `recalcPickedQty`：已提量**从 `purchase_pickups` 流水重算，
> 不做累加**，避免漂移。库存数量应当照这个模式做，而不是在 `goods` 上存一个会漂的计数器。

## 第 4 波：已搬运内容

行号指**第 3 波之后**的 `backend/db.ts`（3231 行版本）。共 22 段、2161 行。

### 先量依赖，再定边界

动手前用脚本算出四个候选模块之间的**引用矩阵**，发现三条违反预定链路的边：

| 违规边 | 符号 | 处置 |
|---|---|---|
| `deposit → reconcile` | `buildDepositEntrySubject` | 纯字符串拼装，无 db 参数；本就被 deposit 与 reconcile 共用。移入 `deposit.ts`，边翻转为 `reconcile → deposit` |
| `debt → account` | `assertAccountPaymentReminderSource` | 名字像 account，但**只被 debt 的两处调用**，签名吃的是 `normalizeDebtTransactionInput` 的返回值。移入 `debt.ts` |
| `reconcile → account` | `normalizeAccountEntryInput` `NormalizedAccountEntry` | reconcile 只需要这个**数据形状**，不需要 account 的保存/校验逻辑。抽出 `money/accountEntry.ts`，两边都从它取 |

另外 `ACCOUNT_ENTRY_DEBT_SOURCE` / `ACCOUNT_PAYMENT_REMINDER_SOURCE` 被 account、reconcile、
debt **三方共用**。它们是 `debt_transactions.source_type` 的取值，放在链路下游的 `debt.ts`；
若留在 account，debt 就会反向依赖 account。

### 落地结果

| 文件 | 行 | 区间 |
|---|---|---|
| `money/deposit.ts` | 311 | 1029–1209、1743–1751、2119–2121、2819–2873、3112–3144 |
| `money/debt.ts` | 786 | 144–145、149–170、2276–2778、2876–3041、3068–3110、3146–3156 |
| `money/accountEntry.ts` | 111 | 1753、2789–2817、3160–3221 |
| `money/reconcile.ts` | 423 | 1863–2117、2123–2256 |
| `money/account.ts` | 711 | 1220–1266、1280–1384、1386–1740、1755–1861、2259–2272、3043–3066 |

实际生成的依赖方向（由脚本扫描引用自动得出，非人工指定）：

```
deposit      -> core
accountEntry -> core
debt         -> core, log, deposit
reconcile    -> core, log, deposit, debt, accountEntry
account      -> core, log, deposit, debt, accountEntry, reconcile
```

严格 DAG。全库 21 个模块、52 条依赖边，`scratchpad/cycles.mjs` 验证**零循环依赖**，`core` 不依赖任何模块。

## 第 5 波：已搬运内容

行号指**第 4 波之后**的 `backend/db.ts`（1040 行版本）。共 4 段、872 行。

| 文件 | 行 | 区间 | 说明 |
|---|---|---|---|
| `migrations.ts` | 684 | 214–598、727–996 | 全部一次性迁移与回填 |
| `open.ts` | 136 | 118–212 | `openAppDatabase` + schema 版本读取 + 迁移前备份 + 迁移编排 |
| `audit.ts` | 131 | 600–721 | 账目/定金/欠款一致性审计（只读，不参与 open 流程） |

`audit.ts` 是计划外拆出来的：`auditAccountDepositConsistency` 在 `db.ts` 内部**零调用**，
只被 `account-consistency-report.ts` 与两个测试引用，它是审计工具而非迁移，不该混在 migrations 里。

### 生成器的两个缺陷（本波暴露）

1. **外部包的默认导入没被带过去。** `open.ts` 需要 `import Database from 'better-sqlite3'`，
   但符号注册表只认本地模块的 export 名，于是漏了，`openAppDatabase` 的返回类型垮掉，
   连带 5 个测试文件报 `'db' is possibly null`。
2. **带别名的 import 没被带过去。** `migrations.ts` 用 `parseMoneyToCents` / `centsToMoneyValue`，
   它们来自 `import { moneyToCents as parseMoneyToCents } from '../src/utils/money'`，
   别名不在注册表里。

修法：加一张 `EXTERNAL` 表单独登记这两类，并按文件所在层数生成相对路径。
**任何按引用自动推导 import 的工具都要处理这两类**——它们在源文件里是「凭空出现」的标识符。

### prune 脚本的一个危险 bug

TS6192（整条 import 失效）的处理器原本从报告行向下找 `} from '`。碰到**单行 import**
时找不到结尾，一路吞到了下面那个 `export type { … } from './models'` 块，
**静默删掉 49 个类型导出**。公开面 diff（215 → 166）当场抓住了。

已修为：先判断报告行自身是否含 `from '`，是则只删该行；否则才向下找块尾，且找不到就中止。
这是「每一步都做机械化验收」价值的最好例证——靠人眼 review 97 行 diff 是看不出少了 49 个转发的。

## 最终结构

`backend/db.ts` 7320 行 → **97 行纯转发桶**，零实现代码，24 个域模块：

```
backend/db.ts                97   只做 re-export
backend/db/
  core.ts         279   security.ts   46   log.ts        152
  settings.ts     130   seed.ts       23   observability.ts 203
  open.ts         136   migrations.ts 684  audit.ts      131
  supplier.ts     224   goods.ts      286  specProfile.ts 452
  quote.ts        321   purchase.ts   427  purchaseOrder.ts 629
  todo.ts         230   attendance.ts 299  backup.ts     329
  identity.ts     438
  money/
    deposit.ts    310   debt.ts       785  accountEntry.ts 111
    reconcile.ts  422   account.ts    710
```

24 个模块、57 条依赖边、**零循环依赖**（`scratchpad/cycles.mjs` 验证），`core` 不依赖任何模块。

五波全程 `backend/server.ts` 与 15 个测试文件**一行未改**；公开 API 面
**215 个符号，每一波 diff 都为空**；`npm test` 24 个用例每波全绿。

## 工具

`scratchpad/split-wave.mjs`（每波改配置后复用）：

1. **先断言再动手**——每段声明预期的首行前缀与末行内容，任一段对不上就整体中止，不写任何文件。
   第 0 波靠这个拦住了 CRLF 问题和一处多算一行的区间；第 1 波靠它确认了全部 10 段边界。
2. **import 自动推导**——扫描新模块实际引用的标识符，与「已拆模块 + models + schema +
   requestContext + node 内置」符号表比对生成，不靠手写。
3. **接线由 `wire.mjs` 生成**——按「剩余 db.ts 是否仍引用」决定 import，
   按「是否属于拆分前的公开面」决定 re-export。

失效的 import 不用自己找：`noUnusedLocals` 会逐条报出来（第 1 波报了 18 个，全是随代码搬走的类型）。

## 验收方法

这是重构不是改逻辑，验收必须是机械的，不能靠肉眼 review。

**1. 公开 API 面零变化。** 对比拆分前后 `backend/db.ts` 的导出符号集合（含
`export { … } from` 转发与 `export type { … } from` 块），必须完全一致：

```bash
# 见 scripts 或临时脚本：解析 export 声明 + 转发列表，排序后 diff
# 第 0 波结果：215 个符号，diff 为空
```

**2. 类型检查。** `npx vue-tsc --noEmit` 必须零错误。
`tsconfig.json` 开了 `noUnusedLocals`，所以它会精确指出哪些 import 已失效——
不用猜 `db.ts` 还需要哪些符号，让编译器告诉你。

**3. 全量测试。** `npm test`（`scripts/run-account-consistency-tests.mjs`，23 个用例）全绿。

> ⚠️ 那个测试清单是**手写数组**，新增 `.test.ts` 不登记就静默不跑。
> 目前 `backend/online-users.test.ts` 与 `src/domain/ledgerPresentation.test.ts` 就没在跑。

## 拆分过程中发现的两件事

**1. 有两套互不兼容的口令哈希，不要合并。**
- `backend/db/security.ts`：pbkdf2-sha256 + hex（系统安全码 / 工资访问 / 清空日志）
- `backend/auth.ts`：scrypt + base64（用户登录）

存储格式不同，合并会让已有口令全部失效。把前者单独放进 `security.ts` 就是为了让这个边界显式化。

**2. 库存流水其实已经写过一遍了。**
`purchaseOrder` 区的 `recalcPickedQty`（原 4479 行，注释写着「从流水重算某个明细行的已提量，
避免累加漂移」）配合 `purchase_pickups` 表，正是进销存该用的模式——流水 append-only，
数量靠重算而非累加。做库存模型时直接沿用，不要另起炉灶。

另注：`purchase_records.stock_status` 目前是 0/1/2 的标记（未入库/已入库/已打单），
已进入索引、筛选、统计与变更日志。`goods` 表没有任何数量字段，也完全没有销售/出库的表。
这两点是做库存数据模型时必须先拍板的事，定错了是数据迁移灾难。
