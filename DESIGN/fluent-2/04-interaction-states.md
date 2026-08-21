# 04 - 交互状态与焦点环规范

## 1. 状态生命周期 (States Machine)

```mermaid
flowchart LR
    Rest -->|Hover| HoverState[Hover]
    HoverState -->|Press| PressedState[Pressed / Active]
    PressedState -->|Focus| FocusState[Focus-Visible]
    Rest -->|Disabled| DisabledState[Disabled]
    Rest -->|Async| LoadingState[Loading / Spinner]
```

---

## 2. 双层高对比焦点环 (Dual-layer Focus Ring)

在 Fluent 2 中，焦点指示器必须使用双层高对比环，保证在任何底色（浅色、深色、彩色）上均有超强辨识度：

```css
:focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1, #000000) !important;
  outline-offset: 1px !important;
  box-shadow: 0 0 0 3px var(--fui-stroke-focus-2, #FFFFFF) !important;
}

/* 深色模式反转 */
.dark :focus-visible,
[data-theme="dark"] :focus-visible {
  outline: 2px solid var(--fui-stroke-focus-1, #FFFFFF) !important;
  box-shadow: 0 0 0 3px var(--fui-stroke-focus-2, #000000) !important;
}
```

---

## 3. 拖拽占位反馈 (Drag & Drop Ghost)

看板拖拽与行拖拽占位符必须采用柔和的品牌色虚线边框与浅底：

```css
.fui-drag-ghost {
  opacity: 0.85;
  border: 1px dashed var(--fui-brand) !important;
  background: var(--fui-brand-subtle) !important;
  box-shadow: var(--fui-shadow-flyout) !important;
}
```
