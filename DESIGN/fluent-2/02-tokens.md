# 02 - Fluent 2 设计变量体系 (Design Tokens)

Fluent 2 的 Token 命名遵循三段式规范：`--fui-{category}-{semantic}-{variant}`。

---

## 1. 颜色体系 (Colors)

### 品牌色阶 (Brand Ramp)
```css
--fui-brand: #0F6CBD;             /* 主色 */
--fui-brand-hover: #115EA3;       /* 悬停 */
--fui-brand-pressed: #0C3B5E;     /* 按压激活 */
--fui-brand-subtle: #EBF3FC;      /* 次级淡蓝背景 */
--fui-brand-subtle-hover: #CFE4FA;/* 淡蓝悬停 */
--fui-brand-border: #B4D6FA;      /* 淡蓝边框 */
--fui-brand-foreground: #0F6CBD;  /* 前景图标/链接 */
--fui-on-brand: #FFFFFF;          /* 主色底上的文字色 */
```

### 中性背景色阶 (Neutral Backgrounds)
```css
/* 浅色模式 */
--fui-neutral-bg-1: #FFFFFF;      /* 主卡片/容器/弹窗背景 */
--fui-neutral-bg-2: #FAFAFA;      /* 次级背景 */
--fui-neutral-bg-3: #F5F5F5;      /* 页面基底色/弹窗内容区 */
--fui-neutral-bg-4: #F0F0F0;      /* 表格表头底色 */
--fui-neutral-bg-5: #EBEBEB;      /* 分割块底色 */

/* 暗黑模式 */
--fui-neutral-bg-1: #242424;
--fui-neutral-bg-2: #1F1F1F;
--fui-neutral-bg-3: #141414;
--fui-neutral-bg-4: #0C0C0C;
--fui-neutral-bg-5: #2E2E2E;
```

### 文本对比阶梯 (Text Hierarchy)
```css
/* 浅色模式 */
--fui-text-1: #242424;           /* 高对比标题与输入正文 (9:1+) */
--fui-text-2: #424242;           /* 表单 Label 与副标题 (7:1+) */
--fui-text-3: #616161;           /* Placeholder / 辅助说明 (4.5:1+) */
--fui-text-disabled: #A6A6A6;    /* 禁用状态文本 */

/* 暗黑模式 */
--fui-text-1: #FFFFFF;
--fui-text-2: #D6D6D6;
--fui-text-3: #ADADAD;
--fui-text-disabled: #5C5C5C;
```

---

## 2. 字阶比例 (Type Ramp)

| 阶名 | 字号 | 行高 | 字重 | 用途 |
| :--- | :--- | :--- | :--- | :--- |
| **Caption 2** | 10px | 14px | 400 | 微注、角标 |
| **Caption 1** | 12px | 16px | 400/600 | Label、表头、状态胶囊 |
| **Body 2** | 13px | 18px | 400/600 | 桌面密集型输入内容、表格单元格 |
| **Body 1** | 14px | 20px | 400/600 | 标准正文 |
| **Subtitle 2** | 16px | 22px | 600 | 弹窗标题、模块子标题 |
| **Subtitle 1** | 20px | 26px | 600 | 工作台主标题 |
| **Title 3** | 24px | 32px | 600 | 概览指标大数 |

---

## 3. 圆角与阴影 (Radii & Elevation)

```css
/* 圆角阶梯 */
--fui-radius-none: 0px;
--fui-radius-sm: 2px;             /* 极小控件 */
--fui-radius-md: 4px;             /* 按钮、输入框、下拉框、胶囊 */
--fui-radius-lg: 8px;             /* 卡片、弹窗对话框 */
--fui-radius-xl: 12px;            /* 大号区块容器 */
--fui-radius-full: 9999px;        /* 圆形、徽标 */

/* 阴影阶梯 */
--fui-shadow-card: 0 0 2px rgba(0,0,0,0.12), 0 1px 2px rgba(0,0,0,0.14);
--fui-shadow-flyout: 0 0 2px rgba(0,0,0,0.12), 0 4px 8px rgba(0,0,0,0.14);
--fui-shadow-dialog: 0 0 8px rgba(0,0,0,0.12), 0 16px 32px rgba(0,0,0,0.16);
```
