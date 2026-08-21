# 05 - 无障碍设计与实现指南 (Accessibility / A11y)

Fluent 2 严格遵循 **WCAG 2.1 AA** 标准。

---

## 核心无障碍规范清单

### 1. 表单 Label 关联
- 所有的表单项必须具有 `<label for="field-id">`。
- PrimeVue 控件必须配置 `id="field-id"` 或 `inputId="field-id"`。

### 2. 页面地标 (Landmarks)
- 页面核心容器：`<main role="main" aria-label="工作台">`
- 统计区块：`<section role="region" aria-label="统计指标">`
- 表单卡片分组：`<section role="group" aria-label="分组名称">`
- 可横向滚动的表格容器：`tabindex="0" role="region" aria-label="数据表格"`

### 3. 异步状态与读屏播报
- 错误提示横幅：`role="alert" aria-live="assertive"`
- 状态反馈栏/自动保存提示：`role="status" aria-live="polite"`
- 进度条：`role="progressbar" aria-valuenow="50" aria-valuemin="0" aria-valuemax="100"`

### 4. 减弱动态设置
```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
}
```
