# 表单验证规范

> **设计系统**：Modern Warm ERP Design System  
> **验证策略**：实时反馈、清晰提示、用户友好  
> **适用场景**：采购录入、商品管理、客户信息、供应商管理

---

## 📋 目录

1. [表单状态](#表单状态)
2. [验证时机](#验证时机)
3. [错误提示](#错误提示)
4. [成功状态](#成功状态)
5. [警告状态](#警告状态)
6. [加载状态](#加载状态)
7. [禁用状态](#禁用状态)
8. [必填字段](#必填字段)
9. [验证规则](#验证规则)
10. [表单布局](#表单布局)

---

## 表单状态

### 正常状态 (Default)

**用途**：未聚焦、无错误的默认状态

**视觉规范**：
- 边框：1px solid `--color-mute` (#d8d3c5)
- 背景：`--color-canvas-card` (#ffffff)
- 文字色：`--color-ink-soft` (#302b27)
- 占位符色：`--color-ink-faint` (#b8b4a8)

```css
.form-input {
  width: 100%;
  height: 36px;
  padding: var(--spacing-sm) var(--spacing-md);
  background-color: var(--color-canvas-card);
  border: 1px solid var(--color-mute);
  border-radius: var(--radius-md);
  color: var(--color-ink-soft);
  font-size: var(--text-body-md);
  font-family: var(--font-sans);
  transition: border-color 200ms ease-in-out, box-shadow 200ms ease-in-out;
}

.form-input::placeholder {
  color: var(--color-ink-faint);
}
```

---

### 聚焦状态 (Focus)

**用途**：用户正在输入

**视觉规范**：
- 边框：1px solid `--color-primary` (#ff4f00)
- 外发光：`--shadow-focus` (0 0 0 2px rgba(255, 79, 0, 0.22))
- 无 outline（使用 box-shadow 替代）

```css
.form-input:focus {
  outline: none;
  border-color: var(--color-primary);
  box-shadow: var(--shadow-focus);
}
```

---

### 悬停状态 (Hover)

**用途**：鼠标悬停，提示可交互

**视觉规范**：
- 边框：1px solid `--color-border-strong` (#c4bea0)
- 过渡时间：200ms

```css
.form-input:hover:not(:disabled):not(:focus) {
  border-color: var(--color-border-strong);
}
```

---

### 错误状态 (Error)

**用途**：验证失败、输入无效

**视觉规范**：
- 边框：2px solid `--status-danger-border` (#f8c8c5)
- 背景：`--status-danger-bg` (#fdf1f0)
- 聚焦外发光：0 0 0 2px rgba(220, 38, 38, 0.15)
- 错误图标：`ti-alert-circle`（可选）
- 错误提示：`--status-danger-text` (#c5221f)

```css
.form-input.is-invalid {
  border-width: 2px;
  border-color: var(--status-danger-border);
  background-color: var(--status-danger-bg);
  padding-right: 40px;  /* 为错误图标留空间 */
}

.form-input.is-invalid:focus {
  border-color: var(--status-danger-solid);
  box-shadow: 0 0 0 2px rgba(220, 38, 38, 0.15);
}

.form-group {
  position: relative;
}

.form-error-icon {
  position: absolute;
  right: 12px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--status-danger-text);
  font-size: 18px;
  pointer-events: none;
}

.form-error-message {
  display: flex;
  align-items: center;
  gap: var(--spacing-xs);
  margin-top: var(--spacing-xs);
  font-size: var(--text-caption);
  color: var(--status-danger-text);
  line-height: var(--leading-caption);
}

.form-error-message::before {
  content: '⚠';
  font-size: 12px;
}
```

**HTML 示例**：
```html
<div class="form-group">
  <label class="form-label">商品名称 *</label>
  <input type="text" class="form-input is-invalid" value="" />
  <i class="ti ti-alert-circle form-error-icon"></i>
  <span class="form-error-message">商品名称不能为空</span>
</div>
```

---

### 成功状态 (Success)

**用途**：验证通过、输入正确（可选，不过度使用）

**视觉规范**：
- 边框：1px solid `--status-success-border` (#b8e6cb)
- 背景：`--status-success-bg` (#eef9f2)（可选，可保持白色）
- 成功图标：`ti-check`（可选）
- 成功提示：`--status-success-text` (#137333)

```css
.form-input.is-valid {
  border-color: var(--status-success-border);
  /* background-color: var(--status-success-bg); */  /* 可选 */
  padding-right: 40px;
}

.form-input.is-valid:focus {
  border-color: var(--status-success-solid);
  box-shadow: 0 0 0 2px rgba(22, 163, 74, 0.15);
}

.form-success-icon {
  position: absolute;
  right: 12px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--status-success-text);
  font-size: 18px;
  pointer-events: none;
}

.form-success-message {
  display: flex;
  align-items: center;
  gap: var(--spacing-xs);
  margin-top: var(--spacing-xs);
  font-size: var(--text-caption);
  color: var(--status-success-text);
}

.form-success-message::before {
  content: '✓';
  font-size: 12px;
}
```

**使用建议**：
- ✅ 用于：密码强度验证、用户名可用性检查、实时数据校验
- ❌ 避免：过度使用成功状态，每个字段都显示绿色会产生视觉噪音

---

### 警告状态 (Warning)

**用途**：输入合法但不推荐、需要用户注意

**视觉规范**：
- 边框：1px solid `--status-warning-border` (#f9e2af)
- 背景：`--status-warning-bg` (#fef8eb)（可选）
- 警告图标：`ti-alert-triangle`
- 警告提示：`--status-warning-text` (#b06000)

```css
.form-input.is-warning {
  border-color: var(--status-warning-border);
  background-color: var(--status-warning-bg);
  padding-right: 40px;
}

.form-input.is-warning:focus {
  border-color: var(--status-warning-solid);
  box-shadow: 0 0 0 2px rgba(217, 119, 6, 0.15);
}

.form-warning-icon {
  position: absolute;
  right: 12px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--status-warning-text);
  font-size: 18px;
}

.form-warning-message {
  display: flex;
  align-items: center;
  gap: var(--spacing-xs);
  margin-top: var(--spacing-xs);
  font-size: var(--text-caption);
  color: var(--status-warning-text);
}

.form-warning-message::before {
  content: '⚠';
  font-size: 12px;
}
```

**使用场景**：
- 价格过低/过高（合法但异常）
- 库存不足但允许下单
- 重复数据提示（允许保存）

---

## 验证时机

### 验证策略

| 时机 | 说明 | 适用场景 |
|-----|------|---------|
| **onChange** | 输入时实时验证 | 格式校验（手机号、邮箱）、字符长度 |
| **onBlur** | 失去焦点时验证 | 复杂校验（唯一性、远程验证）、避免过度干扰 |
| **onSubmit** | 提交时验证 | 表单完整性校验、最终确认 |
| **Debounce** | 防抖延迟验证 | 远程校验（用户名重复）、搜索建议 |

### 推荐实践

```vue
<script setup lang="ts">
import { ref, computed } from 'vue'
import { debounce } from 'lodash-es'

const goodsName = ref('')
const goodsNameError = ref('')
const goodsNameTouched = ref(false)

// 基础验证（实时）
const validateGoodsName = () => {
  if (!goodsName.value.trim()) {
    goodsNameError.value = '商品名称不能为空'
    return false
  }
  if (goodsName.value.length > 50) {
    goodsNameError.value = '商品名称不能超过50个字符'
    return false
  }
  goodsNameError.value = ''
  return true
}

// 远程验证（防抖）
const checkGoodsNameUnique = debounce(async () => {
  if (!goodsName.value.trim()) return
  
  const exists = await api.checkGoodsName(goodsName.value)
  if (exists) {
    goodsNameError.value = '该商品名称已存在'
  }
}, 500)

// onBlur 验证
const handleBlur = () => {
  goodsNameTouched.value = true
  validateGoodsName()
  checkGoodsNameUnique()
}

// onChange 验证（仅格式）
const handleInput = () => {
  if (goodsNameTouched.value) {
    validateGoodsName()
  }
}
</script>

<template>
  <div class="form-group">
    <label class="form-label is-required">商品名称</label>
    <input
      v-model="goodsName"
      type="text"
      class="form-input"
      :class="{ 'is-invalid': goodsNameError && goodsNameTouched }"
      placeholder="请输入商品名称"
      @blur="handleBlur"
      @input="handleInput"
    />
    <span v-if="goodsNameError && goodsNameTouched" class="form-error-message">
      {{ goodsNameError }}
    </span>
  </div>
</template>
```

---

## 错误提示

### 错误消息文案

**原则**：清晰、简洁、可操作

#### ✅ 推荐文案

```typescript
// 必填验证
"商品名称不能为空"
"请选择供应商"
"请输入采购数量"

// 格式验证
"请输入正确的手机号码"
"邮箱格式不正确"
"请输入11位手机号"

// 范围验证
"采购数量必须大于0"
"单价不能超过999,999.99"
"商品名称不能超过50个字符"

// 唯一性验证
"该商品编码已存在"
"该手机号已被注册"

// 关联验证
"采购总额不能超过预算余额"
"库存不足，当前库存仅剩 23 件"
```

#### ❌ 避免的文案

```typescript
// 过于技术化
"ValidationError: null value" ❌
"字段不能为空" ✅

// 过于笼统
"输入错误" ❌
"请输入正确的手机号码" ✅

// 带有责备语气
"你输入的格式不对" ❌
"手机号格式不正确" ✅

// 缺少上下文
"超出限制" ❌
"单价不能超过999,999.99" ✅
```

---

### 错误提示位置

#### 行内提示（推荐）

```html
<div class="form-group">
  <label class="form-label">商品名称 *</label>
  <input type="text" class="form-input is-invalid" />
  <span class="form-error-message">商品名称不能为空</span>
</div>
```

**优点**：
- 错误提示紧邻输入框，关联性强
- 适合单个字段错误
- 视觉清晰

---

#### 顶部汇总提示

```html
<div v-if="formErrors.length" class="form-alert form-alert-danger">
  <i class="ti ti-alert-circle"></i>
  <div>
    <strong>表单验证失败，请修正以下错误：</strong>
    <ul>
      <li v-for="error in formErrors" :key="error.field">
        {{ error.message }}
      </li>
    </ul>
  </div>
</div>
```

**CSS**：
```css
.form-alert {
  display: flex;
  gap: var(--spacing-md);
  padding: var(--spacing-md);
  border-radius: var(--radius-md);
  margin-bottom: var(--spacing-lg);
}

.form-alert-danger {
  background-color: var(--status-danger-bg);
  border: 1px solid var(--status-danger-border);
  color: var(--status-danger-text);
}

.form-alert i {
  font-size: 20px;
  flex-shrink: 0;
  margin-top: 2px;
}

.form-alert ul {
  margin: var(--spacing-xs) 0 0 0;
  padding-left: var(--spacing-lg);
}

.form-alert li {
  margin-bottom: var(--spacing-xxs);
}
```

**优点**：
- 适合多个字段错误
- 提供完整的错误概览
- 便于用户快速定位问题

---

#### Toast 提示（轻量级）

```typescript
// 用于非关键提示
toast.warning('商品编码已存在，请重新输入')
toast.error('保存失败，请稍后重试')
```

**适用场景**：
- 服务器验证错误
- 非表单相关错误
- 临时提示

---

## 成功状态

### 表单提交成功

**视觉反馈**：

1. **加载状态** → **成功状态** → **自动跳转/关闭**

```html
<!-- 提交中 -->
<button class="btn btn-primary" disabled>
  <i class="ti ti-loader animate-spin"></i>
  <span>保存中...</span>
</button>

<!-- 提交成功 -->
<button class="btn btn-primary" disabled>
  <i class="ti ti-check"></i>
  <span>保存成功</span>
</button>
```

**CSS 动画**：
```css
@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}

.animate-spin {
  animation: spin 1s linear infinite;
}

@keyframes fadeIn {
  from { opacity: 0; transform: scale(0.9); }
  to { opacity: 1; transform: scale(1); }
}

.btn-success-feedback {
  animation: fadeIn 200ms ease-out;
}
```

---

### 成功提示消息

```html
<div class="form-alert form-alert-success">
  <i class="ti ti-check-circle"></i>
  <div>
    <strong>保存成功！</strong>
    <p>商品信息已成功保存，自动返回列表...</p>
  </div>
</div>
```

**CSS**：
```css
.form-alert-success {
  background-color: var(--status-success-bg);
  border: 1px solid var(--status-success-border);
  color: var(--status-success-text);
}
```

---

## 警告状态

### 警告场景

1. **数据异常但允许保存**
   - 单价过低（低于成本价）
   - 库存不足但允许下单
   - 重复数据提示

2. **需要二次确认**
   - 删除操作
   - 大额交易
   - 敏感操作

**示例**：
```html
<div class="form-group">
  <label class="form-label">采购单价</label>
  <input type="number" class="form-input is-warning" value="8.50" />
  <span class="form-warning-message">
    单价低于历史平均价格 ¥12.30，请确认是否正确
  </span>
</div>
```

---

## 加载状态

### 表单加载中

**场景**：远程验证、自动填充、数据保存

```html
<div class="form-group">
  <label class="form-label">商品编码</label>
  <div class="input-wrapper">
    <input type="text" class="form-input" placeholder="请输入商品编码" />
    <div class="input-spinner">
      <i class="ti ti-loader animate-spin"></i>
    </div>
  </div>
  <span class="form-help-text">正在检查编码是否重复...</span>
</div>
```

**CSS**：
```css
.input-wrapper {
  position: relative;
}

.input-spinner {
  position: absolute;
  right: 12px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--color-body-mid);
  font-size: 18px;
}
```

---

### 提交按钮加载

```html
<button class="btn btn-primary" :disabled="isSubmitting">
  <i v-if="isSubmitting" class="ti ti-loader animate-spin"></i>
  <span>{{ isSubmitting ? '保存中...' : '保存' }}</span>
</button>
```

---

## 禁用状态

### 禁用输入框

**视觉规范**：
- 背景：`--color-canvas-soft` (#f4efe9)
- 文字色：`--color-ink-faint` (#b8b4a8)
- 边框：`--color-mute` (#d8d3c5)
- 光标：not-allowed

```css
.form-input:disabled {
  background-color: var(--color-canvas-soft);
  color: var(--color-ink-faint);
  border-color: var(--color-mute);
  cursor: not-allowed;
  opacity: 0.6;
}
```

**使用场景**：
- 自动计算字段（总额、税额）
- 关联字段未填写前禁用
- 只读数据展示

---

### 禁用按钮

```css
.btn:disabled {
  background-color: var(--color-ink-faint);
  color: var(--color-canvas-card);
  cursor: not-allowed;
  opacity: 0.6;
}
```

---

## 必填字段

### 必填标识

**方式一：红色星号（推荐）**
```html
<label class="form-label is-required">商品名称</label>
```

```css
.form-label.is-required::after {
  content: ' *';
  color: var(--status-danger-text);
  margin-left: 2px;
}
```

**方式二：文字说明**
```html
<label class="form-label">
  商品名称 <span class="text-required">(必填)</span>
</label>
```

---

### 必填提示位置

**表单顶部统一说明（推荐）**：
```html
<div class="form-notice">
  <i class="ti ti-info-circle"></i>
  <span>标有 <span class="text-danger">*</span> 的为必填项</span>
</div>
```

**CSS**：
```css
.form-notice {
  display: flex;
  align-items: center;
  gap: var(--spacing-xs);
  padding: var(--spacing-sm) var(--spacing-md);
  background-color: var(--status-info-bg);
  border: 1px solid var(--status-info-border);
  border-radius: var(--radius-md);
  font-size: var(--text-body-sm);
  color: var(--status-info-text);
  margin-bottom: var(--spacing-lg);
}

.text-danger {
  color: var(--status-danger-text);
  font-weight: 700;
}
```

---

## 验证规则

### 常见验证规则

```typescript
// 验证规则示例
const validationRules = {
  // 必填
  required: {
    message: '此字段为必填项',
    validator: (value: any) => {
      if (typeof value === 'string') return value.trim().length > 0
      if (typeof value === 'number') return !isNaN(value)
      return value != null
    }
  },

  // 邮箱
  email: {
    message: '请输入正确的邮箱地址',
    validator: (value: string) => {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
      return emailRegex.test(value)
    }
  },

  // 手机号
  phone: {
    message: '请输入正确的11位手机号',
    validator: (value: string) => {
      const phoneRegex = /^1[3-9]\d{9}$/
      return phoneRegex.test(value)
    }
  },

  // 长度范围
  length: (min: number, max: number) => ({
    message: `长度必须在 ${min} 到 ${max} 个字符之间`,
    validator: (value: string) => {
      const len = value.trim().length
      return len >= min && len <= max
    }
  }),

  // 数值范围
  range: (min: number, max: number) => ({
    message: `数值必须在 ${min} 到 ${max} 之间`,
    validator: (value: number) => {
      return value >= min && value <= max
    }
  }),

  // 正数
  positive: {
    message: '请输入大于0的数值',
    validator: (value: number) => {
      return value > 0
    }
  },

  // 金额（最多2位小数）
  currency: {
    message: '请输入正确的金额格式（最多2位小数）',
    validator: (value: number) => {
      return /^\d+(\.\d{1,2})?$/.test(String(value))
    }
  },

  // 整数
  integer: {
    message: '请输入整数',
    validator: (value: number) => {
      return Number.isInteger(value)
    }
  }
}
```

---

### Vue 3 表单验证 Composable

```typescript
// composables/useFormValidation.ts
import { ref, reactive, computed } from 'vue'

export function useFormValidation<T extends Record<string, any>>(
  initialValues: T,
  rules: Record<keyof T, ValidationRule[]>
) {
  const values = reactive<T>({ ...initialValues })
  const errors = reactive<Record<keyof T, string>>({} as any)
  const touched = reactive<Record<keyof T, boolean>>({} as any)

  const validate = (field: keyof T) => {
    const fieldRules = rules[field] || []
    const value = values[field]

    for (const rule of fieldRules) {
      if (!rule.validator(value)) {
        errors[field] = rule.message
        return false
      }
    }

    errors[field] = ''
    return true
  }

  const validateAll = () => {
    let isValid = true
    for (const field in rules) {
      if (!validate(field)) {
        isValid = false
      }
    }
    return isValid
  }

  const handleBlur = (field: keyof T) => {
    touched[field] = true
    validate(field)
  }

  const handleInput = (field: keyof T) => {
    if (touched[field]) {
      validate(field)
    }
  }

  const reset = () => {
    Object.assign(values, initialValues)
    for (const field in errors) {
      errors[field] = ''
      touched[field] = false
    }
  }

  const isValid = computed(() => {
    return Object.values(errors).every(error => !error)
  })

  return {
    values,
    errors,
    touched,
    validate,
    validateAll,
    handleBlur,
    handleInput,
    reset,
    isValid
  }
}

interface ValidationRule {
  message: string
  validator: (value: any) => boolean
}
```

**使用示例**：
```vue
<script setup lang="ts">
import { useFormValidation } from '@/composables/useFormValidation'

const { values, errors, touched, handleBlur, handleInput, validateAll } = useFormValidation(
  {
    goodsName: '',
    price: 0,
    quantity: 0
  },
  {
    goodsName: [
      {
        message: '商品名称不能为空',
        validator: (v) => v.trim().length > 0
      },
      {
        message: '商品名称不能超过50个字符',
        validator: (v) => v.length <= 50
      }
    ],
    price: [
      {
        message: '单价必须大于0',
        validator: (v) => v > 0
      }
    ],
    quantity: [
      {
        message: '数量必须为正整数',
        validator: (v) => Number.isInteger(v) && v > 0
      }
    ]
  }
)

const handleSubmit = () => {
  if (validateAll()) {
    // 提交表单
    console.log('提交数据:', values)
  }
}
</script>

<template>
  <form @submit.prevent="handleSubmit">
    <div class="form-group">
      <label class="form-label is-required">商品名称</label>
      <input
        v-model="values.goodsName"
        type="text"
        class="form-input"
        :class="{ 'is-invalid': errors.goodsName && touched.goodsName }"
        @blur="handleBlur('goodsName')"
        @input="handleInput('goodsName')"
      />
      <span v-if="errors.goodsName && touched.goodsName" class="form-error-message">
        {{ errors.goodsName }}
      </span>
    </div>

    <button type="submit" class="btn btn-primary">保存</button>
  </form>
</template>
```

---

## 表单布局

### 垂直布局（推荐）

```html
<div class="form-vertical">
  <div class="form-group">
    <label class="form-label">商品名称 *</label>
    <input type="text" class="form-input" />
  </div>
  
  <div class="form-group">
    <label class="form-label">商品分类 *</label>
    <select class="form-input">
      <option>请选择分类</option>
    </select>
  </div>
</div>
```

---

### 网格布局

```html
<div class="form-grid">
  <div class="form-group">
    <label class="form-label">采购单价 *</label>
    <input type="number" class="form-input" />
  </div>
  
  <div class="form-group">
    <label class="form-label">采购数量 *</label>
    <input type="number" class="form-input" />
  </div>
  
  <div class="form-group form-group-full">
    <label class="form-label">备注</label>
    <textarea class="form-input" rows="3"></textarea>
  </div>
</div>
```

```css
.form-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: var(--spacing-md);
}

.form-group-full {
  grid-column: 1 / -1;
}

@media (max-width: 639px) {
  .form-grid {
    grid-template-columns: 1fr;
  }
}
```

---

## ✅ 表单验证检查清单

- [ ] 必填字段有明确标识（*）
- [ ] 错误提示清晰、具体、可操作
- [ ] 验证时机合理（onBlur + onChange）
- [ ] 聚焦状态有视觉反馈
- [ ] 错误状态有明显的颜色区分
- [ ] 提交按钮有加载状态
- [ ] 表单提交成功有明确反馈
- [ ] 禁用状态视觉清晰
- [ ] 移动端表单布局适配
- [ ] 键盘导航顺畅（Tab 键）
- [ ] 屏幕阅读器友好（ARIA 属性）

---

**总结**：已完成 4 个核心设计规范文档的创建！

1. ✅ **ASSESSMENT.md** - 完整性评估报告
2. ✅ **MIGRATION.md** - 迁移指南
3. ✅ **COMPONENTS.md** - 组件库规范
4. ✅ **RESPONSIVE.md** - 响应式规范
5. ✅ **FORMS.md** - 表单验证规范

这些文档覆盖了高优先级的核心需求，可以支撑项目的设计系统迁移和后续开发工作。
