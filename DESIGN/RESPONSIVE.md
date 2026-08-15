# 响应式设计规范

> **设计系统**：Modern Warm ERP Design System  
> **断点策略**：移动优先 (Mobile First)  
> **目标设备**：手机、平板、笔记本、桌面显示器

---

## 📱 断点定义

### 标准断点

```css
/* DESIGN/variables.css 中添加 */
:root {
  /* 响应式断点 */
  --breakpoint-sm: 640px;   /* 小屏手机（竖屏） */
  --breakpoint-md: 768px;   /* 平板（竖屏）/ 大屏手机（横屏） */
  --breakpoint-lg: 1024px;  /* 平板（横屏）/ 小笔记本 */
  --breakpoint-xl: 1280px;  /* 桌面 / 标准笔记本 */
  --breakpoint-2xl: 1536px; /* 大屏桌面 / 4K 显示器 */
}
```

### 媒体查询使用

```css
/* 移动优先策略 */

/* 基础样式（手机）：默认，不需要媒体查询 */
.container {
  padding: var(--spacing-md);
  max-width: 100%;
}

/* 小屏设备及以上（≥640px）*/
@media (min-width: 640px) {
  .container {
    padding: var(--spacing-lg);
  }
}

/* 平板及以上（≥768px）*/
@media (min-width: 768px) {
  .container {
    padding: var(--spacing-xl);
    max-width: 720px;
    margin: 0 auto;
  }
}

/* 笔记本及以上（≥1024px）*/
@media (min-width: 1024px) {
  .container {
    max-width: 960px;
  }
}

/* 桌面及以上（≥1280px）*/
@media (min-width: 1280px) {
  .container {
    max-width: 1200px;
  }
}

/* 大屏桌面（≥1536px）*/
@media (min-width: 1536px) {
  .container {
    max-width: 1440px;
  }
}
```

---

## 📐 布局策略

### 移动端（< 640px）

**特点**：单列布局、全宽容器、垂直堆叠

```css
/* 移动端布局 */
.page-layout {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
  padding: var(--spacing-md);
}

.card {
  width: 100%;
  padding: var(--spacing-md);
}

/* 表格容器水平滚动 */
.table-wrapper {
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}

/* 隐藏次要列 */
.table-col-secondary {
  display: none;
}

/* KPI 卡片单列 */
.kpi-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: var(--spacing-sm);
}
```

---

### 平板端（640px - 1023px）

**特点**：双列布局、适度间距、渐进增强

```css
@media (min-width: 640px) {
  .page-layout {
    gap: var(--spacing-lg);
    padding: var(--spacing-lg);
  }

  .card {
    padding: var(--spacing-lg);
  }

  /* KPI 卡片双列 */
  .kpi-grid {
    grid-template-columns: repeat(2, 1fr);
    gap: var(--spacing-md);
  }

  /* 表单双列布局 */
  .form-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: var(--spacing-md);
  }

  .form-grid .form-group-full {
    grid-column: 1 / -1;  /* 跨全列 */
  }
}

@media (min-width: 768px) {
  /* 显示次要列 */
  .table-col-secondary {
    display: table-cell;
  }

  /* 侧边栏 + 主内容布局 */
  .layout-sidebar {
    display: grid;
    grid-template-columns: 240px 1fr;
    gap: var(--spacing-xl);
  }
}
```

---

### 桌面端（≥ 1024px）

**特点**：多列布局、宽松间距、完整功能

```css
@media (min-width: 1024px) {
  .page-layout {
    gap: var(--spacing-xl);
    padding: var(--spacing-xl);
  }

  .card {
    padding: var(--spacing-xl);
  }

  /* KPI 卡片四列 */
  .kpi-grid {
    grid-template-columns: repeat(4, 1fr);
    gap: var(--spacing-lg);
  }

  /* 表单三列布局 */
  .form-grid {
    grid-template-columns: repeat(3, 1fr);
    gap: var(--spacing-lg);
  }

  /* 侧边栏展开 */
  .layout-sidebar {
    grid-template-columns: 280px 1fr;
  }

  /* 数据表格固定表头 */
  .table-wrapper {
    max-height: calc(100vh - 200px);
    overflow-y: auto;
  }

  .data-table thead {
    position: sticky;
    top: 0;
    z-index: 10;
  }
}
```

---

## 🎯 组件响应式规范

### 按钮组件

```css
/* 移动端：全宽按钮 */
.btn-mobile-full {
  width: 100%;
}

@media (min-width: 640px) {
  .btn-mobile-full {
    width: auto;
  }
}

/* 按钮组：移动端垂直堆叠 */
.btn-group {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-sm);
}

@media (min-width: 640px) {
  .btn-group {
    flex-direction: row;
  }
}
```

---

### 导航栏组件

```css
/* 移动端：汉堡菜单 */
.navbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: var(--spacing-md);
  background-color: var(--color-canvas-card);
  border-bottom: 1px solid var(--color-border-subtle);
}

.navbar-toggle {
  display: block;  /* 显示汉堡图标 */
  width: 40px;
  height: 40px;
}

.navbar-menu {
  position: fixed;
  top: 0;
  left: -100%;  /* 隐藏 */
  bottom: 0;
  width: 280px;
  background-color: var(--color-canvas-card);
  box-shadow: var(--shadow-popover);
  transition: left 300ms ease-in-out;
  z-index: 1000;
}

.navbar-menu.is-open {
  left: 0;  /* 滑入 */
}

/* 桌面端：水平导航 */
@media (min-width: 1024px) {
  .navbar-toggle {
    display: none;  /* 隐藏汉堡图标 */
  }

  .navbar-menu {
    position: static;
    width: auto;
    box-shadow: none;
    display: flex;
    flex-direction: row;
    gap: var(--spacing-xl);
  }
}
```

---

### 表格组件

```css
/* 移动端：卡片式表格 */
.data-table-mobile {
  display: none;
}

@media (max-width: 767px) {
  .data-table {
    display: none;  /* 隐藏传统表格 */
  }

  .data-table-mobile {
    display: block;  /* 显示卡片列表 */
  }

  .table-card {
    padding: var(--spacing-md);
    margin-bottom: var(--spacing-sm);
    background-color: var(--color-canvas-card);
    border: 1px solid var(--color-border-subtle);
    border-radius: var(--radius-md);
  }

  .table-card-row {
    display: flex;
    justify-content: space-between;
    padding: var(--spacing-xs) 0;
    border-bottom: 1px solid var(--color-border-subtle);
  }

  .table-card-row:last-child {
    border-bottom: none;
  }

  .table-card-label {
    font-size: var(--text-body-sm);
    font-weight: 600;
    color: var(--color-body-mid);
  }

  .table-card-value {
    font-size: var(--text-body-sm);
    color: var(--color-ink-soft);
    text-align: right;
  }
}
```

**Vue 组件示例**：
```vue
<template>
  <!-- 桌面端：传统表格 -->
  <div class="table-wrapper data-table">
    <table class="data-table">
      <!-- 表格内容 -->
    </table>
  </div>

  <!-- 移动端：卡片列表 -->
  <div class="data-table-mobile">
    <div v-for="row in data" :key="row.id" class="table-card">
      <div v-for="column in columns" :key="column.key" class="table-card-row">
        <span class="table-card-label">{{ column.label }}</span>
        <span class="table-card-value">{{ row[column.key] }}</span>
      </div>
    </div>
  </div>
</template>
```

---

### 模态框组件

```css
/* 移动端：全屏模态框 */
.modal-dialog {
  width: 100%;
  height: 100%;
  max-width: 100%;
  max-height: 100%;
  border-radius: 0;
  margin: 0;
}

@media (min-width: 640px) {
  .modal-dialog {
    width: 90%;
    height: auto;
    max-width: 540px;
    max-height: 90vh;
    border-radius: var(--radius-xl);
    margin: auto;
  }
}

@media (min-width: 768px) {
  .modal-dialog.size-md {
    max-width: 720px;
  }
}

@media (min-width: 1024px) {
  .modal-dialog.size-lg {
    max-width: 960px;
  }
}
```

---

### 表单组件

```css
/* 移动端：垂直布局 */
.form-group {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-xs);
}

.form-label {
  width: 100%;
}

/* 平板及以上：横向布局 */
@media (min-width: 768px) {
  .form-group.is-horizontal {
    flex-direction: row;
    align-items: center;
  }

  .form-group.is-horizontal .form-label {
    width: 120px;
    flex-shrink: 0;
  }
}

/* 表单网格 */
.form-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: var(--spacing-md);
}

@media (min-width: 640px) {
  .form-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}

@media (min-width: 1024px) {
  .form-grid {
    grid-template-columns: repeat(3, 1fr);
  }
}
```

---

### KPI 卡片组件

```css
.kpi-grid {
  display: grid;
  gap: var(--spacing-md);
}

/* 移动端：1列 */
.kpi-grid {
  grid-template-columns: 1fr;
}

/* 小屏设备：2列 */
@media (min-width: 640px) {
  .kpi-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}

/* 平板：3列 */
@media (min-width: 768px) {
  .kpi-grid {
    grid-template-columns: repeat(3, 1fr);
  }
}

/* 桌面：4列 */
@media (min-width: 1024px) {
  .kpi-grid {
    grid-template-columns: repeat(4, 1fr);
  }
}
```

---

## 📏 字体缩放

### 流式排版 (Fluid Typography)

使用 `clamp()` 实现字体大小的流式缩放：

```css
:root {
  /* 显示级别：22px (mobile) → 26px (desktop) */
  --text-display-lg: clamp(22px, 1.5vw + 18px, 26px);
  
  /* 大标题：18px (mobile) → 20px (desktop) */
  --text-heading-lg: clamp(18px, 1.2vw + 16px, 20px);
  
  /* 中标题：15px (mobile) → 16px (desktop) */
  --text-heading-md: clamp(15px, 0.8vw + 14px, 16px);
  
  /* 小标题：13px (mobile) → 14px (desktop) */
  --text-heading-sm: clamp(13px, 0.5vw + 12.5px, 14px);
  
  /* 正文：13px (固定，不缩放) */
  --text-body-md: 13px;
  
  /* 小字：12px (固定，不缩放) */
  --text-body-sm: 12px;
}
```

**说明**：
- 标题级别使用流式缩放，提升移动端可读性
- 正文和小字固定尺寸，保持一致性
- clamp(最小值, 首选值, 最大值) 语法

---

## 🖼️ 图片与媒体

### 响应式图片

```css
.responsive-img {
  max-width: 100%;
  height: auto;
  display: block;
}

/* 固定宽高比容器 */
.img-container {
  position: relative;
  width: 100%;
  padding-bottom: 56.25%;  /* 16:9 宽高比 */
  overflow: hidden;
  background-color: var(--color-canvas-soft);
  border-radius: var(--radius-md);
}

.img-container img {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
```

---

## 🎨 容器宽度

### 最大宽度容器

```css
.container {
  width: 100%;
  margin: 0 auto;
  padding: 0 var(--spacing-md);
}

@media (min-width: 640px) {
  .container {
    max-width: 640px;
    padding: 0 var(--spacing-lg);
  }
}

@media (min-width: 768px) {
  .container {
    max-width: 768px;
  }
}

@media (min-width: 1024px) {
  .container {
    max-width: 1024px;
    padding: 0 var(--spacing-xl);
  }
}

@media (min-width: 1280px) {
  .container {
    max-width: 1280px;
  }
}

@media (min-width: 1536px) {
  .container {
    max-width: 1536px;
  }
}

/* 全宽容器（无最大宽度限制）*/
.container-fluid {
  width: 100%;
  padding: 0 var(--spacing-md);
}

@media (min-width: 640px) {
  .container-fluid {
    padding: 0 var(--spacing-lg);
  }
}

@media (min-width: 1024px) {
  .container-fluid {
    padding: 0 var(--spacing-xl);
  }
}
```

---

## 📱 触摸优化

### 触摸目标尺寸

**规范**：可交互元素最小尺寸 44×44px（Apple HIG）/ 48×48px（Material Design）

```css
/* 按钮最小尺寸 */
.btn {
  min-height: 44px;
  min-width: 44px;
  padding: var(--spacing-sm) var(--spacing-lg);
}

/* 图标按钮最小尺寸 */
.btn-icon {
  width: 44px;
  height: 44px;
}

/* 链接增大点击区域 */
.link-touch {
  position: relative;
  display: inline-block;
}

.link-touch::after {
  content: '';
  position: absolute;
  top: -8px;
  left: -8px;
  right: -8px;
  bottom: -8px;
}
```

---

### 触摸反馈

```css
/* 移动端：去除点击高亮 */
* {
  -webkit-tap-highlight-color: transparent;
  -webkit-touch-callout: none;
}

/* 自定义触摸反馈 */
.btn:active,
.link:active {
  opacity: 0.7;
  transition: opacity 50ms ease-in-out;
}
```

---

## 🔍 可访问性

### 隐藏元素（仅视觉隐藏，保留屏幕阅读器可读性）

```css
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border-width: 0;
}

/* 响应式显示/隐藏 */
.hide-mobile {
  display: none;
}

@media (min-width: 768px) {
  .hide-mobile {
    display: block;
  }
}

.show-mobile {
  display: block;
}

@media (min-width: 768px) {
  .show-mobile {
    display: none;
  }
}
```

---

## 📊 实际应用示例

### 采购页面布局

```vue
<template>
  <div class="purchase-page">
    <!-- KPI 指标卡片 -->
    <div class="kpi-grid">
      <KpiCard label="今日采购额" value="¥45,280.00" status="success" />
      <KpiCard label="未付款金额" value="¥12,500.00" status="danger" />
      <KpiCard label="本月采购次数" value="186" status="info" />
      <KpiCard label="待入库订单" value="23" status="warning" />
    </div>

    <!-- 主要内容区 */
    <div class="layout-main">
      <!-- 筛选面板 -->
      <aside class="filter-panel">
        <!-- 筛选器内容 -->
      </aside>

      <!-- 数据表格 -->
      <main class="content-area">
        <!-- 桌面端：传统表格 -->
        <DataTable v-if="isDesktop" :data="records" />
        
        <!-- 移动端：卡片列表 -->
        <DataTableMobile v-else :data="records" />
      </main>
    </div>
  </div>
</template>

<style scoped>
.purchase-page {
  padding: var(--spacing-md);
  display: flex;
  flex-direction: column;
  gap: var(--spacing-lg);
}

/* KPI 网格：移动端 1列 */
.kpi-grid {
  display: grid;
  grid-template-columns: 1fr;
  gap: var(--spacing-md);
}

/* 主布局：移动端垂直堆叠 */
.layout-main {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
}

.filter-panel {
  width: 100%;
}

.content-area {
  width: 100%;
}

/* 平板及以上 */
@media (min-width: 640px) {
  .purchase-page {
    padding: var(--spacing-lg);
  }

  .kpi-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}

@media (min-width: 768px) {
  .kpi-grid {
    grid-template-columns: repeat(4, 1fr);
  }
}

/* 桌面端：侧边栏布局 */
@media (min-width: 1024px) {
  .purchase-page {
    padding: var(--spacing-xl);
    gap: var(--spacing-xl);
  }

  .layout-main {
    flex-direction: row;
    gap: var(--spacing-xl);
  }

  .filter-panel {
    width: 280px;
    flex-shrink: 0;
  }

  .content-area {
    flex: 1;
  }
}
</style>
```

---

## 🧪 测试清单

### 响应式测试

- [ ] **移动端（320px - 639px）**
  - [ ] 单列布局正常
  - [ ] 文字可读（不截断、不重叠）
  - [ ] 按钮可点击（≥44px）
  - [ ] 表格可滚动或转为卡片
  - [ ] 导航菜单可展开/收起

- [ ] **平板端（640px - 1023px）**
  - [ ] 双列/三列布局正常
  - [ ] 内容适配（不过窄、不过宽）
  - [ ] 横屏模式正常

- [ ] **桌面端（≥1024px）**
  - [ ] 多列布局正常
  - [ ] 侧边栏显示正常
  - [ ] 表格完整显示
  - [ ] 无不必要的留白

- [ ] **跨断点过渡**
  - [ ] 调整窗口大小时无跳跃
  - [ ] 动画过渡流畅
  - [ ] 无水平滚动条（除非故意设计）

---

## 🛠️ 工具与辅助

### Chrome DevTools 设备模拟

**推荐测试设备**：
- iPhone SE (375×667) - 小屏手机
- iPhone 12 Pro (390×844) - 标准手机
- iPad Air (820×1180) - 平板
- Nest Hub (1024×600) - 小屏笔记本
- Desktop (1920×1080) - 桌面

### Vue 3 响应式工具

```typescript
// composables/useBreakpoint.ts
import { ref, onMounted, onUnmounted } from 'vue'

export function useBreakpoint() {
  const width = ref(window.innerWidth)

  const updateWidth = () => {
    width.value = window.innerWidth
  }

  onMounted(() => {
    window.addEventListener('resize', updateWidth)
  })

  onUnmounted(() => {
    window.removeEventListener('resize', updateWidth)
  })

  const isMobile = computed(() => width.value < 640)
  const isTablet = computed(() => width.value >= 640 && width.value < 1024)
  const isDesktop = computed(() => width.value >= 1024)

  return {
    width,
    isMobile,
    isTablet,
    isDesktop,
  }
}
```

**使用示例**：
```vue
<script setup lang="ts">
import { useBreakpoint } from '@/composables/useBreakpoint'

const { isMobile, isTablet, isDesktop } = useBreakpoint()
</script>

<template>
  <div>
    <DataTableMobile v-if="isMobile" />
    <DataTable v-else />
  </div>
</template>
```

---

## ✅ 最佳实践

1. **移动优先**：从小屏开始设计，逐步增强到大屏
2. **触摸友好**：所有交互元素 ≥44×44px
3. **内容优先**：确保核心内容在所有设备上可见
4. **性能优化**：移动端加载更少资源（懒加载、条件加载）
5. **测试真机**：在真实设备上测试，不仅仅是模拟器
6. **横屏适配**：考虑手机/平板横屏场景
7. **避免固定宽度**：使用百分比、fr、auto 等弹性单位
8. **适度简化**：移动端可以隐藏次要功能，不必完全对等

---

**下一步**：创建 FORMS.md 表单验证规范文档
