# 界面设计规范（草案 v0.1 · 2026-10-04）

> 做新页面、改旧页面时，**只从本文列出的值里选**。本文没有的值，先改本文再用。
> 本文取代 `DESIGN/FLUENT2_SPECIFICATION.md`（仅作历史参考，不再遵循）。

## 0. 基调

- **视觉风格：Frappe Books。** 白底工作区、细边框分区、几乎无阴影、信息密集、克制用色。
- **标杆页：** 单据页 `SalesDocView`（`components/sales/sales-doc.css`），列表页 `StockView`（`components/stock/stock-page.css`）。拿不准时，照它们做。
- **组件库：** PrimeVue 4（Aura 预设，`src/primevue.ts`）。控件外观交给 PrimeVue token，业务代码**不写** `.p-*` 覆盖。
- **主色：** 蓝 `#0F6CBD`（`--fui-brand`），保持不变。

## 1. Token：唯一入口 `--fui-*`

业务代码（`.vue` / 页面 css）里**只允许**使用 `--fui-*` 变量，定义在 `src/styles/fluent-tokens.css`。
`fui` 只是本项目的 token 前缀（历史原因沿用），与 Fluent 2 设计规范无关。

以下**禁止**在业务代码中新增使用：

| 禁用 | 说明 |
|---|---|
| 写死的颜色值 `#xxx` / `rgb()` | 一律用语义 token |
| `--pm-*`、`--gray-*`、`--color-*`、`--text-primary`、`--radius-md`、`--bg-app`… | 旧兼容层（原 `variables.css` / `tokens.css`），已删除；`audit:style` 仍认得这些名字，写了会报 |
| `--p-*`（PrimeVue） | 仅 `fluent-tokens.css` / `primevue.ts` 内部引用 |
| `--fui-status-*-*` | 与 `--fui-danger-fg` 等重复的别名，已删除，统一用短名 |
| `--fui-colorNeutral…`、`--fui-fontSizeBase…` 等驼峰名，及 `fluent-tokens.css` 未定义的 `--fui-*` | 早期 Fluent 原始名或靠 fallback 兜底，替换为已定义的 kebab 名 |

例外：`status-colors.css` 的单据流程状态色（`--status-pending-*` / `-processing-*` / `-attention-*` 等）暂时允许使用，后续再并入 `--fui-*`。

## 2. 颜色

| 用途 | Token |
|---|---|
| 页面底色 | `--fui-page-bg`（亮色为白 #FFFFFF，取自 `--bg-app`）🆕 |
| 卡片 / 纸张 / 弹窗 | `--fui-neutral-bg-1`（白） |
| 次级底（表头、分组、只读块） | `--fui-neutral-bg-2` |
| 三级底（凹槽、标签底） | `--fui-neutral-bg-3` |
| 悬停 / 按下 / 选中 | `--fui-neutral-hover` / `-pressed` / `-selected` |
| 正文：标题与关键值 / 正文 / 辅助说明 / 禁用 | `--fui-text-1` / `-2` / `-3` / `-disabled` |
| 边框：强（输入框） / 常规（卡片、分割线） / 弱（表格行线） | `--fui-stroke-1` / `-2` / `-subtle` |
| 品牌：主色 / 悬停 / 浅底 / 浅底边框 | `--fui-brand` / `-hover` / `-subtle` / `-border` |
| 状态（danger / warning / success / info） | `--fui-{状态}-fg` 文字图标，`-bg` 浅底，`-stroke` 边框 |

用色原则：
- 大面积只用中性色；品牌蓝只给**主操作、链接、选中态、焦点**。
- 状态色只表达状态（欠款、负库存、已作废…），不用于装饰。
- 金额正负、盈亏等业务语义色，复用状态色，不另起颜色。

## 3. 字体

字体：`--fui-font-base`（鸿蒙黑体）；数字列加 `.tnum`（等宽数字）。

**字号只有 7 档：**

| Token 🆕 | 值 | 用途 |
|---|---|---|
| `--fui-fs-xs` | 11px | 角标、表格内辅助说明、计数徽标 |
| `--fui-fs-sm` | 12px | 辅助文字、面包屑、表头、标签 label |
| `--fui-fs-base` | 13px | **默认正文**、表格内容、表单控件 |
| `--fui-fs-md` | 14px | 卡片标题、区块标题 |
| `--fui-fs-lg` | 16px | 页面标题 |
| `--fui-fs-xl` | 18px | 单据号 / 详情页主标题 |
| `--fui-fs-display` | 24px | KPI 大数字、合计金额 |

旧值归并：10 / 10.5 → 11；11.5 / 12.5 → 12；13.5 → 13；15 / 15.5 / 17 → 16；20 / 22 → 18 或 24（看是否为数字展示）。

**大图标**（空状态等装饰性图标，非文字）：`--fui-icon-lg`（32px）/ `--fui-icon-xl`（40px）。

**字重只有 3 档：** 400 正文 / 500 强调、按钮、label / 600 标题、关键数值。
（700 → 600，650 → 600，550 → 500）

## 4. 间距

允许值：**2 · 4 · 6 · 8 · 10 · 12 · 16 · 20 · 24 · 32 · 48**（px）

| 场景 | 值 |
|---|---|
| 图标与文字、紧凑元素间 | 4 / 6 |
| 表单字段之间、按钮组 | 8 |
| 输入框水平内边距（与 PrimeVue 一致） | 10 |
| 卡片内边距、区块间距 | 12 / 16 |
| 页面左右边距 | 20 |
| 大区块分隔 | 24 / 32 |

旧值归并：1 → 0/2；3/5 → 4/6；7 → 6 或 8；9 → 8 或 10；11/13 → 12；14 → 12 或 16；18/22 → 16/20 或 24。

## 5. 圆角与阴影

| Token | 值 | 用途 |
|---|---|---|
| `--fui-radius-sm` | 2px | 表格内小标签、kbd |
| `--fui-radius-md` | 4px | 按钮、输入框、chip、菜单项 |
| `--fui-radius-lg` | 8px | 卡片、纸张、弹窗、抽屉 |
| `--fui-radius-full` | 9999px | 状态胶囊、头像、圆点 |

（3 → 4；5/6/7 → 控件用 4、容器用 8；10/12 → 8）

阴影：卡片**默认不用阴影**，靠 `--fui-stroke-2` 边框区分；只有浮层用 `--fui-shadow-flyout`，弹窗用 `--fui-shadow-dialog`。

## 6. 尺寸

| 元素 | 高度 |
|---|---|
| 表单控件、按钮（默认） | 32px |
| 工具栏 / 筛选栏内的紧凑控件 | 28px |
| 表格内嵌控件、小按钮 | 24px |
| 表格行 | 由 PrimeVue 紧凑 token 决定（上下 8px） |

单据纸张最大宽度 1240px，居中。

## 7. 页面模板

新页面**先选模板**，再填业务。不要从空白开始设计。

| 模板 | 结构 | 参照 |
|---|---|---|
| **列表页** | 标题行（标题 + 计数 + 右侧主操作）→ 筛选栏（搜索 + 筛选组 + 已选 chip）→ 白卡片表格 → 底部合计 / 分页 | `stock-page.css`（`.sk-*`），`StockView` / `SalesOrderView` |
| **单据页** | 面包屑返回 → 纸张式单据（表头字段栅格 → 明细表 → 费用 / 合计）+ 右侧 230px 侧栏（状态、操作、提示） | `sales-doc.css`（`.sd-*`），`SalesDocView` |
| **详情抽屉** | 右侧抽屉，标题 + 字段列表 + 底部操作 | 待定（候选 `CustomerDetailDrawer`） |
| **弹窗表单** | 标题 + 字段栅格 + 底部按钮（右对齐，主按钮在最右） | 待定（候选 `QuickCustomerDialog`） |

通用组件优先复用：`FbSearchSelect`（搜索选择）、`DateRangeFilter`、`FilterMenu` / `FilterTag`、`ReversalConfirmModal`。
（`FbDrawer`、`BaseEntityDialog`、`FbStatusPill`、`FbMetricCard`、`StatusPill`、`KpiCard` 目前无页面使用，待确定去留。）

## 8. 交互约定

- 主操作每屏最多 1 个蓝色主按钮；其余用次级 / 文字按钮。
- 危险操作（作废、删除、冲红）用 danger 色 + 二次确认。
- 金额右对齐、等宽数字、千分位；负数用 `--fui-danger-fg`。
- 空状态：图标 + 一句说明 + （可选）主操作，居中放在卡片内。
- 未保存离开：顶部提示 `--fui-warning-fg` + 路由拦截确认。

## 9. 落地与检查

- 新代码必须符合本规范；旧代码**改到哪里迁到哪里**，不做一次性大重构。
- `npm run audit:style` 按文件、按规则统计违规数，与 `scripts/style-audit-baseline.json` 比较，**任一文件的任一规则数量只许下降**（棘轮）；新文件必须为 0。
  - `npm run audit:style -- --detail <路径片段>`：逐行列出某文件的违规，迁移时照着改。
  - `npm run audit:style -- --update`：迁移减少违规后重写基线，锁定成果。
  - 不扫描 token 定义文件：`fluent-tokens.css`、`app-typography.css`、`status-colors.css`。
  - 组件 / 页面里不重新定义全局 token；只在本组件内用的私有变量（如 `--fb-select-height`）可以，起个不会和全局撞名的名字。
- 标准组件 / 模板的活样例放在 `/style-preview`。

## 待定

- 文字 / 边框 / 次级底色取 Aura 的 slate（偏蓝灰）。2026-10 起全站都走 `fluent-tokens.css`，原先侧栏等 chrome 用的中性灰已一并统一到 slate。Frappe 原版全中性灰；若要改回中性灰，只需改 `fluent-tokens.css` 里中性色、文字、描边那几行，需另出 demo 对比后再定。
- 暗色模式暂不在本规范范围内。

🆕 = 本规范新增的 token，需要在 `fluent-tokens.css` 中补定义。
