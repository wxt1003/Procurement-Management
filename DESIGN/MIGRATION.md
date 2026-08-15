# 设计系统迁移指南

> **迁移目标**：从当前蓝色系设计（tokens.css）迁移到 Modern Warm ERP 橙色暖色系（DESIGN/variables.css）  
> **影响范围**：60+ Vue 组件，全局样式系统  
> **迁移策略**：渐进式、向后兼容、分阶段验证

---

## 📊 设计系统对比

### 当前系统 (src/styles/tokens.css)
```css
--pm-color-primary: #2f68b2;      /* 蓝色主色 */
--pm-color-heading: #0f172a;      /* 深蓝黑标题 */
--pm-color-body: #334155;         /* 冷灰正文 */
--pm-color-muted: #64748b;        /* 中灰次要文字 */
--pm-color-border: #cbd5e1;       /* 浅灰边框 */
--pm-color-page: #f5f7fb;         /* 冷白背景 */
```

**特点**：冷色调、专业感、传统 ERP 风格

---

### 新系统 (DESIGN/variables.css)
```css
--color-primary: #ff4f00;         /* 橙色主色（Zapier 风格）*/
--color-ink: #201515;             /* 深咖啡黑标题 */
--color-body: #605d52;            /* 暖灰正文 */
--color-body-mid: #939084;        /* 中灰次要文字 */
--color-mute: #d8d3c5;            /* 暖灰边框 */
--color-canvas: #f8f6f0;          /* 暖白背景 */
```

**特点**：暖色调、现代感、Supabase/Notion 风格

---

## 🗺️ 变量映射表

### 核心颜色映射

| 旧变量 (tokens.css) | 新变量 (variables.css) | 用途 | 色值变化 |
|-------------------|---------------------|------|---------|
| `--pm-color-primary` | `--color-primary` | 主要操作按钮、链接 | 🔵 #2f68b2 → 🟠 #ff4f00 |
| `--pm-color-heading` | `--color-ink` | 标题、重要数字 | 冷黑 #0f172a → 暖黑 #201515 |
| `--pm-color-body` | `--color-body` | 正文、表格内容 | 冷灰 #334155 → 暖灰 #605d52 |
| `--pm-color-muted` | `--color-body-mid` | 次要文字、说明 | 冷灰 #64748b → 暖灰 #939084 |
| `--pm-color-border` | `--color-mute` | 边框、分割线 | 冷灰 #cbd5e1 → 暖灰 #d8d3c5 |
| `--pm-color-page` | `--color-canvas` | 页面背景 | 冷白 #f5f7fb → 暖白 #f8f6f0 |

### 表面颜色映射

| 旧变量 | 新变量 | 用途 |
|-------|-------|------|
| `--pm-color-surface` | `--color-canvas-card` | 卡片、表格背景 (#ffffff) |
| `--pm-color-surface-hover` | `--color-canvas-soft` | 悬停背景 (#f4efe9) |
| _(缺失)_ | `--color-canvas-inset` | 输入框内嵌背景 (#ede7df) |

### 状态颜色映射

| 旧变量 | 新变量系统 | 说明 |
|-------|----------|------|
| `--pm-color-success` | `--status-success-*` | ✅ 成功状态（bg/border/text/solid 四层级）|
| `--pm-color-warning` | `--status-warning-*` | ⚠️ 警告状态 |
| `--pm-color-danger` | `--status-danger-*` | ❌ 危险状态 |
| `--pm-color-info` | `--status-info-*` | ℹ️ 信息状态 |

**升级点**：新系统为每个状态提供 4 个层级（背景/边框/文字/实色），旧系统只有单一颜色。

### 字体映射

| 旧变量 | 新变量 | 说明 |
|-------|-------|------|
| `--pm-font-sans` | `--font-sans` / `--font-primary` | PingFang SC 系列 |
| `--pm-font-mono` | `--font-mono` / `--font-family-2` | JetBrains Mono |

**注意**：新系统包含完整的 @font-face 声明，确保字体本地加载。

### 排版映射

| 旧系统 | 新系统 | 用途 |
|-------|-------|------|
| `font-size: 24px` | `--text-display-lg` (26px) | 页面大标题 |
| `font-size: 20px` | `--text-heading-lg` (20px) | 卡片标题 |
| `font-size: 16px` | `--text-heading-md` (16px) | 小标题 |
| `font-size: 14px` | `--text-body-lg` (14px) / `--text-heading-sm` (14px) | 正文/次标题 |
| `font-size: 13px` | `--text-body-md` (13px) | 默认正文 |
| `font-size: 12px` | `--text-body-sm` (12px) | 小字 |
| `font-size: 11px` | `--text-caption` (11px) | 说明文字 |

**升级点**：新系统包含 line-height 和 letter-spacing 配套定义。

### 间距映射

| 旧系统 | 新变量 | 尺寸 |
|-------|-------|------|
| `4px` | `--spacing-xs` | 4px |
| `8px` | `--spacing-sm` | 8px |
| `12px` | `--spacing-md` | 12px |
| `16px` | `--spacing-lg` | 16px |
| `24px` | `--spacing-xl` | 24px |
| `32px` | `--spacing-xxl` | 32px |

**新增**：`--spacing-xxs` (2px)、`--spacing-huge` (48px)

### 圆角映射

| 旧系统 | 新变量 | 尺寸 |
|-------|-------|------|
| `4px` | `--radius-sm` | 4px |
| `6px` | `--radius-md` | 6px |
| `8px` | `--radius-lg` | 8px |
| `12px` | `--radius-xl` | 12px |

**新增**：`--radius-xs` (3px)、`--radius-pill` (9999px)

---

## 🎯 分阶段迁移策略

### 第一阶段：基础设施准备（1-2天）

#### 1.1 引入新设计系统
```css
/* src/styles/style.css */

/* 新设计系统（优先级更高）*/
@import '../DESIGN/variables.css';

/* 旧系统别名（向后兼容）*/
@import './tokens.css';
@import './legacy-compat.css';  /* 创建兼容层 */
```

#### 1.2 创建兼容层 `src/styles/legacy-compat.css`
```css
/* 旧变量映射到新变量（向后兼容）*/
:root {
  /* 主色映射 */
  --pm-color-primary: var(--color-primary);
  --pm-color-primary-hover: var(--color-primary-hover);
  
  /* 文字颜色映射 */
  --pm-color-heading: var(--color-ink);
  --pm-color-body: var(--color-body);
  --pm-color-muted: var(--color-body-mid);
  
  /* 表面颜色映射 */
  --pm-color-page: var(--color-canvas);
  --pm-color-surface: var(--color-canvas-card);
  --pm-color-border: var(--color-mute);
  
  /* 状态颜色映射（取实色版本）*/
  --pm-color-success: var(--status-success-solid);
  --pm-color-warning: var(--status-warning-solid);
  --pm-color-danger: var(--status-danger-solid);
  --pm-color-info: var(--status-info-solid);
}
```

**目的**：现有组件无需修改即可使用新颜色值。

#### 1.3 测试核心页面
- [ ] 登录页面（LoginView.vue）
- [ ] 主界面框架（MainLayout.vue）
- [ ] 采购页面（PurchaseView.vue）
- [ ] 台账页面（LedgerView.vue）

**验证点**：
- ✅ 页面颜色已变为暖色系
- ✅ 无布局破坏
- ✅ 交互功能正常

---

### 第二阶段：核心组件迁移（1周）

#### 优先级排序
1. **全局组件**（影响所有页面）
   - NavigationBar.vue
   - SidebarMenu.vue
   - HeaderBar.vue
   - FooterBar.vue

2. **基础组件**（复用率最高）
   - BaseButton.vue
   - BaseInput.vue
   - BaseSelect.vue
   - BaseModal.vue
   - BaseTable.vue

3. **业务组件**（核心功能）
   - PurchaseWorkspace.vue
   - LedgerWorkspace.vue
   - GoodsManagement.vue
   - CustomerManagement.vue

#### 迁移步骤（以 BaseButton.vue 为例）

**迁移前：**
```vue
<style scoped>
.btn-primary {
  background-color: var(--pm-color-primary);
  color: white;
  border-radius: 4px;
  padding: 8px 16px;
}

.btn-primary:hover {
  background-color: #2557a0;  /* 硬编码 */
}
</style>
```

**迁移后：**
```vue
<style scoped>
.btn-primary {
  background-color: var(--color-primary);
  color: var(--color-on-primary);
  border-radius: var(--radius-md);
  padding: var(--spacing-sm) var(--spacing-lg);
  
  font-size: var(--text-body-md);
  font-weight: 600;
  line-height: var(--leading-body-md);
  letter-spacing: var(--tracking-body-md);
  
  transition: background-color 200ms ease-in-out;
}

.btn-primary:hover {
  background-color: var(--color-primary-hover);
}

.btn-primary:active {
  background-color: var(--color-primary-active);
}
</style>
```

**改进点**：
1. ✅ 使用新变量系统
2. ✅ 消除硬编码值
3. ✅ 完整的排版定义
4. ✅ 完整的交互状态（hover/active）
5. ✅ 使用标准过渡动画

#### 组件迁移检查清单

每个组件迁移需确认：

- [ ] **颜色变量**：所有颜色使用 `--color-*` 或 `--status-*` 变量
- [ ] **字体变量**：font-family 使用 `--font-sans` 或 `--font-mono`
- [ ] **排版变量**：font-size 使用 `--text-*` 变量
- [ ] **间距变量**：padding/margin 使用 `--spacing-*` 变量
- [ ] **圆角变量**：border-radius 使用 `--radius-*` 变量
- [ ] **阴影变量**：box-shadow 使用 `--shadow-*` 变量
- [ ] **无硬编码**：无任何硬编码的颜色/尺寸值
- [ ] **完整状态**：hover/active/focus/disabled 状态完整
- [ ] **语义化类名**：使用 `.text-ink`、`.bg-card` 等工具类
- [ ] **视觉验证**：与 purchase-demo.html 对比验证

---

### 第三阶段：页面级迁移（1-2周）

#### 页面迁移顺序

**第一批（核心业务）**：
1. PurchaseView.vue - 采购管理
2. LedgerView.vue - 台账管理
3. DashboardView.vue - 首页仪表盘

**第二批（数据管理）**：
4. GoodsView.vue - 商品管理
5. CustomerView.vue - 客户管理
6. SupplierView.vue - 供应商管理
7. WarehouseView.vue - 仓库管理

**第三批（辅助功能）**：
8. ReportView.vue - 报表查询
9. SettingsView.vue - 系统设置
10. UserManagementView.vue - 用户管理

#### 页面迁移步骤

1. **审查现有样式**
   ```bash
   # 查找硬编码颜色
   grep -r "#[0-9a-f]\{6\}" src/views/PurchaseView.vue
   
   # 查找旧变量使用
   grep -r "--pm-color" src/views/PurchaseView.vue
   ```

2. **替换变量**
   - 使用 Find & Replace 批量替换
   - 逐个验证替换结果

3. **视觉验证**
   - 与 DESIGN/purchase-demo.html 对比
   - 检查所有交互状态
   - 测试响应式布局

4. **功能测试**
   - 完整的功能流程测试
   - 表单验证测试
   - 数据加载测试

---

### 第四阶段：清理与优化（3-5天）

#### 4.1 移除旧系统
```css
/* src/styles/style.css */

/* 只保留新系统 */
@import '../DESIGN/variables.css';

/* 移除 */
/* @import './tokens.css'; */  ← 注释掉
/* @import './legacy-compat.css'; */  ← 删除兼容层
```

#### 4.2 全局样式优化

创建 `src/styles/utilities.css`（从 DESIGN/variables.css 复用）：
```css
/* 文字颜色工具类 */
.text-ink { color: var(--color-ink); }
.text-body { color: var(--color-body); }
.text-mute { color: var(--color-body-mid); }
.text-primary { color: var(--color-primary); }
.text-danger { color: var(--status-danger-text); }
.text-success { color: var(--status-success-text); }
.text-warning { color: var(--status-warning-text); }

/* 背景颜色工具类 */
.bg-canvas { background-color: var(--color-canvas); }
.bg-card { background-color: var(--color-canvas-card); }
.bg-soft { background-color: var(--color-canvas-soft); }

/* 边框工具类 */
.border-mute { border-color: var(--color-mute); }
.border-subtle { border-color: var(--color-border-subtle); }

/* 阴影工具类 */
.shadow-card { box-shadow: var(--shadow-card); }
.shadow-popover { box-shadow: var(--shadow-popover); }

/* 排版工具类 */
.tnum {
  font-feature-settings: 'tnum' 1, 'kern' 1;
  font-variant-numeric: tabular-nums;
}

.mono {
  font-family: var(--font-mono);
}
```

#### 4.3 代码审查检查点

```bash
# 检查是否还有硬编码颜色
find src -name "*.vue" -o -name "*.css" | xargs grep -E "#[0-9a-fA-F]{3,6}" | grep -v "DESIGN/"

# 检查是否还有旧变量
find src -name "*.vue" -o -name "*.css" | xargs grep -E "--pm-color"

# 检查是否有内联样式（不推荐）
find src -name "*.vue" | xargs grep -E 'style=".*color:'
```

---

## 🚨 常见问题与解决方案

### 问题 1：PrimeVue 组件颜色不匹配

**现象**：PrimeVue 的 Button、DataTable 等组件仍使用默认蓝色。

**原因**：PrimeVue 使用自己的 CSS 变量系统（`--p-primary-*`）。

**解决方案**：覆盖 PrimeVue 变量
```css
/* src/styles/primevue-override.css */
:root {
  /* 主色覆盖 */
  --p-primary-50: var(--color-primary-soft);
  --p-primary-100: var(--color-primary-subtle);
  --p-primary-500: var(--color-primary);
  --p-primary-600: var(--color-primary-hover);
  --p-primary-700: var(--color-primary-active);
  
  /* 表面颜色覆盖 */
  --p-surface-0: var(--color-canvas-card);
  --p-surface-50: var(--color-canvas-soft);
  --p-surface-100: var(--color-canvas-inset);
  
  /* 文字颜色覆盖 */
  --p-text-color: var(--color-body);
  --p-text-muted-color: var(--color-body-mid);
  
  /* 边框颜色覆盖 */
  --p-content-border-color: var(--color-mute);
}
```

---

### 问题 2：深色文字在浅色背景上对比度不足

**现象**：暖灰色（#605d52）在暖白背景（#f8f6f0）上可读性较差。

**解决方案**：
- 使用 `--color-ink` (#201515) 代替 `--color-body` 用于重要文字
- 使用 `--color-ink-soft` (#302b27) 用于次要但仍需强调的文字
- `--color-body` 仅用于辅助说明文字

```css
/* 正确使用 */
.card-title {
  color: var(--color-ink);  /* 深咖啡黑，对比度高 */
}

.table-content {
  color: var(--color-ink-soft);  /* 次要深色，仍可读 */
}

.table-caption {
  color: var(--color-body);  /* 暖灰，用于说明文字 */
}
```

---

### 问题 3：状态徽章颜色层级选择困惑

**现象**：不知道何时用 `*-bg`、`*-border`、`*-text`、`*-solid`。

**解决方案**：遵循语义层级
```css
/* Pill 样式徽章（最常用）*/
.status-badge {
  background-color: var(--status-success-bg);      /* 浅色背景 */
  border: 1px solid var(--status-success-border);  /* 中等边框 */
  color: var(--status-success-text);               /* 深色文字 */
}

/* 实心按钮 */
.btn-success {
  background-color: var(--status-success-solid);   /* 实色背景 */
  color: white;  /* 白色文字 */
}

/* 文字链接 */
.link-success {
  color: var(--status-success-text);  /* 直接使用文字色 */
}
```

---

### 问题 4：间距不一致，无法对齐

**现象**：组件之间间距参差不齐。

**解决方案**：统一使用间距 token

```css
/* ❌ 错误：混用硬编码 */
.card {
  padding: 16px;
  margin-bottom: 20px;  /* 不符合系统 */
}

/* ✅ 正确：使用 token */
.card {
  padding: var(--spacing-lg);       /* 16px */
  margin-bottom: var(--spacing-xl);  /* 24px */
}
```

**间距选择指南**：
- `--spacing-xs` (4px)：图标与文字间距
- `--spacing-sm` (8px)：表单字段内边距、按钮内边距
- `--spacing-md` (12px)：卡片内边距、列表项间距
- `--spacing-lg` (16px)：卡片内边距、section 间距
- `--spacing-xl` (24px)：卡片外边距、section 分隔
- `--spacing-xxl` (32px)：页面 section 大间距

---

### 问题 5：字体加载失败，回退到系统字体

**现象**：PingFang SC 未加载，显示为 Arial 或其他系统字体。

**原因**：字体文件路径错误或文件缺失。

**解决方案**：
1. 确认字体文件存在于 `fonts/` 目录
   ```bash
   ls fonts/PingFangSC-*.woff2
   ```

2. 检查 @font-face 路径
   ```css
   /* DESIGN/variables.css 中的路径是相对于 CSS 文件的 */
   @font-face {
     font-family: 'PingFang SC';
     src: url('../fonts/PingFangSC-Regular.woff2') format('woff2');
     /* 如果 CSS 在 src/styles/ 中，需要调整为 ../../fonts/ */
   }
   ```

3. 在浏览器开发工具 Network 面板验证字体加载

---

## ✅ 迁移验证清单

### 全局验证
- [ ] 所有页面使用暖色系（橙色主色 #ff4f00）
- [ ] 所有页面背景为暖白色（#f8f6f0）
- [ ] 所有标题使用深咖啡色（#201515）
- [ ] PingFang SC 字体正确加载
- [ ] 无硬编码颜色值（除 white/black/transparent）
- [ ] 无旧变量引用（--pm-color-*）

### 组件验证
- [ ] 按钮：主要/次要/危险 三种变体
- [ ] 输入框：正常/聚焦/错误/禁用 四种状态
- [ ] 表格：斑马纹、悬停效果、边框颜色
- [ ] 模态框：背景遮罩、卡片阴影、圆角
- [ ] 徽章：成功/警告/危险/信息 四种状态

### 交互验证
- [ ] 所有按钮 hover 状态正确
- [ ] 所有链接 hover 状态正确
- [ ] 表单聚焦状态有视觉反馈
- [ ] 表单错误状态清晰可见
- [ ] 加载状态使用主色

### 响应式验证
- [ ] 移动端布局正常
- [ ] 平板布局正常
- [ ] 桌面布局正常
- [ ] 字体大小适配

---

## 📚 参考资源

1. **DESIGN/purchase-demo.html** - 完整视觉参考
2. **DESIGN/variables.css** - 变量定义
3. **DESIGN/tokens.json** - 结构化 token
4. **DESIGN/COMPONENTS.md** - 组件规范（待创建）
5. **DESIGN/ASSESSMENT.md** - 完整性评估报告

---

## 🎯 迁移时间估算

| 阶段 | 工作量 | 说明 |
|-----|--------|------|
| 第一阶段：基础设施 | 1-2天 | 引入新系统 + 兼容层 + 测试 |
| 第二阶段：核心组件 | 5-7天 | 20+ 基础组件迁移 |
| 第三阶段：页面迁移 | 10-14天 | 60+ 页面和业务组件 |
| 第四阶段：清理优化 | 3-5天 | 移除旧系统 + 代码审查 |
| **总计** | **3-4周** | 1个开发者全职工作 |

**加速方案**：2个开发者并行，可压缩至 2-3周。

---

## 💡 最佳实践

1. **先测试，后提交**：每完成一批组件迁移，立即测试验证
2. **小步快跑**：不要一次性修改太多文件，避免合并冲突
3. **视觉对比**：经常与 purchase-demo.html 对比，确保视觉一致
4. **保留截图**：迁移前后截图对比，记录视觉变化
5. **团队协作**：使用 feature 分支，定期合并主分支
6. **用户反馈**：迁移核心页面后，先收集内部测试反馈
7. **逐步推进**：不要急于删除旧系统，确保完全迁移后再清理

---

**下一步**：创建 COMPONENTS.md 组件库规范文档
