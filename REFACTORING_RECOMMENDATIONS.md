# 代码重构建议报告

> 2026-07-21 M5 更新：本文件保留为重构前的诊断记录。原第 4.1 节的账户页面拆分已经完成：`src/views/AccountView.vue` 现只负责路由挂载，业务控制器位于 `src/composables/useAccountWorkspace.ts`，流水、定金、结算和选择弹窗位于 `src/components/account/Account*.vue`，样式位于 `src/styles/account-workspace.css`。下文有关旧行号和 5587 行单文件的描述不再代表当前实现。

> 项目：Procurement Management（Electron + Vue 3 + TypeScript 进销存管理系统）
> 生成日期：2026-07-04
> 分析范围：`src/views`、`src/components`、`src/services`、`src/composables`、`backend/`、`electron/`、全局样式与仓库卫生
> 背景：项目将扩展为完整进销存系统（多用户 / 权限等），本报告在功能尚少时评估现有代码，给出重构路线。

---

## 目录

1. [总体评估](#1-总体评估)
2. [P0 — 仓库卫生与安全（立即处理）](#2-p0--仓库卫生与安全立即处理)
3. [P0 — 已确认的 Bug](#3-p0--已确认的-bug)
4. [P1 — 巨型视图组件拆分](#4-p1--巨型视图组件拆分)
5. [P1 — 跨视图重复代码消除](#5-p1--跨视图重复代码消除)
6. [P2 — 样式系统治理](#6-p2--样式系统治理)
7. [P2 — 类型安全与错误处理](#7-p2--类型安全与错误处理)
8. [P2 — 后端架构（backend/）](#8-p2--后端架构backend)
9. [P3 — 面向多用户/权限扩展的准备](#9-p3--面向多用户权限扩展的准备)
10. [分阶段实施路线图](#10-分阶段实施路线图)

---

## 1. 总体评估

### 1.1 值得保留的亮点（重构的基石）

先说好的一面——项目并非全是"屎山"，以下几块设计成熟，重构时应保留并作为基准：

| 亮点 | 位置 | 说明 |
|---|---|---|
| **统一的 REST 契约** | `src/services/api.ts` | `ApiResponse<T> = {ok,data}\|{ok,error}` 契约清晰，`apiGet/apiPost/apiPut/apiDelete` 统一解包 |
| **视图不越层** | 全部视图 | 视图层 0 处直接 `fetch`/`ipcRenderer`，全部经过 service 层 |
| **版本化数据库迁移** | `backend/db.ts:220-516` | `CURRENT_SCHEMA_VERSION` + 迁移前自动备份 + 幂等 `addColumnIfMissing`，外键 CASCADE、WAL、19 处事务使用得当 |
| **API 风格统一** | 全部视图 | 清一色 `<script setup lang="ts">` Composition API，无 Options API 混杂 |
| **DTO 类型派生地道** | `src/types/index.ts`（324 行） | `Omit`/`Partial`/`Pick` 派生 DTO、枚举联合类型、`PagedResult<T>` 泛型齐全 |
| **集中的主题配置** | `src/primevue.ts` | PrimeVue preset 运行时切换，token 覆盖集中 |
| **设计语言文档** | `PROJECT_DESIGN_LANGUAGE.md` | 13 章完整设计规范（但与实现有漂移，见 §6.3） |

### 1.2 核心问题概览

| # | 问题 | 严重度 | 规模 |
|---|---|---|---|
| 1 | 登录凭证（`lk361/lk361_cookies.json`）与 42 个含真实经营数据的 `.db` 备份已入 git | 🔴 安全 | — |
| 2 | 巨型视图：AccountView 5587 行 / PurchaseView 3116 行 / LedgerView 2405 行，样式占比均超 50% | 🔴 高 | 3 个文件 ≈ 11000 行 |
| 3 | 跨视图复制粘贴：格式化函数 6+ 份、Excel 导入导出 140 行×3 份、KPI 卡样式 4 份、分页样板 3+ 份 | 🔴 高 | 估计可删 2000+ 行 |
| 4 | 后端 `routeRequest` 450 行 if 链，无中间件、无鉴权挂载点，CORS 全开 + `0.0.0.0` 无认证 | 🟠 中（多用户前必须解决） | `backend/server.ts:147-599` |
| 5 | `db.ts` 2709 行单文件承载全部领域 SQL | 🟠 中 | 1 个文件 |
| 6 | 前后端类型双写（`src/types` vs `backend/db.ts` 的 `*Input`），无共享契约 | 🟠 中 | — |
| 7 | `catch(e: any)` 58 处 + `e?.message \|\| String(e)` 52 处手写重复；读取类 service 静默吞错 | 🟡 中 | 13 个文件 |
| 8 | 无状态管理库（Pinia），全局状态靠模块级 `ref` + localStorage | 🟡 低（多用户前需引入） | — |
| 9 | 备份/死文件混在源码树：`.bak`/`.gpt`/`副本` 共约 314 KB 死代码被 git 跟踪 | 🟡 低（但干扰所有搜索与统计） | 5+ 个文件 |

---

## 2. P0 — 仓库卫生与安全（立即处理）

**这是唯一涉及安全的问题，建议今天就做。**

### 2.1 敏感文件已入库

- `lk361/lk361_cookies.json` — **包含登录 cookie**，已被 git 跟踪。即使现在删除，历史提交中仍存在；如果仓库曾推送到任何远端，应视为凭证已泄露，**重新登录使 cookie 失效**。
- `client-config.json` — 本机配置（`electron/main.ts:87` 读取），应改为提交 `client-config.example.json`，实际配置进 ignore。

### 2.2 不该入库的文件清单

| 类别 | 文件 | 处理 |
|---|---|---|
| 数据库备份 | `backups/` 下 42 个 `.db/-wal/-shm`（含真实经营数据，持续增长） | `git rm --cached` + ignore |
| 数据库副本 | `procurement - 副本.db`（958 KB） | 同上 |
| 源码备份 | `src/views/AccountView.vue.bak`（98KB）、`AccountView.vue.gpt`（81KB）、`src/views/PurchaseView - 副本.vue`（135KB） | **直接删除**（git 历史即备份） |
| 原型残留 | `src/views/debt/LedgerView.html`、`LedgerView-design-language.md`、根目录 3 个 `*-prototype.html` | 删除或移入 `docs/prototypes/` |
| 无关工程 | `lk361/`（23 个文件：Python 爬虫、bat、cookies、销售数据 JSON） | 移出本仓库，独立管理 |
| 杂物 | `new.txt`、`脚本执行命令.txt`、`bak/` 目录（13 个副本文件）、`scripts/__pycache__/`、`scripts/*.xlsx` | 删除或 ignore |

### 2.3 `.gitignore` 需要补充

```gitignore
# 数据库（现有规则只覆盖 procurement.db，不够）
*.db
*.db-wal
*.db-shm
backups/

# 本机配置
client-config.json

# 备份/副本文件
*.bak
*.gpt
*副本*
bak/

# 无关工程与脚本产物
lk361/
scripts/__pycache__/
scripts/*.xlsx
scripts/*.csv
*-prototype.html
```

> **关于 `PurchaseView - 副本.vue` 的补充说明**：分析确认它是主文件的**过期损坏备份**——其 Excel 导出函数中模板字符串未闭合（第 782 行 `<style>` 打开后未关），导致约 440 行页面 CSS 被灌进导出的 Excel HTML 字符串里，文件因此膨胀到 3987 行。主文件已修复此问题并完成了 toast 封装重构。副本无任何保留价值。

---

## 3. P0 — 已确认的 Bug

重构分析中顺带发现的真实缺陷，与重构无关也应尽快修复：

### Bug 1：改"每页条数"不刷新数据（行为漂移）

`onPageSizeChange` 三处实现已经不一致：

- `LogView.vue:206-210` — ✅ 正确：`page = 1` 并调用 `load()`
- `GoodsView.vue:106-108` — ❌ 只设置 `pageSize.value = size`，不重置页码、不重新加载
- `SupplierView.vue:124-126` — ❌ 同上

用户在商品/供应商页切换每页条数时，表格数据不会刷新。这是"同一逻辑复制多份后各自漂移"的典型后果，也是 §5.1 抽取 `usePagedList` 的直接动机。

### Bug 2：TodoView 乱码文案

`TodoView.vue:136` 的 toast summary 是乱码 `'鍛樺伐鍔犺浇澶辫触'`（GBK/UTF-8 串码，原文应为"员工加载失败"）。说明该错误分支从未被真正触发验证过。

### Bug 3（数据模型隐患）：用 remark 字符串存储结构化关系

- `LedgerView.vue:338` 把定金 ID 编成 `定金ID：${id}` 写进备注，再在 `LedgerView.vue:353-357` 用正则 `/^定金ID\s*[:：]\s*(\d+)/m` 反解。
- `AccountView.vue:440-456` 同样用正则从 remark/subject 解析订单号、地址、联系人、定金 ID。

用户手动编辑备注即破坏关联。应在数据库中加显式外键列（如 `debt_transactions.deposit_id`），迁移框架已具备低成本加列的能力（`runApiMigrations`）。

---

## 4. P1 — 巨型视图组件拆分

三个巨型 SFC 的共同病灶：**一个文件承载多个子页面 + 多个弹窗 + 上千行 scoped 样式**。

### 4.1 AccountView.vue（5587 行 = script 1450 + template 912 + style 3223）

单文件里塞了 2 个子页面 + 4 个弹窗，靠 `accountSubView` ref 切换：

| 拆出目标 | 现在的位置 | 建议 |
|---|---|---|
| 流水明细页（可编辑表格、分组、拖拽、自动保存） | template 1501-1923，逻辑散布 291-1449 | `views/account/AccountEntriesView.vue`（独立路由） |
| 定金管理页（搜索/筛选/分页/CRUD） | template 1925-2087 | `views/account/DepositView.vue`（独立路由） |
| 定金新增/编辑弹窗 | template 2089-2220 | `components/account/DepositFormModal.vue` |
| 选择关联销售单弹窗 | template 2222-2308 | `components/account/DebtOrderPickerModal.vue` |
| 余额显示设置 / 初始金额弹窗 | template 2310-2361 | 各自小组件 |

**应抽取的 composable**（状态组之间几乎无交叉引用，拆分线清晰）：

- `useAutoSave` — `saving/saveError/lastSavedAt/autoSaveTimer/suppressAutoSave/saveAgainAfterCurrent`（90-92、106-109 行）这套防抖自动保存逻辑通用性强。
- `useEntryCellNavigation` — 约 10 个函数（`beginEntryCellEdit:1125`、`focusInputInRow:1394`、`findNextEditableRow:1385` 等）直接 `querySelector`/`closest` 操作 DOM 并依赖 PrimeVue 内部 class 名（`.p-select-label`），升级 PrimeVue 即碎。集中封装后至少把脆弱面收敛到一处。
- `useBalances`、`useDepositRecords` — 各 8-9 个 ref 的独立状态组。

**应下沉到 service/domain 层的业务逻辑**：

- 单据号规则（前缀 `XSCKD/XSTHD`、8 位日期、4 位补零）：`normalizeBillSubject:229`、`nextBillSubject:248` 等一整套（208-289 行）→ 建议移到后端或 `src/domain/billNumber.ts`，正则 `/\b(?:XSCKD|XSTHD|CKD|THD)-\d{8}-\d+\b/` 目前在 193 和 346 行有**两个不完全一致的副本**，容易漂移。
- 历史兼容 hack：`mapSavedRows` 里 `String(row.entryType) === '单据号' ? '销售单'`（998 行）→ 应写一次数据迁移把旧值洗掉，而不是永久在前端兜底。

**文件内重复**：

- `buildGroupedRows:899-925` 与 `buildGroupedByTypeRows:927-953` 除分组键外逐行相同 → 参数化合并。
- `paymentMethodPillStyle:758`、`entryTypePillStyle:808`、`depositStatusPillStyle:842` 结构完全一致（palette 映射 + 4 个 CSS 变量）→ 统一 `buildPillStyle(palette, key)`。
- "仅待抵扣状态可操作"守卫 + warn toast 在 4 处重复（621、650、688、1261 行附近）。
- 支付方式 pill 的 Select `#value/#option` slot 模板复制了 5 处 → 抽 `<PaymentMethodPill>` / `<StatusPill>` 小组件。

### 4.2 PurchaseView.vue（3116 行 = script 924 + template 558 + style 1629）

功能块：KPI 条、录入表单、商品编号自动填充、筛选面板、主表格 + 合计、付款登记弹窗、Excel 导出、F1/F2 快捷键。

**建议拆分**：

- `usePurchaseList`（records/total/page/pageSize/filters/load，28-71 行 + 705-761 行）
- `usePurchaseForm`（form + 6 个错误标志 + 5 个 input ref，162-187 行）
- `usePayment` → 付款弹窗整块（template 1339-1471 + 脚本 539-702）抽成 `PaymentDialog.vue`
- `useGoodsLookup`（编号查询 + 快速新增，261-305、849-889 行）

**超长函数**：`doSave:391-508` 约 **117 行**，混合了校验、二次编号查询、payload 构造、新增/更新分支。至少拆为 `validateForm()` / `buildPayload()` / `persist()` 三段。

### 4.3 debt/LedgerView.vue（2405 行 = script 584 + template 549 + style 1268）

功能块：KPI 条、筛选、账本卡片列表 + 内联流水面板、记账/编辑、归档、定金抵扣选择器、两套 PDF 打印视图、快速建档、复制剪贴板。

**建议拆分**：`useLedgerList` / `useInlinePane` / `useDepositPicker` / `useLedgerPrint`；打印单模板（template 864-983，两套 120 行）抽成独立打印组件。

**应下沉的业务逻辑**：

- `matchedDepositRows` + `depositMatchScore`（279-313 行）——定金模糊匹配**打分算法**（权重 +4/+2/+2 魔法值）写在视图里，属领域规则，应移到 service 层并给权重命名。
- `filtered` computed（57-87 行）在前端做全量筛选 + 6 分支排序，与 PurchaseView 的服务端分页范式不统一（见 §5.1）。
- `onSaveTx:366-417` 约 51 行：单号查重 + 新增/编辑 + 定金联动 + 重载 + 条件重置，职责过多。

---

## 5. P1 — 跨视图重复代码消除

**这是"防止屎山继续长大"收益最高的一节。** 现在每加一个列表页都要复制一遍全套样板；每复制一次，行为就漂移一次（Bug 1 即为实证）。

### 5.1 抽取 `usePagedList` composable（替换 3-6 份拷贝）

"列表页四件套"（filters → applyFilters/resetFilters → load → 分页回调）在各视图逐字重复：

- `page/pageSize` ref：LogView:27-28、GoodsView:20-21、SupplierView:17-18
- `resultFrom/resultTo` computed：GoodsView:40-41、SupplierView:42-43、LogView:179-180（换名同公式）
- `applyFilters/resetFilters`：GoodsView:90-99、SupplierView:108-117、LogView:212-221
- `hasFilters` computed：GoodsView:42 与 SupplierView:44 逐字相同

建议签名：

```ts
// src/composables/usePagedList.ts
export function usePagedList<T, F>(options: {
  load: (params: { page: number; pageSize: number; filters: F }) => Promise<PagedResult<T>>
  defaultFilters: () => F
  defaultPageSize?: number
}) {
  // 返回 rows/total/page/pageSize/loading/filters/
  //      resultFrom/resultTo/hasFilters/
  //      reload/applyFilters/resetFilters/onPageChange/onPageSizeChange
}
```

同时**决定统一的分页范式**：PurchaseView 走服务端分页，LedgerView 走客户端 computed 筛选。建议以服务端分页为准（数据量增长后客户端全量必然出问题），LedgerView 的 `filtered` 迁到后端查询参数。

另外：`src/composables/useTableSelection.ts` 是**无人引用的死代码**（视图实际用 PrimeVue `v-model:selection`），删除或纳入 `usePagedList` 体系。

### 5.2 抽取 `useCrudModal` composable（替换 6 份拷贝）

`openAdd/openEdit + modalVisible/editing + onSave(editing ? update : create → toast → close → reload)` 这套状态机重复了 6 处：GoodsView:110-138、SupplierView:61-87、CustomerView:80-121、CustomerLedgersView:89-116、AttendanceView:108-126、TodoView:168-196。

### 5.3 工具函数收敛到 `src/utils/`

| 新模块 | 吸收的重复实现 | 当前副本数 |
|---|---|---|
| `utils/date.ts`（`dateToIso/isoToDate/todayIso`） | LogView:111、TodoView:237、PurchaseView:337、AccountView:197、DebtTxFormModal:316、AttendanceView:290-298 | **6+ 份活跃副本** |
| `utils/money.ts`（统一金额格式化，含"负数括号"规则） | PurchaseView `formatCurrency:599`/`formatSignedNumber:603`、LedgerView `moneyText:498`/`signedMoneyText:503`、AccountView `formatMoney:719` 等 4 个、CustomerView `fmtAmount:220` 与 CustomerLedgersView:119（**两份语义已漂移**：括号式 vs 文案式） | 8+ 份 |
| `utils/excel.ts`（`escapeExcel/downloadExcel/parseCsvLine/importRows`） | GoodsView:185-326 与 SupplierView:156-297 **近乎逐行相同的两大段（约 140 行 × 2）**+ PurchaseView:769-820 第三份 | 3 份整块 |
| `utils/errors.ts`（`errMsg(e: unknown)`） | `e?.message \|\| String(e)` 手写 **52 次**（13 个文件） | 52 处 |
| `toQueryString` 上移到 `api.ts` | goodsService:62、purchaseService:31、logService:17、supplierService:53、debtService:92 | 5 份 |
| `domain/labels.ts`（客户/供应商类型 → 中文/图标映射） | CustomerView:224-233、CustomerLedgersView:122-131、LedgerView:480-490、SupplierView:46、GoodsFormModal:13、SupplierFormModal:21 | 6 份 |

### 5.4 抽取共享 UI 组件

| 新组件 | 吸收的重复 |
|---|---|
| `<KpiCard>` | LogView `.kpi-card:470-647`、GoodsView `.overview-card:537-568`、SupplierView `.supplier-kpi:447-462`、CustomerView `.kpi-card:504-540` + PurchaseView/LedgerView 的 `.kpi-row` —— **同一设计至少 4 份拷贝**，连 `-webkit-text-stroke: .35px`、`tabular-nums`、hover `translateY(-1px)` 都一致 |
| `<BaseEntityDialog>` | GoodsFormModal:490-640 与 SupplierFormModal:227-296 的 `entity-dialog*` 样式约 60 行逐字重复；统一后把 TodoView:367-427、AttendanceView:382-419、SettingsView:264-301 的**内联 Dialog** 也迁移过来（目前"独立 Modal 组件 vs 内联 Dialog"两种策略并存） |
| `<PaymentMethodPill>` / `<StatusPill>` | AccountView 5 处 slot 模板 + 各视图 pill 样式变体 |
| `<SearchBox>` | `.search-box`（相对定位 + 绝对放大镜 icon）在 LogView:711、TodoView:541、SupplierView:467、CustomerView:580、CustomerLedgersView:480 各写一遍 |

### 5.5 统一交互惯用语

- **Toast**：`showToast` 包装在 PurchaseView:38-41 和 LedgerView:24-27 各有一份；`life` 时长魔法数字有 1600/1800/2000/2200/2400/2600/3000/3500/4000 九种 → 抽 `useAppToast()`，life 用具名常量（如 `TOAST.SHORT/NORMAL/LONG`）。
- **确认框三种实现并存**：PrimeVue `confirm.require`（多数视图）、原生 `window.confirm`（AttendanceView:129）、密码 Dialog（SettingsView）。危险操作的 `confirm.require` 结构在 6+ 处重复（PurchaseView:510/568/665、LedgerView:373/425/459）→ 抽 `confirmDanger({ message, onAccept })`，AttendanceView 迁移到统一方案。
- **键盘焦点链**：`focusInput/focusNextXxxInput` 在 PurchaseView:192-212 与 LedgerView:172-187 几乎一字不差 → `useFocusChain(refs)`。

---

## 6. P2 — 样式系统治理

### 6.1 规模问题

三个巨型视图的 scoped style 合计 **6120 行**（AccountView 3223 + PurchaseView 1629 + LedgerView 1268），占各自文件的 52-58%。视图拆分（§4）时样式应随子组件走，公共部分上移。

### 6.2 建立 CSS 变量中枢（design tokens）

现状：
- `--primary:#00236f` 等主题色在 CustomerView:467、CustomerLedgersView:414、GoodsView:519、SupplierView:427 的 scoped 块里**各自重复声明**。
- `PingFangSC-Semibold` 字体族硬编码出现 **91 次**。
- `#e2e8f0` 边框 + 8px 圆角 + `transition: all .12s ease` 这套组合在几十个按钮类上反复出现。

建议：在 `src/styles/tokens.css` 建 `:root` 变量（色彩/字体/圆角/阴影/过渡，直接照 `PROJECT_DESIGN_LANGUAGE.md` 的规范落地），各视图只引用变量。这也是将来换肤/多租户主题的前提。

### 6.3 修复设计文档与实现的漂移

- 文档规定 Tabler Icons，实际用的是 `primeicons`（`primevue.ts:3` 的注释也写错了）。
- 文档主色 `#00236f`，PrimeVue primary token 实际是 `#4F63D2`（`primevue.ts:35`）。

二选一收敛，否则文档会失去权威性（文档末尾的 AI 提示词也会持续产出风格不符的代码）。

### 6.4 清理死样式

- CustomerLedgersView:310-412 —— 约 100 行 `.cl-*/.pv-*/.kpi-row` 类在模板中**完全未使用**。
- AccountView 的空占位规则（2421、2931 行等）。

---

## 7. P2 — 类型安全与错误处理

### 7.1 `any` 治理

- `catch (e: any)` 全项目 58+ 处 → 统一 `catch (e: unknown)` + `errMsg(e)`（§5.3）。
- 模板 ref 用 `ref<any>`：PurchaseView:183-187、LedgerView:165-168、CustomerFormModal:37-42（6 个）→ 用 PrimeVue 组件实例类型或 `ComponentPublicInstance`。
- 建议 tsconfig 开启（或确认已开启）`noImplicitAny`，并在 CI 中跑 `vue-tsc --noEmit`。

### 7.2 service 层错误策略统一

现状两套并存：

- 读取类：`catch { return [] }` **静默吞错**（goodsService:5-12、purchaseService:5-6、logService:5-6、settingsService:4-5）——网络错误、500、将来的 401/403 全被压成"空列表"，UI 无法区分"没数据"和"请求失败"。
- 写入类：不 catch 直接抛。

**建议**：service 层一律不吞错、统一抛出；由视图层的 `usePagedList`/`useCrudModal` 统一 catch 并展示错误态。这在加权限之后尤其重要——否则"无权限"会静默显示为空表。

### 7.3 前后端类型共享

`src/types/index.ts` 与 `backend/db.ts` 的 `*Input` 接口是两套手写副本（如 `PurchaseFilters` 两边各写一遍），后端侧还大量用 `unknown`（db.ts:174-192）。

建议：建 `shared/types/`（或 monorepo 式 `packages/shared`）存放实体与 DTO，前后端共同 import。进一步可引入 zod 之类的 schema 库，一份 schema 同时产出类型 + 运行时校验（后端入参校验现在是手写 throw，63 处）。

---

## 8. P2 — 后端架构（backend/）

> 注意：本项目**不是** IPC 架构。`electron/main.ts`（181 行）0 个 `ipcMain.handle`、无 preload、无 `contextBridge`，实际是**内嵌 HTTP 服务器（`0.0.0.0:31230`）+ 前端 REST 客户端**，且支持 `client-config.json` 指定远程 `apiBaseUrl`、已在追踪 LAN 客户端（server.ts:607-643）。这个设计为多用户预留了物理通道，是正确方向。

### 8.1 `server.ts` 路由重构（733 行）

`routeRequest`（server.ts:147-599）是 **450 行的巨型 if 链**，靠 `pathname.startsWith/endsWith` + 手写正则（如 server.ts:440-446 解析嵌套 ID）匹配路由。每加一个端点塞一个 if；**没有任何中间件挂载点**——这是多用户扩展的首要结构障碍（鉴权无处可插）。

建议改为声明式路由表 + 中间件管线（不必引框架，百行内可自建）：

```ts
type Handler = (ctx: RequestContext) => Promise<unknown>
type Middleware = (ctx: RequestContext, next: () => Promise<unknown>) => Promise<unknown>

const routes: Route[] = [
  { method: 'GET',  path: '/api/goods',      handler: listGoods },
  { method: 'POST', path: '/api/goods',      handler: createGoods },
  { method: 'PUT',  path: '/api/goods/:id',  handler: updateGoods },
  // ...
]
// pipeline: cors → auth(将来) → audit(将来) → route dispatch
```

同时收紧 CORS（现在 `Access-Control-Allow-Origin: *`，server.ts:602）。

### 8.2 `db.ts` 按领域拆分（2709 行）

全部领域（供应商/商品/进货/流水/定金/待办/考勤/欠款）的 SQL 挤在一个文件。建议：

```
backend/
  db/
    connection.ts     # openAppDatabase、PRAGMA、备份
    migrations.ts     # ensureApiTables + runApiMigrations（现有逻辑原样搬）
    goods.ts
    purchases.ts
    debt.ts
    deposits.ts
    ...
```

迁移框架本身设计良好，原样保留。

---

## 9. P3 — 面向多用户/权限扩展的准备

现状盘点：**网络层已具备，身份与权限层完全空白。**

| 缺口 | 现状 | 建议 |
|---|---|---|
| 认证 | 无任何认证；CORS 全开 + `0.0.0.0` 监听 | 后端加 session/token 中间件（依赖 §8.1 的中间件管线）；本地单机模式可自动登录降级 |
| 授权挂载点（后端） | if 链无处插入权限校验 | 路由表中每条路由声明 `requiredPermission`，中间件统一校验 |
| 授权挂载点（前端） | `router/index.ts` 无 `beforeEach`、无 `meta.requiresAuth/roles`；`AppSidebar` 静态渲染全部菜单 | 路由 meta 加权限声明 + 全局守卫；菜单按权限过滤 |
| 数据归属 | 所有业务表无 `created_by/user_id` 列；`operation_logs` 不记录操作人 | 用现有迁移框架加列（成本低）；日志表加 `user_id` |
| 全局状态 | 无 Pinia，模块级 ref + localStorage | 引入 Pinia，先建 `useAuthStore`（currentUser/permissions），顺带收编 `primevue.ts:117` 的主题状态和 `App.vue:13` 的 `cachedViews` 手写数组 |
| 用户/权限类型 | `types/index.ts` 无 `User/Role/Permission/Session` | 在 §7.3 的 shared types 中建模 |

**关键次序**：§8.1（中间件管线）和 §5（消除视图样板）是权限功能的前置工程——路由表让后端权限校验一处声明处处生效；`usePagedList/useCrudModal` 让前端"无权限"错误态只需在一处实现。**先做重构，再做权限，总成本远低于先加权限再重构。**

---

## 10. 分阶段实施路线图

每阶段独立可交付，功能不受影响；建议每阶段结束跑一遍手工回归（当前无自动化测试，见下方"测试"说明）。

### 阶段 0：止血（半天内）

1. 使 `lk361_cookies.json` 中的凭证失效（重新登录目标站点）。
2. 按 §2 清理仓库：删除备份/副本/杂物文件，补 `.gitignore`，`git rm --cached` 已跟踪的 db 备份。
3. 修 Bug 1（GoodsView/SupplierView 的 `onPageSizeChange`）和 Bug 2（TodoView 乱码）。

### 阶段 1：公共层建设（1-2 周，可增量进行）

4. 建 `utils/`（date/money/excel/errors）+ `domain/labels.ts`，逐视图替换重复实现（§5.3）。
5. 建 `usePagedList`、`useCrudModal`、`useAppToast`、`confirmDanger`、`useFocusChain`（§5.1/5.2/5.5），删除死的 `useTableSelection.ts`。
6. 抽 `<KpiCard>`、`<BaseEntityDialog>`、`<SearchBox>`、`<StatusPill>`（§5.4）。
7. 建 `styles/tokens.css`，收敛主题色/字体/圆角变量（§6.2），并解决图标库与主色的文档漂移（§6.3）。

> 建议顺序：先用**最小的视图**（SupplierView 534 行）做第一个迁移样板，验证 composable API 设计，再推广到其他视图。

### 阶段 2：巨型视图拆解（2-3 周）

8. AccountView → 2 个路由视图 + 4 个弹窗组件 + 4 个 composable（§4.1）。
9. PurchaseView → 4 个 composable + PaymentDialog，拆 `doSave`（§4.2）。
10. LedgerView → 4 个 composable + 打印组件，下沉定金匹配算法（§4.3）。
11. 数据模型修复：为定金关联加外键列，废除 remark 正则解析（Bug 3）；写迁移清洗 `'单据号'→'销售单'` 历史数据。

### 阶段 3：后端与类型（1-2 周）

12. `server.ts` 改造为路由表 + 中间件管线（§8.1）。
13. `db.ts` 按领域拆分（§8.2）。
14. 建 shared types，统一 service 错误策略（§7.2/7.3）。

### 阶段 4：多用户/权限（在上述基础上）

15. 引入 Pinia + `useAuthStore`；后端认证中间件 + 路由权限声明；schema 加 `created_by`/日志加操作人；前端路由守卫 + 菜单过滤（§9）。

### 关于测试

项目目前**没有任何自动化测试**，这使所有重构都在裸奔。最低成本的护栏：

- **优先给纯函数上测试**：`utils/date`、`utils/money`、单据号生成/解析、定金匹配打分——这些恰好是重构中要抽取的部分，抽出来的同时补 Vitest 单测，一举两得。
- 后端路由改造（阶段 3）前，先给现有 REST 端点写一层 supertest 风格的集成测试（server 是标准 `http` 服务，易测）。
- 视图层暂不强求组件测试，靠手工回归 + 阶段性小步提交。

---

## 附：量化收益预估

| 动作 | 预计删减行数 |
|---|---|
| 删除 `.bak/.gpt/副本/原型` 死文件 | ~350 KB / 约 12000 行 |
| Excel 导入导出去重（3 份 → 1 份） | ~280 行 |
| 格式化/日期/错误工具收敛 | ~200 行 |
| KPI 卡 + entity-dialog + search-box 样式去重 | ~600 行 |
| 分页/CRUD 样板（usePagedList/useCrudModal） | ~400 行 |
| 死 CSS（CustomerLedgersView 等） | ~120 行 |
| **合计（不含巨型视图拆分本身）** | **约 1600 行活跃代码 + 12000 行死文件** |

拆分后单文件规模目标：**视图 ≤ 500 行、组件 ≤ 300 行、composable ≤ 150 行**；超过即视为需要再拆的信号。
