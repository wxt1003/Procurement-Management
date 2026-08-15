# 动画与过渡规范

> **设计系统**：Modern Warm ERP Design System  
> **动画原则**：流畅、自然、克制、有目的  
> **性能目标**：60fps、硬件加速、避免布局抖动

---

## 📋 目录

1. [动画原则](#动画原则)
2. [持续时间](#持续时间)
3. [缓动函数](#缓动函数)
4. [过渡效果](#过渡效果)
5. [加载动画](#加载动画)
6. [页面转场](#页面转场)
7. [微交互](#微交互)
8. [手势动画](#手势动画)
9. [性能优化](#性能优化)
10. [可访问性](#可访问性)

---

## 动画原则

### 设计哲学

**有目的性**：每个动画都应有明确目的
- ✅ 引导注意力（新增项高亮）
- ✅ 提供反馈（按钮点击、加载状态）
- ✅ 建立空间关系（模态框从触发元素展开）
- ✅ 提升感知性能（骨架屏、渐进加载）
- ❌ 纯装饰性动画（无意义的旋转、弹跳）

**克制使用**：Less is more
- 关键交互才使用动画
- 避免过度动画导致视觉疲劳
- 尊重用户的 `prefers-reduced-motion` 设置

**流畅自然**：模拟物理世界
- 使用缓动函数，避免线性动画
- 遵循物理规律（加速、减速、惯性）
- 保持动画连贯性

---

## 持续时间

### 标准持续时间

```css
:root {
  /* 持续时间 Token */
  --duration-instant: 100ms;   /* 瞬间反馈（开关切换）*/
  --duration-fast: 150ms;      /* 快速过渡（颜色变化、悬停）*/
  --duration-base: 200ms;      /* 标准过渡（展开/收起）*/
  --duration-moderate: 300ms;  /* 中等过渡（模态框、抽屉）*/
  --duration-slow: 400ms;      /* 慢速过渡（页面转场）*/
  --duration-slower: 500ms;    /* 更慢过渡（复杂动画）*/
}
```

### 使用指南

| 持续时间 | 适用场景 | 说明 |
|---------|---------|------|
| **100ms** | 开关切换、复选框勾选、单选按钮选择 | 瞬间反馈，用户不应感知延迟 |
| **150ms** | 颜色变化、悬停效果、焦点状态 | 快速响应，保持流畅 |
| **200ms** | 下拉菜单展开、工具提示显示、标签切换 | 标准过渡，最常用 |
| **300ms** | 模态框淡入、侧边栏滑入、折叠面板 | 中等过渡，有明显动画感 |
| **400ms** | 页面切换、列表重排、复杂布局变化 | 慢速过渡，给用户适应时间 |
| **500ms** | 多步骤动画、复杂转场、引导动画 | 更慢过渡，用于特殊场景 |

**原则**：
- 小元素/小变化 → 短持续时间
- 大元素/大变化 → 长持续时间
- 用户触发的交互 → 偏快
- 系统自动触发 → 偏慢

---

## 缓动函数

### 标准缓动函数

```css
:root {
  /* 缓动函数 Token */
  --ease-linear: linear;
  --ease-in: cubic-bezier(0.4, 0, 1, 1);           /* 加速进入 */
  --ease-out: cubic-bezier(0, 0, 0.2, 1);          /* 减速退出 */
  --ease-in-out: cubic-bezier(0.4, 0, 0.2, 1);     /* 先加速后减速 */
  --ease-sharp: cubic-bezier(0.4, 0, 0.6, 1);      /* 锐利 */
  --ease-smooth: cubic-bezier(0.25, 0.1, 0.25, 1); /* 平滑 */
  --ease-bounce: cubic-bezier(0.68, -0.55, 0.265, 1.55); /* 弹性 */
  --ease-elastic: cubic-bezier(0.68, -0.6, 0.32, 1.6);   /* 弹性（强）*/
}
```

### 使用场景

```css
/* 进入动画：ease-out（快速启动，缓慢结束）*/
.modal-enter {
  animation: fadeIn var(--duration-moderate) var(--ease-out);
}

/* 退出动画：ease-in（缓慢启动，快速结束）*/
.modal-exit {
  animation: fadeOut var(--duration-base) var(--ease-in);
}

/* 双向动画：ease-in-out（平滑加减速）*/
.drawer-toggle {
  transition: transform var(--duration-moderate) var(--ease-in-out);
}

/* 悬停效果：ease-out（响应迅速）*/
.btn:hover {
  transition: background-color var(--duration-fast) var(--ease-out);
}

/* 弹性效果：ease-bounce（突出反馈）*/
.notification-badge {
  animation: bounceIn var(--duration-moderate) var(--ease-bounce);
}
```

**选择指南**：
- **ease-out**（最常用）：进入动画、悬停效果、展开操作
- **ease-in**：退出动画、隐藏操作、删除动作
- **ease-in-out**：双向切换、滑动操作、位置移动
- **ease-bounce/elastic**：成功反馈、通知提示、重要提醒（慎用）

---

## 过渡效果

### 通用过渡

```css
:root {
  /* 通用过渡 Token */
  --transition-colors: color var(--duration-fast) var(--ease-out),
                       background-color var(--duration-fast) var(--ease-out),
                       border-color var(--duration-fast) var(--ease-out);
  
  --transition-opacity: opacity var(--duration-base) var(--ease-in-out);
  
  --transition-transform: transform var(--duration-base) var(--ease-out);
  
  --transition-shadow: box-shadow var(--duration-base) var(--ease-out);
  
  --transition-all: all var(--duration-base) var(--ease-in-out);
}
```

**使用示例**：
```css
/* 按钮颜色过渡 */
.btn {
  transition: var(--transition-colors);
}

/* 卡片悬停阴影 */
.card {
  transition: var(--transition-shadow);
}

.card:hover {
  box-shadow: var(--shadow-popover);
}

/* 图标旋转 */
.icon-rotate {
  transition: var(--transition-transform);
}

.icon-rotate.is-active {
  transform: rotate(180deg);
}
```

**注意**：避免使用 `transition: all`，明确指定需要过渡的属性以提升性能。

---

### 颜色过渡

```css
/* 按钮状态过渡 */
.btn-primary {
  background-color: var(--color-primary);
  color: var(--color-on-primary);
  transition: background-color var(--duration-fast) var(--ease-out);
}

.btn-primary:hover {
  background-color: var(--color-primary-hover);
}

.btn-primary:active {
  background-color: var(--color-primary-active);
  transition-duration: var(--duration-instant);  /* 点击时更快 */
}

/* 链接颜色过渡 */
.link {
  color: var(--color-primary);
  transition: color var(--duration-fast) var(--ease-out);
}

.link:hover {
  color: var(--color-primary-hover);
}
```

---

### 透明度过渡

```css
/* 淡入淡出 */
.fade-enter {
  opacity: 0;
}

.fade-enter-active {
  transition: opacity var(--duration-base) var(--ease-out);
}

.fade-enter-to {
  opacity: 1;
}

.fade-exit {
  opacity: 1;
}

.fade-exit-active {
  transition: opacity var(--duration-base) var(--ease-in);
}

.fade-exit-to {
  opacity: 0;
}
```

---

### 位移过渡

```css
/* 滑入滑出 */
.slide-enter {
  transform: translateX(-100%);
}

.slide-enter-active {
  transition: transform var(--duration-moderate) var(--ease-out);
}

.slide-enter-to {
  transform: translateX(0);
}

/* 从下方滑入 */
.slide-up-enter {
  transform: translateY(20px);
  opacity: 0;
}

.slide-up-enter-active {
  transition: transform var(--duration-base) var(--ease-out),
              opacity var(--duration-base) var(--ease-out);
}

.slide-up-enter-to {
  transform: translateY(0);
  opacity: 1;
}
```

---

### 缩放过渡

```css
/* 缩放淡入 */
.scale-enter {
  transform: scale(0.95);
  opacity: 0;
}

.scale-enter-active {
  transition: transform var(--duration-base) var(--ease-out),
              opacity var(--duration-base) var(--ease-out);
}

.scale-enter-to {
  transform: scale(1);
  opacity: 1;
}

/* 弹性缩放 */
.scale-bounce-enter {
  transform: scale(0.3);
  opacity: 0;
}

.scale-bounce-enter-active {
  transition: transform var(--duration-moderate) var(--ease-bounce),
              opacity var(--duration-moderate) var(--ease-out);
}

.scale-bounce-enter-to {
  transform: scale(1);
  opacity: 1;
}
```

---

## 加载动画

### 旋转加载器 (Spinner)

```css
/* 旋转动画 */
@keyframes spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

.spinner {
  display: inline-block;
  width: 20px;
  height: 20px;
  border: 2px solid var(--color-canvas-soft);
  border-top-color: var(--color-primary);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

/* 尺寸变体 */
.spinner-sm {
  width: 16px;
  height: 16px;
  border-width: 2px;
}

.spinner-md {
  width: 24px;
  height: 24px;
  border-width: 3px;
}

.spinner-lg {
  width: 32px;
  height: 32px;
  border-width: 3px;
}
```

**HTML**：
```html
<div class="spinner"></div>
```

---

### 脉冲加载器 (Pulse)

```css
@keyframes pulse {
  0%, 100% {
    opacity: 1;
  }
  50% {
    opacity: 0.4;
  }
}

.loader-pulse {
  display: flex;
  gap: var(--spacing-xs);
  align-items: center;
}

.loader-pulse-dot {
  width: 8px;
  height: 8px;
  background-color: var(--color-primary);
  border-radius: 50%;
  animation: pulse 1.4s ease-in-out infinite;
}

.loader-pulse-dot:nth-child(2) {
  animation-delay: 0.2s;
}

.loader-pulse-dot:nth-child(3) {
  animation-delay: 0.4s;
}
```

**HTML**：
```html
<div class="loader-pulse">
  <span class="loader-pulse-dot"></span>
  <span class="loader-pulse-dot"></span>
  <span class="loader-pulse-dot"></span>
</div>
```

---

### 进度条动画

```css
@keyframes progress-bar-stripes {
  from {
    background-position: 0 0;
  }
  to {
    background-position: 40px 0;
  }
}

.progress-bar {
  height: 4px;
  background-color: var(--color-canvas-soft);
  border-radius: var(--radius-pill);
  overflow: hidden;
  position: relative;
}

.progress-bar-fill {
  height: 100%;
  background-color: var(--color-primary);
  transition: width var(--duration-moderate) var(--ease-out);
}

/* 条纹动画（不确定进度时）*/
.progress-bar-fill.is-indeterminate {
  background-image: linear-gradient(
    45deg,
    rgba(255, 255, 255, 0.2) 25%,
    transparent 25%,
    transparent 50%,
    rgba(255, 255, 255, 0.2) 50%,
    rgba(255, 255, 255, 0.2) 75%,
    transparent 75%,
    transparent
  );
  background-size: 40px 40px;
  animation: progress-bar-stripes 1s linear infinite;
}
```

---

### 骨架屏动画

```css
@keyframes shimmer {
  0% {
    background-position: -1000px 0;
  }
  100% {
    background-position: 1000px 0;
  }
}

.skeleton {
  background: linear-gradient(
    90deg,
    var(--color-canvas-soft) 0%,
    var(--color-canvas-inset) 20%,
    var(--color-canvas-soft) 40%,
    var(--color-canvas-soft) 100%
  );
  background-size: 1000px 100%;
  animation: shimmer 2s linear infinite;
  border-radius: var(--radius-md);
}

.skeleton-text {
  height: 14px;
  margin-bottom: var(--spacing-sm);
}

.skeleton-title {
  height: 20px;
  width: 60%;
  margin-bottom: var(--spacing-md);
}

.skeleton-avatar {
  width: 40px;
  height: 40px;
  border-radius: 50%;
}

.skeleton-card {
  height: 200px;
}
```

**HTML**：
```html
<div class="skeleton-container">
  <div class="skeleton skeleton-avatar"></div>
  <div class="skeleton skeleton-title"></div>
  <div class="skeleton skeleton-text"></div>
  <div class="skeleton skeleton-text" style="width: 80%;"></div>
</div>
```

---

## 页面转场

### 路由切换动画

```css
/* Vue Router 转场动画 */

/* 淡入淡出 */
.page-fade-enter-active,
.page-fade-leave-active {
  transition: opacity var(--duration-moderate) var(--ease-in-out);
}

.page-fade-enter-from,
.page-fade-leave-to {
  opacity: 0;
}

/* 滑动切换 */
.page-slide-enter-active {
  transition: transform var(--duration-moderate) var(--ease-out),
              opacity var(--duration-moderate) var(--ease-out);
}

.page-slide-leave-active {
  transition: transform var(--duration-moderate) var(--ease-in),
              opacity var(--duration-moderate) var(--ease-in);
}

.page-slide-enter-from {
  transform: translateX(20px);
  opacity: 0;
}

.page-slide-leave-to {
  transform: translateX(-20px);
  opacity: 0;
}

/* 缩放切换 */
.page-scale-enter-active,
.page-scale-leave-active {
  transition: transform var(--duration-moderate) var(--ease-in-out),
              opacity var(--duration-moderate) var(--ease-in-out);
}

.page-scale-enter-from {
  transform: scale(0.98);
  opacity: 0;
}

.page-scale-leave-to {
  transform: scale(1.02);
  opacity: 0;
}
```

**Vue 3 使用**：
```vue
<template>
  <router-view v-slot="{ Component }">
    <transition name="page-fade" mode="out-in">
      <component :is="Component" />
    </transition>
  </router-view>
</template>
```

---

### 模态框转场

```css
/* 模态框遮罩淡入 */
.modal-overlay-enter-active {
  transition: opacity var(--duration-base) var(--ease-out);
}

.modal-overlay-leave-active {
  transition: opacity var(--duration-base) var(--ease-in);
}

.modal-overlay-enter-from,
.modal-overlay-leave-to {
  opacity: 0;
}

/* 模态框内容从下滑入 */
.modal-content-enter-active {
  transition: transform var(--duration-moderate) var(--ease-out),
              opacity var(--duration-moderate) var(--ease-out);
}

.modal-content-leave-active {
  transition: transform var(--duration-base) var(--ease-in),
              opacity var(--duration-base) var(--ease-in);
}

.modal-content-enter-from {
  transform: translateY(30px) scale(0.95);
  opacity: 0;
}

.modal-content-leave-to {
  transform: translateY(20px) scale(0.98);
  opacity: 0;
}
```

---

## 微交互

### 按钮点击反馈

```css
.btn {
  position: relative;
  overflow: hidden;
  transition: background-color var(--duration-fast) var(--ease-out);
}

/* 涟漪效果 */
.btn::after {
  content: '';
  position: absolute;
  top: 50%;
  left: 50%;
  width: 0;
  height: 0;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.5);
  transform: translate(-50%, -50%);
  opacity: 0;
  transition: width var(--duration-moderate) var(--ease-out),
              height var(--duration-moderate) var(--ease-out),
              opacity var(--duration-moderate) var(--ease-out);
}

.btn:active::after {
  width: 200px;
  height: 200px;
  opacity: 1;
  transition-duration: 0s;
}
```

---

### 复选框勾选动画

```css
@keyframes check {
  0% {
    transform: scale(0) rotate(45deg);
    opacity: 0;
  }
  50% {
    transform: scale(1.2) rotate(45deg);
    opacity: 1;
  }
  100% {
    transform: scale(1) rotate(45deg);
    opacity: 1;
  }
}

.checkbox {
  appearance: none;
  width: 18px;
  height: 18px;
  border: 2px solid var(--color-mute);
  border-radius: var(--radius-xs);
  position: relative;
  cursor: pointer;
  transition: border-color var(--duration-fast) var(--ease-out),
              background-color var(--duration-fast) var(--ease-out);
}

.checkbox:checked {
  background-color: var(--color-primary);
  border-color: var(--color-primary);
}

.checkbox:checked::after {
  content: '';
  position: absolute;
  left: 5px;
  top: 2px;
  width: 4px;
  height: 8px;
  border: solid white;
  border-width: 0 2px 2px 0;
  transform: rotate(45deg);
  animation: check var(--duration-base) var(--ease-bounce);
}
```

---

### 开关切换动画

```css
.switch {
  position: relative;
  display: inline-block;
  width: 44px;
  height: 24px;
  background-color: var(--color-mute);
  border-radius: var(--radius-pill);
  cursor: pointer;
  transition: background-color var(--duration-base) var(--ease-out);
}

.switch::after {
  content: '';
  position: absolute;
  top: 2px;
  left: 2px;
  width: 20px;
  height: 20px;
  background-color: white;
  border-radius: 50%;
  box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);
  transition: transform var(--duration-base) var(--ease-out);
}

.switch.is-checked {
  background-color: var(--color-primary);
}

.switch.is-checked::after {
  transform: translateX(20px);
}
```

---

### 通知徽章动画

```css
@keyframes badge-bounce-in {
  0% {
    transform: scale(0);
    opacity: 0;
  }
  50% {
    transform: scale(1.2);
    opacity: 1;
  }
  100% {
    transform: scale(1);
    opacity: 1;
  }
}

.notification-badge {
  animation: badge-bounce-in var(--duration-moderate) var(--ease-bounce);
}

/* 数字变化时的脉冲 */
@keyframes badge-pulse {
  0%, 100% {
    transform: scale(1);
  }
  50% {
    transform: scale(1.1);
  }
}

.notification-badge.is-updated {
  animation: badge-pulse var(--duration-base) var(--ease-out);
}
```

---

### 下拉菜单展开

```css
.dropdown-menu {
  transform-origin: top;
  opacity: 0;
  transform: scaleY(0.8);
  transition: transform var(--duration-base) var(--ease-out),
              opacity var(--duration-base) var(--ease-out);
  pointer-events: none;
}

.dropdown-menu.is-open {
  opacity: 1;
  transform: scaleY(1);
  pointer-events: auto;
}

/* 下拉菜单项依次淡入 */
.dropdown-item {
  opacity: 0;
  transform: translateY(-10px);
  transition: opacity var(--duration-base) var(--ease-out),
              transform var(--duration-base) var(--ease-out);
}

.dropdown-menu.is-open .dropdown-item {
  opacity: 1;
  transform: translateY(0);
}

.dropdown-menu.is-open .dropdown-item:nth-child(1) {
  transition-delay: 50ms;
}

.dropdown-menu.is-open .dropdown-item:nth-child(2) {
  transition-delay: 100ms;
}

.dropdown-menu.is-open .dropdown-item:nth-child(3) {
  transition-delay: 150ms;
}
```

---

## 手势动画

### 滑动删除

```css
.swipe-item {
  position: relative;
  overflow: hidden;
  touch-action: pan-y;
}

.swipe-item-content {
  position: relative;
  z-index: 2;
  background-color: var(--color-canvas-card);
  transition: transform var(--duration-base) var(--ease-out);
}

.swipe-item-actions {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  display: flex;
  align-items: center;
  padding: 0 var(--spacing-md);
  background-color: var(--status-danger-solid);
  z-index: 1;
}

/* JavaScript 控制 transform */
.swipe-item-content.is-swiped {
  transform: translateX(-80px);
}
```

---

### 下拉刷新

```css
@keyframes pull-to-refresh {
  0% {
    transform: rotate(0deg);
  }
  100% {
    transform: rotate(360deg);
  }
}

.pull-refresh-indicator {
  display: flex;
  justify-content: center;
  align-items: center;
  height: 60px;
  transform: translateY(-60px);
  transition: transform var(--duration-base) var(--ease-out);
}

.pull-refresh-indicator.is-pulling {
  transform: translateY(0);
}

.pull-refresh-indicator.is-refreshing .icon {
  animation: pull-to-refresh 1s linear infinite;
}
```

---

## 性能优化

### 硬件加速

```css
/* 使用 transform 和 opacity 触发硬件加速 */
.optimized-animation {
  /* ✅ 推荐：触发 GPU 加速 */
  transform: translateX(100px);
  opacity: 0.5;
  
  /* ❌ 避免：触发布局重排 */
  /* left: 100px; */
  /* width: 200px; */
}

/* 强制硬件加速 */
.force-gpu {
  transform: translateZ(0);
  will-change: transform, opacity;
}
```

---

### will-change 使用

```css
/* 在动画开始前提示浏览器优化 */
.btn:hover {
  will-change: transform;
}

/* 动画结束后移除 */
.btn {
  transition: transform var(--duration-base) var(--ease-out);
}

.btn:not(:hover) {
  will-change: auto;
}
```

**注意**：不要过度使用 `will-change`，只在确实需要优化的元素上使用。

---

### 动画性能监控

```typescript
// 使用 Performance API 监控动画性能
const measureAnimation = (name: string, fn: () => void) => {
  performance.mark(`${name}-start`)
  fn()
  performance.mark(`${name}-end`)
  performance.measure(name, `${name}-start`, `${name}-end`)
  
  const measure = performance.getEntriesByName(name)[0]
  if (measure.duration > 16.67) {  // 60fps 阈值
    console.warn(`${name} 动画帧率低于 60fps:`, measure.duration, 'ms')
  }
}
```

---

## 可访问性

### 尊重用户偏好

```css
/* 检测用户是否启用了减少动画 */
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
  
  /* 保留必要的功能性动画 */
  .spinner {
    animation: spin 0.8s linear infinite;
  }
}
```

---

### 焦点指示器

```css
/* 键盘导航时显示清晰的焦点环 */
*:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 2px;
  transition: outline-offset var(--duration-fast) var(--ease-out);
}

/* 鼠标点击时不显示焦点环 */
*:focus:not(:focus-visible) {
  outline: none;
}
```

---

## Vue 3 动画组件

### Transition 组件

```vue
<template>
  <transition name="fade" mode="out-in">
    <div v-if="show" class="content">内容</div>
  </transition>
</template>

<style scoped>
.fade-enter-active,
.fade-leave-active {
  transition: opacity var(--duration-base) var(--ease-in-out);
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
```

---

### TransitionGroup 组件

```vue
<template>
  <transition-group name="list" tag="ul">
    <li v-for="item in items" :key="item.id">
      {{ item.name }}
    </li>
  </transition-group>
</template>

<style scoped>
.list-enter-active,
.list-leave-active {
  transition: all var(--duration-base) var(--ease-out);
}

.list-enter-from {
  opacity: 0;
  transform: translateX(30px);
}

.list-leave-to {
  opacity: 0;
  transform: translateX(-30px);
}

.list-move {
  transition: transform var(--duration-moderate) var(--ease-out);
}
```

---

## ✅ 动画检查清单

- [ ] 所有动画使用标准 Token（持续时间、缓动函数）
- [ ] 动画持续时间合理（不过快、不过慢）
- [ ] 使用合适的缓动函数（ease-out/ease-in/ease-in-out）
- [ ] 优先使用 transform 和 opacity（GPU 加速）
- [ ] 避免触发布局重排的属性（left/width/height）
- [ ] 尊重 prefers-reduced-motion 用户偏好
- [ ] 焦点指示器清晰可见
- [ ] 动画有明确目的（不纯装饰）
- [ ] 关键帧动画使用 @keyframes（复杂动画）
- [ ] 简单过渡使用 transition（性能更好）

---

**下一步**：创建 LOADING.md 加载状态规范文档
