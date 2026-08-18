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

## 3.1 字体体系（Windows/Electron 最佳实践）

系统采用 **自带苹方（PingFang SC）网页字体 + JetBrains Mono 西文/等宽数字子集**，不再依赖 Windows 系统字体分流。

### 为什么选择 `PingFang SC` + `JetBrains Mono` 组合

1. **解决粗细断层与伪粗体**：系统自带完整的原生四字重（Light 300 / Regular 400 / Medium 500 / Semibold 600/700）。表头（500）、Label（500）、正文（400）与强调（600）均有独立的真实字形文件，从根本上杜绝了 Windows 下因缺少中间字重导致的浏览器伪粗体（描边发脏、笔画粘连）问题。
2. **黄金字面率与呼吸感**：苹方拥有 86%～88% 的黄金字面率与适度收敛的中宫，汉字重心挺拔，在 12px～14px 密集业务表格排版中比传统微软雅黑更具通透呼吸感。
3. **数字与财务金额严格等宽**：`JetBrains Mono` 打头并回退 `PingFang SC`，配合 `font-variant-numeric: tabular-nums`，确保纵向小数点与千分位绝对对齐。
4. **渲染准则**：
   - 配合 `font-synthesis: none;`、`text-rendering: optimizeLegibility;` 与 `-webkit-font-smoothing: antialiased;`。
   - **严禁在文本容器及其祖先上使用 `backdrop-filter` / `filter` / `transform`** —— 详见 §3.4，保护次像素清晰度。

### 字体资产

存放于 `src/assets/fonts/`：

| 文件 | 用途 | 体积 |
|---|---|---:|
| `PingFangSC-Light.woff2` | 极弱化 300 | ~1.6MB |
| `PingFangSC-Regular.woff2` | 正文 400 | ~1.7MB |
| `PingFangSC-Medium.woff2` | 表头/Label/按钮 500 | ~1.7MB |
| `PingFangSC-Semibold.woff2` | 标题/强调 600/700 | ~1.7MB |
| `JetBrainsMono-{400,600,700}.woff2` | 数字与代码等宽 | 各 ~21KB |

硬性约束：
1. **必须放在 `src/assets/fonts/`，`@font-face` 用相对路径**（`url('../assets/fonts/PingFangSC-Regular.woff2')`）。
2. **每个字重必须是单文件，严禁 `unicode-range` 分片**，确保打印快照和离线离线渲染 100% 完整。

### `@font-face` 声明

```css
/* ─── JetBrains Mono ─── */
@font-face {
  font-family: 'JetBrains Mono';
  src: url('../assets/fonts/JetBrainsMono-400.woff2') format('woff2');
  font-weight: 400;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: 'JetBrains Mono';
  src: url('../assets/fonts/JetBrainsMono-600.woff2') format('woff2');
  font-weight: 500 600;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: 'JetBrains Mono';
  src: url('../assets/fonts/JetBrainsMono-700.woff2') format('woff2');
  font-weight: 700;
  font-style: normal;
  font-display: swap;
}

/* ─── PingFang SC ─── */
@font-face {
  font-family: 'PingFang SC';
  src: url('../assets/fonts/PingFangSC-Light.woff2') format('woff2');
  font-weight: 300;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: 'PingFang SC';
  src: url('../assets/fonts/PingFangSC-Regular.woff2') format('woff2');
  font-weight: 400;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: 'PingFang SC';
  src: url('../assets/fonts/PingFangSC-Medium.woff2') format('woff2');
  font-weight: 500;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: 'PingFang SC';
  src: url('../assets/fonts/PingFangSC-Semibold.woff2') format('woff2');
  font-weight: 600 700;
  font-style: normal;
  font-display: swap;
}
```

### 推荐全局字体栈定义

单一来源在 `src/styles/app-typography.css`，`variables.css` 不得重复定义：

```css
/* 通用文本字体栈 */
--font-ui: "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
--font-base: var(--font-ui);
--font-sans: var(--font-ui);
--font-primary: var(--font-ui);

/* 财务数字与编码等宽字体栈 */
--font-mono: "JetBrains Mono", "PingFang SC", Consolas, ui-monospace, monospace;
--font-number: "JetBrains Mono", "PingFang SC", monospace;
```

---

## 3.2 字号体系

| Token | Size | 用途 |
|---|---:|---|
| xs | 11px | 状态徽章 Badge、极少数特殊角标 / 辅助说明 |
| sm | 12px | 表头 th、Breadcrumb、Form Label、快捷键提示、时间戳 |
| base | 13px | **全局通用正文基准、表单输入框、菜单** |
| md | 14px | **进货明细核心大表格正文、模块标题、重要操作按钮** |
| lg | 16px | 页面标题、一级模态弹窗标题 |
| xl | 18px / 20px | KPI 次级数据、金额突出 |
| 2xl | 22px / 24px | 大卡片主统计数据 |

---

## 3.3 字重阶梯（标准 4 档：300 / 400 / 500 / 600）

项目提供完备的真实字面阶梯，严禁滥用 700+ 与 800/900：

| font-weight | 字面 | 用途 |
|---:|---|---|
| 300 | PingFang SC Light | 极少数特殊大字号弱化展示 |
| 400 | PingFang SC Regular / JetBrains Mono 400 | 正文、普通表格单元格、表单输入框、描述文字 |
| 500 | PingFang SC Medium | 表头 th、表单 Label、按钮、标签、次级强调（原生支持 500） |
| 600 | PingFang SC Semibold / JetBrains Mono 600 | 模块标题、供应商名称、关键数据、弹窗标题、KPI 数值 |
| 700 | PingFang SC Semibold / JetBrains Mono 700 | 极少数特殊 KPI 强调，杜绝大面积使用 |

### 导出文件的例外

导出为 `.xls` / `.html` 的 Blob 下载内容（如考勤记录导出），**必须使用系统字体栈，不得写本地 PingFang SC**：

```css
font-family: 'Segoe UI', 'Microsoft YaHei UI', 'Microsoft YaHei', Tahoma, Geneva, Verdana, sans-serif;
```

---

## 3.4 合成层与文字抗锯齿（发虚的第二个原因）

字体栈只解决了粗细问题。**发虚是独立的第二个原因，来自合成层提升。**

Chromium 在 Windows 上默认对文字使用次像素抗锯齿（ClearType 风格，利用 RGB 三个子像素提升水平分辨率）。一旦元素被提升为合成层，该层需要独立的透明通道合成，次像素抗锯齿失效、退化为灰度抗锯齿 —— 视觉表现就是**边缘发灰、笔画发虚**。

会触发合成层提升的属性：

- `backdrop-filter`（**危害最大**）
- `filter`
- `transform`
- `will-change`
- `opacity` 动画

### 铁律

**严禁在文本容器及其任意祖先元素上使用以上属性。**

祖先这一条最容易踩。典型案例：给 `.p-dialog-mask` 加 `backdrop-filter: blur(1px)`，而 `.p-dialog` 是它的**子元素** —— 一条规则让全项目所有弹窗的文字集体发虚。

### 替代方案

需要"变暗/变亮"的悬停反馈时，用 **内阴影** 代替 `filter: brightness()`。内阴影绘制在背景之上、文字之下，不提升合成层：

```css
/* 错误：提升合成层，按钮文字发虚 */
.btn:hover { filter: brightness(0.96); }

/* 正确：视觉等效，不影响文字渲染 */
.btn:hover { box-shadow: inset 0 0 0 999px rgba(0, 0, 0, .04); }
```

需要位移反馈时，用 `margin` / `top` 或直接改边框与背景色代替 `transform: translateY()`。深色背景上 `brightness()` 效果本就微弱，改成白色内阴影反而更明显。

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

# 5. Status & Category Color Specification (业务状态与分类配色规范)

进销存与工作台对业务状态进行了科学明确的语义映射（实现于 `src/styles/status-colors.css`）：

### 5.1 状态色 (Status Colors)
语义统一为 **待处理 (Pending) → 处理中 (Processing) → 需关注 (Attention) → 已完成 (Complete)**。  
红色 (`--status-danger`) 单独留给真正需要报警/异常场景（如退货、逾期、库存缺货），**不再用于“未付款”这类常规经营状态**（改用暖琥珀色 `--status-attention`，降低非必要视觉焦虑）。

| 语义状态 | CSS 变量 | 颜色值 (Text / Bg / Border) | 进货/财务业务映射 |
|---|---|---|---|
| **待处理 (Pending)** | `--status-pending-*` | `#6B7280` / `#F3F4F6` / `#E5E7EB` | 未入库、草稿待交、待认领 |
| **处理中 (Processing)** | `--status-processing-*` | `#2563EB` / `#DBEAFE` / `#BFDBFE` | 已打单、部分付款、部分入库、流转中 |
| **需关注 (Attention)** | `--status-attention-*` | `#B45309` / `#FEF3C7` / `#FDE68A` | 待付款、待对账、需跟进收款 |
| **已完成 (Complete)** | `--status-complete-*` | `#15803D` / `#DCFCE7` / `#BBF7D0` | 已入库、已付款、结清、已审核 |
| **异常/报警 (Danger)** | `--status-danger-*` | `#B91C1C` / `#FEE2E2` / `#FECACA` | 退货单、逾期欠款、库存异常、撤销 |

### 5.2 分类标签色 (Category Tag Colors)
与业务状态色系严格解耦，避免“类型”和“状态”两种含义互相干扰：
- **同城/自营/主品类 (`--tag-local-*`)**：`#2563EB` / `#DBEAFE` / `#BFDBFE`
- **外地/跨区/辅品类 (`--tag-regional-*`)**：`#7C3AED` / `#EDE9FE` / `#DDD6FE`

**核心原则：状态颜色永远有严谨业务语义，不把颜色仅作为装饰使用。**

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
- Label / 表头使用加深中性色 (`13px`, `font-weight: 600`, `letter-spacing: 0.02em`)。
- 外层 Border: `1px solid var(--border)`。
- Radius: `md ≈ 6px`。
- Header 使用下 Border，背景 `var(--surface-subtle)`，高度 `40~44px`。
- **行高与单元格尺寸**：表格数据行高统一提升至 **`42–46px`**（单元格 padding `10px 14px`），表格正文字号 **`14px`**（`font-weight: 400`），保证文字清晰易读、呼吸感好，严禁靠缩小字号来增加信息密度。

---

## 14.2 财务与数值排版强制规则 (Financial & Numeric Rules)
进销存系统中涉及大量金额、单价、库存数量与税率，必须遵循以下排版铁律：

1. **强制右对齐**：所有金额、单价、数量、小计必须右对齐；文本、单号、状态左对齐；复选框、操作列居中。
2. **强制等宽数字 (Tabular Numbers)**：
   - 必须设置 `font-variant-numeric: tabular-nums` 并采用等宽字体栈 `var(--font-mono)`（`JetBrains Mono` / `PingFang SC`），保证纵向小数点与千分位严格上下对齐，禁止数字左右抖动。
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

# 17. Dashboard & KPI Metrics Card Specification (KPI 汇总指标卡片规范)

Dashboard 与各模块顶部的 KPI 汇总指标卡片（Metrics Row）承担 **Overview 宏观总览** 的关键职责。为彻底消除各模块因历史迭代造成的“卡片高度忽高忽低、字号不一、圆角边框风格割裂”问题，全系统统一执行以下标准规范。

---

## 17.1 KPI 卡片标准尺寸与网格规范

| 属性 | 规范值 | 说明 |
| :--- | :--- | :--- |
| **卡片高度 (Height)** | **`128px` (固定高度)** | 严格锁定 `height: 128px; min-height: 128px; box-sizing: border-box;`，杜绝因数据筛选导致卡片高度跳动 |
| **网格布局 (Grid)** | `display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; align-items: stretch;` | 采购/财务等主要工作台为 4 列网格；宽屏客户账本等特殊页面支持 5 列（`repeat(5, 1fr)`） |
| **内边距 (Padding)** | **`12px 14px`**（标准数值卡） / **`10px 14px`**（排行图表卡） | 保证 Header、主数值、微型进度条与 Footer 垂直方向具备均匀呼吸感 |
| **卡片圆角 (Radius)** | **`6px` (`var(--radius-md)`)** | 统一使用 6px 圆角，保持紧凑精致风格 |
| **边框与阴影 (Border & Shadow)** | `border: 1px solid var(--border, #EDEDED);` / `box-shadow: 0 1px 2px rgba(0,0,0,0.04);` | 统一浅灰边框；hover 时统一应用微动效 `transform: translateY(-1px); box-shadow: 0 4px 12px rgba(0,0,0,0.06);` |

---

## 17.2 KPI 卡片内部层级与字体阶梯规范

标准数值型 KPI 卡片由上至下严格分为 **4 个垂直层级（`justify-content: space-between`）**：

```
┌────────────────────────────────────────────────────────┐
│  卡片标题 (Label 12px 400/500)            右侧语义图标  │  ← Header (16px)
│                                                        │
│  ¥ 63,750.00 (主数值 20px 600)      [+8.2% 趋势 12px]   │  ← Value Row (28px)
│                                                        │
│  ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░░░░ (进度条 3px)               │  ← Progress Track (3px)
│                                                        │
│  本月进货 12 笔 (12px 400)          共 150 条记录 (12px) │  ← Footer (16px)
└────────────────────────────────────────────────────────┘
```

| 内部模块 | 字体与字重 | 颜色规范 | 排版与行为规则 |
| :--- | :--- | :--- | :--- |
| **1. 卡片标题 (Header Label)** | `12px` / PingFang SC 400 或 500 | `var(--text-muted, #7C7C7C)` 或 `#6B7280` | 顶端左侧对齐；右侧配 14~16px 语义图标或图标胶囊 |
| **2. 主指标数值 (Value)** | **`20px`** / **JetBrains Mono 600** | 核心数据 `#171717`；收入/成功绿 `#059669`；支出/待付红 `#C72525`；待退款橙 `#CC5A09` | 强制开启 `font-variant-numeric: tabular-nums;`，支持单行溢出省略 |
| **3. 趋势/占比微标签 (Trend Badge)** | `11px ~ 12px` / 600 | 胶囊底色与文字同色系柔和背景（涨绿 `#EEF9F3`/`#15803D`；降红 `#FEF2F2`/`#DC2626`） | 垂直对齐于主数值基线右侧 |
| **4. 微型进度条 (Progress Track)** | 高度 **`3px`**（圆角 2px） | 底轨 `var(--surface-hover, #F3F3F3)`，进度色随业务语义（蓝/绿/红/橙） | 宽度按百分比动态过渡（`transition: width 300ms ease;`） |
| **5. 底部次级信息 (Footer)** | `12px`（最窄可 11px） / PingFang SC 400 | `var(--text-faint, #999999)` 或 `#6B7280` | 两端分散对齐（`justify-content: space-between`），高亮笔数使用 600 字重 |

---

## 17.3 第 4 张卡片：微型排行图表卡 (Mini Ranking Chart Spec)

在采购与财务工作台，第 4 张卡片通常作为“本月/当日排行图表（如供货商金额排行、收支类别排行）”。

### 强制排版与防跳动铁律：
1. **高度完全锁定**：与前 3 张数值卡完全一致保持 **`128px` 固定高度**；
2. **固定 3 槽位（Fixed 3 Slots）**：
   - 无论后台筛选出 0 条、1 条、2 条还是多条记录，**DOM 必须恒定渲染 3 个排行槽位**（序号 `1`、`2`、`3`）；
   - 当真实数据不足 3 条时，未填满的槽位以 `—` 占位填充，进度轨宽度为 0%，文字半透明弱化显示；
   - **绝对禁止因条目减少而减少 DOM 节点**，从根本上杜绝卡片高度收缩与抖动；
3. **纵向均匀分布**：容器配置 `flex: 1; display: flex; flex-direction: column; justify-content: space-between;`，确保 3 条排行与条形进度轨均匀撑满 128px 卡片空间，第 3 条绝不超出卡片底部边框。

---

## 17.4 极速单行录入区与物料自动识别反馈规范 (Quick Entry Grid & Material Recognition Spec)

采购工作台顶部的快速录入面板（Purchase Entry Panel）是高频作业核心，严格遵循「单行紧凑网格 + 强反馈物料识别」原则：

### 1. 输入网格分配原则（统一网格，杜绝随意比例）
采用 `grid-template-columns: 125px minmax(260px, 1.4fr) 95px 95px 105px minmax(180px, 1.3fr) minmax(140px, 1.1fr); gap: 8px;`：
- **等宽窄列 (Fixed Compact Columns)**：
  - `进货时间`：`125px`（紧凑日期选择器）；
  - `进货数量`：`95px`（等宽窄列数字输入）；
  - `进货单价`：`95px`（等宽窄列数字输入）；
  - `小计金额`：`105px`（只读展示，带括号区分负数退货）；
- **核心操作列（充裕空间）**：
  - `商品编号`：`minmax(260px, 1.4fr)`（保障编码输入框及 placeholder `"输入编号 回车识别..."` 完整显示，集成行内「查找/新增」图标按钮）；
- **弹性自适应拉宽列 (Fluid Wide Columns)**：
  - `收货地址`：`minmax(180px, 1.3fr)`（宽幅 Combobox 自动填充与建议下拉）；
  - `备注说明`：`minmax(140px, 1.1fr)`（宽幅文本输入）。

### 2. 物料识别强反馈体系（高辨识度，消除误输入焦虑）
录入区底部的「物料识别」栏是用户确认系统是否正确读取档案的核心依据，必须提供**高辨识度与强正向确认感**：
- **字号与排版**：统一提升至 `13px` / 500~600 字重，内边距 `3px 10px`，圆角 `6px`；
- **分色语义强调 Chips**：
  - 🏢 **供货商 (Supplier Chip)**：浅天蓝背景 `#EFF6FF` / 边框 `#BFDBFE` / 深蓝文字 `#1E40AF` / 图标 `#2563EB`；
  - 📏 **规格型号 (Spec Chip)**：浅翠绿背景 `#F0FDF4` / 边框 `#BBF7D0` / 深绿文字 `#166534` / JetBrains Mono 等宽字体；
  - 📦 **计量单位 (Unit Chip)**：浅紫罗兰背景 `#FAF5FF` / 边框 `#E9D5FF` / 深紫文字 `#6B21A8`；
- **未匹配警示态 (Lookup Miss)**：浅黄底 `#FFFBEB` / 边框 `#FDE68A` / 警告橙字 `#92400E`，引导点击「新增」建档。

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

`font-family-base: 'PingFang SC', 'Microsoft YaHei UI', 'Microsoft YaHei', sans-serif`  
`font-family-mono: 'JetBrains Mono', 'PingFang SC', monospace`（启用 `tabular-nums`）

字重核心 4 档：`300` / `400` / `500` / `600`（详见 §3.3）

`text-11`  
`text-12`  
`text-13`  
`text-14`  
`text-15`  
`text-16`  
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
`control-height-sm = 28px`  
`navigation-height = 40px`  
`table-row-height = 44px`

这些值基本都可以直接追溯到当前代码实现。

---

# 26. 最核心的 12 条设计宪法

如果不想复刻所有细节，只保留 Frappe Books 的设计味道与进销存统一标准，遵守下面十二条基本就够了：

1. **文字采用 PingFang SC (中文) + JetBrains Mono (西文/数字) 方案**：默认基准正文 13px，核心业务大表 14px，辅助信息 11-12px，标题 16-18px。
2. **中性色占 UI 的绝大部分且足够深**：通过 Gray 25 到 Gray 900 建立细腻表面层级，避免浅灰发虚。
3. **颜色主要用于状态**：禁止把彩色当背景装饰，状态颜色严格对应业务语义。
4. **统一 32px 控件高度**：所有 Button、InputText、Select 高度严格控制在 32px。
5. **圆角控制在约 4–8px**：控件 5-6px，弹窗与抽屉 8px，克制不浮夸。
6. **Sidebar 使用 40px 左右导航行**：左侧 4px 条作为 Active 指示器。
7. **复杂功能遵循 Progressive Disclosure**：默认只展示 80% 高频信息。
8. **表格只展示 5~8 个高频字段，行高 42~46px**：详细信息进入 Drawer（查全貌）或 Edit Row（改行项）。
9. **数值排版三原则**：金额/数量**强制右对齐 + 等宽数字字体 + 规范小数精度**。
10. **容器形态分级明确**：查单据全貌/多Tab用 **Drawer 抽屉**，专项动作/录入用 **Modal 弹窗**。
11. **More Menu 承担低频 contextual actions**：如复制单据、删除、打印等。
12. **桌面工具效率优先，拒绝玄学 CSS**：严禁在文本容器及祖先上使用 `backdrop-filter` / `filter` / `transform`（提升合成层会让次像素抗锯齿退化为灰度，文字发虚），依靠标准字体、字号和行高保证清晰度。字重严格限制在 300 / 400 / 500 / 600 四档（严禁 800/900，杜绝滥用 700）。

---

# 27. 一句话定义

**Frappe Books 的 UI 本质上是一套紧凑型、弱品牌化、状态驱动、渐进披露的桌面生产力软件设计系统。**

视觉上克制，交互上强调：

**先完成主要任务，再暴露高级能力。**