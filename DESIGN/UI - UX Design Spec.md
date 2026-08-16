# 1. 整体设计方向

Frappe Books 的核心视觉目标可以归纳为：

**简单、低干扰、高信息密度、桌面工具感。**

它不是典型的“大卡片 + 大字号 + 强品牌色”的 SaaS Dashboard 风格，而更接近生产力软件：

- 大量使用中性色。
- 字号整体较小。
- 控件高度紧凑。
- 装饰元素较少。
- 状态主要依赖轻背景色、文字和小型标签表达。
- 导航和数据录入效率优先于营销式视觉表现。

官方项目本身将产品定位为简化财务管理，并强调 clean、user-friendly interface。

---

# 2. 核心设计原则

## 2.1 Progressive Disclosure — 渐进披露

**提案，但与现有产品高度一致。**

不要一次把所有功能和字段暴露给用户。

复杂功能应该在有需要时再出现：

- 大功能通过 Feature Settings 开启。
- 次要字段隐藏在 Edit Row / 二级界面。
- 高级操作放进 `···` More Menu。
- 不常用设置不占据主要工作区。

Frappe Books 公开的 UI/UX guideline 提案明确提出 progressive disclosure，并建议复杂 invoice item 字段进入 Edit Row，而不是全部展示在表格中。

因此可以把它理解为：

**默认界面只服务 80% 的日常操作，剩余 20% 放到下一层。**

---

## 2.2 不让新增功能破坏简单性

新增功能不应该因为“功能存在”就永久占据界面。

例如：

`Inventory`
→ 用户开启 Inventory
→ 才显示相关功能

而不是：

`Inventory`
→ 永远显示
→ 未启用时大量 disabled / empty state

Customize Form 也是类似模式：必须先在 Settings 开启功能，之后相关入口才出现。

---

## 2.3 界面尽量短、直接

公开 UI guideline 提案建议：

- 避免 UI overcrowding。
- Label 尽量短，最好一个词。
- 保持水平、垂直以及文字 baseline 对齐。
- 保持一致 spacing。
- Child table 最多展示约 5 个主要列，剩余内容进入行编辑界面。

这基本构成了 Frappe Books 信息密度控制的核心逻辑。

---

# 3. Typography

## 3.1 字体体系与中英文分流规范

由于 `Inter` 等西文字体对中文汉字缺少原生字形支持，系统采用**分流字体栈策略**：

1. **中文正文与标题**：
   - **强制采用项目 `fonts/` 目录下的内置字体（苹方 PingFang SC 系列 WOFF2）**，保证全平台、跨设备（Windows/Mac/Linux 客户端）渲染的一致性与高清晰度。
   - 核心字重映射：
     - 常规正文 (400)：`../fonts/PingFangSC-Regular.woff2`
     - 中粗/标签 (500)：`../fonts/PingFangSC-Medium.woff2`
     - 粗体/小标题 (600/700)：`../fonts/PingFangSC-Semibold.woff2`
     - 辅助轻量字阶 (300/200/100)：`PingFangSC-Light.woff2` / `PingFangSC-Ultralight.woff2` / `PingFangSC-Thin.woff2`
2. **西文字符与 UI 标识**：
   - 优先使用 `Inter` 渲染英文与基础标点符号。
3. **数字与财务金额（遵循现有强制规范）**：
   - 所有表格金额、单价、库存数量、单号等数值，继续严格采用**等宽数字体系**（`'JetBrains Mono', 'PingFang SC', monospace`，并开启 `font-variant-numeric: tabular-nums`），确保纵向小数点与千分位上下绝对对齐。

### 推荐全局字体栈定义

```css
/* 通用文本字体栈 */
--font-base: 'Inter', 'PingFang SC', 'PingFangSC-Medium', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;

/* 财务数字与编码等宽字体栈 */
--font-mono: 'JetBrains Mono', 'PingFang SC', 'PingFangSC-Medium', monospace;
```

---

## 3.2 字号体系

当前源码定义：

| Token | Size |
|---|---:|
| xs | 11px |
| sm | 12px |
| base | 13px |
| lg | 14px |
| xl | 18px |
| 2xl | 20px |
| 3xl | 24px |
| 4xl | 28px |



### 使用建议

Frappe Books 的典型正文基准并不是常见 Web 产品的 16px，而是：

**13px 左右。**

可以参考：

- 辅助文字：11–12px
- 控件 / 表格 / 正文：12–13px
- 导航：13–14px
- 小标题：14–18px
- 页面标题：18–24px

这也是它看起来比较“桌面生产力工具”的重要原因。

---

# 4. Color System

项目有独立的 `colors.json` 色板，并直接注入 Tailwind。

## Primary & Neutral

### 系统主色（Primary Token）
系统主色采用**深海极夜蓝（Midnight Slate）**，以替代生硬易疲劳的纯炭黑：

- Primary `#0F172A` (Slate 900 — 主操作按钮、导航指示条、选中国际态、关键高亮徽章)
- Primary Hover `#020617` (Slate 950 — 悬浮深态)
- Primary Subtle / Soft `#F1F5F9` (Slate 100 — 柔和浅衬底)
- Primary Border `#1E293B` (Slate 800 — 主色边框)

### 核心中性色（Neutral）
核心暗色文本与层级：

- Text Heading: `#0F172A` / `#1E293B`
- Gray 25 `#FBFBFB`
- Gray 50 `#F8F8F8`
- Gray 100 `#F3F3F3`
- Gray 200 `#EDEDED`
- Gray 300 `#E2E2E2`
- Gray 400 `#C7C7C7`
- Gray 500 `#999999`
- Gray 600 `#7C7C7C`
- Gray 700 `#525252`
- Gray 800 `#383838`
- Gray 850 `#282828`
- Gray 875 `#212121`
- Gray 890 `#1C1C1C`
- Gray 900 `#171717`



---

## Semantic Colors

项目同时定义完整：

- Red
- Orange
- Yellow
- Green
- Teal
- Blue
- Indigo
- Purple
- Pink
- Violet
- Cyan
- Amber

其中常见关键色例如：

- Blue 500 `#33A1FF`
- Green 500 `#59BA8B`
- Red 500 `#E03636`
- Orange 500 `#E86C13`
- Yellow 500 `#EDBA13`



### 设计原则

颜色主要用于：

**表达状态，而不是装饰界面。**

---

# 5. Status Color

Frappe Books 对业务状态进行了比较明确的颜色语义映射：

| 状态 | 色彩 |
|---|---|
| Draft | Gray |
| Saved | Blue |
| Submitted | Blue |
| Paid | Green |
| Active | Green |
| Outstanding | Orange |
| Not Saved | Orange |
| Not Submitted | Orange |
| Unpaid | Red |
| Cancelled | Red |
| Expired | Red |
| Partly Paid | Yellow |
| Return | Gray |

而且 `Unpaid` / `Partly Paid` 等状态可以直接把金额显示在状态文字中，而不是只显示一个抽象状态。

因此推荐：

**状态颜色永远有语义，不把颜色仅作为 decoration 使用。**

---

# 6. Border Radius

全局圆角体系：

| Token | Radius |
|---|---:|
| sm | 4px |
| default | 5px |
| md | 6px |
| lg | 8px |
| xl | 12px |



总体特征：

**圆角存在，但非常克制。**

普通 Input / Button / Table：

约 `5–6px`

Modal / 大容器：

约 `8px`

不会大量使用 16px、20px、24px 的 SaaS 大圆角。

---

# 7. Shadow

默认阴影非常轻：

`0 2px 4px rgba(0,0,0,0.05)`

Medium：

`0 0 2px rgba(0,0,0,0.10) + 0 2px 4px rgba(0,0,0,0.08)`

Button shadow 更轻。

所以主要层级表达方式应该是：

**背景 → Border → Spacing → Shadow**

而不是依赖明显投影区分所有 Card。

---

# 8. Buttons

当前通用 Button 的基础参数：

- 高度：`32px`
- 字号：`12px`
- Radius：`6px`
- 普通按钮水平 padding：约 `24px`
- Icon button：约 `12px`
- 内容水平、垂直居中。

## Primary

当前源码：

- Light Mode：黑色背景 + 白字。
- Dark Mode：浅灰背景 + 黑字。

## Secondary

- Light Mode：Gray 200 背景。
- 文字 Gray 700。
- Dark Mode 使用 Gray 900。

## Disabled

- `opacity: 50%`
- `cursor: not-allowed`
- 禁止 pointer events。

## Focus

Focus 时使用轻微 brightness 变化，而不是非常明显的动画。

### 注意版本差异

官方 Books 文档仍多次把 Create / Save 描述为 **blue button**，但当前通用 Button 源码已经采用黑色 Primary。

因此复刻当前产品时建议：

**以源码为准，不要机械按照旧文档使用蓝色 Primary。**

---

# 9. Sidebar

Sidebar 是整个应用最重要的一级导航。

## Visual

Light Mode：

`Gray 25 #FBFBFB`

Dark Mode：

`Gray 900 #171717`



导航行：

**40px 高**

Icon：

约 **18px**

左右留白明显，但纵向信息密度比较高。



---

## Hover

Hover：

`Gray 100`

Dark：

`Gray 875`

---

## Active

当前项目的 Active navigation 同时使用：

1. Gray 100 背景。
2. 更深文字。
3. 左侧约 4px indicator border。

Dark Mode 对应反转。

因此不要只靠文字加粗表示选中。

---

## Navigation Hierarchy

一级导航可以展开二级 Item。

设计形式：

`Sales`

→ Sales Invoices  
→ Customers  
→ Items

即：

**一级业务域 → 二级具体页面**

只有当前 group active 时才展开 children。

这也是一种 Progressive Disclosure。

---

# 10. Global Search

Frappe Books 把 Quick Search 当作一级导航方式，而不是简单的搜索框。

快捷键：

**Ctrl + K / Cmd + K**

同时可以从 Header Search 进入。

搜索支持 fuzzy matching，因此用户不需要完整输入准确名称。

结果类型包括：

- Doc
- List
- Create
- Report
- Page

并使用不同颜色表示不同结果类别。

可以理解成类似：

**Spotlight / Command Palette**

所以设计上：

Sidebar 服务“浏览”。

Quick Search 服务“知道自己要去哪的人”。

---

# 11. 交互容器体系：Modal 居中弹窗 vs. Drawer 侧滑抽屉 vs. Edit Row

在复杂进销存与 ERP 业务中，必须建立严格的**容器分级规范**，明确“什么场景用弹窗，什么场景用抽屉”，杜绝全系统随意混用带来的认知混乱。

---

## 11.1 容器形态定位与特征对比

| 容器形态 | 视觉与交互特性 | 适用业务场景（进销存标准） | 典型范例 |
|---|---|---|---|
| **侧滑抽屉 (Drawer / Slide-over)** | **全高、多信息容量、可滚动、纵向深度大**<br>保持左侧主列表的部分上下文可见，适合“一边对照列表，一边深入查阅”。 | 1. **单据全景详情 (Document Detail)**：采购单/销售单/调拨单详情（包含基本属性 + 10~20 行物料明细子表 + 审批时间线）。<br>2. **多 Tab 复杂业务实体**：往来客户/供应商 360° 档案。<br>3. **系统日志与审计流**：状态流转全历史。 | 点击表格中的单号 `PO-2026-0801`，右侧滑出 580px 抽屉，完整查看单据全貌、物料子表和审批历史。 |
| **居中弹窗 (Modal / Dialog)** | **聚焦、中断式、信息量固定、短流程任务**<br>强制用户聚焦当前操作，完成后立即返回主界面。 | 1. **情境化专项动作 (Contextual Actions)**：录入付款凭证 (Make Payment)、发货出库确认、审批驳回填写原因。<br>2. **轻量表单录入**：快速新建物料、新建仓库仓位。<br>3. **全局命令面板**：`Ctrl + K` 搜索、二次确认框 (Confirm Dialog)。 | 点击「录入付款」，弹出 500px 居中弹窗输入实付金额与出纳账户；点击「新建」，弹窗填写基本属性。 |
| **行内微弹窗 (Edit Row Modal)** | **子表单行字段编辑**<br>属于主单据内的局部微调，不打断整体开单流程。 | 采购单/销售单子表中的某一行物料，需要补充税率、批次号、序列号、保质期、质检备注等次要字段。 | 在采购开单子表物料行点击「编辑」，微型弹窗中补充输入「生产批次号」与「检验报告编号」。 |

---

## 11.2 进销存容器选型决策树

```
                           进销存交互容器决策树
                                    │
       ┌────────────────────────────┴────────────────────────────┐
       ▼                                                         ▼
【查阅单据全貌 / 多Tab数据】                                【聚焦单一动作 / 短表单录入】
       │                                                         │
       ▼                                                         ▼
【侧滑抽屉 (Drawer)】                                       【居中弹窗 (Modal)】
• 采购/销售/调拨单详情                                       • 新建简易物料 / 供应商
• 包含多行物料子表 (Child Table)                            • 录入付款 (Make Payment)
• 包含审批流与操作日志时间线                                 • 审批驳回输入原因
• 客户/供应商全景档案                                       • 二次确认 (Confirm Dialog)
```

---

## 11.3 视觉与动效规范 (Motion & Styling)

### 居中弹窗 (Modal)
- **尺寸**：常用宽度 `480px`（小型/确认）、`640px`（标准表单）、`800px`（大型）。
- **圆角**：`8px`，Border: `1px solid var(--border-strong)`。
- **阴影**：`0 12px 28px rgba(0,0,0,0.12)`。
- **动效**：Backdrop `100ms` 淡入；Modal 内容 `150ms` 从 `translateY(-16px)` 淡入至 `0`。
- **关闭**：点击 Backdrop 或按 `Escape` 键关闭（点击 Modal 内容不冒泡）。

### 侧滑抽屉 (Drawer)
- **尺寸**：宽度 `480px` ~ `640px`，高度 `100vh`。
- **阴影**：左侧投影 `0 12px 28px rgba(0,0,0,0.15)`。
- **动效**：`150ms` 从右侧平滑滑出（`translateX(100%) → 0`）。
- **结构**：固定 Header（单号 + 状态标签 + 关闭按钮） + 顶部 Tab 栏 + 滚动 Body + 底部操作栏 (Footer)。

---

---

# 12. Forms

Form 不是单独针对每种业务写一套完全不同的视觉，而是大量依赖统一 Form Control 系统。

现有 Controls 包括：

- Data
- Text
- Date
- Date Time
- Int
- Float
- Currency
- Check
- Select
- Autocomplete
- Color
- Link
- Dynamic Link
- Attachment
- Attach Image
- Table
- Secret

等。

这意味着设计系统应该采用：

**schema / field type → 标准 UI component**

而不是为每个业务页面自行设计输入控件。

---

# 13. Form Information Architecture

Form 字段可以被组织为：

**Tab → Section → Field**

官方 Customize Form 文档直接暴露了 `Form Tab` 和 `Form Section` 这两个 UI 配置维度。

复杂页面因此建议：

一级：

`Tab`

二级：

`Section`

三级：

具体字段

避免单页纵向堆积几十个输入项。

---

# 14. Tables / Child Tables & 进销存数值排版规范

Table 是进销存系统承载数据密度的核心组件。

## 14.1 基础表格视觉
- Label / 表头使用小号 Gray text (`11px`, `text-transform: uppercase`, `letter-spacing: 0.3px`)。
- 外层 Border: `1px solid var(--border)`。
- Radius: `md ≈ 6px`。
- Header 使用下 Border，背景 `var(--surface-subtle)`。
- 行高保持紧凑紧致（行内高度约 `36–40px`，单元格 padding `8–10px 12px`）。

---

## 14.2 财务与数值排版强制规则 (Financial & Numeric Rules)
进销存系统中涉及大量金额、单价、库存数量与税率，必须遵循以下排版铁律：

1. **强制右对齐**：所有金额、单价、数量、小计必须右对齐；文本、单号、状态左对齐；复选框、操作列居中。
2. **强制等宽数字 (Tabular Numbers)**：
   - 必须设置 `font-variant-numeric: tabular-nums` 或采用等宽字体栈（`JetBrains Mono` / `PingFang SC`），保证纵向小数点与千分位严格上下对齐，禁止数字左右抖动。
3. **精度规范 (Precision Spec)**：
   - **金额 / 小计**：保留 2 位小数 + 千分位逗号（如 `¥128,450.00`）。
   - **单价**：常规保留 2 位，精细加工/原材料允许 3~4 位（如 `¥3.1415`）。
   - **数量**：离散计件单位（件、台、套、箱）显示整数；称重或连续单位（kg、吨、米、升）保留 2~4 位小数（如 `1,250.50 kg`）。
4. **正负数符号表示法 (Signed Numbers & Accounting Parentheses)**：
   - **正数（进货 / 入库 / 增加）**：**禁止前置 `+` 号**，直接显示纯数字或金额（如 `10`、`¥1,200.00`）。
   - **负数（退货 / 扣减 / 冲销）**：**统一采用会计括号表示法 `(数字)`** 代替普通减号（如数量显示 `(10)`、金额显示 `(¥1,200.00)`），并辅以语义红高亮（`var(--red-600, #C72525)`）或 `[退货]` 标签。
   - **零值 (Zero)**：显示为 `0` 或 `¥0.00`，不带括号与多余正负号。

---

## 14.3 开单子表键盘流与联动规范 (Child Table Flow)
在采购订单、销售开单、入库单等录入场景：
- **键盘流流转**：支持按 `Tab` / `Enter` 键在单元格（物料 -> 数量 -> 单价 -> 税率）之间顺畅跳转。
- **自动联动计算**：`行小计 = 数量 × 单价 × (1 + 税率)` 实时更新，主表底部总金额即时联动汇总。
- **扫码枪/回车加行**：扫码或在最后单元格回车时，自动追加空白物料行，保持高频录入不中断。

---

## 14.4 Table Progressive Disclosure (渐进披露)
Invoice / 订单主表格严格只保留 5~8 个高频主要列：

`单号 | 往来单位 | 物料分类 | 采购数量 | 结算总金额 | 经办人 | 状态 | 操作`

次要与深层字段（规格参数、批次号、序列号、保质期、交期条款、质检说明）：
- **查看单据全貌**：点击单号进入 **侧滑抽屉 (Drawer)** 查看全景。
- **子表单行微调**：点击子表行上的编辑图标，进入 **微型行编辑弹窗 (Edit Row Modal)**。

这样比把 15–20 列全部塞进横向大滚动表格更符合 Frappe Books 生产力工具的设计哲学。

---

# 15. Document Lifecycle

Transaction 类页面具有非常明确的状态流：

`Create`
↓
`Draft / Editing`
↓
`Save`
↓
`Submit`
↓
`Submitted`

Submit 后通常：

**不能继续普通编辑。**

例如 Sales Invoice 官方流程明确说明，Submit 后 Invoice 进入 Submitted 状态，并不能再编辑。

因此 Save 和 Submit 应该是两个不同认知层级：

**Save = 保存工作进度**

**Submit = 完成 / 确认业务动作**

不要把两者设计成同一种意义。

---

# 16. Contextual Actions

业务相关的后续动作不一定永久展示。

例如 Sales Invoice Submit 后：

`···`
→ Make Payment

Make Payment 之后打开 Quick Edit，并自动填写 outstanding amount。

设计模式为：

**当前对象 + 当前状态 → 决定可以执行的 contextual actions**

而不是把所有按钮永久摆在顶部。

---

# 17. Dashboard Interaction

Dashboard 主要承担：

**Overview，而不是操作中心。**

包含：

- Cash Flow
- Profit & Loss
- Pending Payments
- Expenses



每个区域使用 Period Selector，例如：

- This Year
- This Quarter
- This Month

部分图表通过 Hover Tooltip 显示具体金额或 invoice 数量。

因此 Dashboard 推荐原则：

**默认显示趋势和摘要，详细数值通过 hover / drill-down 获得。**

---

# 18. Template Builder

这是很能体现 Frappe Books 工具型交互逻辑的页面。

基本结构：

**Editor + Preview**

其中：

- 左侧 Template Editor。
- Preview 显示最终效果。
- 两侧之间可以拖拽调整尺寸。
- Edit Mode 可以开启 / 关闭。
- `···` 放置次要操作。
- 修改可以通过点击编辑器外部应用。
- 也支持快捷键提交 preview 更新。

属于典型：

**Direct manipulation + live preview**

模式。

---

# 19. POS Interaction

POS 是明显不同于传统 Form 的任务型界面。

主要结构：

**Item Browser → Cart → Summary → Payment**

用户：

选择 Customer  
↓  
点击 Item / 扫 Barcode  
↓  
Item 自动进入 Cart  
↓  
调整 Qty  
↓  
查看 Grand Total  
↓  
Pay  
↓  
选择 Payment Method  
↓  
Submit / Pay / Pay & Print



这里大量采用 Contextual Disable：

- 无 Loyalty Point → Loyalty Button disabled
- 无 Coupon → Coupon disabled
- 无 Price List → Price List disabled



即：

**操作存在，但只有上下文有效时才能执行。**

---

# 20. Feedback & System State

一个公开 UX Issue 曾专门指出：

- Required field 不明显。
- Submit 后等待时间较长但缺少 progress / freeze feedback。

这被项目归类为 UX 问题。

因此如果按 Frappe Books 的设计方向继续完善，应该保证：

### Required

用户在提交之前能识别必填字段。

### Processing

耗时动作必须：

Loading  
或  
Freeze UI  
或  
Progress message

### Disabled

不能只 disabled 按钮而不给用户理解原因。

---

# 21. Dark Mode

Frappe Books 的 Tailwind 配置采用：

`darkMode: 'class'`



大量核心组件都有对应 Dark Mode token：

Sidebar、Button、Modal、Table 等均有独立 dark state。

因此 Dark Mode 不应该简单：

`白 → 黑`

而应该维持层级：

Gray 900  
Gray 875  
Gray 850  
Gray 800

通过细微 neutral 差异建立 surface hierarchy。

---

# 22. Motion

整体 motion 原则可以归纳为：

**快、短、功能性。**

目前明确能看到 Modal 使用约：

`100–150ms`

的动画。

建议整个系统保持：

- Hover：即时 / 100ms 左右
- Dropdown：100–150ms
- Modal：150ms 左右
- Page transition：尽量弱化
- 不使用明显 spring / bounce
- 不让动画阻塞数据录入

---

# 23. Layout Density

这是复刻 Frappe Books 最容易做错的一点。

它不是现代营销 SaaS 的：

`16px Body + 44px Button + 24px Radius`

而更接近：

`12–13px Body + 32px Button + 5–8px Radius`



所以核心关键词应该是：

**Compact，而不是 Spacious。**

但 Compact 不等于拥挤。

通过：

Spacing  
Alignment  
Gray hierarchy  
Progressive disclosure

保持可读性。

---

# 24. 推荐组件清单

如果要重新做一套接近 Frappe Books 的设计系统，建议至少建立：

### Navigation

- Sidebar
- Sidebar Group
- Sidebar Item
- Command Palette / Quick Search
- Page Header

### Actions

- Primary Button
- Secondary Button
- Icon Button
- Dropdown
- Context Menu
- More Menu

### Forms

- Text Input
- Number
- Currency
- Date
- DateTime
- Select
- Autocomplete
- Link
- Checkbox
- Attachment
- Color
- Textarea

### Data

- Table
- Editable Row (Edit Row Modal)
- Slide-over Detail Drawer
- Status Pill
- Pagination
- Filter Dropdown
- Charts

### Feedback

- Modal (Dialog)
- Drawer (Slide-over)
- Confirm Dialog
- Toast
- Tooltip
- Loading
- Error Boundary

这些类别基本可以直接在当前 `src/components` 和 `Controls` 目录找到对应实现。

---

# 25. 推荐 Design Tokens

如果需要把以上内容真正转成设计系统，可先建立：

### Typography

`font-family-base: 'Inter', 'PingFang SC', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`  
`font-family-mono: 'JetBrains Mono', 'PingFang SC', monospace`（启用 `tabular-nums`）

`text-11`  
`text-12`  
`text-13`  
`text-14`  
`text-18`  
`text-20`  
`text-24`  
`text-28`

### Radius

`radius-4`  
`radius-5`  
`radius-6`  
`radius-8`  
`radius-12`

### Neutral

Gray 25 → Gray 900

### Semantic

`success = green`

`warning = orange / yellow`

`danger = red`

`info / saved = blue`

`neutral = gray`

### Control

`control-height = 32px`

`navigation-height = 40px`

这些值基本都可以直接追溯到当前代码实现。

---

# 26. 最核心的 12 条设计宪法

如果不想复刻所有细节，只保留 Frappe Books 的设计味道与进销存统一标准，遵守下面十二条基本就够了：

1. **中文采用 `fonts/` 本地苹方字体 + 西文 Inter + 紧凑字号**：正文基准 13px，辅助 11-12px，标题 18-20px。
2. **中性色占 UI 的绝大部分**：通过 Gray 25 到 Gray 900 建立细腻表面层级。
3. **颜色主要用于状态**：禁止把彩色当背景装饰，状态颜色严格对应业务语义。
4. **统一 32px 控件高度**：所有 Button、InputText、Select 高度严格控制在 32px。
5. **圆角控制在约 4–8px**：控件 5-6px，弹窗与抽屉 8px，克制不浮夸。
6. **Sidebar 使用 40px 左右导航行**：左侧 4px 条作为 Active 指示器。
7. **复杂功能遵循 Progressive Disclosure**：默认只展示 80% 高频信息。
8. **表格只展示 5~8 个高频字段**：详细信息进入 Drawer（查全貌）或 Edit Row（改行项）。
9. **数值排版三原则**：金额/数量**强制右对齐 + 等宽数字字体 + 规范小数精度**。
10. **容器形态分级明确**：查单据全貌/多Tab用 **Drawer 抽屉**，专项动作/录入用 **Modal 弹窗**。
11. **More Menu 承担低频 contextual actions**：如复制单据、删除、打印等。
12. **桌面工具效率优先**：支持 Ctrl+K 全局搜索与键盘开单流，绝不让动画阻塞录入。

---

# 27. 一句话定义

**Frappe Books 的 UI 本质上是一套紧凑型、弱品牌化、状态驱动、渐进披露的桌面生产力软件设计系统。**

视觉上克制，交互上强调：

**先完成主要任务，再暴露高级能力。**