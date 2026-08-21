# 03 - 核心组件设计规范 (Component Specifications)

## 1. 输入框体系 (Inputs)

### 尺寸标准
- 桌面端 Standard 高度：`32px`，内边距 `0 9px`。
- 圆角：`--fui-radius-md` (4px)。
- 边框：`1px solid var(--fui-stroke-1)`。

### ⚠️ 输入内容与 Placeholder 一致性准则
- **必须保证**：`input` 输入内容字体大小与 `::placeholder` 字体大小完全一致（同为 `13px` 或 `14px`）。
- **禁止**：已输入内容为 14px，未输入 Placeholder 为 12px。
- **状态区分**：仅通过文本颜色（`--fui-text-1` vs `--fui-text-3`）区分。

```css
.fui-input {
  width: 100%;
  height: 32px;
  padding: 0 9px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font-size: 13px;
  font-weight: 400;
  outline: none;
  transition: border-color 0.12s ease;
}

.fui-input::placeholder {
  color: var(--fui-text-3);
  font-size: 13px; /* 必须同为 13px */
  font-weight: 400;
}
```

---

## 2. 按钮 (Buttons)

| 变体 | 背景色 | 边框色 | 文字色 | 字重 |
| :--- | :--- | :--- | :--- | :--- |
| **Primary** | `var(--fui-brand)` | `var(--fui-brand)` | `var(--fui-on-brand)` | 600 |
| **Secondary** | `var(--fui-neutral-bg-1)` | `var(--fui-stroke-1)` | `var(--fui-text-1)` | 600 |
| **Subtle** | `transparent` | `transparent` | `var(--fui-text-1)` | 400/600 |
| **Danger** | `var(--fui-status-danger-bg)` | `var(--fui-status-danger-stroke)` | `var(--fui-status-danger-fg)` | 600 |

---

## 3. 对话框 (Dialog / Modal)

- **黄金宽度**：
  - 400px (确认弹窗)
  - 520px ~ 560px (标准表单弹窗)
  - 720px ~ 880px (复杂数据选取框)
- **三段式结构**：
  - Header: `padding: 14px 20px 12px;` + 下分割线 + 15px 标题
  - Content: `padding: 16px 20px;` + `--fui-neutral-bg-3` 浅底 + 嵌套分组卡片
  - Footer: `padding: 12px 20px;` + 上分割线 + 右侧主副按钮对齐

---

## 4. 表格 (DataGrid / Table)

- 表头高度 `32px`，底色 `--fui-neutral-bg-4`，文字 12px 600。
- 数据行高度 `36px`（紧凑 32px），下边框 `1px solid --fui-stroke-2`。
- 悬停行：`--fui-neutral-hover`。
- 选中行：`--fui-neutral-selected`。
- 数值/金额列：靠右对齐，启用 `tabular-nums`。
