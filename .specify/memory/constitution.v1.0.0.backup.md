<!--
BACKUP OF CONSTITUTION V1.0.0
Backup Date: 2026-08-15
Original File: .specify/memory/constitution.md
==================================================================
-->

<!--
SYNC IMPACT REPORT
==================
Version Change: [UNINITIALIZED] -> 1.0.0
Ratification Date: 2026-08-14
Last Amended: 2026-08-14
Summary: Initialized formal project constitution for Procurement Management.
- Established 5 Core Principles: Integer Cents, Transactional Atomicity, Historic Data Safety, Concurrency & Draft Protection, Anti-Monolith Architecture.
- Embedded R1-R8 Domain Business Rules into hard governance.
- Codified Technical Stack Standards (SQLite WAL, Vue 3 Composables, Supabase-inspired Design System).
- Enforced 3-tier Quality Gates (TypeScript check, Consistency Audit / Unit Tests, Build verification).
-->

# Procurement Management System Constitution

> 本系统为采购、进销存、账户资金流水、定金管理与客户欠款对账一体化的桌面（Electron）及局域网多客户端协作系统。
> 本宪法为所有 AI 智能体（Agent）及人类开发者在本项目中进行需求分析、架构设计、代码编写、数据迁移及代码审查的**最高准则与底线要求**。

---

## Core Principles

### I. 资金与金额安全第一（全链路整数分，杜绝浮点数）
- **整数分（Integer Cents）强制规范**：数据库中所有涉及金额的字段必须存储为 `INTEGER`（单位：分），业务层内部计算统一以整数“分”为单位，严禁使用 JavaScript 原生浮点数直接进行加减乘除计算。
- **展示转换与工具集中**：金额的展示与输入必须通过统一工具（如 `src/utils/money.ts`）进行转换，严禁在业务组件中私自编写乘除 100 的浮点逻辑。
- **杜绝模糊容差**：严禁引入 `0.005` 或类似的浮点模糊容差判断。分摊、对账及抵扣计算若存在不可整除情况，必须有明确的向上/向下取整或尾差归集规则。

### II. 复合业务事务原子性（单事务闭环，杜绝孤儿数据）
- **后端原子事务必须闭环**：所有涉及跨表联动的操作（包括但不限于“定金录入同时产生资金流水”、“欠款结算抵扣定金并核销账本”、“修改定金日期联动迁移流水”）必须在后端单一 SQLite 数据库事务（`db.transaction()`）内一次性完成。
- **严禁前端分步调用接口**：严禁由前端通过两个或多个 HTTP 请求分步完成联动业务，杜绝因网络延迟、页面刷新或并发冲突造成“定金保存成功但流水丢失”等半成功脏数据。

### III. 历史数据安全与零篡改（禁止擅自“脑补”修复）
- **历史疑义数据隔离核验**：当历史遗留数据存在不一致、无权威业务关联或逻辑模糊时，只能将其抓取并输出到人工核验审计报告（如 `reports/account-consistency-audit-*.md`），**严禁 AI 擅自编写自动猜测、伪造外键关联或直接篡改状态的迁移脚本**。
- **生产数据库迁移保护**：任何涉及 `procurement.db` 的 Schema 结构升级或数据迁移，执行前必须由系统自动生成带时间戳的备份副本，并经由审计工具全量验证后方可提交。

### IV. 并发乐观锁与草稿保护（防静默覆写他人数据）
- **版本控制与乐观锁校验**：所有日级与行级数据的更新、删除操作必须携带版本标识（`revision` / `version` / `syncKey`），后端严格执行乐观锁防并发覆写。
- **编辑态草稿绝对保护**：当多客户端发生保存冲突或接收到远端事件刷新时，系统必须优先保留当前用户的本地未保存草稿或创建恢复副本，弹出冲突提示供用户裁决，**严禁静默覆盖或抹除用户正在编辑的数据**。

### V. 前端解耦与防巨石组件（状态隔离与草稿克隆）
- **严禁巨石单文件组件**：单个 Vue 文件禁止膨胀为数千行的不可维护大文件。强制采用分层架构：
  - `Workspace`：顶层路由与布局编排；
  - `components/`：单一职责的业务子卡片、独立表格与表单弹窗；
  - `composables/`：独立的状态管理、业务逻辑控制器与异步通信（如 `useAccountWorkspace.ts`）；
  - `domain/` 与 `utils/`：易于单元测试的纯计算与验证函数。
- **弹窗与响应式数据强隔离**：弹窗填写与行内编辑时，必须基于 `structuredClone` 复制出独立的 `draft` 草稿对象。严禁在用户填写弹窗过程中直接双向绑定修改被 `deep watch` 自动保存监听的正式行，防止误触发异步提前持久化。

---

## Domain Business Rules (核心业务决策基线)

在进行账户流水、定金、欠款账本与采购相关功能开发时，必须严格遵守以下已固化的业务规则（[R1~R8 决策记录](file:///I:/Procurement%20Management/optimization%20docs/accountview/账户流水与定金业务规则决策记录.md)）：

1. **R1 定金整笔抵扣**：定金必须整笔抵扣，抵扣金额分值必须与定金分值严格相等，不允许任意金额的分次抵扣。
2. **R2 订单号允许重复**：定金订单号不加唯一约束（手写订单号允许重复录入，依靠定金 ID 与客户地址隔离区分）。
3. **R3 退款人工记账**：定金标记为“已退款”状态时不自动生成负数资金流水，由用户在账户流水表格中人工录入实际退款流水。
4. **R4 手工纠正状态强制留痕**：手工将定金状态变更为“已抵扣”或“已退款”时，必须强制输入变更原因（`statusChangeReason`），后端记录操作者、客户端信息与状态快照；纠正后锁定编辑。
5. **R5 定金日期变更直接移动**：修改来源定金日期时，在同一事务中直接更新关联流水的 `date` 并递增新旧两天的 revision，不采用虚假冲正流水。
6. **R6 已归档账本锁死**：禁止直接新增、编辑或删除与已归档客户地址关联的资金流水与欠款交易；若需调整必须先显式恢复地址有效状态。
7. **R7 多端冲突提示裁决**：多客户端保存冲突时提供“保留草稿”或“备份并重载”交互，不进行未经人工确认的黑盒逐字段合并。
8. **R8 定金与流水备注独立**：定金更新关联流水时只同步日期、主题、付款方式、金额与方向，严禁覆盖流水自身的 `account_entries.remark`。

---

## Technical Constraints & Standards

### 1. 后端与数据库层 (Node.js + better-sqlite3)
- 数据库必须启用 WAL 模式，确保并发读写性能与可靠性。
- 关键写入接口必须支持请求幂等回执（`command_receipts`），防止网络重发导致重复入账。
- 敏感操作（修改金额、修改归档状态、强制变更定金状态）必须记录审计事件日志（`api_request_events`）。
- 实时数据同步采用最小粒度主题订阅（如 `account-day:{date}`），携带严格递增的事件序列号（`seq`），支持断线重连补发。

### 2. UI/UX 与设计系统 (Design System)
- 视觉风格严格遵循 [`DESIGN/DESIGN.md`](file:///I:/Procurement%20Management/DESIGN/DESIGN.md) 规定的 Supabase 沉稳科技风规范：
  - 主色采用 Emerald Green (`#3ecf8e` / `--color-primary`)；
  - 文本与边框采用高对比度深色系（`--color-ink: #171717`、`--color-hairline: #dfdfdf`）；
  - 严禁随意引入未定义的野生配色、突兀渐变或高饱和度发光边框。
- 高频数据录入界面必须提供优秀的键盘导航与焦点流转支持（使用 `useFocusChain.ts`）。

---

## Quality Gates & Verification Workflow

代码提交与方案交付前，必须严格通过以下三道质量防线验证：

```
[代码/变更] ──> ① TypeScript 静态类型检查 (vue-tsc --noEmit)
             ──> ② 一致性审计与业务单测 (npm test & audit)
             ──> ③ 生产打包验证 (npm run build)
```

1. **类型安全门禁**：
   - 执行 `npx vue-tsc --noEmit`，必须达到 **0 Errors**。严禁使用 `any` 或 `@ts-ignore` 掩盖类型错误。
2. **业务单测与一致性审计门禁**：
   - 执行 `npm test`（运行全量业务与一致性回归测试）。
   - 执行 `npm run audit:account-consistency`（运行数据一致性全量审计）。
   - 必须全部通过，且确定性异常指标计数必须为 **0**。
3. **生产打包构建门禁**：
   - 执行 `npm run build`，确保 Vite 资源编译与 Electron 打包无致命错误。

---

## Governance

1. **最高效力**：本宪法位阶高于任何临时性编码习惯。所有 PR、代码生成、重构和问题修复必须符合本宪法。
2. **复杂度必须合理论证**：禁止在没有明确需求支撑的情况下引入大型外部依赖或进行过度工程设计（遵循 YAGNI 原则）。
3. **修订程序**：宪法修订必须包含：修订原因、受影响的业务与数据迁移评估、版本号升级说明。
   - **MAJOR (X.0.0)**：核心原则变更或向后不兼容的治理规则调整；
   - **MINOR (1.X.0)**：新增业务领域规则、新增技术规范或扩展指导；
   - **PATCH (1.0.X)**：文本润色、条款澄清与勘误。

---

**Version**: 1.0.0 | **Ratified**: 2026-08-14 | **Last Amended**: 2026-08-14
