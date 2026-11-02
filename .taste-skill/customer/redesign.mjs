import { readFileSync, writeFileSync, existsSync } from 'node:fs'

const target = 'specs/002-inventory/prototypes/customer-view-v1.html'
const backup = '.taste-skill/customer/original.html'
let html = readFileSync(target, 'utf8')
if (!existsSync(backup)) writeFileSync(backup, html)
function replaceOnce(before, after) {
  if (!html.includes(before)) throw new Error('Missing expected markup: ' + before.slice(0, 100))
  html = html.replace(before, after)
}
html = html.replace(/<style>[\s\S]*?<\/style>/, '<style>\n' + readFileSync('.taste-skill/customer/redesign.css', 'utf8') + '\n</style>')
replaceOnce('客户档案（客户往来管理）· 优化版 demo', '客户往来管理 · 客户档案与应收核对')
replaceOnce('统一管理客户档案、工地送货账本及往来款项流水', '按客户汇总欠款，关联送货地址与往来流水')
replaceOnce('      <div class="stat-chips" id="statChips"></div>\r\n', '')
replaceOnce('🌗 暗色', '切换暗色')
replaceOnce('<i data-icon="flash" data-size="14"></i><span>新建客户档案</span>', '<i data-icon="add" data-size="14"></i><span>新建客户</span>')
replaceOnce('    <div class="aging-strip" role="group" aria-label="账龄分档筛选" id="agingStrip"></div>',
  '    <section class="receivables-overview" aria-label="活跃客户待收概况">\n      <div class="stat-chips" id="statChips"></div>\n      <div class="aging-strip" role="group" aria-label="账龄分档筛选" id="agingStrip"></div>\n    </section>')
replaceOnce('id="searchInput" placeholder=', 'id="searchInput" aria-label="搜索客户、电话、工地地址或收货人" placeholder=')
replaceOnce('搜索客户姓名、电话、工地地址或收货人…', '客户、电话、工地地址或收货人')
replaceOnce('      <span id="clearFilterSlot"></span>\r\n      <span class="customer-filters-summary tnum" id="filterSummary"></span>',
  '      <label class="mobile-sort">排序<select id="mobileSort" aria-label="客户排序方式"><option value="debt:desc">欠款由高到低</option><option value="debt:asc">欠款由低到高</option><option value="age:desc">账龄由长到短</option><option value="age:asc">账龄由短到长</option></select></label>')
replaceOnce('    <!-- 4. 客户主表格 + 分页 -->', '    <div class="filter-result-row"><h2 class="list-heading">客户档案</h2><div class="list-heading-tools"><span id="clearFilterSlot"></span><span class="customer-filters-summary tnum" id="filterSummary"></span></div></div>\n\n    <!-- 4. 客户主表格 + 分页 -->')
replaceOnce('<table class="customer-table">', '<table class="customer-table" aria-label="客户往来档案">')
html = html.replace(/<th class="col-/g, '<th scope="col" class="col-')
replaceOnce('客户名称 / 联系电话', '客户 / 联系电话')
replaceOnce('类型 / 关联工地', '类型 / 送货地址')
replaceOnce("e.currentTarget.textContent = isDark ? '☀️ 亮色' : '🌗 暗色';", "e.currentTarget.textContent = isDark ? '切换亮色' : '切换暗色';")

const statStart = html.indexOf("    document.getElementById('statChips').innerHTML =")
const statEnd = html.indexOf("    document.getElementById('agingStrip')", statStart)
if (statStart < 0 || statEnd < 0) throw new Error('Summary renderer not found')
html = html.slice(0, statStart) + `    document.getElementById('statChips').innerHTML =
      '<div class="stat-chip" title="活跃客户的待收款项总额"><span class="stat-label">待收欠款总额</span><span class="stat-value is-amount tnum">' + fmtAmount(d.totalDebt) + '</span></div>' +
      '<button type="button" class="stat-chip is-clickable' + (state.filters.onlyDebt ? ' is-active' : '') + '" data-toggle-debtors aria-pressed="' + state.filters.onlyDebt + '" title="筛选有欠款的客户"><span class="stat-label">待收客户</span><span><span class="stat-value tnum">' + d.debtors.length + '</span><span class="stat-unit">位</span></span></button>' +
      '<div class="stat-chip"><span class="stat-label">客户总数</span><span><span class="stat-value tnum">' + d.list.length + '</span><span class="stat-unit">位</span></span></div>' +
      '<div class="stat-chip"><span class="stat-label">送货地址账本</span><span><span class="stat-value tnum">' + d.list.reduce((s, c) => s + c.activeLedgers, 0) + '</span><span class="stat-unit">个</span></span></div>';

` + html.slice(statEnd)
replaceOnce("<span class=\"aging-card-head\"><span class=\"aging-dot\"></span>", '<span class="aging-card-head">')

const ageRow = html.split('\n').find(line => line.includes("'<td class=\"col-age\"><div class=\"bar-cell\""))
const debtRow = html.split('\n').find(line => line.includes("'<td class=\"col-debt\"><div class=\"bar-cell debt-cell\""))
if (!ageRow || !debtRow) throw new Error('Row renderer not found')
replaceOnce(ageRow, `        '<td class="col-age"><span class="age-chip ' + chip.cls + '">' + chip.text + '</span></td>' +`)
replaceOnce(debtRow, `        '<td class="col-debt"><span class="row-amount tnum ' + amountClass(c.totalDebt) + '">' + fmtAmount(c.totalDebt) + '</span></td>' +`)
replaceOnce("String(start + i + 1).padStart(2, '0')", 'String(start + i + 1)')
replaceOnce("const key = btn.dataset.sort;", "const key = btn.dataset.sort;")
replaceOnce("    const q = state.filters.search.trim().toLowerCase();\r\n    const start =", "    document.getElementById('mobileSort').value = state.sortKey + ':' + state.sortDir;\n    const q = state.filters.search.trim().toLowerCase();\r\n    const start =")
replaceOnce("  document.getElementById('tableFooter').addEventListener('click', e => {", `  document.getElementById('mobileSort').addEventListener('change', e => setFilter(() => {
    const [key, dir] = e.target.value.split(':'); state.sortKey = key; state.sortDir = dir;
  }));
  document.getElementById('typeSegment').addEventListener('keydown', e => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const buttons = [...e.currentTarget.querySelectorAll('[data-type]')];
    const index = buttons.indexOf(document.activeElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : (index + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
    e.preventDefault(); const value = buttons[next].dataset.type;
    setFilter(() => { state.filters.type = value; });
    e.currentTarget.querySelector('[data-type="' + value + '"]')?.focus();
  });
  document.getElementById('tableFooter').addEventListener('click', e => {`)
replaceOnce("    if (e.key !== 'Enter') return;\r\n    const row =", "    if (e.key !== 'Enter' || e.target.closest('button')) return;\r\n    const row =")
replaceOnce("'<li><a class=\"p-menu-item-link\" data-action=\"'", "'<li><button type=\"button\" class=\"p-menu-item-link\" data-action=\"'")
replaceOnce("'</span></a></li>'", "'</span></button></li>'")
writeFileSync(target, html)
console.log('Customer HTML redesigned; existing dataset, compute, filters and callbacks retained')
