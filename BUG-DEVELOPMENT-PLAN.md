# `bug.txt` 改动开发计划（供 5.6 luna 执行）

## 1. 目标

把“每日资金流水”和“地址欠款账本”的财务记账职责拆开：

- `AccountView.vue` 只记录每日资金流水。
- 在资金流水中录入“欠款入账”时，可以继续选择一个欠款地址，但这只用于生成提醒，不再自动新增、更新或删除账本收款记录。
- 付款记录和定金抵扣全部在 `LedgerView.vue` 中完成。
- `LedgerView.vue` 右下角显示待处理的付款提醒；用户从提醒进入“记收款”并保存后，提醒消失。
- 资金流水现有结算浮层的代码先保留，但 UI 不再挂载，也不能再通过 API 占用定金或修改账本余额。

## 2. 不可改变的业务规则

执行时必须遵守以下规则，不要自行扩展需求：

1. 保存、编辑、删除“欠款入账”流水，不得自动改变任何地址账本余额。
2. 保存资金流水不得自动创建 `debt_transactions`。
3. 资金流水不得新增定金抵扣、抹零或订单结算。
4. `欠款入账` 没有选择欠款地址时仍可作为普通流水保存，但不生成账本提醒。
5. 提醒只是业务提示，不写入通用 `todo_tasks` 表。它应由 `account_entries` 和已补录的账本收款动态计算，避免重复任务和脏任务。
6. 打开或关闭提醒不算完成；只有成功保存对应的账本 `PAYMENT` 记录后才算完成。
7. 删除这条补录的账本收款后，提醒应重新出现。
8. 删除尚未处理的资金流水后，对应提醒应自动消失。
9. 不删除结算浮层组件、旧字段和旧函数；只解除挂载、入口和写入能力，方便以后决定是否复用。
10. 不修改通用待办事项页面 `TodoView.vue`。

## 3. 当前代码事实

以下是实现前必须理解的现状：

- 页面入口 `src/views/AccountView.vue` 只挂载 `src/components/AccountWorkspace.vue`。
- 流水表格在 `src/components/account/AccountLedgerPanel.vue`。
- 结算浮层在 `src/components/account/AccountSettlementEditor.vue`，由 `AccountWorkspace.vue` 挂载。
- 流水页大部分状态和保存逻辑集中在 `src/composables/useAccountWorkspace.ts`。
- `useAccountWorkspace.ts` 的 `applyDebtOrderSelection()` 会写入 `debtLedgerId`，当前还会把账本欠款额写入 `orderAmount`。
- `AccountLedgerPanel.vue` 的金额列会显示 `.sales-settlement-chip`，点击后打开结算浮层。
- 后端 `backend/db.ts` 的 `reconcileAccountDebtPayments()` 会把“欠款入账”自动同步成 `debt_transactions`，来源为 `source_type = 'ACCOUNT_ENTRY'`。
- 同一个函数还会生成 `syncKey:deposit` 和 `syncKey:writeoff` 两类衍生账本记录。
- `backend/db.ts` 的资金流水保存、行级保存和删除流程都会调用该同步函数。
- 账本的付款/定金操作已经存在于 `src/views/debt/LedgerView.vue`、`DebtTxFormModal.vue`、`LedgerDepositPickerDialog.vue` 和 `useLedgerDepositPicker.ts`，应复用，不要再造一套付款表单。
- `debt_transactions` 已有 `source_type`、`source_key` 和唯一索引，可用于标记“由哪条提醒补录”，不需要新建提醒表。
- 当前 schema 版本是 `20260725`，数据库升级前会自动备份。

## 4. 采用的数据设计

### 4.1 新增前端/后端类型

在 `src/types/index.ts` 和 `backend/models.ts` 分别增加同结构的 `AccountPaymentReminder`：

```ts
interface AccountPaymentReminder {
  accountEntryId: number
  syncKey: string
  date: string
  ledgerId: number
  ledgerAddress: string
  customer: string
  amount: number
  paymentMethod: string
  remark: string
  ledgerStatus: LedgerStatus // 后端可用 string 联合类型或已有类型
}
```

不要把 `orderAmount`、定金或抹零字段放进提醒。

### 4.2 提醒的完成标记

复用 `debt_transactions.source_type/source_key`：

- 新来源常量固定为 `ACCOUNT_PAYMENT_REMINDER`。
- `source_key` 固定保存资金流水的 `account_entries.sync_key`。
- 从提醒保存的账本记录必须是 `type = 'PAYMENT'`。
- 普通手工收款的 `source_type/source_key` 继续为空。
- 旧的自动同步来源 `ACCOUNT_ENTRY` 只用于迁移和兼容判断，不再产生新记录。

### 4.3 待办查询

在 `backend/db.ts` 新增 `getAccountPaymentReminders()`。查询条件必须全部满足：

- `account_entries.entry_type = '欠款入账'`；
- `amount_cents > 0`；
- `debt_ledger_id IS NOT NULL`；
- 能关联到真实的 `debt_ledgers` 和 `debt_customers`；
- 不存在未删除的 `debt_transactions`，且该记录的 `source_type = 'ACCOUNT_PAYMENT_REMINDER'`、`source_key = account_entries.sync_key`。

按流水日期从早到晚排序，同一天按流水 ID 从小到大排序，让最早待处理项优先。

建议 SQL 形态：

```sql
SELECT ...
FROM account_entries a
JOIN debt_ledgers l ON l.id = a.debt_ledger_id
JOIN debt_customers c ON c.id = l.customer_id
WHERE a.entry_type = '欠款入账'
  AND a.amount_cents > 0
  AND a.debt_ledger_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM debt_transactions t
    WHERE t.source_type = 'ACCOUNT_PAYMENT_REMINDER'
      AND t.source_key = a.sync_key
      AND COALESCE(t.deleted_at, '') = ''
  )
ORDER BY a.date ASC, a.id ASC
```

## 5. 实施步骤

### 阶段 A：先补测试，固定新行为

涉及文件：

- `backend/account-consistency.test.ts`
- `backend/account-row-api.test.ts`
- `backend/account-api.test.ts`（或新增聚焦的后端测试文件，并加入测试脚本）
- `scripts/run-account-consistency-tests.mjs`

操作：

1. 把原先断言“欠款入账自动生成/更新/软删除 `ACCOUNT_ENTRY` 账本收款”的测试改为：
   - 新建资金流水后账本余额不变；
   - `debt_transactions` 不新增；
   - 待办查询返回一条提醒。
2. 增加“编辑流水金额不会修改已存在账本收款”的测试。
3. 增加“删除未处理流水后提醒消失”的测试。
4. 增加“创建带 `ACCOUNT_PAYMENT_REMINDER` 来源的付款后提醒消失”的测试。
5. 增加“删除该付款后提醒重新出现”的测试。
6. 增加重复处理同一提醒的并发/唯一性测试：第二次提交必须返回明确冲突，不能产生两条收款。
7. 增加安全校验测试：提醒来源只能用于 `PAYMENT`，并且 `sourceKey` 必须对应存在的“欠款入账”流水和同一个 `ledgerId`。
8. 保留定金独立创建、账本页定金抵扣和并发占用测试；只删除资金流水结算占用定金的旧预期。

阶段验收：测试应先因新功能尚未实现而失败，不能为了变绿直接删掉覆盖范围。

### 阶段 B：切断资金流水对账本和定金的自动修改

涉及文件：

- `backend/db.ts`
- `src/composables/useAccountWorkspace.ts`

后端操作：

1. 从资金流水的整日保存、单行保存和删除事务中停止调用 `reconcileAccountDebtPayments()`。
2. 保留 `reconcileAccountDebtPayments()` 函数本体，添加注释说明它是停用的旧逻辑，不再从生产保存路径调用。
3. 资金流水输入标准化时禁止有效的结算数据：
   - `orderAmount` 最终为 `null`；
   - `settlementDepositId` 最终为 `null`；
   - `depositDeduction` 最终为 `0`；
   - `writeOffAmount` 最终为 `0`。
4. 推荐对非空/非零旧结算参数返回业务校验错误，例如“资金流水已不支持结算，请在地址账本操作”，避免旧客户端继续占用定金。不要静默接受并继续结算。
5. 确认保存“欠款入账”只写 `account_entries`，不调用账本余额重算。
6. `debtLedgerId` 继续保存，因为它是生成提醒所需的目标地址，不代表已经记收款。

前端操作：

1. `normalizeRow()` 无条件输出空的结算字段，不再根据 `isSettlementEntryType()` 持久化结算值。
2. `applyDebtOrderSelection()` 只设置：
   - `row.subject = ledger.address`；
   - `row.debtLedgerId = ledger.id`。
3. 删除 `applyDebtOrderSelection()` 中给 `row.orderAmount` 赋账本余额的代码。
4. 未选择账本时同时清空 `subject` 和 `debtLedgerId`。
5. 不删除结算相关 refs、computed 和 functions；后续阶段只移除它们的 UI 使用点。

阶段验收：新建、编辑、删除“欠款入账”流水后，`debt_transactions` 数量和账本余额均不变化；定金状态也不变化。

### 阶段 C：数据库一次性兼容迁移

涉及文件：

- `backend/schema.ts`
- `backend/db.ts`
- `backend/account-consistency.test.ts`

操作：

1. 把 `CURRENT_SCHEMA_VERSION` 提升到 `20260805`；这会触发现有的数据库升级前备份。
2. 在 `runApiMigrations()` 中增加只在旧版本 `< 20260805` 执行的迁移函数，例如 `migrateAccountSettlementSeparation()`。
3. 迁移必须放在一个数据库事务内完成。
4. 旧 `source_type = 'ACCOUNT_ENTRY'` 数据只做兼容读取，不进行重写：
   - 不软删除历史定金抵扣或抹零衍生收款；
   - 不把基础收款转换成新的待办来源，也不清理来源字段；
   - 保留历史收款的创建、修改、删除结果，避免升级时改变账本余额。
5. 不释放资金流水结算占用的定金，也不清空资金流水的
   `order_amount_cents`、`settlement_deposit_id`、`deposit_deduction_cents`、`write_off_amount_cents`；
   定金抵扣状态、抹零金额及其他结算字段必须保持升级前状态。
6. 迁移函数只负责版本门禁；新写入路径停止自动同步，历史 `ACCOUNT_ENTRY` 记录继续按兼容规则展示。
7. 后续编辑或删除同一天流水时，历史结算字段也按只读快照保留，不释放或重新占用原定金。
8. 增加迁移回归测试：旧数据再次打开及编辑后，定金状态、抹零、结算字段以及收款记录的软删除状态均不变。

注意：不要删除 `account_entries` 的旧结算列，也不要删除旧结算函数；本次只清数据并停用写入。

### 阶段 D：新增提醒 API 和安全的补录来源

涉及文件：

- `backend/models.ts`
- `backend/db.ts`
- `backend/server.ts`
- `src/types/index.ts`
- `src/services/debtService.ts`

操作：

1. 新增 `GET /api/debt/payment-reminders`，返回 `AccountPaymentReminder[]`。
2. 在 `debtService.ts` 新增 `getAccountPaymentReminders()`。
3. 扩展 `DebtTransactionInput` 和前端 `DebtTransaction/CreateDebtTxDto`，允许可选 `sourceType/sourceKey`。
4. `createDebtTransaction()` 只接受以下两种来源：
   - 普通手工记录：两个来源字段都为空；
   - 提醒补录：`sourceType === 'ACCOUNT_PAYMENT_REMINDER'` 且 `sourceKey` 非空。
5. 对提醒补录在后端强制校验：
   - 类型必须是 `PAYMENT`；
   - 对应资金流水存在且类型为“欠款入账”；
   - 资金流水的 `debt_ledger_id` 等于提交的 `ledgerId`；
   - 提交金额等于资金流水金额；
   - 账本未归档；
   - 当前没有未删除的同来源付款。
6. 插入时把来源写入 `debt_transactions.source_type/source_key`。
7. 如果相同来源存在已软删除记录，复用并恢复该记录，不要直接 INSERT；现有唯一索引不区分软删除数据，直接 INSERT 会冲突。
8. 编辑提醒补录产生的交易时，只允许改日期、支付方式和备注；不允许改成欠款、不允许更换账本、不允许改变金额。后端必须校验，不能只依赖前端禁用控件。
9. 删除提醒补录交易仍使用现有软删除流程；删除成功后查询自然重新出现提醒。
10. 重复提交应转换成可识别的 409 冲突错误，前端收到后刷新提醒并提示“该待办已处理”。

阶段验收：API 能完整走通“出现提醒 → 补录付款 → 提醒消失 → 删除付款 → 提醒恢复”。

### 阶段 E：从流水页移除结算浮层入口

涉及文件：

- `src/components/AccountWorkspace.vue`
- `src/components/account/AccountLedgerPanel.vue`
- `src/styles/account-workspace.css`
- `src/styles/accountWorkspaceStyles.test.ts`

操作：

1. 在 `AccountWorkspace.vue` 中移除 `AccountSettlementEditor` 的 import 和模板挂载。
2. 不删除 `src/components/account/AccountSettlementEditor.vue`。
3. 在 `AccountLedgerPanel.vue` 删除金额列中的 `.sales-settlement-chip` 按钮块。
4. 删除该组件脚本顶部仅供结算按钮使用的解构项，避免 TypeScript 未使用或模板找不到变量。
5. 新增行按钮的 disabled 条件中移除 `salesSettlementVisible`。
6. 金额列表头从“实收金额”改为“金额”，避免继续表达订单结算语义。
7. 结算相关 CSS 可以保留，但在 CSS 旁增加“旧结算 UI 暂时保留，当前未挂载”的注释。不要大范围清理 CSS。
8. 更新样式静态测试：断言流水表格不再包含结算 chip；不要断言旧组件文件已经删除。

阶段验收：流水页上找不到“结算”按钮和结算浮层；正常录入、编辑、分组、自动保存仍可用。

### 阶段 F：在账本页实现右下角提醒面板

涉及文件：

- 新建 `src/components/debt/LedgerPaymentReminderPanel.vue`
- `src/views/debt/LedgerView.vue`
- `src/components/debt/DebtTxFormModal.vue`
- `src/services/debtService.ts`
- `src/types/index.ts`

面板要求：

1. 位于 `LedgerView.vue` 工作区右下角，使用绝对定位在账本工作区内，不要用覆盖整个应用的全局 fixed。
2. 没有提醒时不显示面板。
3. 面板标题显示“待补录收款”和数量徽标。
4. 每项至少显示：流水日期、欠款地址、金额、支付方式。
5. 列表最多占固定高度，超出时内部滚动，不得遮住整个账本时间线。
6. 每项提供“去记收款”按钮；可以折叠面板，但不能提供“忽略/完成”按钮。
7. 已归档账本的提醒显示禁用态和“账本已归档，无法补录”，不能打开付款表单。

`LedgerView.vue` 操作：

1. 增加 `paymentReminders`、`remindersLoading` 和当前正在处理的 `activePaymentReminder` 状态。
2. `load()` 同时加载账本和提醒；加载提醒失败时给 toast，但不要让整个账本列表加载失败。
3. 点击“去记收款”时：
   - 找到并打开对应 ledger；
   - 设置 `txModalMode = 'PAYMENT'`；
   - 用提醒的金额、支付方式、日期预填表单；
   - 备注建议预填 `资金流水待办补录：YYYY-MM-DD`；
   - 保存来源上下文 `sourceType/sourceKey`；
   - 打开现有 `DebtTxFormModal`。
4. `onSaveTx()` 仅在“新建 PAYMENT 且存在 activePaymentReminder”时给 payload 加上：
   - `sourceType: 'ACCOUNT_PAYMENT_REMINDER'`；
   - `sourceKey: activePaymentReminder.syncKey`。
5. 提醒补录第一次保存成功后强制关闭弹窗并清空 `activePaymentReminder`，不要让“保存并继续”对同一个提醒提交第二次。
6. 保存后重新加载账本、当前账本交易和提醒列表。
7. 普通“记收款”和“定金抵扣”保持原流程，不带提醒来源。
8. 关闭付款弹窗时清空 `activePaymentReminder`，不能让来源泄漏到下一次普通收款。
9. 时间线来源标签：
   - 旧 `ACCOUNT_ENTRY` 可继续显示“资金流水同步”（仅兼容异常旧数据）；
   - 新 `ACCOUNT_PAYMENT_REMINDER` 显示“资金流水待办补录”。

`DebtTxFormModal.vue` 操作：

1. 扩展 `PaymentPrefill`，增加可选 `date`。
2. 监听预填时同步更新 `form.date`。
3. 编辑 `sourceType === 'ACCOUNT_PAYMENT_REMINDER'` 的交易时，锁定模式、金额和账本，只允许修改日期、支付方式、备注，并显示简短说明。
4. 普通付款和定金抵扣表单行为不能改变。

阶段验收：用户从右下角提醒可以完成一笔账本收款；成功后余额变化一次、提醒消失，且不会自动动用定金。

### 阶段 G：跨页面刷新和错误处理

涉及文件：

- `src/views/debt/LedgerView.vue`
- `src/services/dataSync.ts`（通常不需要新增 topic）
- `backend/server.ts`

操作：

1. 复用现有 `debt-ledgers` 变更 topic。资金流水 mutation 当前已经发布该 topic，因此无需新增 topic 名称。
2. 在 `LedgerView.vue` 使用 `useDataSyncRefresh(['debt-ledgers'], ...)`，刷新账本和提醒。
3. 正在编辑付款弹窗时不要强制重置用户表单；先标记 dirty，关闭弹窗后刷新。
4. 处理以下错误并给出明确 toast：
   - 提醒已被其他客户端处理；
   - 账本已经归档；
   - 资金流水已删除或更换地址；
   - 金额与原流水不一致；
   - 网络失败。
5. 错误后刷新提醒列表和当前账本，避免界面继续显示过期状态。

## 6. 必须覆盖的验收场景

### 自动化验收

1. `npm.cmd test`
2. `npx.cmd vue-tsc --noEmit`
3. `npx.cmd vite build`

### 手工验收

1. 在流水页新增普通“费用”：账本页无提醒、账本余额不变。
2. 新增“欠款入账”但不选地址：可保存，无提醒、账本余额不变。
3. 新增“欠款入账”并选择地址：保存后账本余额仍不变；打开账本页，右下角出现一条提醒。
4. 修改未处理流水的日期、金额、支付方式：提醒内容随之更新，账本余额不变。
5. 把未处理流水改成其他类型或删除：提醒消失，账本余额不变。
6. 点击“去记收款”：弹窗默认是 PAYMENT，地址、金额、日期、支付方式正确。
7. 保存补录：只新增一条 PAYMENT，账本余额只减少一次，提醒消失。
8. 编辑补录记录：可以改日期、支付方式、备注；不能改金额、类型和账本。
9. 删除补录记录：账本余额恢复，提醒重新出现。
10. 从账本页普通“记收款”：不影响任何提醒，除非它明确是从提醒按钮打开。
11. 从账本页选择定金抵扣：定金状态正常从待抵扣变为已抵扣；流水页没有定金抵扣入口。
12. 两个客户端同时处理同一提醒：只能成功一笔，另一个收到冲突提示并刷新。
13. 升级含旧自动同步数据的数据库：基础收款余额保持，旧提醒不重复出现，旧定金/抹零衍生记录被移除，资金流水占用的定金恢复可用。

## 7. 明确禁止的实现方式

- 不要只隐藏前端按钮而保留后端自动同步。
- 不要在保存资金流水时调用 `createDebtTransaction()`。
- 不要把提醒直接写成 `todo_tasks`。
- 不要用地址文本匹配判断提醒归属；必须使用 `debtLedgerId` 和稳定的 `syncKey`。
- 不要通过“金额相同”猜测某笔普通付款已经处理提醒。
- 不要在点击提醒时就把提醒标记完成。
- 不要删除旧结算字段、旧结算组件或 `reconcileAccountDebtPayments()` 函数。
- 不要改变账本页现有的定金整笔抵扣规则。
- 不要用前端校验代替后端校验。
- 不要在迁移中硬删除历史交易；使用软删除并复用现有余额重算函数。

## 8. 建议提交顺序

为降低低级别模型一次改动过大的风险，按以下顺序逐个提交，每步都运行相关测试：

1. `test: define account payment reminder behavior`
2. `refactor: stop account entries from mutating debt ledgers`
3. `migration: separate legacy account settlements from ledgers`
4. `feat: add account payment reminder api`
5. `ui: remove settlement entry points from account table`
6. `ui: add ledger payment reminder panel`
7. `test: cover reminder lifecycle and regression cases`

每个提交只处理标题对应范围。若某一步失败，先修复当前步骤，不要同时重构无关页面。

## 9. 完成定义

只有同时满足以下条件才算完成：

- 流水页没有结算浮层入口；
- 新旧客户端都不能通过资金流水继续占用定金；
- 资金流水的增删改不再自动修改账本交易和余额；
- 带欠款地址的“欠款入账”会在账本页形成可操作提醒；
- 从提醒补录、删除补录、并发重复处理的生命周期正确；
- 旧数据迁移安全且有自动备份、幂等测试；
- 自动化测试、类型检查和前端构建全部通过；
- 没有删除文档要求暂时保留的旧功能代码。
