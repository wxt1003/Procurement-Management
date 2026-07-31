# 账户流水与定金 M4 验收记录

- 日期：2026-07-21
- 范围：阶段三行级流水保存、迁移、兼容和多客户端并发
- 数据安全：迁移预检在真实数据库只读副本上执行，源 `procurement.db` 未修改

## 数据库与协议

- 数据库版本：`20260725`。
- `account_entries.version`：新行从 1 开始，每次业务修改或排序修改递增。
- `account_entries.sort_order`：按日期保存显示顺序；旧数据按 `date + id` 回填为从 0 开始的序号。
- `PATCH /api/account-entries/:syncKey`：新增或修改；新增要求 `expectedVersion=0`。
- `DELETE /api/account-entries/:syncKey`：按行版本删除。
- `PUT /api/account-entries/reorder`：校验参与排序的完整流水集合及各行版本后一次更新。
- 三种命令均携带 `commandId` 和数据库世代；响应丢失后可以安全重放。

## 事务与兼容

- 行级新增、修改、删除先构造当前日期的目标快照，再复用现有定金、结算和欠款对账服务；只有目标账户行采用差量 SQL 写入。
- 来源定金创建/修改/删除、结算定金占用/释放、欠款交易创建/更新/软删除仍与目标流水处于同一事务。
- 人工在对账后抛错时，流水、定金、欠款交易、日期 revision 和命令回执全部回滚。
- 日聚合兼容接口继续使用 `expectedDayRevision`，但不再执行整日 `DELETE + INSERT`；只修改发生业务变化的行，未变行 ID/version 保持不变。

## 多客户端验收

| 场景 | 结果 |
|---|---|
| 两个客户端同时新增同一天不同 `syncKey` | 两个请求均成功 |
| 两个客户端同时修改同一天不同流水 | 两个请求均成功，各自行版本递增 |
| 两个客户端用相同版本修改同一流水 | 一个成功，一个返回 `ENTRY_EDIT_CONFLICT` |
| 排序时任一行版本或集合已变化 | 整体返回 `ENTRY_REORDER_CONFLICT`，不部分排序 |
| 排序命令响应丢失后按原 `commandId` 重试 | 返回原结果，不重复递增版本 |
| 行级创建/删除来源定金 | 定金与流水同时创建或同时删除 |
| 行级创建/修改/删除欠款入账 | `ACCOUNT_ENTRY + syncKey` 欠款交易同步创建、更新、软删除 |

## 前端保存规划

- 保存基线按 `syncKey` 保存服务端版本和排序。
- 业务字段变化生成单行 PATCH；基线行消失生成 DELETE；只有顺序变化生成 reorder。
- ID、version、sortOrder 等服务端技术字段变化不会误判为业务编辑。
- 请求期间用户继续编辑时，只合并服务端返回的 ID、版本和定金关联，后续草稿继续生成下一条命令。
- 网络错误或 5xx 保留原请求和 `commandId`；409 不自动重试并保留目标行草稿。

## 验证结果

- `npm.cmd test`：通过，共九组测试。
- `npx.cmd vue-tsc --noEmit`：通过。
- `npm.cmd run build`：完整安装包构建通过；只有既有的大 chunk 和 package 元数据警告。
- `npm.cmd run audit:account-consistency -- procurement.db reports/account-consistency-audit-m4-preflight-2026-07-21.json`：通过，退出码 0。
- 真实库副本：400 条账户流水、46 条定金、156 条欠款交易；舍入调整 0，17 项确定性问题和外键问题均为 0。

## 工具说明

本轮尝试启动独立 M4 临时数据库进行点击级复验，应用 API/Vite 均正常；但浏览器控制插件安装目录缺少其声明必需的 `scripts/browser-client.mjs`，因此未执行页面点击。M4 的前端保存规划、真实 HTTP 路由、并发事务、类型检查和生产构建均有可重复自动化证据。
