(() => {
  "use strict";

  const BUTTON_ID = "lk361-sales-pdf-exporter";
  const NOTICE_ID = "lk361-sales-pdf-notice";
  const SALES_ROOT_SELECTOR = ".view.SaleOrderBill:not(.dijitHidden)";

  const detailColumns = [
    { field: "lkrowno", title: "序号", className: "center", width: "5%" },
    { field: "gfullname", title: "商品名称", width: "18%" },
    { field: "gcode", title: "货号", width: "13%" },
    { field: "spec", title: "规格", width: "10%" },
    { field: "pattern", title: "色号", width: "8%" },
    { field: "mufullname", title: "单位", className: "center", width: "6%" },
    { field: "mqty", title: "数量", className: "number", width: "7%" },
    { field: "mprice", title: "单价", className: "number", width: "8%" },
    { field: "totalmoney", title: "金额", className: "number", width: "10%" },
    { field: "mweight", title: "重量(kg)", className: "number", width: "7%" },
    { field: "remark", title: "备注", width: "8%" }
  ];

  const headerFields = [
    ["单据编号", "billcode"],
    ["客户", "dfullname"],
    ["发货仓库", "soutfullname"],
    ["经手人", "cfullname"],
    ["部门", "bfullname"],
    ["单据日期", "billdate"],
    ["收货人", "contactor"],
    ["收款账户", "afullname1"],
    ["收款金额", "money1"],
    ["单据备注", "remark"]
  ];

  const cleanText = (value) => String(value || "").replace(/\s+/g, " ").trim();
  const escapeHtml = (value) => String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");

  function activeSalesRoot() {
    return Array.from(document.querySelectorAll(SALES_ROOT_SELECTOR)).find((root) => {
      return root.getClientRects().length > 0 && !root.closest(".dijitHidden");
    }) || null;
  }

  function inputValue(root, name) {
    const inputs = Array.from(root.querySelectorAll(`[name="${name}"]`));
    if (!inputs.length) return "";
    const preferred = inputs.find((input) => input.offsetParent !== null) || inputs[0];
    return cleanText(preferred.value);
  }

  function cellValue(row, field) {
    const cell = row.querySelector(`.field-${field}`);
    if (!cell) return "";
    const editor = cell.querySelector("input, textarea, select");
    return cleanText(editor ? editor.value : cell.textContent);
  }

  function readRows(root) {
    const grid = root.querySelector('[role="grid"]');
    if (!grid) return { rows: [], summary: {} };

    const seen = new Set();
    const rows = Array.from(grid.querySelectorAll('.dgrid-row[role="row"]'))
      .map((row) => ({
        id: row.id || `${cellValue(row, "lkrowno")}-${cellValue(row, "gfullname")}`,
        values: Object.fromEntries(detailColumns.map((column) => [column.field, cellValue(row, column.field)]))
      }))
      .filter(({ id, values }) => {
        if (!values.gfullname || seen.has(id)) return false;
        seen.add(id);
        return true;
      });

    const summaryRow = grid.querySelector('.dgrid-footer [role="row"], .summary-row');
    const summary = summaryRow ? {
      mqty: cellValue(summaryRow, "mqty"),
      totalmoney: cellValue(summaryRow, "totalmoney"),
      mweight: cellValue(summaryRow, "mweight")
    } : {};

    return { rows, summary };
  }

  function collectSalesData(root) {
    const header = headerFields
      .map(([label, name]) => ({ label, value: inputValue(root, name) }))
      .filter(({ value }) => value);
    const { rows, summary } = readRows(root);

    return {
      billCode: inputValue(root, "billcode") || "销售出库单",
      header,
      rows,
      summary,
      generatedAt: new Date().toLocaleString("zh-CN", { hour12: false })
    };
  }

  function renderDocument(data) {
    const headerHtml = data.header.map(({ label, value }) => `
      <div class="field"><span class="field-label">${escapeHtml(label)}</span><span>${escapeHtml(value)}</span></div>`).join("");

    const columnHtml = detailColumns.map((column) => `
      <th style="width:${column.width}" class="${column.className || ""}">${escapeHtml(column.title)}</th>`).join("");

    const rowHtml = data.rows.map(({ values }) => `
      <tr>${detailColumns.map((column) => `<td class="${column.className || ""}">${escapeHtml(values[column.field])}</td>`).join("")}</tr>`).join("");

    const summaryHtml = data.summary.totalmoney || data.summary.mqty || data.summary.mweight ? `
      <div class="summary">
        ${data.summary.mqty ? `<span>合计数量：<b>${escapeHtml(data.summary.mqty)}</b></span>` : ""}
        ${data.summary.mweight ? `<span>合计重量：<b>${escapeHtml(data.summary.mweight)}</b> kg</span>` : ""}
        ${data.summary.totalmoney ? `<span>合计金额：<b>￥${escapeHtml(data.summary.totalmoney)}</b></span>` : ""}
      </div>` : "";

    return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>销售出库单_${escapeHtml(data.billCode)}</title>
  <style>
    @page { size: A4 landscape; margin: 8mm; }
    * { box-sizing: border-box; }
    body { margin: 0; color: #111827; font-family: "Microsoft YaHei", "PingFang SC", Arial, sans-serif; font-size: 10px; }
    h1 { margin: 0; font-size: 20px; font-weight: 700; letter-spacing: .06em; text-align: center; }
    .subtitle { margin: 5px 0 12px; color: #4b5563; text-align: center; }
    .header-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 6px 12px; margin-bottom: 10px; padding: 8px 10px; border: 1px solid #cbd5e1; background: #f8fafc; }
    .field { min-width: 0; overflow-wrap: anywhere; }
    .field-label { margin-right: 4px; color: #475569; }
    table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    th, td { border: 1px solid #94a3b8; padding: 5px 4px; overflow-wrap: anywhere; vertical-align: top; }
    th { background: #e0f2fe; color: #0f172a; font-weight: 700; text-align: left; }
    .center { text-align: center; }
    .number { text-align: right; white-space: nowrap; }
    .summary { display: flex; justify-content: flex-end; gap: 18px; margin-top: 9px; font-size: 11px; }
    .footer { margin-top: 12px; color: #64748b; font-size: 9px; text-align: right; }
    @media print { .no-print { display: none; } }
  </style>
</head>
<body>
  <h1>销售出库单</h1>
  <div class="subtitle">单据编号：${escapeHtml(data.billCode)}</div>
  <section class="header-grid">${headerHtml}</section>
  <table>
    <thead><tr>${columnHtml}</tr></thead>
    <tbody>${rowHtml}</tbody>
  </table>
  ${summaryHtml}
  <div class="footer">本文件由“来肯云商销售单导出 PDF”在本机生成 · ${escapeHtml(data.generatedAt)}</div>
</body>
</html>`;
  }

  function showNotice(message) {
    document.getElementById(NOTICE_ID)?.remove();
    const notice = document.createElement("div");
    notice.id = NOTICE_ID;
    notice.textContent = message;
    document.body.appendChild(notice);
    window.setTimeout(() => notice.remove(), 4200);
  }

  function exportCurrentSalesBill() {
    const root = activeSalesRoot();
    if (!root) {
      showNotice("请先打开一张销售出库单，再导出 PDF。");
      return;
    }

    const data = collectSalesData(root);
    if (!data.rows.length) {
      showNotice("未读到商品明细；请确认当前单据已加载完成后再试。");
      return;
    }

    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      showNotice("浏览器阻止了打印页面，请允许此网站打开弹窗后重试。");
      return;
    }

    printWindow.document.open();
    printWindow.document.write(renderDocument(data));
    printWindow.document.close();

    window.setTimeout(() => {
      printWindow.focus();
      printWindow.print();
    }, 250);
  }

  function findPrintAnchor(root) {
    const printControl = Array.from(root.querySelectorAll('[role="button"]')).find((element) => {
      const text = cleanText(element.textContent);
      return text.includes("打印(F8)") || text === "打印";
    });
    return printControl?.closest(".dijitButton") || printControl || null;
  }

  function mountExportButton() {
    const root = activeSalesRoot();
    const existing = document.getElementById(BUTTON_ID);
    if (!root) {
      existing?.remove();
      return;
    }
    if (existing && root.contains(existing)) return;
    existing?.remove();

    const anchor = findPrintAnchor(root);
    if (!anchor) return;

    const wrapper = document.createElement("span");
    wrapper.id = BUTTON_ID;
    wrapper.className = "dijit dijitReset dijitInline";
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "导出 PDF";
    button.title = "将当前销售出库单整理后保存为 PDF";
    button.addEventListener("click", () => {
      button.disabled = true;
      button.textContent = "正在生成…";
      try {
        exportCurrentSalesBill();
      } finally {
        window.setTimeout(() => {
          button.disabled = false;
          button.textContent = "导出 PDF";
        }, 500);
      }
    });
    wrapper.appendChild(button);
    anchor.insertAdjacentElement("afterend", wrapper);
  }

  let mountTimer = 0;
  const scheduleMount = () => {
    window.clearTimeout(mountTimer);
    mountTimer = window.setTimeout(mountExportButton, 150);
  };

  scheduleMount();
  new MutationObserver(scheduleMount).observe(document.documentElement, { childList: true, subtree: true });
  window.setInterval(mountExportButton, 2000);
})();
