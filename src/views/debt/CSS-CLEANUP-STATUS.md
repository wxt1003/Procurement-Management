# LedgerView CSS 清理状态

## 当前状态

第一、二阶段清理已完成：已删除可证明未使用的 scoped CSS，并收敛同一媒体上下文、同一选择器中必然被后续规则覆盖的声明。动态类、子组件深层规则和响应式覆盖保持不变。

## 第一阶段成果

- CSS 区块行数：1,428 → 1,160（减少 268 行，含 `<style>` 标签）
- `LedgerView.vue` 总行数：2,246 → 1,978
- scoped CSS 源码大小：54,013 → 43,823 bytes
- CSS 唯一类名：177 → 135
- Git 变更：删除 268 行，无新增业务样式

已清理的主要旧样式：

- 旧版联系人：`.contact-tag`、`.contact-person`、`.contact-phone`
- 旧版详情头部和信息区：`.ip-header`、`.ip-info*`、`.ip-total*`、`.ip-stats*`
- 旧版侧栏资料：`.ip-sidebar-profile`、`.profile-contact-chip`、`.profile-remark-card`
- 旧版流水标题：`.ip-timeline-header`
- 其他已废弃结构：`.cust-avatar`、`.ledger-action-bar`、`.ledger-card-middle`、`.ledger-card-title-line`、`.ledger-inline-contact`、`.ledger-card-meta`

## 第二阶段成果

- CSS 区块行数：1,160 → 1,065（继续减少 95 行）
- `LedgerView.vue` 总行数：1,978 → 1,883
- scoped CSS 源码大小：43,823 → 40,789 bytes
- 同一上下文的重复选择器组：52 → 38
- 被后续同选择器覆盖的同名属性：已清零
- 合并工作区根规则和页面操作按钮规则
- 保留仍承担不同属性、状态或响应式职责的重复选择器，避免改变跨选择器层叠顺序

生产构建前后均包含 295 个 LedgerView scoped 选择器上下文；将编译产生的 scope id 归一化后，最终属性映射 SHA-256 完全一致。这说明本阶段没有改变各选择器最终生效的属性和值。

## 保留的静态扫描例外

当前扫描剩余 7 个未直接出现在模板中的类名，均为有效规则：

- `.kpi-item`、`.kpi-lbl`、`.kpi-sub`、`.kpi-val`：通过 `:deep()` 作用于子组件生成的 DOM
- `.type-company`、`.type-individual`、`.type-retail`：由模板中的动态 `type-*` 类生成

不得将这些规则作为死代码删除。

## 验证结果

- `git diff --check`：通过
- `vue-tsc --noEmit`：通过
- `vite build`（renderer、Electron main、preload）：通过
- `npm test`：通过
- 浏览器视觉回归：当前环境无可用浏览器实例，待人工验收

建议人工检查：欠款、结余、结清、归档、空流水状态，以及 1420px、1180px、820px 响应式断点。

## 后续工作

在权限控制和进销存界面稳定后、发布候选版之前：

1. 建立截图基线。
2. 人工验证欠款、结余、结清、归档、空流水状态及三个响应式断点。
3. 只有在视觉基线支持下，才继续移动剩余规则并物理合并三层结构。

不建议把 PurgeCSS 接入生产构建自动删除样式；当前动态类和子组件深层选择器更适合使用保守静态审计与视觉回归。
