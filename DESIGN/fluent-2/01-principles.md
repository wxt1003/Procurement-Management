# 01 - Fluent 2 设计理念与核心原则

Microsoft Fluent 2 是微软新一代跨平台设计系统，旨在打造直观、自然、高效、可访问的现代化体验。

---

## 核心设计支柱 (Design Pillars)

### 1. 自然融合 (Natural on every platform)
- **跨平台一致性**：在 Web、Windows、macOS、iOS 和 Android 之间保持统一的设计 DNA，同时契合原生平台的交互直觉。
- **环境自适应**：在桌面鼠标/键盘环境下支持紧凑高密度布局，在触控环境下支持更大触摸目标。

### 2. 凝聚统一 (Cohesive)
- **Token 驱动架构**：所有颜色、间距、字体、圆角和投影全部由 Design Tokens 统一驱动。
- **组件行为标准化**：按钮、输入框、下拉框、表格的 Hover/Focus/Active 状态遵循统一的物理动效与光学视觉反馈。

### 3. 可访问性优先 (Accessible & Intentional)
- **高对比度保证**：浅色与深色主题均默认满足 WCAG 2.1 AA 级（文本对比度 >= 4.5:1，UI 组件 >= 3:1）。
- **双层焦点指示器 (Dual-layer Focus Ring)**：键盘导航时提供高可见度的双层对比焦点环。
- **屏幕阅读器无缝衔接**：完备的 ARIA Landmarks、Role 属性与动态区域 (Live Regions)。

### 4. 克制与内容为中心 (Intentional & Content-first)
- **去除视觉干扰**：弱化不必要的重边框和重阴影，使用柔和的 1px 细描边与多级中性背景层。
- **信息层级分明**：通过清晰的字阶比例 (Type Ramp) 和有意义的状态颜色突出业务关键数据。
