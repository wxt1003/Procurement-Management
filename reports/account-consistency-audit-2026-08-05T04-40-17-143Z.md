# 账户流水与定金一致性审计报告

- 生成时间：2026-08-05T04:40:17.818Z
- 源数据库：I:\Procurement Management\procurement.db
- 执行方式：只读复制源数据库，在临时副本上打开并审计；源数据库未修改。
- 迁移预检：BLOCKED_BY_DATA
- 确定性问题：1
- 待人工核验的已抵扣定金：9
- 人工核验分类：有旧欠款候选 1；无抵扣候选证据 8。
- 已抵扣定金追溯汇总：总计 14；账户结算 0；欠款交易 5；跨模块重复 0；无权威关联 9。

## 一致性计数

| 检查项 | 数量 |
|---|---:|
| duplicateSourceDeposits | 0 |
| duplicateSettlementDeposits | 0 |
| orphanSourceDeposits | 0 |
| orphanSettlementDeposits | 0 |
| deletedSourceDeposits | 0 |
| deletedSettlementDeposits | 0 |
| invalidSourceRelations | 0 |
| invalidSourceValues | 0 |
| invalidSettlementFields | 0 |
| invalidSettlementRelations | 0 |
| negativeSettlementAmounts | 0 |
| invalidDepositRecords | 0 |
| duplicateDebtDepositApplications | 0 |
| orphanDebtTransactionDeposits | 0 |
| crossModuleDepositApplications | 0 |
| debtDepositStatusMismatches | 1 |
| foreignKeyViolations | 0 |

## 确定性问题明细

### 1. 欠款抵扣关系与定金状态不一致

- 代码：debtDepositStatusMismatches
- 记录：定金 47；欠款交易 165
- 证据：`{"debt_transaction_id":165,"deposit_id":47,"ledger_id":22,"date":"2026-07-24","deposit_order_no":"12356","deposit_status":"PENDING_DEDUCTION","deposit_deleted_at":""}`

## 已抵扣定金人工核验清单

| 定金 ID | 日期 | 订单号 | 金额 | 付款方式 | 来源流水 ID | 旧欠款候选 ID | 核验原因 |
|---:|---|---|---:|---|---|---|---|
| 1 | 2026-06-19 | 623 | 200 | 微信 | 9572 | - | 没有账户结算流水或携带 deposit_id 的有效欠款交易；可能是人工修改状态，需要人工确认。 |
| 2 | 2026-06-19 | 612 | 1000 | 农业银行 | 9575 | - | 没有账户结算流水或携带 deposit_id 的有效欠款交易；可能是人工修改状态，需要人工确认。 |
| 5 | 2026-06-20 | 302 | 500 | 农业银行 | 1744 | 70 | 存在仅按定金订单号匹配的旧欠款交易，但缺少 deposit_id 权威关联，需要人工确认。 |
| 6 | 2026-06-20 | 303 | 550 | 农业银行 | 1746 | - | 没有账户结算流水或携带 deposit_id 的有效欠款交易；可能是人工修改状态，需要人工确认。 |
| 11 | 2026-06-23 | 657 | 1380 | 农业银行 | 24073 | - | 没有账户结算流水或携带 deposit_id 的有效欠款交易；可能是人工修改状态，需要人工确认。 |
| 18 | 2026-06-27 | 667 | 720 | 农业银行 | 13672 | - | 没有账户结算流水或携带 deposit_id 的有效欠款交易；可能是人工修改状态，需要人工确认。 |
| 20 | 2026-06-28 | 313 | 1370 | 农业银行 | 20459 | - | 没有账户结算流水或携带 deposit_id 的有效欠款交易；可能是人工修改状态，需要人工确认。 |
| 21 | 2026-06-28 | 2222 | 150 | 农业银行 | 20460 | - | 没有账户结算流水或携带 deposit_id 的有效欠款交易；可能是人工修改状态，需要人工确认。 |
| 29 | 2026-07-01 | 566 | 306 | 农业银行 | - | - | 没有账户结算流水或携带 deposit_id 的有效欠款交易；可能是人工修改状态，需要人工确认。 |

## 迁移执行记录

- 状态：SUCCESS
- 版本：20260722 → 20260725
- 迁移前备份：I:\Procurement Management\backups\procurement-migration-v20260722-20260721-160014.db
- 转换记录：账户流水 400；定金 46；欠款交易 156
- 舍入调整：0 项
- 已回滚：否
