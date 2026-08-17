# 基于 Frappe Books 的数据表设计规范

**版本：V1.0**  
**适用范围：桌面端 Web / Electron 管理后台、财务系统、ERP、进销存系统**  
**设计基准：Frappe Books / Frappe Design Language**

---

## 1. 设计定位

数据表不是“带边框的 Excel”，而是业务信息浏览与操作界面。

参考 Frappe Books，应形成以下视觉特征：

| 维度 | 设计方向 |
|---|---|
| 视觉风格 | 简洁、克制、中性、低装饰 |
| 信息密度 | 中高密度 |
| 表格边界 | 弱化外框，以行分隔线为主 |
| 色彩 | 大面积中性色，颜色只承担状态和操作含义 |
| 字体层级 | 列标题弱于主体标题，但明显区别于正文数据 |
| 数据重点 | 名称、编号、状态、金额优先 |
| 操作方式 | 默认安静，Hover 后出现次级操作 |
| 财务属性 | 数字稳定对齐、金额易比较、正负状态明确 |

Frappe Books 本身以简洁的会计工作流和列表式主数据管理为核心，现有界面及公开截图也体现了弱边框、多列数据和较克制的列表视觉。

---

# 2. 表格整体结构

标准 Data Table 建议由以下区域组成：

```text
┌─────────────────────────────────────────────────────────────┐
│ 页面标题                                     Primary Action │
│ 页面说明 / 数量                                             │
│                                                             │
│ Search       Filter     Status                     Columns  │
├─────────────────────────────────────────────────────────────┤
│ □  Invoice        Customer       Date      Status    Amount │
├─────────────────────────────────────────────────────────────┤
│ □  INV-001        Acme Ltd       12 Aug    Paid      860.00 │
│ □  INV-002        Apple Inc.     11 Aug    Draft   1,250.00 │
│ □  INV-003        ABC Ltd        10 Aug    Overdue    420.00│
├─────────────────────────────────────────────────────────────┤
│ 1–20 of 126                                  ‹  1  2  3  › │
└─────────────────────────────────────────────────────────────┘
```

推荐层级：

**Page Header → Table Toolbar → Table Header → Table Body → Pagination**

不要把搜索、筛选、表头和数据行做成多个视觉卡片。

---

# 3. 基础尺寸系统

采用 **4px 基础栅格**。

核心尺寸：

| Token | 推荐值 | 用途 |
|---|---:|---|
| `space-1` | 4px | 图标微间距 |
| `space-2` | 8px | 图标与文本 |
| `space-3` | 12px | Cell 水平 Padding |
| `space-4` | 16px | 标准布局间距 |
| `space-5` | 20px | Toolbar 间距 |
| `space-6` | 24px | 页面块间距 |

### 表格默认尺寸

| 项目 | 标准模式 | 紧凑模式 |
|---|---:|---:|
| Header 高度 | 36px | 32px |
| Row 高度 | 40px | 32px |
| Cell 左右 Padding | 12px | 8px |
| Checkbox 区宽度 | 40px | 36px |
| 操作列宽度 | 40–48px | 36–40px |

推荐：

**财务、ERP、后台系统默认使用 40px 行高。**

数据量极大的报表可切换为 32px Dense 模式。

不建议默认使用 48px 以上行高，否则会明显降低财务数据浏览效率。

---

# 4. 表格容器

## 4.1 背景

默认：

```text
Background: #FFFFFF
```

表格应直接位于页面内容区。

不建议：

```text
大圆角卡片
强阴影
明显描边
渐变背景
```

如果页面需要 Card：

```text
Border: 1px solid #E5E7EB
Border Radius: 8px
Shadow: none
```

优先级：

**弱边框 > 阴影**

---

# 5. 表头 Header

表头应该“可识别但不抢眼”。

推荐：

```text
Height: 36px
Font Size: 12px
Font Weight: 500
Text Color: #6B7280
Background: #F9FAFB
Border Bottom: 1px solid #E5E7EB
```

英文标题：

```text
Invoice
Customer
Posting Date
Status
Amount
```

中文：

```text
单据编号
客户
记账日期
状态
金额
```

不要使用：

```text
全大写 CUSTOMER
粗体 600–700
深灰大字号
深色表头背景
```

除非属于 BI / Dashboard 特殊场景。

---

# 6. 表头文字规则

Header：

```text
font-size: 12px
line-height: 16px
font-weight: 500
```

颜色：

```text
Primary Header: #6B7280
Disabled:       #9CA3AF
```

所有 Header 默认：

```text
white-space: nowrap
```

不建议自动换行。

当列名称较长时：

```text
Purchase Invoice Number
```

优先：

1. 调整列宽
2. 使用缩写
3. Tooltip 显示完整名称

而不是形成两行表头。

---

# 7. 数据行 Row

标准数据行：

```text
height: 40px
background: #FFFFFF
border-bottom: 1px solid #ECEFF1
```

Row 默认不使用：

```text
border-left
border-right
完整矩形边框
```

因此视觉上更接近：

```text
────────────────────────────────────
Invoice 001   Customer A      100.00
────────────────────────────────────
Invoice 002   Customer B      260.00
────────────────────────────────────
```

而不是 Excel：

```text
┌──────────┬───────────┬──────────┐
│ 001      │ Customer A│ 100.00   │
├──────────┼───────────┼──────────┤
```

---

# 8. Hover 状态

Hover 主要用于：

- 提示当前行
- 暴露行操作
- 提升横向阅读能力

推荐：

```text
Row Hover Background: #F8FAFC
```

变化必须轻微。

禁止：

```text
Hover 后整行变成品牌主色
Hover 后文字全部改变颜色
Hover 产生明显 Shadow
```

---

# 9. Selected 状态

用户选择行后，应比 Hover 更明显。

建议：

```text
Selected Background: #EFF6FF
```

或使用品牌色 4%–8% 透明度。

推荐结构：

```text
☑ INV-1001    Acme Ltd    Paid    1,250.00
```

不要只改变 Checkbox，而整行没有反馈。

---

# 10. Active / Current Row

如果点击一行会进入详情：

Hover：

```text
#F8FAFC
```

当前打开记录：

```text
#F3F4F6
```

如果采用 Master / Detail 模式，可增加：

```text
border-left: 2px solid Primary
```

但普通列表不要默认显示左侧彩色条。

---

# 11. Cell Typography

正文：

```text
Font Size: 13px
Line Height: 20px
Font Weight: 400
Color: #374151
```

重要内容：

```text
Font Weight: 500
Color: #111827
```

推荐视觉层级：

```text
INV-2026-0184        → Medium / Primary
Shenzhen Trading    → Regular
2026-08-17           → Regular / Secondary
¥12,840.00           → Medium
```

---

# 12. 第一主信息列

表格中的第一业务列通常最重要，例如：

- Invoice ID
- Customer
- Item
- Account
- Employee
- Order No.

推荐：

```text
font-weight: 500
color: #111827
```

如果可点击：

```text
Default: #111827
Hover: Primary Color
```

不要默认全部显示蓝色链接。

这样可以避免整张表出现大量视觉噪声。

---

# 13. 数字对齐

这是财务类产品最重要的规则之一。

### 文本

```text
text-align: left
```

### 日期

```text
text-align: left
```

### 状态

```text
text-align: left
```

### 数量

```text
text-align: right
```

### 百分比

```text
text-align: right
```

### 金额

```text
text-align: right
font-variant-numeric: tabular-nums
```

例如：

```text
      120.00
    1,250.00
   18,480.00
  268,920.00
```

禁止：

```text
120.00
1,250.00
18,480.00
```

全部左对齐。

金额无法纵向比较是财务表格中非常明显的可用性问题。

---

# 14. 数字格式

金额推荐格式：

```text
1,250.00
12,840.50
128,600.00
```

币种：

```text
¥ 1,250.00
$ 1,250.00
€ 1,250.00
```

如果整列币种统一：

Header：

```text
Amount (CNY)
```

Cell：

```text
1,250.00
```

比每个单元格重复：

```text
CNY 1,250.00
```

更加易读。

---

# 15. 负数

普通会计显示推荐：

```text
-1,250.00
```

颜色默认仍为：

```text
#374151
```

只有当“负数本身代表异常”时才使用红色。

不要形成：

```text
正数绿色
负数红色
```

因为在会计场景下，Debit / Credit、Income / Expense 本身并不天然等于成功 / 失败。

---

# 16. 日期格式

同一系统必须统一。

推荐：

```text
2026-08-17
```

或者：

```text
17 Aug 2026
```

国内财务系统推荐：

```text
2026-08-17
```

如果需要时间：

```text
2026-08-17 14:32
```

弱化时间：

```text
2026-08-17
14:32
```

第二行使用 Secondary Text。

---

# 17. 次级文本

一个 Cell 可以拥有两级信息：

```text
Acme Trading Ltd.
CUST-00032
```

建议：

主文本：

```text
13px / 20px
#374151
```

次文本：

```text
11–12px / 16px
#9CA3AF
```

此时行高调整：

```text
48px
```

禁止为了显示大量元信息无限增加行高。

每个 Cell 最多：

**2 行信息。**

---

# 18. 状态 Status

Frappe 风格中，颜色应该是语义工具，而不是装饰。

状态建议使用 Soft Badge。

规格：

```text
Height: 20px
Padding: 0 6px
Radius: 4px
Font Size: 11px
Font Weight: 500
```

### Draft

```text
Text: #6B7280
Background: #F3F4F6
```

### Paid / Completed

```text
Text: #15803D
Background: #F0FDF4
```

### Pending

```text
Text: #A16207
Background: #FEFCE8
```

### Overdue / Failed

```text
Text: #B91C1C
Background: #FEF2F2
```

### Cancelled

```text
Text: #6B7280
Background: #F3F4F6
```

避免高饱和实心 Badge：

```text
████ PAID
████ ERROR
```

状态应可识别，但不应该成为整个表格视觉中心。

---

# 19. Checkbox

尺寸：

```text
16 × 16px
```

触控 / 点击区域：

```text
32 × 32px
```

Checkbox Cell：

```text
width: 40px
padding-left: 12px
```

Header Checkbox 用于：

```text
Select All
```

状态：

```text
Unchecked
Checked
Indeterminate
Disabled
```

多选后 Toolbar 应转变为 Bulk Action。

例如：

```text
3 selected       Delete   Export   Mark as Paid
```

---

# 20. 排序 Sorting

支持排序的 Header：

```text
Amount ↑
Posting Date ↓
```

排序 Icon：

```text
12–14px
```

默认隐藏或弱显示。

Hover Header：

```text
Text Color: #374151
Sort Icon visible
```

Active Sort：

```text
Text Color: #111827
Icon Color: #6B7280
```

禁止：

```text
用品牌蓝强调整个 Header
```

---

# 21. 搜索 Search

Toolbar 推荐：

```text
[ Search invoices... ] [ Filter ] [ Status ▾ ]          Columns
```

Search：

```text
Height: 32–36px
Width: 220–280px
Border: #D1D5DB
Radius: 6px
```

Placeholder：

```text
Search invoices...
```

不要写：

```text
Please input keyword here
```

搜索结果应匹配：

- 编号
- 名称
- 客户
- 备注
- 业务主字段

---

# 22. Filter

Filter Button：

```text
Height: 32px
Padding: 0 10px
Radius: 6px
```

未筛选：

```text
Filter
```

存在筛选：

```text
Filter  3
```

或者：

```text
Filter •
```

应用后的条件建议形成 Filter Chips：

```text
Status = Paid ×
Date = This Month ×
Customer = Acme ×
```

不要永久占用表格顶部大量空间展示复杂筛选表单。

---

# 23. Column Filter

对于专业数据表，可以允许 Header Filter：

```text
Customer ▾
Status   ▾
Date     ▾
```

但不能所有列都显示 Filter Icon。

默认仅对高价值字段开放：

- Status
- Category
- Date
- Owner
- Customer
- Account

---

# 24. Column Width

推荐宽度：

| 数据类型 | Width |
|---|---:|
| Checkbox | 40px |
| ID / Code | 100–140px |
| Name | 160–240px |
| Description | 240–360px |
| Date | 110–140px |
| Status | 90–120px |
| Quantity | 80–100px |
| Percentage | 80–100px |
| Currency | 120–160px |
| Actions | 40–48px |

不要：

```text
所有列等宽
```

列宽应由信息价值和数据类型决定。

---

# 25. 最小列宽

任何可见数据列建议：

```text
min-width: 80px
```

名称：

```text
min-width: 160px
```

金额：

```text
min-width: 120px
```

描述：

```text
min-width: 200px
```

---

# 26. 文本溢出

单行表：

```css
white-space: nowrap;
overflow: hidden;
text-overflow: ellipsis;
```

Hover Tooltip：

```text
Shenzhen International Trading Company Limited
```

禁止让一个长名称把整张表撑宽。

---

# 27. 固定列 Sticky Column

大数据表建议：

左侧固定：

```text
Checkbox
Document ID / Name
```

右侧固定：

```text
Actions
```

固定区域增加极弱分隔：

```text
box-shadow: 1px 0 0 #E5E7EB;
```

不要使用明显阴影。

---

# 28. Sticky Header

纵向数据较多时：

```text
position: sticky;
top: 0;
z-index: 2;
```

Header Background 必须是不透明：

```text
#F9FAFB
```

否则滚动数据会透过表头。

---

# 29. 行操作 Actions

默认操作列：

```text
•••
```

尺寸：

```text
32 × 32px
```

默认：

```text
opacity: 0
```

Row Hover：

```text
opacity: 1
```

如果操作非常重要，例如：

```text
Open
Pay
Edit
```

可直接显示。

但一行内建议最多显示：

**1 个 Primary + 1 个 More。**

不要：

```text
Edit | Delete | Duplicate | Export | Print | Email
```

全部平铺。

---

# 30. More Menu

标准：

```text
Edit
Duplicate
──────────
Print
Export
──────────
Delete
```

危险操作：

```text
Delete
```

应放最后。

且使用危险色。

不要在 Menu 中放 15–20 个操作。

超过约 8 个应重新组织功能。

---

# 31. 行点击

建议：

点击主信息：

```text
进入详情
```

点击空白区域：

```text
选择 / Focus Row
```

不要同时让：

```text
点击任意位置 = 进入详情
```

又：

```text
点击任意位置 = Select
```

必须确定一种主行为。

---

# 32. Inline Edit

如果允许表格直接编辑：

Editable Cell Hover：

```text
Background: #F9FAFB
```

点击：

```text
Border: 1px solid Primary
Background: #FFFFFF
```

高度不能变化。

例如：

```text
| Qty |
|  12 |
```

点击后仍然保持：

```text
| [12] |
```

不要因为进入编辑态导致整行跳动。

---

# 33. 可编辑字段提示

不要给每个 Cell 永久增加 Edit Icon。

推荐：

```text
Hover → cursor
Double click / Enter → edit
```

或者：

```text
Hover → subtle background
```

只有特殊字段才显示 Pencil。

---

# 34. 键盘操作

专业后台数据表应支持：

```text
↑ ↓       移动行
← →       移动 Cell
Enter     打开 / 编辑
Space     Select
Esc       退出编辑
Tab       下一个字段
Shift+Tab 上一个字段
```

Focus Ring：

```text
2px solid Primary
offset: -2px
```

不能只依赖颜色表示 Focus。

---

# 35. Pagination

推荐：

```text
1–20 of 126                         ‹  1  2  3  4  ›
```

Footer：

```text
height: 40–44px
```

字体：

```text
12px
```

Secondary Color：

```text
#6B7280
```

不要让分页比表格数据更突出。

---

# 36. Page Size

推荐：

```text
20
50
100
```

如果用户高频进行大量数据操作：

```text
50
100
200
```

不建议：

```text
10
```

作为桌面财务系统默认值。

会产生大量无意义翻页。

---

# 37. 大数据表

当记录量超过数千条：

优先使用：

```text
Server-side Pagination
Virtual Scroll
```

不要一次渲染所有记录。

UI 上可以显示：

```text
1–50 of 12,482
```

---

# 38. Loading

首次 Loading：

优先 Skeleton。

例如：

```text
────────────   ──────────   ───────
─────────      ─────────    ───────
────────────   ────────     ───────
```

Skeleton 必须与实际 Column 对齐。

不要只在页面中央显示大型 Spinner。

---

# 39. Refresh Loading

已有数据刷新：

保留旧数据。

Toolbar 显示轻量 Loading：

```text
Refreshing...
```

或 Header 顶部 Progress。

不要：

```text
整个表格消失 → Spinner → 整个表格重新出现
```

否则会造成界面跳动。

---

# 40. Empty State

无数据：

```text
No invoices yet

Create your first invoice to start recording sales.

[ New Invoice ]
```

有 Filter 但无结果：

```text
No results found

Try changing or clearing your filters.

[ Clear filters ]
```

必须区分：

**No Data**

与：

**No Search Result**

---

# 41. Error State

例如：

```text
Unable to load invoices.

Please try again.

[ Retry ]
```

不要直接展示：

```text
SQLITE_ERROR
HTTP 500
Unhandled Promise
```

技术错误可以进入：

```text
View details
```

---

# 42. 权限状态

用户没有权限查看：

```text
You don't have permission to view this data.
```

不要伪装成：

```text
No data
```

否则用户无法判断究竟是“没有数据”还是“没有权限”。

---

# 43. 删除状态

删除行时推荐：

```text
Row → loading
```

成功：

```text
Row collapse
```

并提供：

```text
Invoice deleted      Undo
```

如果属于不可逆财务凭证：

禁止直接 Delete。

应使用：

```text
Cancel
Void
Reverse
```

具体业务规则优先于 UI 便利性。

---

# 44. 表格密度

建议提供两档。

### Comfortable

```text
Row: 40px
Header: 36px
Cell X Padding: 12px
```

适合：

- Invoice
- Customer
- Order
- Item

### Compact

```text
Row: 32px
Header: 32px
Cell X Padding: 8px
```

适合：

- General Ledger
- Trial Balance
- Stock Ledger
- Audit Log

Frappe Books 本身包含 General Ledger、Profit and Loss、Balance Sheet、Trial Balance 等数据密集型报表，因此同一套系统最好同时支持普通列表与高密度报表两种模式。

---

# 45. 普通 List 与 Report Table 的区别

## List Table

目的：

```text
查找记录
进入记录
批量操作
```

典型：

```text
Invoice
Customer
Item
Payment
```

推荐：

```text
Row 40px
支持 Hover
支持 Actions
支持 Checkbox
```

## Report Table

目的：

```text
比较
分析
汇总
```

典型：

```text
General Ledger
Trial Balance
Stock Balance
P&L
```

推荐：

```text
Row 32–36px
数字密度更高
弱化 Action
增加 Total / Group
```

不要用完全相同的 Data Table 处理两种场景。

---

# 46. Report Group

财务报告常见：

```text
Assets
  Cash                      20,000
  Accounts Receivable      30,000
  Inventory                40,000
──────────────────────────────────
Total Assets               90,000
```

Group Header：

```text
font-weight: 600
background: #F9FAFB
```

Child：

```text
padding-left: 24px
```

Total：

```text
font-weight: 600
border-top: 1px solid #D1D5DB
```

---

# 47. Total Row

总计：

```text
Subtotal
Tax
Grand Total
```

不要用强色背景。

推荐：

```text
border-top: 1px solid #D1D5DB
font-weight: 600
```

Grand Total 可使用：

```text
font-size: 14px
```

但不要突然变成大字号 18–20px。

---

# 48. Zebra Stripe

默认：

**不使用斑马纹。**

即避免：

```text
White
Gray
White
Gray
```

原因是 Frappe 风格更偏向：

```text
White + subtle divider + hover
```

当表格超过约 10 列、横向阅读明显困难时，可以例外采用非常浅的 Zebra：

```text
#FFFFFF
#FAFAFA
```

差异不得明显。

---

# 49. Border 规则

推荐：

```text
Horizontal divider only
```

即：

```text
border-bottom
```

避免：

```text
border-left
border-right
```

纵向 Grid Line 只在以下场景允许：

- Excel-like editing
- 财务报告大量纯数字
- 用户确实需要横纵定位

即使使用：

```text
#F0F1F3
```

也应足够轻。

---

# 50. 色彩规范

建议建立如下基础 Token。

```text
Text Primary      #111827
Text Default      #374151
Text Secondary    #6B7280
Text Muted        #9CA3AF

Border Default    #E5E7EB
Border Light      #ECEFF1

Background        #FFFFFF
Background Subtle #F9FAFB
Background Hover  #F8FAFC

Success           #15803D
Warning           #A16207
Danger            #B91C1C
```

Primary Color 应来自产品品牌系统。

不要为了“像 Frappe”直接硬编码某一种蓝色。

---

# 51. Icon

推荐：

```text
16px
```

小操作：

```text
14px
```

不要在表格中混用：

```text
16px
18px
20px
24px
```

Icon Stroke 建议统一。

Toolbar：

```text
16px
```

Row Actions：

```text
16px
```

Sort：

```text
12px
```

---

# 52. Avatar / Logo

客户、员工等允许：

```text
[Avatar] Customer Name
```

Avatar：

```text
24 × 24px
```

间距：

```text
8px
```

不要用 32–40px Avatar 抬高整行。

如果 Avatar 本身没有业务价值，不建议加入。

---

# 53. Description Column

描述是辅助数据，不应该支配表格。

建议：

```text
max-width: 320px
```

文本：

```text
ellipsis
```

Hover：

```text
Tooltip / Popover
```

公开的 Frappe Books issue 中也有用户要求增强 List View 的描述信息，因此“允许用户配置可见列”比固定塞入大量描述字段更加合理。

---

# 54. Columns 设置

建议右上角提供：

```text
Columns
```

或者：

```text
⚙
```

允许：

```text
☑ Invoice
☑ Customer
☑ Date
☑ Status
☑ Amount
☐ Currency
☐ Created By
```

建议用户设置持久化。

但不可隐藏：

- 主名称 / ID
- 必要业务字段

---

# 55. Column Resize

专业后台建议支持。

Resize Handle：

```text
4px hit area
```

默认不可见。

Header Hover 才出现。

建议保存用户列宽。

Double Click：

```text
Auto Fit
```

属于增强能力，而不是必须项。

---

# 56. Responsive

Frappe Books 主要是桌面财务工作流，其技术栈也包括 Electron，因此数据表规范应优先为宽屏、键鼠操作和较高信息密度设计。

### ≥1440px

完整列。

### 1024–1439px

隐藏低优先级列。

例如：

```text
Created By
Modified
Reference
```

### 768–1023px

保留：

```text
Name
Status
Amount
```

允许横向 Scroll。

### <768px

不要简单压缩全部列。

应切换：

```text
Table → List Card
```

例如：

```text
INV-2026-0102           Paid
Acme Ltd.

2026-08-17        ¥12,480.00
```

---

# 57. 横向 Scroll

当列数无法减少：

```text
overflow-x: auto
```

必须：

```text
Sticky First Column
Sticky Header
```

重要操作不能被藏在很远的右边。

---

# 58. Accessibility

最低要求：

正文文字与背景：

```text
Contrast ≥ 4.5:1
```

大文字：

```text
Contrast ≥ 3:1
```

状态不可只依赖颜色。

错误示例：

```text
●
```

只显示一个红点。

正确：

```text
● Overdue
```

Focus 状态必须可见。

Checkbox 必须有 Label / aria-label。

Sortable Header：

```text
aria-sort
```

---

# 59. Tooltip

Tooltip 适用于：

- 截断文本
- Icon-only Action
- 缩写
- 不明确字段

不要把正常信息全部塞进 Tooltip。

用户应该无需 Hover 就理解表格核心信息。

---

# 60. 表格动效

原则：

**弱动效。**

Hover：

```text
80–120ms
```

Dropdown：

```text
120–160ms
```

Row Removal：

```text
150–200ms
```

禁止：

```text
Rows sliding
Large fade
Scale animation
Spring animation
```

会计和 ERP 系统更重要的是稳定感，而不是动感。

---

# 61. 推荐标准实例

### Sales Invoice

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ □  Invoice         Customer            Date         Status        Amount   │
├────────────────────────────────────────────────────────────────────────────┤
│ □  INV-0261        Acme Ltd.           2026-08-17   Paid        ¥12,480.00 │
│ □  INV-0260        Nova Trading        2026-08-16   Draft        ¥8,260.00 │
│ □  INV-0259        Northwind Co.       2026-08-15   Overdue      ¥6,820.00 │
└────────────────────────────────────────────────────────────────────────────┘
```

视觉权重：

```text
Invoice      500
Customer     400
Date         400 / Secondary
Status       Badge
Amount       500 / Right
```

---

# 62. 推荐财务报表实例

```text
Account                            Debit             Credit          Balance
────────────────────────────────────────────────────────────────────────────
Cash                            12,480.00           2,400.00        10,080.00
Bank                            84,200.00          18,420.00        65,780.00
Receivables                     36,840.00           8,240.00        28,600.00
────────────────────────────────────────────────────────────────────────────
Total                          133,520.00          29,060.00       104,460.00
```

要求：

```text
Account → Left
Debit   → Right
Credit  → Right
Balance → Right
```

数字使用：

```css
font-variant-numeric: tabular-nums;
```

---

# 63. 禁止项

### 不建议 1：大量 Grid

```text
│ A │ B │ C │ D │
```

会让表格过于接近电子表格。

---

### 不建议 2：大量彩色 Badge

```text
Blue / Green / Purple / Orange / Red
```

如果每个 Cell 都有颜色，就不存在真正的视觉重点。

---

### 不建议 3：过大 Row

```text
56px / 64px
```

除非 Cell 中包含图片或双行内容。

---

### 不建议 4：数字左对齐

财务系统尤其禁止。

---

### 不建议 5：操作按钮永久显示

```text
Edit Delete More
```

每行重复几十次会产生大量视觉噪声。

---

### 不建议 6：用 Card 替代所有行

```text
┌──────────────┐
│ Invoice 001  │
└──────────────┘

┌──────────────┐
│ Invoice 002  │
└──────────────┘
```

桌面端数据管理应优先使用真正的表格结构。

---

# 64. Design Token 建议

```css
:root {
  --table-bg: #ffffff;
  --table-header-bg: #f9fafb;
  --table-hover-bg: #f8fafc;
  --table-selected-bg: #eff6ff;

  --table-text-primary: #111827;
  --table-text: #374151;
  --table-text-secondary: #6b7280;
  --table-text-muted: #9ca3af;

  --table-border: #e5e7eb;
  --table-border-light: #eceff1;

  --table-header-height: 36px;
  --table-row-height: 40px;
  --table-row-height-compact: 32px;

  --table-cell-padding-x: 12px;
  --table-cell-padding-compact-x: 8px;

  --table-font-size: 13px;
  --table-header-font-size: 12px;

  --table-radius: 8px;
}
```

---

# 65. Row CSS 基准

```css
.data-table-row {
  min-height: var(--table-row-height);
  background: var(--table-bg);
  border-bottom: 1px solid var(--table-border-light);
}

.data-table-row:hover {
  background: var(--table-hover-bg);
}

.data-table-cell {
  padding: 0 var(--table-cell-padding-x);
  font-size: var(--table-font-size);
  color: var(--table-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.data-table-cell--numeric {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
```

---

# 66. Header CSS 基准

```css
.data-table-header {
  height: var(--table-header-height);
  background: var(--table-header-bg);
  border-bottom: 1px solid var(--table-border);
}

.data-table-header-cell {
  padding: 0 var(--table-cell-padding-x);
  font-size: var(--table-header-font-size);
  font-weight: 500;
  color: var(--table-text-secondary);
}
```

---

# 67. 设计优先级

当规范之间出现冲突，应采用：

**可读性 > 数据比较效率 > 操作效率 > 一致性 > 美观 > 装饰**

例如金额列：

即使页面视觉看起来“左右不一致”，仍然必须：

```text
Right Align
```

因为数据比较比视觉对称重要。

---

# 68. 最终视觉原则

整套数据表可以归纳成八条：

**1. 少边框。**  
主要依靠水平分隔线，而不是完整网格。

**2. 少颜色。**  
颜色只表达状态、危险、选择和品牌操作。

**3. 高密度。**  
标准 Row 40px，报表 32–36px。

**4. 强数字。**  
金额、数量、百分比右对齐并采用等宽数字。

**5. 弱操作。**  
次级操作尽量 Hover 后出现。

**6. 强层级。**  
主字段 > 普通字段 > 辅助字段。

**7. 稳定优先。**  
Loading、Editing、Selecting 都不能让表格明显跳动。

**8. 财务优先。**  
数据准确性和可比较性永远优先于装饰性视觉。

---

# 69. 设计验收 Checklist

- [ ] 标准 Row 是否保持在约 40px？
- [ ] Report 模式是否可以进一步降低到 32–36px？
- [ ] Header 是否明显弱于数据主体？
- [ ] 是否主要使用水平 Divider，而不是完整 Grid？
- [ ] 表格是否避免不必要的 Shadow？
- [ ] 主字段是否比其他字段具有更高视觉权重？
- [ ] 金额、数量、百分比是否全部右对齐？
- [ ] 数字是否使用 tabular numbers？
- [ ] 日期格式是否全系统统一？
- [ ] 状态颜色是否同时包含文本语义？
- [ ] Badge 是否采用低饱和 Soft Style？
- [ ] Hover 与 Selected 是否能够明确区分？
- [ ] 操作按钮是否避免长期占用视觉注意力？
- [ ] 长文本是否使用 Ellipsis？
- [ ] 长文本是否可以通过 Tooltip 查看完整内容？
- [ ] 是否提供必要的 Search？
- [ ] Filter 生效后是否具有明确反馈？
- [ ] 是否支持清除全部 Filter？
- [ ] 是否合理限制 Column Width？
- [ ] 是否避免所有 Column 等宽？
- [ ] 大表格是否提供 Sticky Header？
- [ ] 宽表格是否考虑 Sticky Primary Column？
- [ ] Loading 是否避免整个 Table 闪烁？
- [ ] Empty 与 No Result 是否分别处理？
- [ ] Error 与 Permission 状态是否分别处理？
- [ ] Bulk Actions 是否只在选择数据后出现？
- [ ] Delete 等危险操作是否处于次级位置？
- [ ] Focus 状态是否清晰可见？
- [ ] 是否可以使用键盘完成基本操作？
- [ ] 状态是否没有单纯依赖颜色？
- [ ] 表格在 1024px 宽度下是否仍保持核心信息完整？
- [ ] 移动端是否避免强行压缩桌面表格？
- [ ] 财务 Report 是否与普通 List View 使用不同密度策略？

---

## 70. 一句话设计基准

> **Frappe Books 风格的数据表，应当像一张经过产品化处理的财务工作表：结构清晰、数据紧凑、边界克制、数字精准，只有在用户需要操作时，界面才主动显现操作能力。**