# Approved Direction

## User Instruction (Verbatim)

> @[design-demos/purchase-bottom-dock/code.html] 你基于这个demo来修改。1.把录入区移到过滤器下面。2.顶部左侧做统计bar右侧的OVERVIEW/STOCK/REPORTS依次改为进货管理/采购管理切换的页签。3.把页面整体样式按照项目真实样子还原。

## Confirmed Requirements

1. **Entry Panel Placement**: Move the entry form (`PurchaseEntryPanel`) from the bottom dock to directly **below the filter bar** (`PurchaseFilterPanel`) and above the main records table.
2. **Top Header Bar**:
   - **Left**: `SalesOrderView.vue`-style horizontal statistics bar (`.sk-chips` with `1px × 14px` vertical dividers), dynamically switching metrics between 「进货管理」 and 「采购管理」.
   - **Right**: Replace `OVERVIEW / STOCK / REPORTS` with 「进货管理」 / 「采购管理」 switching tabs (`PageTabs` underline style), paired with `导出 Excel` and `新建采购单` actions.
3. **Real Project Visual Fidelity**: Restore the entire page styling to match AIO DataCenter's real light design system (`src/styles/fluent-tokens.css`, `src/components/layout/AppSidebar.vue`, `src/components/layout/AppTopBar.vue`, `src/components/stock/stock-page.css`, `src/components/purchase/purchase-list.css`, `PurchaseEntryPanel.vue`, `PurchaseRecordsTable.vue`, `PurchaseOrderTable.vue`, `FilterBar.vue`, `SegFilter.vue`).
