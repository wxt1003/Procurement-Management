# Fluent 2 弹窗与对话框设计规范 (Dialog & Modal Design Specification)

> **版本**：Fluent 2.1 (Dialog Refinement)  
> **适用范围**：项目内所有新增/编辑档案、业务录入、操作确认、收付款等模态弹窗（如 `GoodsFormModal.vue`、`PurchasePaymentDialog.vue` 等）  
> **文档位置**：`DESIGN/DIALOG_SPECIFICATION.md`

---

## 1. 核心设计理念

新版弹窗彻底摒弃了传统的 **“在弹窗内套多层卡片 (Card-in-Modal)”** 的厚重视觉，全面转向 **“轻量平铺 + 贯穿分割线 + 浅灰填充控件”** 的现代 Fluent 2 视觉语言：

1. **去卡片化 (Cardless)**：不再使用包裹表单区的独立外框卡片（如 `.g-card` / `.fui-card`），减少界面冗余嵌套层次。
2. **贯穿分割线 (Edge-to-Edge Dividers)**：各逻辑区域之间使用突破内容内边距的 1px 细线进行横向贯穿分隔，节奏清晰明快。
3. **浅灰填充输入控件 (Filled Subtle Inputs)**：输入框、下拉框、分段选择胶囊默认采用极浅灰底色（`#FAFAFA`），聚焦时点亮纯白底色与品牌蓝边框。
4. **去除冗余占位符与小标题**：表单字段通常自带清晰 Label，除特殊格式引导外一律**不放置 Placeholder**；去除“物料标识”、“供货与计量”等过度分组的中文小标题。
5. **严密栅格与尺寸对齐 (Strict Grid Alignment)**：双列表单严格等宽对齐，同侧输入框宽度严格一致。
6. **零高度抖动与防拉伸 (Zero Layout Shift)**：条件渲染的操作按钮（如一键全额）或警示提示行设置**固定高度与行高**，杜绝弹窗高度上下跳动。

---

## 2. 弹窗结构与尺寸规范

### 2.1 推荐宽度规范

| 弹窗类型 | 推荐宽度 | 适用场景 |
| :--- | :--- | :--- |
| **紧凑型 (Compact)** | `440px` ~ `460px` | 新增/编辑商品档案、登记付款/退款、单据操作确认 |
| **标准型 (Standard)** | `520px` ~ `560px` | 新增定金、供货商档案维护、账户转账 |
| **宽幅型 (Wide)** | `640px` ~ `780px` | 批量选择物料/单据拾取器、带微型表格的复合弹窗 |

### 2.2 三段式外壳布局 (Shell Layout)

```
┌────────────────────────────────────────────────────────┐
│ [图标] 弹窗主标题 (15px / 650)                           │ Header (padding: 14px 20px 12px)
│        辅助说明文本 (12px / #616161)                     │
├────────────────────────────────────────────────────────┤ ── 贯穿分割线 1 (margin: 2px -20px)
│ [编号 *] (1fr)               [参考单价 *] (1fr)         │
│ [规格 *] (1fr)               [规格单位] (1fr)            │ Content (padding: 0 20px 14px)
├────────────────────────────────────────────────────────┤ ── 贯穿分割线 2 (margin: 2px -20px)
│ [计量单位 *] (标签胶囊列表)                              │
│ [供货商 *] (1fr)             [品牌] (1fr)               │
├────────────────────────────────────────────────────────┤ ── 贯穿分割线 3 (margin: 2px -20px)
│ [备注说明] (整行宽)                                     │
├────────────────────────────────────────────────────────┤ ── Footer border-top (1px solid #E0E0E0)
│ [📅 2026-08-24]                              [取消] [确定] │ Footer (padding: 12px 20px)
└────────────────────────────────────────────────────────┘
```

### 2.3 外壳 CSS Token

```css
/* 弹窗根容器 */
:deep(.p-dialog) {
  border-radius: var(--fui-radius-lg, 8px) !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  box-shadow: var(--fui-shadow-dialog) !important;
  border: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
  overflow: hidden !important;
}

/* 头部 */
:deep(.p-dialog-header) {
  padding: 14px 20px 12px 20px !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  border-bottom: none !important;
}

/* 内容区 (注意 overflow-x: hidden 以配合贯穿分割线) */
:deep(.p-dialog-content) {
  padding: 0 20px 14px 20px !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  overflow-x: hidden !important;
}

/* 底部操作栏 */
:deep(.p-dialog-footer) {
  padding: 12px 20px !important;
  background: var(--fui-neutral-bg-1, #FFFFFF) !important;
  border-top: 1px solid var(--fui-stroke-2, #E0E0E0) !important;
}
```

---

## 3. 贯穿分割线规范 (Edge-to-Edge Divider)

贯穿分割线是弹窗内部区域划分的核心手段：

### 3.1 CSS 实现

```css
.g-divider,
.fui-divider {
  height: 1px;
  background-color: var(--fui-stroke-2, #E0E0E0);
  margin: 2px -20px;
  width: calc(100% + 40px);
  border: none;
  flex-shrink: 0;
}
```

### 3.2 分割线使用原则
1. **标题与首行字段间**：必须有一条分割线隔开标题区与输入区；
2. **逻辑区块之间**：按业务自然分段（如：物料基础信息 ── 供货计量信息 ── 备注），无需放置额外中文分组标题；
3. **底部操作栏前**：由 `.p-dialog-footer` 的 `border-top` 自然承接。

---

## 4. 表单与输入控件规范 (Filled Subtle Controls)

### 4.1 状态机与配色

| 状态 (State) | Background | Border | Text | Box-Shadow |
| :--- | :--- | :--- | :--- | :--- |
| **静止 (Rest)** | `var(--fui-neutral-bg-2, #FAFAFA)` | `1px solid var(--fui-stroke-2, #E0E0E0)` | `#242424` | `none` |
| **悬停 (Hover)** | `var(--fui-neutral-bg-3, #F5F5F5)` | `1px solid var(--fui-stroke-1, #D1D1D1)` | `#242424` | `none` |
| **聚焦 (Focus)** | `var(--fui-neutral-bg-1, #FFFFFF)` | `1px solid var(--fui-brand, #0F6CBD)` | `#242424` | `none` (严禁大光晕) |
| **错误 (Invalid)** | `var(--fui-neutral-bg-1, #FFFFFF)` | `1px solid var(--fui-status-danger-fg, #BC1010)` | `#242424` | `none` |
| **禁用 (Disabled)**| `var(--fui-neutral-bg-4, #F0F0F0)` | `1px solid var(--fui-stroke-2, #E0E0E0)` | `#A6A6A6` | `none` |

### 4.2 统一字重层级规范 (Typography & Font Weight Hierarchy)

为了确保弹窗在浅灰微底色下的可读性与精致质感，严格遵循以下字重阶梯：

- **输入控件填入内容（Input / Number / Select / Textarea / DatePicker）**：统一为 **`font-weight: 500`（Medium 中等体）**。使录入文字既饱满清晰、不发虚，又不会因 600（Semibold）导致大面积文本加粗厚重；
- **字段标签（Form Label）**：`font-weight: 600`（Semibold，12px，`#424242`），形成清晰的元数据锚点；
- **弹窗主标题（Dialog Title）**：`font-weight: 650`（15px，`#242424`）；
- **操作按钮（Button Text）**：`font-weight: 600`（13px）。

### 4.3 统一输入控件覆盖样式 (PrimeVue Controls)

```css
/* InputText & InputNumber */
:deep(.p-inputtext),
:deep(.p-inputnumber-input) {
  height: 32px;
  background: var(--fui-neutral-bg-2, #FAFAFA);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  color: var(--fui-text-1, #242424);
  font-size: 13px;
  font-weight: 500;
  padding: 0 10px;
  transition: all 80ms ease;
  width: 100%;
}
:deep(.p-inputtext:hover),
:deep(.p-inputnumber-input:hover) {
  background: var(--fui-neutral-bg-3, #F5F5F5);
  border-color: var(--fui-stroke-1, #D1D1D1);
}
:deep(.p-inputtext:focus),
:deep(.p-inputnumber-input:focus) {
  background: var(--fui-neutral-bg-1, #FFFFFF);
  border-color: var(--fui-brand, #0F6CBD);
  outline: none;
  box-shadow: none;
}

/* Textarea 多行文本 */
:deep(.p-textarea) {
  background: var(--fui-neutral-bg-2, #FAFAFA);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  color: var(--fui-text-1, #242424);
  font-size: 13px;
  font-weight: 500;
  padding: 8px 10px;
  transition: all 80ms ease;
  width: 100%;
  line-height: 1.45;
}

/* Select & AutoComplete 触发容器与文本 */
:deep(.p-select),
:deep(.p-autocomplete) {
  height: 32px;
  background: var(--fui-neutral-bg-2, #FAFAFA);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  border-radius: var(--fui-radius-md, 4px);
  transition: all 80ms ease;
  width: 100%;
}
:deep(.p-select .p-select-label),
:deep(.p-autocomplete .p-inputtext) {
  font-size: 13px;
  font-weight: 500;
  color: var(--fui-text-1, #242424);
}
:deep(.p-select:hover),
:deep(.p-autocomplete:hover) {
  background: var(--fui-neutral-bg-3, #F5F5F5);
  border-color: var(--fui-stroke-1, #D1D1D1);
}
:deep(.p-select:focus-within),
:deep(.p-autocomplete:focus-within) {
  background: var(--fui-neutral-bg-1, #FFFFFF);
  border-color: var(--fui-brand, #0F6CBD);
}
```

---

## 5. 双列网格与对齐规范 (2-Column Grid)

### 5.1 网格结构

```css
.g-row-2col,
.fui-row-2col {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  align-items: start;
}
```

### 5.2 对齐准则
- 左列控件（如：`编号`、`规格`、`供货商`）宽度必须 100% 贴合左列；
- 右列控件（如：`参考单价`、`规格单位分段按钮`、`品牌`）宽度必须 100% 贴合右列；
- 分段控制组（如 `mm / cm / m / 无`）设为 `width: 100%; display: flex;`，各按钮 `flex: 1` 均分宽度。

---

## 6. 下拉浮层项规范 (Dropdown Options)

1. **单行统一高度**：下拉选项必须为标准单行（高度 30px ~ 34px），**不要展示次要地址/长电话等会导致多行撑高的元数据**；
2. **类型胶囊右对齐**：名称靠左截断，类型标签（如「厂家」「经销商」）使用 `margin-left: auto; flex-shrink: 0;` 靠右对齐。

```html
<template #option="{ option }">
  <div class="g-supplier-opt">
    <span class="g-supplier-opt-name">{{ option.name }}</span>
    <span v-if="option.type" class="g-supplier-opt-tag">{{ supplierTypeLabel(option.type) }}</span>
  </div>
</template>
```

```css
.g-supplier-opt {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  min-width: 0;
  padding: 2px 0;
}
.g-supplier-opt-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--fui-text-1, #242424);
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.g-supplier-opt-tag {
  font-size: 10.5px;
  padding: 0 6px;
  height: 18px;
  border-radius: var(--fui-radius-sm, 2px);
  background: var(--fui-neutral-bg-4, #F0F0F0);
  color: var(--fui-text-2, #424242);
  border: 1px solid var(--fui-stroke-2, #E0E0E0);
  margin-left: auto;
  flex-shrink: 0;
}
```

---

## 7. 防抖动与防拉伸规范 (Anti-Layout-Shift)

当弹窗内有**动态出现/消失**的元素时（如操作按钮、超额警示、校验错误），必须预设固定容器高度，防止高度跳动：

```css
/* 标题栏操作区：固定高度 26px */
.fui-amount-hd {
  height: 26px;
  min-height: 26px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

/* 提示文本行：固定高度 18px */
.fui-amount-hint {
  height: 18px;
  min-height: 18px;
  line-height: 18px;
  display: flex;
  align-items: center;
  font-size: 11.5px;
  overflow: hidden;
}
.hint-tip, .hint-warn, .hint-return {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  line-height: 18px;
  white-space: nowrap;
}
```

---

## 8. 弹窗标准 Vue 3 模板参考 (Boilerplate)

```html
<script setup lang="ts">
import { ref } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import Select from 'primevue/select'

const props = defineProps<{ visible: boolean }>()
const emit = defineEmits<{ 'update:visible': [val: boolean]; save: [] }>()
</script>

<template>
  <Dialog
    :visible="props.visible"
    modal
    :style="{ width: '440px', maxWidth: 'calc(100vw - 32px)' }"
    :draggable="false"
    class="fui-dialog"
    @update:visible="emit('update:visible', $event)"
  >
    <!-- ── Header ── -->
    <template #header>
      <div class="g-header">
        <div class="g-header-badge">
          <FluentIcon name="edit" :size="18" />
        </div>
        <div class="g-header-text">
          <div class="g-title">弹窗标题</div>
          <p class="g-desc">弹窗简短辅助说明文字</p>
        </div>
      </div>
    </template>

    <!-- ── Body ── -->
    <div class="g-body">
      <!-- 贯穿分割线 1 -->
      <div class="g-divider" role="separator"></div>

      <!-- 第一组字段 -->
      <div class="g-section">
        <div class="g-row-2col">
          <div class="g-field">
            <label class="g-label">字段一 <span class="g-req">*</span></label>
            <InputText class="g-input" autofocus />
          </div>
          <div class="g-field">
            <label class="g-label">字段二 <span class="g-req">*</span></label>
            <InputNumber class="g-input" />
          </div>
        </div>
      </div>

      <!-- 贯穿分割线 2 -->
      <div class="g-divider" role="separator"></div>

      <!-- 第二组字段 -->
      <div class="g-section">
        <div class="g-row-2col">
          <div class="g-field">
            <label class="g-label">下拉选项</label>
            <Select class="g-input" />
          </div>
          <div class="g-field">
            <label class="g-label">关联项</label>
            <Select class="g-input" />
          </div>
        </div>
      </div>
    </div>

    <!-- ── Footer ── -->
    <template #footer>
      <div class="g-footer">
        <button type="button" class="g-btn g-btn-sec" @click="emit('update:visible', false)">取消</button>
        <button type="button" class="g-btn g-btn-pri" @click="emit('save')">
          <FluentIcon name="checkmark-circle" :size="14" />
          <span>确认保存</span>
        </button>
      </div>
    </template>
  </Dialog>
</template>
```
