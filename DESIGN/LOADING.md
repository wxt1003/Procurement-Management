# 加载状态规范

> **设计系统**：Modern Warm ERP Design System  
> **加载原则**：即时反馈、状态清晰、感知性能优化  
> **适用场景**：数据加载、表单提交、页面初始化、异步操作

---

## 📋 目录

1. [加载原则](#加载原则)
2. [加载指示器](#加载指示器)
3. [骨架屏](#骨架屏)
4. [进度指示](#进度指示)
5. [空状态](#空状态)
6. [错误状态](#错误状态)
7. [按钮加载](#按钮加载)
8. [页面加载](#页面加载)
9. [性能优化](#性能优化)
10. [Vue 3 实现](#vue-3-实现)

---

## 加载原则

### 设计哲学

**即时反馈**：用户触发操作后立即显示加载状态
- ✅ 0.1秒内显示加载指示器
- ✅ 防止重复提交（禁用按钮/输入）
- ✅ 提供取消操作选项（长时间加载）

**感知性能优化**：让等待感觉更短
- ✅ 使用骨架屏代替空白页面
- ✅ 渐进式加载内容（先显示关键信息）
- ✅ 乐观更新（先更新 UI，后台同步）

**状态清晰**：用户始终知道发生了什么
- ✅ 明确的加载文案（"正在保存..."）
- ✅ 显示进度百分比（可量化的操作）
- ✅ 错误后提供重试选项

**性能标准**：
- 0-100ms：瞬间完成，无需加载指示
- 100ms-1s：显示 Spinner 或进度条
- 1s-10s：显示 Spinner + 文案说明
- 10s+：显示进度百分比 + 取消按钮

---

## 加载指示器

### 旋转 Spinner（最常用）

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

.spinner-xl {
  width: 48px;
  height: 48px;
  border-width: 4px;
}
```

**使用场景**：
- 按钮内加载（sm）
- 表单提交（md）
- 页面初始化（lg）
- 全屏加载遮罩（xl）

---

### 脉冲点（三点式）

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
  display: inline-flex;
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

.loader-pulse-dot:nth-child(1) {
  animation-delay: 0s;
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

**使用场景**：
- 输入框加载提示
- 消息发送中
- 搜索建议加载

---

### 线性进度条

```css
.progress-bar {
  width: 100%;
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

/* 不确定进度时的滑动动画 */
@keyframes progress-indeterminate {
  0% {
    transform: translateX(-100%);
  }
  100% {
    transform: translateX(400%);
  }
}

.progress-bar-fill.is-indeterminate {
  width: 25%;
  animation: progress-indeterminate 1.5s ease-in-out infinite;
}
```

**HTML**：
```html
<!-- 确定进度 -->
<div class="progress-bar">
  <div class="progress-bar-fill" style="width: 65%;"></div>
</div>

<!-- 不确定进度 -->
<div class="progress-bar">
  <div class="progress-bar-fill is-indeterminate"></div>
</div>
```

**使用场景**：
- 文件上传
- 数据导入/导出
- 批量操作进度

---

### 圆形进度条

```css
.progress-circle {
  position: relative;
  width: 48px;
  height: 48px;
}

.progress-circle-svg {
  transform: rotate(-90deg);
}

.progress-circle-bg {
  fill: none;
  stroke: var(--color-canvas-soft);
  stroke-width: 4;
}

.progress-circle-fill {
  fill: none;
  stroke: var(--color-primary);
  stroke-width: 4;
  stroke-linecap: round;
  stroke-dasharray: 126; /* 2πr where r=20 */
  stroke-dashoffset: 126;
  transition: stroke-dashoffset var(--duration-moderate) var(--ease-out);
}

.progress-circle-text {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  font-size: var(--text-body-sm);
  font-weight: 600;
  color: var(--color-ink-soft);
}
```

**HTML**：
```html
<div class="progress-circle">
  <svg class="progress-circle-svg" width="48" height="48">
    <circle class="progress-circle-bg" cx="24" cy="24" r="20"></circle>
    <circle class="progress-circle-fill" cx="24" cy="24" r="20" 
            style="stroke-dashoffset: 31.5;"></circle>
  </svg>
  <span class="progress-circle-text">75%</span>
</div>
```

**计算公式**：
```typescript
// stroke-dashoffset = circumference * (1 - progress)
const radius = 20
const circumference = 2 * Math.PI * radius  // 126
const progress = 0.75  // 75%
const offset = circumference * (1 - progress)  // 31.5
```

**使用场景**：
- 下载/上传进度
- 任务完成度
- 统计图表加载

---

## 骨架屏

### 基础骨架屏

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

/* 文本骨架 */
.skeleton-text {
  height: 14px;
  margin-bottom: var(--spacing-sm);
}

.skeleton-text-sm {
  height: 12px;
}

.skeleton-text-lg {
  height: 16px;
}

/* 标题骨架 */
.skeleton-title {
  height: 20px;
  width: 60%;
  margin-bottom: var(--spacing-md);
}

/* 头像骨架 */
.skeleton-avatar {
  width: 40px;
  height: 40px;
  border-radius: 50%;
}

.skeleton-avatar-sm {
  width: 32px;
  height: 32px;
}

.skeleton-avatar-lg {
  width: 56px;
  height: 56px;
}

/* 按钮骨架 */
.skeleton-button {
  height: 36px;
  width: 100px;
  border-radius: var(--radius-md);
}

/* 图片骨架 */
.skeleton-image {
  width: 100%;
  padding-bottom: 56.25%; /* 16:9 */
  border-radius: var(--radius-md);
}
```

---

### 卡片骨架屏

```html
<div class="card">
  <!-- 卡片头部 -->
  <div class="card-header" style="display: flex; gap: 12px; align-items: center;">
    <div class="skeleton skeleton-avatar"></div>
    <div style="flex: 1;">
      <div class="skeleton skeleton-title"></div>
      <div class="skeleton skeleton-text" style="width: 40%;"></div>
    </div>
  </div>
  
  <!-- 卡片内容 -->
  <div class="card-body">
    <div class="skeleton skeleton-image" style="margin-bottom: 12px;"></div>
    <div class="skeleton skeleton-text"></div>
    <div class="skeleton skeleton-text"></div>
    <div class="skeleton skeleton-text" style="width: 80%;"></div>
  </div>
  
  <!-- 卡片底部 -->
  <div class="card-footer" style="display: flex; gap: 8px;">
    <div class="skeleton skeleton-button"></div>
    <div class="skeleton skeleton-button"></div>
  </div>
</div>
```

**CSS**：
```css
.card {
  padding: var(--spacing-lg);
  background-color: var(--color-canvas-card);
  border: 1px solid var(--color-border-subtle);
  border-radius: var(--radius-lg);
}

.card-header {
  margin-bottom: var(--spacing-md);
}

.card-body {
  margin-bottom: var(--spacing-md);
}
```

---

### 表格骨架屏

```html
<div class="table-skeleton">
  <!-- 表头 -->
  <div class="table-skeleton-header">
    <div class="skeleton skeleton-text" style="width: 20%;"></div>
    <div class="skeleton skeleton-text" style="width: 15%;"></div>
    <div class="skeleton skeleton-text" style="width: 25%;"></div>
    <div class="skeleton skeleton-text" style="width: 20%;"></div>
    <div class="skeleton skeleton-text" style="width: 10%;"></div>
  </div>
  
  <!-- 表格行 -->
  <div class="table-skeleton-row" v-for="i in 5" :key="i">
    <div class="skeleton skeleton-text"></div>
    <div class="skeleton skeleton-text" style="width: 60%;"></div>
    <div class="skeleton skeleton-text" style="width: 80%;"></div>
    <div class="skeleton skeleton-text" style="width: 70%;"></div>
    <div class="skeleton skeleton-text" style="width: 50%;"></div>
  </div>
</div>
```

**CSS**：
```css
.table-skeleton {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-md);
}

.table-skeleton-header {
  display: grid;
  grid-template-columns: 20% 15% 25% 20% 10%;
  gap: var(--spacing-md);
  padding-bottom: var(--spacing-sm);
  border-bottom: 2px solid var(--color-border-subtle);
}

.table-skeleton-row {
  display: grid;
  grid-template-columns: 20% 15% 25% 20% 10%;
  gap: var(--spacing-md);
  padding: var(--spacing-sm) 0;
  border-bottom: 1px solid var(--color-border-subtle);
}
```

---

## 进度指示

### 百分比进度

```html
<div class="progress-container">
  <div class="progress-header">
    <span class="progress-label">上传文件</span>
    <span class="progress-percentage">75%</span>
  </div>
  <div class="progress-bar">
    <div class="progress-bar-fill" style="width: 75%;"></div>
  </div>
  <div class="progress-footer">
    <span class="progress-info">3.2 MB / 4.5 MB</span>
    <button class="btn-text-sm">取消</button>
  </div>
</div>
```

**CSS**：
```css
.progress-container {
  width: 100%;
}

.progress-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: var(--spacing-xs);
}

.progress-label {
  font-size: var(--text-body-sm);
  font-weight: 600;
  color: var(--color-ink-soft);
}

.progress-percentage {
  font-size: var(--text-body-sm);
  font-weight: 700;
  color: var(--color-primary);
  font-variant-numeric: tabular-nums;
}

.progress-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: var(--spacing-xs);
}

.progress-info {
  font-size: var(--text-caption);
  color: var(--color-body-mid);
}
```

---

### 多步骤进度

```html
<div class="stepper">
  <div class="stepper-item is-completed">
    <div class="stepper-indicator">
      <i class="ti ti-check"></i>
    </div>
    <div class="stepper-content">
      <div class="stepper-label">选择商品</div>
      <div class="stepper-description">已选择 5 个商品</div>
    </div>
  </div>
  
  <div class="stepper-item is-active">
    <div class="stepper-indicator">
      <span>2</span>
    </div>
    <div class="stepper-content">
      <div class="stepper-label">填写信息</div>
      <div class="stepper-description">填写采购详情</div>
    </div>
  </div>
  
  <div class="stepper-item">
    <div class="stepper-indicator">
      <span>3</span>
    </div>
    <div class="stepper-content">
      <div class="stepper-label">确认提交</div>
      <div class="stepper-description">核对并提交</div>
    </div>
  </div>
</div>
```

**CSS**：
```css
.stepper {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-lg);
}

.stepper-item {
  display: flex;
  gap: var(--spacing-md);
  position: relative;
}

.stepper-item::before {
  content: '';
  position: absolute;
  left: 18px;
  top: 36px;
  bottom: -24px;
  width: 2px;
  background-color: var(--color-mute);
}

.stepper-item:last-child::before {
  display: none;
}

.stepper-item.is-completed::before {
  background-color: var(--color-primary);
}

.stepper-indicator {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  background-color: var(--color-canvas-soft);
  border: 2px solid var(--color-mute);
  color: var(--color-body-mid);
  font-size: var(--text-body-md);
  font-weight: 600;
  flex-shrink: 0;
}

.stepper-item.is-active .stepper-indicator {
  background-color: var(--color-primary);
  border-color: var(--color-primary);
  color: white;
}

.stepper-item.is-completed .stepper-indicator {
  background-color: var(--color-primary);
  border-color: var(--color-primary);
  color: white;
}

.stepper-content {
  flex: 1;
}

.stepper-label {
  font-size: var(--text-body-md);
  font-weight: 600;
  color: var(--color-ink-soft);
  margin-bottom: var(--spacing-xxs);
}

.stepper-item:not(.is-active):not(.is-completed) .stepper-label {
  color: var(--color-body-mid);
}

.stepper-description {
  font-size: var(--text-body-sm);
  color: var(--color-body-mid);
}
```

---

## 空状态

### 无数据状态

```html
<div class="empty-state">
  <div class="empty-state-icon">
    <i class="ti ti-inbox" style="font-size: 64px; color: var(--color-body-mid);"></i>
  </div>
  <div class="empty-state-title">暂无采购记录</div>
  <div class="empty-state-description">
    点击下方按钮创建您的第一条采购记录
  </div>
  <button class="btn btn-primary">
    <i class="ti ti-plus"></i>
    <span>新建采购</span>
  </button>
</div>
```

**CSS**：
```css
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: var(--spacing-xxl) var(--spacing-lg);
  text-align: center;
  min-height: 400px;
}

.empty-state-icon {
  margin-bottom: var(--spacing-lg);
  opacity: 0.6;
}

.empty-state-title {
  font-size: var(--text-heading-md);
  font-weight: 600;
  color: var(--color-ink-soft);
  margin-bottom: var(--spacing-sm);
}

.empty-state-description {
  font-size: var(--text-body-md);
  color: var(--color-body-mid);
  margin-bottom: var(--spacing-lg);
  max-width: 400px;
}
```

---

### 搜索无结果

```html
<div class="empty-state">
  <div class="empty-state-icon">
    <i class="ti ti-search-off" style="font-size: 64px; color: var(--color-body-mid);"></i>
  </div>
  <div class="empty-state-title">未找到相关结果</div>
  <div class="empty-state-description">
    未找到与 "<strong>关键词</strong>" 相关的内容<br>
    请尝试其他搜索词或清除筛选条件
  </div>
  <div style="display: flex; gap: 8px;">
    <button class="btn btn-secondary">清除筛选</button>
    <button class="btn btn-text">返回列表</button>
  </div>
</div>
```

---

### 网络错误状态

```html
<div class="empty-state">
  <div class="empty-state-icon">
    <i class="ti ti-wifi-off" style="font-size: 64px; color: var(--status-danger-text);"></i>
  </div>
  <div class="empty-state-title">网络连接失败</div>
  <div class="empty-state-description">
    无法连接到服务器，请检查您的网络连接
  </div>
  <button class="btn btn-primary" onclick="location.reload()">
    <i class="ti ti-refresh"></i>
    <span>重新加载</span>
  </button>
</div>
```

---

## 错误状态

### 加载失败提示

```html
<div class="alert alert-danger">
  <i class="ti ti-alert-circle"></i>
  <div class="alert-content">
    <div class="alert-title">加载失败</div>
    <div class="alert-message">
      数据加载失败，请稍后重试
    </div>
  </div>
  <button class="btn btn-text-sm">重试</button>
</div>
```

**CSS**：
```css
.alert {
  display: flex;
  gap: var(--spacing-md);
  padding: var(--spacing-md);
  border-radius: var(--radius-md);
  align-items: flex-start;
}

.alert-danger {
  background-color: var(--status-danger-bg);
  border: 1px solid var(--status-danger-border);
  color: var(--status-danger-text);
}

.alert i {
  font-size: 20px;
  flex-shrink: 0;
  margin-top: 2px;
}

.alert-content {
  flex: 1;
}

.alert-title {
  font-size: var(--text-body-md);
  font-weight: 600;
  margin-bottom: var(--spacing-xxs);
}

.alert-message {
  font-size: var(--text-body-sm);
}
```

---

### 内联错误提示

```html
<div class="loading-error">
  <i class="ti ti-exclamation-circle"></i>
  <span>加载失败</span>
  <button class="link-button">重试</button>
</div>
```

**CSS**：
```css
.loading-error {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-xs);
  padding: var(--spacing-sm) var(--spacing-md);
  background-color: var(--status-danger-bg);
  border: 1px solid var(--status-danger-border);
  border-radius: var(--radius-md);
  color: var(--status-danger-text);
  font-size: var(--text-body-sm);
}

.link-button {
  background: none;
  border: none;
  color: var(--status-danger-text);
  text-decoration: underline;
  cursor: pointer;
  padding: 0;
  font-size: inherit;
}

.link-button:hover {
  text-decoration: none;
}
```

---

## 按钮加载

### 按钮加载状态

```html
<!-- 加载中 -->
<button class="btn btn-primary" disabled>
  <span class="spinner spinner-sm"></span>
  <span>保存中...</span>
</button>

<!-- 正常状态 -->
<button class="btn btn-primary">
  <span>保存</span>
</button>
```

**Vue 3 组件**：
```vue
<template>
  <button 
    class="btn btn-primary" 
    :disabled="loading"
    @click="handleSave"
  >
    <span v-if="loading" class="spinner spinner-sm"></span>
    <span>{{ loading ? '保存中...' : '保存' }}</span>
  </button>
</template>

<script setup lang="ts">
import { ref } from 'vue'

const loading = ref(false)

const handleSave = async () => {
  loading.value = true
  try {
    await saveTata()
    // 成功处理
  } catch (error) {
    // 错误处理
  } finally {
    loading.value = false
  }
}
</script>
```

**CSS**：
```css
.btn {
  display: inline-flex;
  align-items: center;
  gap: var(--spacing-xs);
  padding: var(--spacing-sm) var(--spacing-lg);
  border-radius: var(--radius-md);
  font-size: var(--text-body-md);
  font-weight: 600;
  transition: background-color var(--duration-fast) var(--ease-out);
}

.btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.btn .spinner {
  margin-right: var(--spacing-xxs);
}
```

---

## 页面加载

### 全屏加载遮罩

```html
<div class="loading-overlay">
  <div class="loading-content">
    <div class="spinner spinner-xl"></div>
    <div class="loading-text">正在加载...</div>
  </div>
</div>
```

**CSS**：
```css
.loading-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background-color: rgba(0, 0, 0, 0.5);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 9999;
}

.loading-content {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--spacing-md);
  padding: var(--spacing-xl);
  background-color: var(--color-canvas-card);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-popover);
}

.loading-text {
  font-size: var(--text-body-md);
  color: var(--color-ink-soft);
  font-weight: 500;
}
```

---

### 顶部进度条（页面切换）

```css
.page-loading-bar {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  height: 3px;
  background-color: var(--color-primary);
  transform-origin: left;
  transition: transform var(--duration-moderate) var(--ease-out);
  z-index: 9999;
}

.page-loading-bar.is-loading {
  animation: page-loading 2s ease-in-out infinite;
}

@keyframes page-loading {
  0% {
    transform: scaleX(0);
  }
  50% {
    transform: scaleX(0.5);
  }
  100% {
    transform: scaleX(1);
  }
}
```

**Vue 3 全局加载条**：
```typescript
// composables/usePageLoading.ts
import { ref } from 'vue'

const isLoading = ref(false)
const progress = ref(0)

export function usePageLoading() {
  const start = () => {
    isLoading.value = true
    progress.value = 0
    
    // 模拟进度增长
    const timer = setInterval(() => {
      if (progress.value < 90) {
        progress.value += Math.random() * 10
      }
    }, 200)
    
    return () => clearInterval(timer)
  }
  
  const finish = () => {
    progress.value = 100
    setTimeout(() => {
      isLoading.value = false
      progress.value = 0
    }, 300)
  }
  
  return {
    isLoading,
    progress,
    start,
    finish
  }
}
```

---

## 性能优化

### 防抖与节流

```typescript
// 防抖：延迟执行，适用于搜索输入
function debounce<T extends (...args: any[]) => any>(
  fn: T,
  delay: number
): (...args: Parameters<T>) => void {
  let timeoutId: ReturnType<typeof setTimeout>
  
  return function(...args: Parameters<T>) {
    clearTimeout(timeoutId)
    timeoutId = setTimeout(() => fn(...args), delay)
  }
}

// 节流：限制执行频率，适用于滚动加载
function throttle<T extends (...args: any[]) => any>(
  fn: T,
  limit: number
): (...args: Parameters<T>) => void {
  let inThrottle: boolean
  
  return function(...args: Parameters<T>) {
    if (!inThrottle) {
      fn(...args)
      inThrottle = true
      setTimeout(() => inThrottle = false, limit)
    }
  }
}
```

**使用示例**：
```vue
<script setup lang="ts">
import { ref } from 'vue'
import { debounce } from '@/utils/helpers'

const searchQuery = ref('')
const searchResults = ref([])
const isSearching = ref(false)

const performSearch = async (query: string) => {
  if (!query.trim()) {
    searchResults.value = []
    return
  }
  
  isSearching.value = true
  try {
    const results = await api.search(query)
    searchResults.value = results
  } finally {
    isSearching.value = false
  }
}

const debouncedSearch = debounce(performSearch, 500)

const handleInput = (value: string) => {
  searchQuery.value = value
  debouncedSearch(value)
}
</script>

<template>
  <div>
    <input 
      :value="searchQuery" 
      @input="handleInput($event.target.value)"
      placeholder="搜索商品..."
    />
    <div v-if="isSearching" class="loader-pulse"></div>
  </div>
</template>
```

---

### 乐观更新

```typescript
// composables/useOptimisticUpdate.ts
import { ref } from 'vue'

export function useOptimisticUpdate<T>() {
  const data = ref<T[]>([])
  const loading = ref(false)
  
  const optimisticAdd = async (item: T, apiCall: () => Promise<T>) => {
    // 1. 立即更新 UI（乐观）
    data.value.push(item)
    
    try {
      // 2. 后台调用 API
      const savedItem = await apiCall()
      
      // 3. 用服务器返回的数据替换临时数据
      const index = data.value.findIndex(i => i === item)
      if (index !== -1) {
        data.value[index] = savedItem
      }
    } catch (error) {
      // 4. 失败时回滚
      const index = data.value.findIndex(i => i === item)
      if (index !== -1) {
        data.value.splice(index, 1)
      }
      throw error
    }
  }
  
  const optimisticDelete = async (id: string, apiCall: () => Promise<void>) => {
    // 1. 立即从 UI 移除（乐观）
    const index = data.value.findIndex((item: any) => item.id === id)
    const deletedItem = data.value[index]
    data.value.splice(index, 1)
    
    try {
      // 2. 后台调用删除 API
      await apiCall()
    } catch (error) {
      // 3. 失败时恢复
      data.value.splice(index, 0, deletedItem)
      throw error
    }
  }
  
  return {
    data,
    loading,
    optimisticAdd,
    optimisticDelete
  }
}
```

---

## Vue 3 实现

### 全局加载组件

```vue
<!-- components/GlobalLoading.vue -->
<template>
  <teleport to="body">
    <transition name="fade">
      <div v-if="isLoading" class="loading-overlay">
        <div class="loading-content">
          <div class="spinner spinner-xl"></div>
          <div class="loading-text">{{ message }}</div>
        </div>
      </div>
    </transition>
  </teleport>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'

interface LoadingState {
  isLoading: boolean
  message: string
}

const state = ref<LoadingState>({
  isLoading: false,
  message: '加载中...'
})

const isLoading = computed(() => state.value.isLoading)
const message = computed(() => state.value.message)

const show = (msg = '加载中...') => {
  state.value = { isLoading: true, message: msg }
}

const hide = () => {
  state.value = { isLoading: false, message: '' }
}

defineExpose({ show, hide })
</script>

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

**使用方式**：
```typescript
// main.ts
import { createApp } from 'vue'
import GlobalLoading from './components/GlobalLoading.vue'

const app = createApp(App)
const loadingInstance = app.component('GlobalLoading', GlobalLoading)

app.config.globalProperties.$loading = {
  show: (message?: string) => loadingInstance.show(message),
  hide: () => loadingInstance.hide()
}

// 在组件中使用
import { getCurrentInstance } from 'vue'

const instance = getCurrentInstance()
const loading = instance?.proxy?.$loading

const fetchData = async () => {
  loading.show('正在加载数据...')
  try {
    await api.getData()
  } finally {
    loading.hide()
  }
}
```

---

### 加载状态 Composable

```typescript
// composables/useLoading.ts
import { ref } from 'vue'

export function useLoading(initialState = false) {
  const loading = ref(initialState)
  const error = ref<Error | null>(null)
  
  const withLoading = async <T>(fn: () => Promise<T>): Promise<T | undefined> => {
    loading.value = true
    error.value = null
    
    try {
      const result = await fn()
      return result
    } catch (e) {
      error.value = e as Error
      throw e
    } finally {
      loading.value = false
    }
  }
  
  return {
    loading,
    error,
    withLoading
  }
}
```

**使用示例**：
```vue
<script setup lang="ts">
import { useLoading } from '@/composables/useLoading'
import { usePurchaseStore } from '@/stores/purchase'

const store = usePurchaseStore()
const { loading, error, withLoading } = useLoading()

const loadPurchases = () => {
  withLoading(() => store.fetchPurchases())
}
</script>

<template>
  <div>
    <div v-if="loading" class="skeleton-container">
      <!-- 骨架屏 -->
    </div>
    
    <div v-else-if="error" class="alert alert-danger">
      {{ error.message }}
    </div>
    
    <div v-else>
      <!-- 实际内容 -->
    </div>
  </div>
</template>
```

---

## ✅ 加载状态检查清单

- [ ] 所有异步操作有加载指示器
- [ ] 加载时禁用相关交互（防止重复提交）
- [ ] 长时间加载提供取消选项
- [ ] 骨架屏形状贴近实际内容
- [ ] 进度可量化时显示百分比
- [ ] 加载失败提供重试选项
- [ ] 空状态有明确说明和操作引导
- [ ] 使用乐观更新提升感知性能
- [ ] 搜索输入使用防抖优化
- [ ] 全局加载遮罩不阻塞用户查看内容

---

**总结**：ANIMATIONS.md 和 LOADING.md 已完成，设计系统文档已覆盖核心规范！
