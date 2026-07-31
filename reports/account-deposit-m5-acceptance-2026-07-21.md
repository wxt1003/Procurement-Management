# 账户流水与定金 M5 验收记录

- 日期：2026-07-21
- 范围：阶段四页面拆分、统一状态反馈、恢复草稿、文档与部署收口
- 数据安全：未改动真实 `procurement.db`；一致性审计只操作临时副本
- 数据库与 API：继续使用 M4 schema `20260725` 和行级协议，本阶段没有修改事务语义

## 上下文续接检查

M5 开始前重新读取了任务计划、`进度.txt`、M4 验收记录和工作区差异，并先运行 M4 九组测试。项目文件能够独立恢复数据库版本、业务规则、行级接口、人工核验项和上次验证结果，上下文压缩没有影响任务完成度。

项目声明的 CodeGraph MCP 工具在本次环境中没有暴露，因此结构检查使用定向文件读取和 TypeScript 编译完成；未依赖对话摘要推断完成状态。

## 页面结构

| 职责 | 当前入口 |
|---|---|
| 路由挂载 | `src/views/AccountView.vue` |
| 页面编排与控制器提供 | `src/components/AccountWorkspace.vue` |
| 流水表格 | `src/components/account/AccountLedgerPanel.vue` |
| 定金管理 | `src/components/account/AccountDepositPanel.vue` |
| 定金编辑与状态原因 | `src/components/account/AccountDepositDialogs.vue` |
| 欠款地址选择 | `src/components/account/AccountDebtPickerDialog.vue` |
| 销售/欠款结算 | `src/components/account/AccountSettlementEditor.vue` |
| 余额显示与初始余额 | `src/components/account/AccountBalanceDialogs.vue` |
| 页面状态与业务控制器 | `src/composables/useAccountWorkspace.ts` |
| 行级保存规划 | `src/utils/accountRowPersistence.ts` |
| 本机恢复草稿 | `src/utils/accountRecoveryDraft.ts` |
| 页面样式 | `src/styles/account-workspace.css` |

`AccountView.vue` 只挂载工作区；各子组件从同一个控制器上下文读取状态和动作，不复制保存、定金、欠款或结算规则。控制器对外暴露面由机械迁移时的 263 个绑定收敛为 149 个实际 UI 依赖。

## 状态与恢复体验

- 首次加载、静默刷新、定金列表、欠款地址和各保存动作继续使用各自明确的 loading 状态。
- 自动保存失败显示页内错误，网络或 5xx 可按原幂等命令重试。
- 行级冲突明确区分为冲突状态，本地草稿不被服务端结果覆盖，可选择备份并重新加载。
- 数据库世代变化或冲突备份会生成按日期隔离的本机恢复副本；重新进入日期时可恢复或忽略。
- 恢复副本解析失败或内容损坏时安全降级为空，不影响页面加载。
- 普通成功动作继续只在服务端提交完成后提示；自动保存成功由状态条显示最近保存时间，避免重复弹窗。

## 行为保持

- M4 的 PATCH/DELETE/reorder 行级接口、`expectedVersion`、`commandId` 和数据库世代检查保持不变。
- 定金创建/删除、定金抵扣和欠款入账继续在服务端同一事务内完成。
- 日聚合接口仍为差量兼容入口，没有恢复整日删除重建。
- `structuredClone` 修复继续由 JSON 安全快照和原有回归测试覆盖。

## 验证结果

- `npm.cmd test`：通过，共十组测试；新增“账户本机恢复草稿读写与损坏数据降级”测试。
- `npx.cmd vue-tsc --noEmit`：通过。
- `npm.cmd run build`：通过，Vite、Electron 和 Windows NSIS 安装包均生成；仅保留既有大 chunk、package description/author 和多余 rebuild 依赖提示。
- `npm.cmd run audit:account-consistency -- procurement.db reports/account-consistency-audit-m5-final-2026-07-21.json`：退出码 0。
- 最终审计：17 项确定性问题为 0，外键问题为 0；已抵扣追溯保持 20 = 账户结算 7 + 欠款交易 4 + 人工核验 9。

## 工具与现场验收说明

浏览器插件安装目录仍缺少其声明必需的 `scripts/browser-client.mjs`，因此 M5 未自动执行点击级复验。M3 已保留新增定金、取消弹窗、状态原因、路由阻止和分组展示的点击证据；M5 的结构调整由十组测试、类型检查和完整生产构建覆盖。发布前仍建议按 README 执行一次现场人工冒烟，并观察 `/api/diagnostics/observability`。

## 验收后样式回归修复

M5 验收后现场发现日期图标重叠、“点击继续添加”按钮覆盖页面。根因是 scoped 样式外置后，`account-workspace.css` 中的 `:deep(...)` 和 `:global(...)` 未再经过 Vue scoped 编译，生产 CSS 原样保留了浏览器无法匹配的伪选择器。现已统一展开为标准 CSS：日期控件重新隐藏 PrimeVue 重复图标，继续添加行重新建立 `position: relative` 定位上下文。新增外置样式回归测试，统一测试总数更新为十一组；类型检查和 Vite 生产构建通过。

## 定金状态日期增强

定金列表的状态列现在对“已抵扣”和“已退款”采用单行“图标 + YYYY-MM-DD”：已抵扣使用绿色圆形勾选图标，已退款使用蓝色回退箭头图标；两者都不使用单独底色。鼠标悬停已抵扣状态时提示“已抵扣”，悬停已退款状态时同时提示“已退款”和退款原因；找不到历史审计原因时明确显示“未记录”。待抵扣继续显示原文字。日期使用服务端派生字段 `statusChangedAt`，其来源是当前状态变更时同步更新的 `deposit_records.updated_at`，不新增数据库列或迁移。新增 API 字段断言和状态日期展示规则测试，统一测试总数更新为十二组；类型检查和 Vite 生产构建通过。
