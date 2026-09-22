# 进销存模块 · 换机交接

> 生成于 2026-09-22 · 对应分支 `feature/inventory-m2` @ `b004a18`
> 详细设计看 [`plan.md`](./plan.md)，任务进度看 [`tasks.md`](./tasks.md)，界面原型看 [`prototypes/index.html`](./prototypes/index.html)。
> 本文只写**换一台机器继续干活需要知道的事**，不重复上面三份。

---

## 1. 进度速览

| 里程碑 | 状态 | 交付 |
|---|---|---|
| MP 界面原型 | ✅ | 24 屏，引用真实令牌，数据取自 `procurement.db` |
| M0 地基 | ✅ 已合入 main | 权限体系、仓库、库存流水/结存表（只读） |
| M1 库存内核 | ✅ 已合入 main | 过账统一入口、负库存策略、盘点建账、库存台账 |
| M2 采购入库审核 | ✅ **在 `feature/inventory-m2`，未合并** | 两步走审核流、待入库队列、要货客户绑定 |
| M3 销售出库单 | ⬜ 下一步 | **业务闭环**——在此之前库存只进不出 |
| M4 退货 + 红冲 | ⬜ | |
| M5 单据打印 | ⬜ | 停用外部软件的硬门槛 |
| M6 报表 + 对账 + 成本 | ⬜ | |

**M2 已通过全部门禁但尚未用户验收**，`tasks.md` 的 T2.14 还没打勾。

---

## 2. 换机必带清单

### 2.1 代码 —— 走 git

远程是 `https://github.com/x-zyt/inventory_app.git`。
**注意：本地 `main` 和 `feature/inventory-m2` 都领先于远程，换机前必须先推。**

```bash
git push origin main
git push origin feature/inventory-m2
```

新机器上：

```bash
git clone https://github.com/x-zyt/inventory_app.git
cd inventory_app
git checkout feature/inventory-m2
npm install          # postinstall 会自动跑 electron-builder install-app-deps
```

### 2.2 生产数据库 —— **git 带不走，必须手工拷**

`.gitignore` 里排除了 `*.db` / `*.db-wal` / `*.db-shm`，所以这三个文件不在仓库里：

```
procurement.db          8.2 MB   ← 生产数据，必须拷
procurement.db-wal               ← 拷之前先把应用完全退出，否则 WAL 里还有没落盘的事务
procurement.db-shm
```

**拷贝前务必先完全退出应用**（不是关窗口，是结束进程），让 WAL 落盘。否则新机器打开时会丢最后一批写入。

`backups/` 目录里是历次迁移的自动备份，建议一起带走——万一新机器上迁移出问题可以回滚。

### 2.3 不用带的

`node_modules/`、`dist/`、`dist-electron/`、`release/`、`.tmp/` —— 全部重新生成。
特别是 `node_modules`：`better-sqlite3` 是原生模块，**必须在新机器上重新编译**（见下）。

---

## 3. 环境坑（都是这次踩过的）

### 3.1 `better-sqlite3` 的 ABI 必须匹配 Electron，不是系统 Node

用系统 `node` 直接 require 会报：

```
NODE_MODULE_VERSION 123 vs 127
```

因为它是为 Electron 编译的。要在 Node 环境跑脚本查库，用：

```bash
ELECTRON_RUN_AS_NODE=1 npx electron your-script.cjs
```

`npm test` 和 `npm run audit:account-consistency` 的 runner 已经这么做了，直接跑没问题。

### 3.2 查库用 Python，别折腾 better-sqlite3

只读查询最省事：

```bash
py -X utf8 -c "
import sqlite3,sys
sys.stdout.reconfigure(encoding='utf-8')
con=sqlite3.connect('file:procurement.db?mode=ro',uri=True)
print(con.execute('SELECT submit_status, COUNT(*) FROM purchase_records GROUP BY submit_status').fetchall())
"
```

Windows 下不加 `-X utf8` + `reconfigure` 会输出乱码。

### 3.3 **应用运行时不要跑 `vite build` / `electron-builder`**

这次把用户的会话搞崩过一次：`electron-builder` 会**重新编译 `better-sqlite3` 的原生二进制**，直接替换正在运行的 Electron 主进程已加载的 `.node` 文件，主进程挂掉 → 窗口空白无样式 + 后端没了。

跑构建前先退应用。同理，`npx vite` 会启动第二个 Electron 实例抢 API 端口 31230。

### 3.4 渲染进程报错怎么看

```bash
set ELECTRON_ENABLE_LOGGING=1 && npm run dev
```

渲染进程 console 会直接打到终端。或窗口里 `Ctrl+Shift+I`。

---

## 4. 上手前必须知道的三件事

### 4.1 生产库已经迁到 schema 20260923

`procurement.db` 当前状态：

| 项 | 值 |
|---|---|
| `schema_version` | `20260923` |
| 切换日 `inventory_cutover_date` | `2026-09-21` |
| `purchase_records` | 1 条草稿 + **520 条历史冻结**（`submit_status = 9`） |
| `warehouses` | 1（渝北仓库） |
| `stock_movements` / `stock_balances` | **0 —— 库存还是空的** |
| `user_permissions` | 4 条（都授给了 `xiaocai`） |

**库存为空是正常的**：本项目不迁移外部进销存数据，库存的起点是**盘点建账**（M1 的盘点单）。上线时要人工盘一次仓录进去。

### 4.2 验收 M2 需要两个账号

「提交人不得审核自己提交的单」是后端硬校验（返 403），所以走通流程必须两个账号：

- `admin`（系统管理员，天然有全部业务权限）
- `xiaocai`（已授 4 个权限）

流程：用 A 录进货记录 → 勾选 → 「提交入库」→ 换 B 登录 → 待入库审核 → 核对实收/色号 → 整组通过。

### 4.3 待入库队列现在是空的，这是对的

520 条存量记录全被冻结，一条都提交不了。要试流程得**在进货管理里新录几条**（新录的都是草稿）。
空状态页面已经把原因和两步走流程画出来了。

---

## 5. 关键设计决策速查

不要在新机器上"顺手改掉"这几条，它们都是有代价换来的：

| 决策 | 为什么 |
|---|---|
| **色号即批次，哨兵值 `DF`** | SQLite 的 UNIQUE 索引里 NULL 互不相等，允许空会让库存唯一约束失效 |
| **所有库存变动走 `postStockMovement()`** | 负库存策略挂在这一处，M3/M4 的新单据类型自动继承。散着写必然漏——最容易漏的是「红冲采购入库单」 |
| **结存全量重算，不做增量加减** | 增量一旦中途出错就再也对不齐 |
| **盘点账面数在录入时定格** | 盘点员核对过的差异必须就是最终落账的差异 |
| **队列按「日期 × 供应商」分组** | 实测 341 组 / 71 天、73% 只有 1 行。逐单开抽屉点击成本翻倍 |
| **实收 ≠ 开单必须填差异原因** | 写在表的 CHECK 约束里。差异是采购对账与供应商追责的唯一依据 |
| **`view.cost` 走 `maskCostFields` 统一出口** | 分散写必然漏，漏一处等于权限没做 |
| **角色 = 权限的投影，不写死** | 新增用户授权限即可成为审核员，不改代码 |

---

## 6. M3 开工前要定的事

`tasks.md` 里 Q2/Q3 已定稿，但有两条落地细节还没定：

1. **价格档数**：现在是 `goods.price_a` / `price_b` 两个定长字段。若半年内可能有第三档，改成价格表 `goods_prices(goods_id, tier, price)` 更省事——加档只是插数据。**这个要在 M3 建表前定。**
2. **上线初期没有成交价历史**：`account_entries` 只有金额无明细，`quote_items` 仅 5 张。M3 刚上线时未指定价位的客户取价必然落到手填，要跑一两周才有数据。**得提前告知录单员**，否则会以为功能坏了。

---

## 7. 待办与欠账

| # | 事项 | 严重度 |
|---|---|---|
| 1 | **`lk361/lk361-login-network.md` 里有来肯云商管理员账号的明文密码，且已被 git 跟踪。** `lk361_cookies.json` 虽写进 `.gitignore` 但加规则前就已 track。建议改密码 + `git rm --cached` + 清理历史 | 高 |
| 2 | `audit:account-consistency` 退出码 2：`debtDepositStatusMismatches: 4`，是 2026-08-12~13 的存量数据问题，与进销存无关，需单独决定怎么修 | 中 |
| 3 | 导入预检里编号不匹配的行只列出来，**没有「就地建档」内联动作**，用户需先去商品资料库建档再重导 | 低 |
| 4 | 没做通用的 `requiresPermission` 列定义机制，成本列是直接 `v-if`。M6 成本/毛利列多起来再抽 | 低 |
| 5 | `ProcurementTopNav.vue` / `DebtTopNav.vue` 是**已不再渲染的死组件**，实际导航是 `AppSidebar` + `config/navigation.ts` | 低 |
| 6 | 主 bundle 2.3 MB，`vite build` 常驻 chunk 体积告警（改动前就有） | 低 |

---

## 8. 每期交付前的门禁（宪法要求）

```
npx vue-tsc --noEmit                    必须 0 错误
npm test                                必须全通过
npm run audit:account-consistency       见 §7-2，当前有存量问题
npm run build                           打包成功
```

新增的测试文件（都已注册进 `scripts/run-account-consistency-tests.mjs`）：

```
backend/stock-permission.test.ts   M0 权限与库存表
backend/stock-count.test.ts        M1 过账入口、负库存策略、盘点
backend/stock-api.test.ts          M1 路由顺序、权限 403、view.cost 脱敏
backend/stock-inbound.test.ts      M2 审核流、职责分离、差异原因必填
```
