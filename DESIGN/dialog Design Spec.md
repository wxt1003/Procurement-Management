# Frappe Books 风格弹窗设计规范

## 1. 设计定位

弹窗整体参考 Frappe Books 的桌面端产品气质：

**轻量、克制、紧凑、清晰、工具感。**

视觉上避免强烈的品牌色、大面积阴影和过度圆角，让用户注意力集中在「当前任务」而不是弹窗本身。

核心原则：

- 弹窗是任务容器，不是展示卡片
- 减少无意义装饰
- 操作层级必须一眼可辨
- 内容尽量短，避免在弹窗内形成复杂页面
- 优先使用中性色，状态色只表达状态
- 保持较高的信息密度，但不能拥挤

---

# 2. 弹窗基础结构

推荐统一为 5 层：

```text
Overlay
└── Dialog
    ├── Header
    │   ├── Title
    │   ├── Description（可选）
    │   └── Close
    │
    ├── Divider（可选）
    │
    ├── Content
    │
    └── Footer / Actions
```

标准排列：

```text
┌──────────────────────────────────────┐
│ 创建客户                         ×   │
│ 添加客户的基础信息                   │
│                                      │
│ 客户名称                             │
│ [                                ]   │
│                                      │
│ 邮箱                                 │
│ [                                ]   │
│                                      │
│                         取消   创建   │
└──────────────────────────────────────┘
```

---

# 3. Dialog 尺寸

## Standard / 默认弹窗

适用于：

- 新建
- 编辑
- 简单表单
- 设置
- 选择器

规格：

```text
Width: 480px
Min Width: 400px
Max Width: calc(100vw - 48px)

Max Height:
calc(100vh - 80px)
```

默认优先使用：

**480px**

不要根据内容随意改变弹窗宽度。

---

## Small

适用于：

- 删除确认
- 普通确认
- 简单提示

```text
Width: 400px
```

---

## Large

适用于：

- 多字段配置
- 表格
- 复杂选择
- 导入配置

```text
Width: 640px
```

极限建议：

```text
720px
```

超过 720px 时，应优先考虑：

**Drawer / 独立页面，而不是继续扩大 Dialog。**

---

# 4. Dialog 容器

推荐规格：

```text
Background: #FFFFFF

Border:
1px solid #E5E7EB

Border Radius:
8px

Shadow:
0 12px 32px rgba(0,0,0,0.14)
```

设计原则：

圆角保持克制。

不建议使用：

```text
16px
20px
24px
```

这类明显偏消费产品的圆角。

Frappe Books 风格建议：

**6–10px**

统一使用：

**8px**

---

# 5. Overlay 遮罩

```text
Background:
rgba(17, 24, 39, 0.28)
```

目的只是：

**降低背景权重，而不是制造玻璃拟态效果。**

## 严禁 backdrop-filter

**遮罩上禁止使用 `backdrop-filter`，包括 `blur(1px)` 这种极弱值。**

Dialog 是 Overlay 的**子元素**（见 §2 的 5 层结构，PrimeVue 中即 `.p-dialog` 嵌在 `.p-dialog-mask` 内）。`backdrop-filter` 会把遮罩提升为合成层，子树里的文字随之从次像素抗锯齿退化为灰度抗锯齿 —— **一条规则让全项目所有弹窗的文字集体发虚**。

同理禁止在遮罩或 Dialog 上使用 `filter`、`transform`、`will-change`。

纯 `rgba()` 半透明背景不提升合成层，已经足够降低背景权重。详见 UI/UX 设计规范 §3.4。

---

# 6. Header

标准尺寸：

```text
Padding:
20px 20px 12px

Min Height:
52px
```

结构：

```text
Title                         Close
Description
```

Title：

```text
Font Size: 16px
Font Weight: 600
Line Height: 24px
Color: #111827
```

Description：

```text
Font Size: 13px
Font Weight: 400
Line Height: 20px
Color: #6B7280

Margin Top: 4px
```

标题避免：

```text
18–24px 大标题
```

弹窗不是页面，不需要制造页面级标题视觉。

---

# 7. Close Button

点击区域：

```text
28 × 28px
形状：方形带圆角（Border Radius: 6px），严禁使用圆形 (50%)
```

Icon：

```text
16 × 16px
```

默认：

```text
Color: #6B7280
Background: transparent
Border Radius: 6px
```

Hover：

```text
Background: #F3F4F6
Color: #111827
Border Radius: 6px (保持方形带微圆角，严禁出现灰色圆形/50%圆角)
```

不要：

- 严禁使用圆形 (50%) 悬浮背景或圆形描边按钮，必须是方形带微圆角 (6px)
- 不要使用高对比黑底关闭按钮
- 不要放置过大的 × 图标

---

# 8. Content 内容区

标准 Padding：

```text
20px
```

如果 Header 已经存在：

```text
Top Padding:
8–12px
```

推荐：

```text
padding:
8px 20px 20px
```

表单字段间距：

```text
16px
```

字段内部：

```text
Label → Input:
6px
```

区块之间：

```text
24px
```

推荐建立统一间距体系：

```text
4
8
12
16
20
24
32
```

避免出现：

```text
13px
17px
22px
```

这样的随机间距。

---

# 9. 表单 Label

```text
Font Size: 12px
Font Weight: 600
Line Height: 18px
Color: #374151
```

Required：

```text
客户名称 *
```

星号颜色：

```text
#DC2626
```

不要让 Label 权重过高。

Dialog 中：

**输入内容应该比 Label 更突出。**

---

# 10. Input

标准高度：

```text
34px
```

复杂输入可以：

```text
36px
```

基础样式：

```text
Background: #FFFFFF

Border:
1px solid #D1D5DB

Border Radius:
6px

Padding:
0 10px

Font Size:
13px
```

Placeholder：

```text
Color: #9CA3AF
```

Hover：

```text
Border Color:
#9CA3AF
```

Focus：

```text
Border Color:
#6B7280

Box Shadow:
0 0 0 2px rgba(107,114,128,0.15)
```

风格重点：

**Focus 不建议使用非常亮的蓝色光圈。**

保持工具型软件的中性色体验。

---

# 11. Textarea

```text
Min Height: 80px

Padding:
8px 10px

Resize:
vertical
```

超过约 6–8 行内容时，应考虑是否真的适合放在 Dialog。

---

# 12. Footer / Actions

推荐：

```text
Padding:
12px 20px 20px
```

按钮：

```text
Right Align
```

布局：

```text
                    Cancel   Primary
```

按钮间距：

```text
8px
```

原则：

**主操作永远放右侧。**

推荐：

```text
Secondary → Primary
```

例如：

```text
取消    创建
```

不要：

```text
创建    取消
```

---

# 13. Button

统一高度：

```text
32px
```

推荐：

```text
Padding:
0 12px

Border Radius:
6px

Font Size:
13px

Font Weight:
600
```

---

## Primary Button

Frappe Books 类型产品建议避免使用高饱和度色彩作为主按键，推荐采用沉稳、低干扰的深海极夜蓝：

推荐：

```text
Background:
#0F172A (Slate 900)

Color:
#FFFFFF
```

Hover：

```text
Background:
#020617 (Slate 950)
```

Active：

```text
Background:
#000000
```

Disabled：

```text
Opacity:
0.5
```

---

## Secondary Button

```text
Background:
#F3F4F6

Color:
#374151
```

Hover：

```text
Background:
#E5E7EB
```

---

## Ghost Button

```text
Background:
transparent

Color:
#4B5563
```

Hover：

```text
Background:
#F3F4F6
```

适用于：

- 取消
- 返回
- 次级操作

---

# 14. Danger Button

只有真正不可逆的操作使用红色。

例如：

- 删除记录
- 清空数据
- 移除账户
- 永久删除

规格：

```text
Background:
#DC2626

Color:
#FFFFFF
```

Hover：

```text
#B91C1C
```

不要因为：

「按钮比较重要」

就使用红色。

红色只代表：

**危险 / 破坏性行为。**

---

# 15. Confirm Dialog

尺寸：

```text
400px
```

结构：

```text
删除发票？

删除后该发票将无法恢复。

                      取消   删除
```

标题：

```text
16px / 600
```

说明：

```text
13px / 400
#6B7280
```

推荐只出现：

**一个问题 + 一段说明 + 两个操作。**

不要在确认 Dialog 中加入复杂表单。

---

# 16. Danger Dialog

对于高风险操作，可以加入状态 Icon。

结构：

```text
[!] 删除客户？

删除后，与该客户关联的数据可能受到影响。

                      取消   删除
```

Icon Container：

```text
32 × 32px

Background:
#FEF2F2

Color:
#DC2626

Radius:
6px
```

Icon：

```text
16px
```

不要使用巨大警告 Icon。

---

# 17. Form Dialog

推荐结构：

```text
创建客户

客户名称
[                         ]

邮箱
[                         ]

电话
[                         ]

                    取消   创建
```

表单字段：

```text
1–5 个
```

最佳。

如果超过：

```text
8 个字段
```

建议改成：

- Drawer
- Step Dialog
- 独立页面

---

# 18. Selection Dialog

适用于：

- 选择账户
- 选择客户
- 选择分类
- 选择模板

结构：

```text
选择账户

[ 搜索账户...                  ]

Assets
──────────────────────────────
Cash
Bank Account
Accounts Receivable

                     取消
```

列表项高度：

```text
36–40px
```

Hover：

```text
#F9FAFB
```

Selected：

```text
#F3F4F6
```

避免大面积品牌色 Selection。

---

# 19. Divider

原则：

**能靠留白区分，就不要使用 Divider。**

需要时：

```text
1px
#E5E7EB
```

常见使用位置：

```text
Header
────────────
Scrollable Content
────────────
Footer
```

简单 Dialog 不需要 Divider。

---

# 20. Scroll

Dialog 本身不要滚动。

正确：

```text
Dialog
├ Header
├ Content ← Scroll
└ Footer
```

Content：

```text
overflow-y: auto
```

Header / Footer 固定。

这样主操作不会因为内容过长消失。

---

# 21. Loading

点击 Primary 后：

```text
创建
↓
Spinner + 创建中
```

此时：

```text
Primary → Loading
Secondary → Disabled
Close → Disabled（关键提交过程）
```

不要：

点击按钮后直接隐藏 Dialog，再等待接口返回。

正确流程：

```text
Submit
↓
Loading
↓
Success
↓
Close
```

失败：

```text
Loading
↓
Error
↓
保持 Dialog 打开
```

---

# 22. Error

字段错误优先使用：

**Inline Error**

```text
邮箱

[ abc@              ]
请输入有效的邮箱地址
```

Error Text：

```text
Font Size: 12px
Color: #DC2626
Margin Top: 4px
```

Input：

```text
Border:
#EF4444
```

不要：

每一个字段错误都使用 Toast。

Toast 更适合系统级错误。

---

# 23. Animation

保持短促。

打开：

```text
Duration:
120–160ms

Opacity:
0 → 1

Translate Y:
4px → 0
```

关闭：

```text
100–140ms
```

推荐 easing：

```text
ease-out
```

不要：

- scale 0.8 → 1
- 弹簧动画
- bounce
- 大幅位移

Frappe Books 类型的生产力工具应让弹窗感觉：

**立即出现，而不是表演出现。**

---

# 24. 关闭规则

普通 Dialog：

允许：

```text
Close Button
ESC
点击 Overlay
Cancel
```

存在未保存输入：

点击关闭时可直接关闭，但如果数据录入成本较高，可以增加二次确认。

Danger Dialog：

建议：

```text
ESC → 可以关闭
Overlay → 不关闭
Cancel → 关闭
Close → 关闭
```

执行提交中：

```text
ESC → 禁止
Overlay → 禁止
Close → 禁止
```

避免用户误操作中断提交。

---

# 25. Keyboard

基础要求：

```text
ESC
→ Close

Tab
→ 在 Dialog 内切换焦点

Shift + Tab
→ 反向切换

Enter
→ 提交简单表单
```

但：

Textarea 内 Enter：

```text
换行
```

而不是提交。

弹窗打开时：

**焦点进入 Dialog。**

弹窗关闭时：

**焦点返回触发弹窗的控件。**

---

# 26. 默认焦点

新建表单：

```text
Focus:
第一个主要 Input
```

Confirm：

建议焦点：

```text
Cancel
```

特别是删除等危险操作。

不要默认 focus：

```text
Delete
```

避免用户误按 Enter 删除内容。

---

# 27. Responsive

Desktop：

```text
400 / 480 / 640px
```

屏幕宽度低于：

```text
640px
```

时：

```text
width:
calc(100vw - 32px)

max-height:
calc(100vh - 32px)
```

仍然保持 Dialog 形态。

只有移动端存在复杂操作时，再考虑改造成 Bottom Sheet。

---

# 28. 文案规范

标题使用：

**动词 + 对象**

推荐：

```text
创建客户
编辑发票
删除账户
选择模板
导入数据
```

不推荐：

```text
提示
注意
操作
确认
信息
```

用户应该看到标题就知道：

**自己正在做什么。**

---

确认 Dialog 推荐：

```text
删除这张发票？
```

优于：

```text
是否确认执行删除操作？
```

说明文本：

```text
删除后无法恢复。
```

保持简洁。

---

# 29. 按钮文案

Primary Button 应准确表达结果：

推荐：

```text
创建
保存
删除
导入
发送
确认
```

不推荐大量使用：

```text
确定
OK
完成
提交
```

例如：

```text
创建客户

取消    创建
```

比：

```text
取消    确定
```

更清楚。

---

# 30. 色彩 Token

建议直接建立以下 Token：

```text
dialog-bg
#FFFFFF

dialog-border
#E5E7EB

dialog-overlay
rgba(17,24,39,0.28)

text-primary
#111827

text-secondary
#6B7280

text-placeholder
#9CA3AF

control-border
#D1D5DB

surface-hover
#F3F4F6

surface-subtle
#F9FAFB

primary-bg
#171717

danger
#DC2626

danger-hover
#B91C1C

danger-surface
#FEF2F2
```

---

# 31. Radius Token

```text
radius-sm:
4px

radius-control:
6px

radius-dialog:
8px

radius-lg:
10px
```

原则：

**不要让所有东西都变成大圆角。**

---

# 32. Spacing Token

建议：

```text
space-1: 4px
space-2: 8px
space-3: 12px
space-4: 16px
space-5: 20px
space-6: 24px
space-8: 32px
```

Dialog 内优先出现：

```text
8
12
16
20
24
```

---

# 32.5 Typography Token

弹窗不定义独立字体栈，直接使用全局变量（定义在 `src/styles/app-typography.css`）：

```text
font-family:  var(--font-sans)    /* 'MiSans', 'Segoe UI', 'Microsoft YaHei UI', 'Microsoft YaHei', sans-serif */
数值字段:      var(--font-mono)    /* 'JetBrains Mono', 'MiSans', Consolas, ui-monospace, monospace */
```

金额、单价、数量、单号等数值字段需同时开启 `font-variant-numeric: tabular-nums`。

## 字重仅 3 档

弹窗内只使用以下字重。**严禁 500 / 550 / 650 / 750 / 850 等中间值** —— 项目只自带 400 / 600 / 700 / 800-900 四个真实字面，CSS 字重向上取整到最近可用字面，写 `500` 实际渲染成 `600`，代码里的数字与实际渲染脱节。

| font-weight | 用途 |
|---:|---|
| 400 | Description、Input 内容、Textarea、正文 |
| 600 | Title、表单 Label、Button 文字 |
| 700 | 极少数需要更强层级的场景（一般弹窗不需要） |

完整字体规范见 UI/UX 设计规范 §3.1 – §3.4。

---

# 33. Z-index

建议：

```text
Dropdown:
1000

Popover:
1100

Overlay:
1200

Dialog:
1210

Dialog Dropdown:
1300

Toast:
1400
```

保证：

Dialog 内 Dropdown / Select 不会被 Dialog 截断。

---

# 34. 推荐组件变量

```text
Dialog / Small
400px

Dialog / Medium
480px

Dialog / Large
640px


Dialog Radius
8px

Dialog Padding
20px

Field Gap
16px

Section Gap
24px

Button Gap
8px

Control Height
34px

Button Height
32px
```

这组数值建议作为整个设计系统的默认值，不允许业务页面自行调整。

---

# 35. Figma Component 建议

建立：

```text
Dialog
├ Type
│ ├ Standard
│ ├ Confirm
│ ├ Danger
│ ├ Form
│ └ Selection
│
├ Size
│ ├ S
│ ├ M
│ └ L
│
├ Header
│ ├ Title Only
│ └ Title + Description
│
├ Footer
│ ├ None
│ ├ Single Action
│ └ Double Action
│
└ State
  ├ Default
  ├ Loading
  └ Error
```

不要为每个业务创建独立 Dialog Component。

业务层应该：

**组合组件，而不是复制组件。**

---

# 36. Do

推荐：

- 使用中性色
- 8px 左右圆角
- 480px 标准宽度
- 20px 内边距
- 紧凑控件
- 主操作右对齐
- 明确按钮文案
- Inline Validation
- 简短动画
- 保证键盘操作
- 一个 Dialog 聚焦一个任务

---

# 37. Don't

避免：

- 24px 大圆角
- 夸张阴影
- 大面积品牌色
- 过大的标题
- 复杂插画
- 巨大的状态 Icon
- 三个以上同等级按钮
- Dialog 里再打开 Dialog
- 超过 8–10 个字段
- 弹窗内部出现复杂导航
- Footer 随内容一起滚走
- 用 Toast 替代字段错误
- 为普通操作增加无意义确认

---

# 38. 最终视觉关键词

如果需要判断一个设计「像不像 Frappe Books」，可以用这几个词检查：

**Compact  
Neutral  
Functional  
Quiet  
Desktop-first  
Low-decoration  
High-clarity**

中文版：

**紧凑、中性、功能优先、低装饰、桌面工具感、清晰。**

弹窗最终应该让用户感觉：

> 它不是为了“吸引注意力”而出现，而是为了让当前任务更快完成。