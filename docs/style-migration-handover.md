# 样式体系迁移 · 交接报告

日期：2026-09-04
分支：`feature-inventory`
背景：项目正从 **Fluent 2 设计规范** 迁往 **PrimeVue Aura**（`6efc821 切换回 primevue 风格` 之后的收尾工作）

> ⚠️ 本次所有改动**均未提交**。工作区有 44 个文件处于 modified 状态，其中包含更早的未提交改动。建议先分批 commit 再继续。

---

## 一、今天完成的工作

### 1. 修复 `6efc821` 误删的弹窗样式

该提交在"切回 PrimeVue 风格"时删掉了大量把 PrimeVue 控件嵌进自定义容器的样式，导致控件变形。

`src/components/debt/DebtTxFormModal.vue`（记欠款/记收款弹窗）恢复 6 处：

| 区块 | 问题 |
|---|---|
| `.dtx-amount-num` | 金额 InputNumber 未撑满 48px 外框，双重边框 |
| `.dtx-order-date` / `.dtx-order-seq` | 销售单号行的 DatePicker + 输入框未融入复合边框 |
| `textarea.p-inputtextarea` | 备注框失去描边/圆角/内边距 |
| `.dtx-ft-datepicker` | 底部日期本应是透明覆盖层，退化成真实输入框 |
| `.dtx-btn-continue` | "保存并继续"失去品牌色描边样式 |
| `.dtx-add-inline .p-inputtext` | 新增费用类目输入框高度与 32px pill 网格不齐 |

> 恢复时统一补了 `:hover` 选择器 —— Aura 主题在 hover 时会重新给 input 加边框色，不覆盖的话嵌入式输入框鼠标移上去会冒出一圈边。

**同类问题仍未处理的文件**（同一提交删除，尚未逐一核对）：
`LedgerFormModal.vue`、`CustomerFormModal.vue`、`GoodsFormModal.vue`、`SupplierFormModal.vue`

### 2. 焦点环重复绘制

**根因**：业务代码在 `.p-button:focus-visible` 上自绘焦点环，与 PrimeVue 自带的叠加成粗环；且 Aura 的 `focusRing` token 实测是 `width:1px / offset:2px`，而业务普遍硬编码 `2px`。

- `src/components/LedgerWorkspace.vue` — 原规则含 `button:focus`（鼠标点击也留环）且带 `!important` 盖住 `.p-button`。改为只作用于**非 PrimeVue** 的原生按钮，`1px / offset 2px` 与 Aura 对齐
- `src/views/TodoView.vue` — 从选择器组摘掉 `:deep(.p-button:focus-visible)`（原本 outline 2px + box-shadow 3px + Aura 自带 = 三层）
- `src/views/QuoteEditorView.vue` — 删除 `.fee-delete-btn.p-button:focus-visible` 整条规则
- `src/components/debt/LedgerToolbar.vue` — 分段控件外壳只有 2px 内边距，焦点环改用 `outline-offset: 1px` 避免顶出容器

现状：全项目 `p-button:focus` 自绘环 **0 处**。

### 3. Button 插槽写法丢字重

PrimeVue 4 只在使用 `label` prop 时渲染 `<span class="p-button-label">`，而 `fontWeight: 500` 挂在这个 class 上。业务里大量写法是 `<Button><FluentIcon/><span>文案</span></Button>`，走插槽拿不到该元素，字重退回 400。

`src/styles/app-override.css` 增加全局兜底（引用 token，跟随 preset）：

```css
.p-button { font-weight: var(--p-button-label-font-weight, 500); }
```

同时删除两处因此变冗余的局部声明（`LedgerToolbar.vue`、`LedgerDetailOverview.vue`）。刻意设置 600/normal 的属于覆盖而非重复，已保留。

### 4. `SURFACE_DARK` 反序（暗色模式失效的根因）

`src/primevue.ts` 的暗色 surface ramp 写反了。Aura **不是**靠反转 ramp 做暗色，亮暗两套 colorScheme 的 surface 方向一致（`surface.0` 最浅、`surface.950` 最深），暗色靠**取不同档位**实现：

```
text.color            = {surface.0}    → 必须最浅（白字）
content.background    = {surface.900}  → 深色面板
formField.background  = {surface.950}  → 最深（输入框底）
primary.contrastColor = {surface.900}  → 浅蓝主色按钮上的深色字
```

原表 `0:#1C1C1C` 最深、`950:#FFFFFF` 最浅，于是每个取值都落到相反一端。**12 个业务灰阶值不变，整体反序**，并加了防再犯的注释。

修复后关键变化：正文 `#1C1C1C→#FFFFFF`、输入框底 `#FFFFFF→#1C1C1C`、面板底 `#F3F3F3→#212121`、主色按钮文字 `#F3F3F3→#212121`。

### 5. `[data-theme="dark"]` 死代码清理

真开关是 `FbCommandPalette.vue` 的 `classList.toggle('dark')`，全项目**没有任何代码设置 `data-theme` 属性**。46 处该选择器分布在 17 个文件，其中 43 处是孤立写法（从未生效），3 处是 `.dark, [data-theme="dark"]` 配对。

全部替换为 `.dark`，与 `primevue.ts` 的 `darkModeSelector` 统一到一个机制。

### 6. 主题持久化 + Ctrl+K 失效

- **持久化**：切换时一直在写 `localStorage.fb_theme`，但**从没有人读**，刷新即丢。`src/main.ts` 增加 mount 前的同步恢复
- **Ctrl+K**：`App.vue` 和 `FbCommandPalette.vue` **各有一个 window keydown 监听器**。Vue 中子组件先挂载 → 子监听器先执行把 `visible` 置 true（`v-model` 同步写回父组件 ref），父监听器紧接着 `!isPaletteOpen` 又翻回 false —— 面板开了立刻关。已移除 `App.vue` 中的重复分支（快捷键归组件自己管，它还负责打开后聚焦输入框），并在组件内补上"再按一次收起"

### 7. `--fui-*` token 收敛（主线工作）

**问题**：13 个文件各自复制了一整套 `--fui-*` 定义，改一个品牌色要改 13 遍、暗色再改 13 遍；且亮色常漏定义、靠 `var()` 内联 fallback 兜底（例如 `--fui-text-1` 在亮色下**根本没定义**，而暗色定义了）。

**方案**：新建 `src/styles/fluent-tokens.css` 作为唯一来源，定位与已有的 `tokens.css`（`--pm-*` 兼容层）一致 —— `--fui-*` 不再是"另一套设计系统"，而是 **Aura 的语义别名**。分两层：

| 层 | 内容 | 做法 |
|---|---|---|
| 映射 Aura | 品牌色全家、焦点环颜色、圆角 | 引用 `--p-*`，跟随 preset |
| 暂留字面值 | 中性色、文本、状态色、阴影 | 见 P3 未映射原因 |

每处 `var()` 都带字面 fallback，主题未注入时退化到当前观感。

**成果**：删除 **903 行**重复定义，业务文件里的 `--fui-*` 定义从约 1060 处降到 **157 处**。中心文件现有 104 个定义。

| 文件 | 剩余 | 文件 | 剩余 |
|---|---:|---|---:|
| LedgerWorkspace.vue | **0** | LogView.vue | 12 |
| account-workspace.css | 9 | CustomerView.vue | 13 |
| QuoteEditorView.vue | 9 | SupplierView.vue | 14 |
| purchase-workspace.css | 10 | AttendanceView / CustomerLedgers / TodoView | 各 15 |
| UserManagementView.vue | 11 | GoodsView.vue 16 · QuoteView.vue 18 | |

---

## 二、已确立的约定（后续请遵守）

1. **`--fui-*` 只在 `src/styles/fluent-tokens.css` 定义**。业务文件里的同名定义属于"局部覆盖"，仅在确有设计分歧时保留
2. **焦点环不要在 `.p-button` 上自绘** —— PrimeVue 控件自带 Aura 焦点环。原生元素若需要，用 `1px solid var(--fui-stroke-focus-1)` + `offset 2px` 与之对齐
3. **暗色选择器统一用 `.dark`**，不要再引入 `[data-theme="dark"]`
4. **`SURFACE_DARK` ramp 必须由浅到深**（`0` 最浅、`950` 最深），亮暗一致
5. **Ctrl+K 只能在 `FbCommandPalette` 里监听**，别处再加会互相抵消
6. 圆角映射是**按值相等**而非按名字：`fui-sm→p-xs(2px)`、`fui-md→p-sm(4px)`、`fui-lg→p-lg(8px)`。若要 Aura 更圆的默认观感，在中心文件整体右移一档即可

---

## 三、待办（建议顺序）

### P0 · 验证今天的改动

浅色模式理论上零变化（只删除了与中心值**完全相同**的定义）。但有两块必须人工验：

- **暗色模式**：那 43 处 `[data-theme="dark"]` 样式是**第一次真正生效**，写的时候无法验证，很可能有错值。用户已反馈"暗色模式很多问题"，**当前暂停该方向**
- **`AttendanceView.vue` / `QuoteEditorView.vue` 的模板与脚本**：见"四、风险记录"

### P1 · 157 处 token 分歧逐项决策

| 类别 | 数量 | 说明 |
|---|---:|---|
| 暗色品牌色 | 32 | 9 个文件用 `#479EF5/#62ABF5/#2886DE`，中心 `.dark` 用 `#115EA3/…`。**项目里存在两套暗色品牌约定**，需要选一套 |
| 微小漂移 | ~50 | `stroke-2 #E5E5E5` vs `#E0E0E0`、`neutral-hover .035` vs `.04`、`dialog-overlay .16` vs `.4` 等。大概率是复制粘贴手误，统一掉能再降一批 |
| 阴影几何 | ~40 | `0 0 2px …` vs `0 1px 3px …`（GoodsView / QuoteEditorView / QuoteView） |
| SupplierView 圆角 | 2 | 自用 `sm=4px / md=6px`，比 Fluent 大一档 |
| 业务专用 | 2 | `--fui-return-row-bg`（进货退货行底色），应留在 `purchase-workspace.css` |

### P2 · camelCase token 家族

`--fui-colorNeutralForeground1`、`--fui-colorBrandBackground` 等约 40 个驼峰命名 token（各 1~8 处引用）是更早期的 Fluent 原始命名，**目前没有任何定义**，全靠内联 fallback 渲染。建议直接替换为 kebab 命名（`--fui-text-1` 等）后删除。

### P3 · 中性色/状态色映射到 Aura（较大工程）

当前 `fluent-tokens.css` 只把品牌色映射到了 `--p-*`，中性色与状态色仍是 Fluent 字面值。未映射原因：

1. **中性色**：Aura 的 surface 是 slate（带蓝调），Fluent 是纯灰，直接换会让所有表面偏冷
2. **状态色**：Fluent 的 `#BC1010 / #0E700E / #835B00` 与 Aura primitive 的 red/green/amber 差距较大，属于设计决策

前置条件（`SURFACE_DARK` 顺序）已在今天修复，可以开始评估了。

### P4 · 其他遗留

- 全项目 21 条 `outline: 2px` 硬编码焦点环（Fluent 规范是 2px 双环，Aura token 是 1px 单环）—— 两套焦点语言并存，需统一
- `fluent-tokens.css` 的文件名复用问题（见下）

---

## 四、风险记录（重要）

### 1. 本次会话中损坏过两个文件，已还原

写了一个"合并重复 CSS 选择器"的脚本，缺陷是**对整个文件生效**，把 `<script>` / `<template>` 里的 JS 也当成 CSS 选择器列表按逗号拆行、并删除"重复项"：

- `AttendanceView.vue` — canvas 导出代码丢失实参（`'Microsoft YaHei'`、`padding`、`9`），`${year}` 变成 `$ {year}`
- `QuoteEditorView.vue` — 模板里 `beginQuoteItemCellEdit(index, 'area', $event)` 丢掉 `'area'` 等参数

**已全部还原并复核**（两文件非样式区现与 HEAD 逐字节一致）：前者会话开始时无未提交改动 → 整文件 `git checkout`；后者有用户未提交改动 → 用 HEAD 的 script/template 拼回当前的 `<style>` 块。

还原前确认过 QuoteEditorView 非样式区的 50 处差异全部符合损伤特征、不含用户编辑，但**这是模型判断，建议人工复看这两个文件**。

**教训 —— 后续凡是批量改样式，必须**：

- 只在 `<style>` 块内操作（`.vue` 用 `re.sub(r'<style[^>]*>(.*?)</style>', ...)`）
- 按行号精确删除，不做整体重排
- 改完比对所有 `.vue` 非样式区的 SHA1（最后一批 903 行删除就是这么验的，87 个文件全部未变）

### 2. `fluent-tokens.css` 文件名复用

该文件**在 HEAD 已存在**，内容是 124 个 camelCase token 定义，但**从未被任何地方 import**（死文件）。本次用同名文件覆盖了它，并首次将其加入 `main.ts` 导入链。

- 覆盖本身**无运行时影响**（原文件从未生效）
- 原内容可用 `git show HEAD:src/styles/fluent-tokens.css` 完整取回
- ⚠️ 若日后有人"恢复"原内容，那 124 个 token 会**首次生效**，改变约 150 处引用的渲染（从 fallback 变成定义值）
- 可选整理：把新文件改名为 `fluent-token-bridge.css` 之类，避免语义混淆

### 3. `--fui-*` 去重对暗色的副作用

很多文件此前只在亮色块定义 token、没有对应暗色覆盖；局部选择器与 `.dark` 特异性相同、源码顺序靠后，导致**暗色下漏用了浅色值**。摘除后这些 token 会正常走 `.dark`。方向上是修复，但属于去重的必然结果，无法回避。

---

## 五、验证命令

```bash
npx vue-tsc --noEmit -p tsconfig.json   # 无输出 = 通过
npx vite build                          # 三个 built in 均成功

grep -rn 'data-theme' src                                      # 应为 0
grep -rn 'p-button:focus' src                                  # 应为 0
grep -c -- '--fui-[a-z0-9-]*:' src/styles/fluent-tokens.css    # 104
```

截至交接，`vue-tsc` 与 `vite build` 均通过。
