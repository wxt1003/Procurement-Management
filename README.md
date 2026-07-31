# 采购管理数据中心

基于 Vue 3、TypeScript、Electron 和 SQLite 的局域网采购管理应用。当前应用版本为 `0.3.67`，数据库 schema 版本为 `20260725`。

## 本地开发与验证

```powershell
npm.cmd install
npm.cmd run dev
```

提交或发布前执行：

```powershell
npm.cmd test
npx.cmd vue-tsc --noEmit
npm.cmd run build
```

`npm.cmd test` 包含账户流水、定金、欠款、双客户端并发、行级保存、数据同步、恢复草稿和金额规则测试。`npm.cmd run build` 会同时生成前端资源、Electron 主进程和 Windows NSIS 安装包。

## 账户模块代码路径

- 路由入口：`src/views/AccountView.vue`，只负责挂载页面。
- 页面编排：`src/components/AccountWorkspace.vue`。
- 状态与业务控制器：`src/composables/useAccountWorkspace.ts`。
- 行级保存规划：`src/utils/accountRowPersistence.ts`。
- 本机恢复草稿：`src/utils/accountRecoveryDraft.ts`。
- 流水表格、定金管理及各编辑器：`src/components/account/Account*.vue`。
- 页面样式：`src/styles/account-workspace.css`。
- 服务端行级事务：`backend/db.ts`、`backend/server.ts`。

## 一致性审计

审计命令会复制源数据库，在临时副本中执行迁移预演和检查，不修改源 `procurement.db`：

```powershell
npm.cmd run audit:account-consistency -- procurement.db reports/account-consistency-audit.json
```

退出码 `0` 表示没有确定性一致性问题；人工核验项仍会写入报告，但不会被自动修改。

## 部署与升级

1. 停止正在写入的应用实例，并额外备份 `procurement.db`。
2. 服务端和所有客户端使用同一发布版本，避免灰度期间由旧客户端继续写入。
3. 首次启动新版本时，应用会在 `backups/` 留存迁移前备份，再在事务中升级数据库。
4. 检查迁移报告和 `/api/diagnostics/observability` 中的客户端版本、失败请求与同步恢复状态。
5. 使用上述审计命令生成上线后的只读报告。

若升级失败，先关闭全部应用实例，保留失败现场数据库和日志，再恢复迁移前备份并回退到与该数据库匹配的应用版本。不要在新旧客户端混用状态下继续写入。

账户流水与定金修复的业务规则、迁移和阶段验收记录见：

- `账户流水与定金业务规则决策记录.md`
- `账户流水与定金一致性问题及修复方案.md`
- `账户流水与定金一致性修复任务计划.md`
- `reports/account-deposit-m5-acceptance-2026-07-21.md`
