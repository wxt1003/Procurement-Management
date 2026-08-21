# 06 - Vue 3 + PrimeVue 落地实施指南

## 1. PrimeVue 控件与 Fluent 2 Token 映射

| PrimeVue 组件 | 属性与 Class | 关键 Token 覆盖 |
| :--- | :--- | :--- |
| **InputText** | `class="f-input"` | `border: 1px solid var(--fui-stroke-1)` |
| **InputNumber** | `inputId="..." class="f-input-number"` | `font-family: var(--fui-font-number); font-variant-numeric: tabular-nums;` |
| **Select** | `inputId="..." class="f-select"` | `border-radius: var(--fui-radius-md);` |
| **DatePicker** | `inputId="..." class="f-datepicker"` | `height: 32px;` |
| **Dialog** | `class="f-dialog" modal` | `border-radius: var(--fui-radius-lg); box-shadow: var(--fui-shadow-dialog);` |

---

## 2. 经典表单卡片代码模板

```html
<template>
  <Dialog
    v-model:visible="visible"
    modal
    class="f-dialog"
    :style="{ width: '520px' }"
    :draggable="false"
  >
    <template #header>
      <h2 class="f-dialog-title">新增定金记录</h2>
    </template>

    <div class="f-form">
      <section class="f-card" role="group" aria-label="订单信息">
        <header class="f-card-header">
          <i class="ti ti-receipt"></i>
          <span>订单与结算</span>
        </header>

        <div class="f-field">
          <label class="f-label" for="order-no">订单编号 <span class="req">*</span></label>
          <InputText id="order-no" v-model="form.orderNo" class="f-input" placeholder="输入订单号" />
        </div>

        <div class="f-field">
          <label class="f-label" for="order-amount">金额 <span class="req">*</span></label>
          <InputNumber
            inputId="order-amount"
            v-model="form.amount"
            mode="decimal"
            :min-fraction-digits="2"
            class="f-input-number"
            placeholder="0.00"
          />
        </div>
      </section>
    </div>

    <template #footer>
      <div class="f-dialog-actions">
        <button type="button" class="f-btn f-btn--secondary" @click="visible = false">取消</button>
        <button type="button" class="f-btn f-btn--primary" @click="save">保存</button>
      </div>
    </template>
  </Dialog>
</template>
```
