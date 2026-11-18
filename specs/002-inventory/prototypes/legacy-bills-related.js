/* Related-document prototype only. Current-system records below are synthetic;
   legacy records and legacy goods prices use the existing archived sample. */
(() => {
  const D = window.LEGACY
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  const money = value => Number(value ?? 0).toLocaleString('zh-CN', { style: 'currency', currency: 'CNY' })
  const norm = value => String(value ?? '').replace(/\s+/g, '')
  const phoneOf = value => String(value ?? '').split(/[/,，、;；]+/).map(p => p.replace(/\D/g, '')).sort((a, b) => b.length - a.length)[0] || ''
  const types = { 601: '出库', 602: '退货', 603: '换货' }
  const customers = [
    { key: 'xia', label: '夏女士 · 新旧都有', cust: '零售', walk: true, recipient: '夏女士', phone: '13883660319', addr: '中央公园懿颂5栋3单元1-2', customerId: 1, ledgerId: 1 },
    { key: 'bai', label: '白老师 · 电话匹配', cust: '零售', walk: true, recipient: '白老师', phone: '15618479206', addr: '御景湖山璟樾10-14-4', customerId: 1, ledgerId: 1 },
    { key: 'yd', label: '鱼洞1+1 · 多个地址', cust: '鱼洞1+1', walk: false, recipient: '张师傅', phone: '13912345678', addr: '鱼洞1+1 一店装修工地', customerId: 31, ledgerId: 3101 },
    { key: 'new', label: '刘先生 · 仅本系统', cust: '零售', walk: true, recipient: '刘先生', phone: '13900001111', addr: '龙湖春森彼岸3-8-2', customerId: 1, ledgerId: 1 },
    { key: 'none', label: '赵女士 · 无记录', cust: '零售', walk: true, recipient: '赵女士', phone: '13900002222', addr: '两江新宸云顶9栋8-2', customerId: 1, ledgerId: 1 },
    { key: 'empty', label: '尚未填写电话 / 地址', cust: '零售', walk: true, recipient: '', phone: '', addr: '', customerId: 1, ledgerId: 1 },
  ]
  function contextOf(c) {
    return { phone: c.phone, addr: c.addr, cust: c.walk ? '' : c.cust, walk: c.walk,
      customerId: c.customerId, ledgerId: c.ledgerId, currentId: '1000',
      label: c.recipient || (c.walk ? '散客' : c.cust), scope: 'address' }
  }
  const goods = Object.keys(D.hist).map(gid => D.bills.flatMap(b => b.lines).find(l => String(l.gid) === gid)).filter(Boolean)
  function currentBill(id, customerKey, date, config = {}) {
    const c = customers.find(c => c.key === customerKey)
    const type = config.type || 601
    const lines = [0, 1].slice(0, config.lineCount || 2).map((i) => {
      const product = goods[i]
      const amount = i ? 2 : (config.qty || 12)
      const price = i ? 85 : (config.price || 48)
      return { ...product, body: 'body0', qty: amount, price, money: amount * price,
        cost: i ? 60 : 32, costMoney: amount * (i ? 60 : 32), pattern: i ? 'DF' : 'A01',
        name: product.newCode || product.name, remark: '本系统演示明细' }
    })
    if (config.red === 2) lines.forEach(l => { l.qty *= -1; l.money *= -1; l.costMoney *= -1 })
    const status = config.status || 'POSTED'
    return { billid: id, key: `current:${id}`, source: 'current', status,
      customerId: c.customerId, ledgerId: c.ledgerId, walk: c.walk,
      billtype: type, billdate: date, postdate: `${date} 10:30:00`,
      billcode: status === 'DRAFT' ? '草稿 · 未分配' : `${type === 602 ? 'XSTHD' : 'XSCKD'}-${date.replaceAll('-', '')}-${id}`,
      ifred: config.red || 0, partner_name: c.cust, contactor: c.recipient, phone: c.phone, addr: c.addr,
      employee: '门店经手人', creator: '门店店员', store_out: '渝北店仓库',
      settled_text: type === 602 ? '已退款' : '已付款', remark: '仅用于原型演示，不是实际业务单据',
      lines, qty_out: lines.reduce((n, l) => n + l.qty, 0), total_money: lines.reduce((n, l) => n + l.money, 0), ...config }
  }
  const current = [
    currentBill('1000', 'xia', '2026-10-21'), // The document being edited: always excluded.
    currentBill('1001', 'xia', '2026-10-20'),
    currentBill('1002', 'xia', '2026-10-19', { type: 602, qty: 2, lineCount: 1 }),
    currentBill('1003', 'xia', '2026-10-15', { phone: '13883660318', price: 46 }), // Address only; interleaves with legacy dates.
    currentBill('1004', 'xia', '2026-10-20', { status: 'DRAFT' }),
    currentBill('1005', 'xia', '2026-10-18', { status: 'VOID' }),
    currentBill('1006', 'xia', '2026-10-12', { red: 1, price: 45 }),
    currentBill('1007', 'xia', '2026-10-12', { red: 2, price: 45 }),
    currentBill('1008', 'bai', '2026-10-20', { addr: '璟樾10-14-4', lineCount: 1 }), // Phone only.
    currentBill('1009', 'yd', '2026-10-20'),
    currentBill('1010', 'yd', '2026-10-19', { ledgerId: 3102, phone: '13912345679', addr: '鱼洞1+1 二店翻新工地' }),
    currentBill('1011', 'new', '2026-10-20', { lineCount: 1 }),
    currentBill('1012', 'new', '2026-10-18', { type: 602, qty: 1, lineCount: 1 }),
  ]
  const bills = [...current, ...D.bills.map(b => ({ ...b, key: `legacy:${b.billid}`, source: 'legacy' }))]
  const isUsable = c => c && ((!c.walk && c.ledgerId) || phoneOf(c.phone).length >= 7 || norm(c.addr).length >= 6 || (c.scope === 'customer' && c.cust))
  function why(b, c) {
    if (!c) return []
    const hits = []
    if (b.source === 'current' && !c.walk && c.ledgerId && b.ledgerId === c.ledgerId) hits.push('同一地址账本')
    const phone = phoneOf(c.phone), address = norm(c.addr), oldAddress = norm(b.addr)
    if (phone.length >= 7 && String(b.phone || '').replace(/\D/g, '').includes(phone)) hits.push('电话相同')
    if (address.length >= 6 && oldAddress.length >= 6 && (address.includes(oldAddress) || oldAddress.includes(address))) hits.push('地址包含')
    if (c.scope === 'customer' && !c.walk) {
      if (b.source === 'current' && c.customerId && b.customerId === c.customerId) hits.push('同一客户')
      else if (b.source === 'legacy' && c.cust && c.cust !== '零售' && b.partner_name === c.cust) hits.push('客户名称相同')
    }
    return hits
  }
  const defaultBill = b => types[b.billtype] && b.ifred !== 2 && !['DRAFT', 'VOID'].includes(b.status)
  function countFor(c) {
    const context = contextOf(c)
    const rows = bills.filter(b => defaultBill(b) && !(b.source === 'current' && b.billid === context.currentId) && why(b, context).length)
    return { total: rows.length, current: rows.filter(b => b.source === 'current').length, legacy: rows.filter(b => b.source === 'legacy').length }
  }
  const sourceTag = b => `<span class="related-source ${b.source}">${b.source === 'current' ? '本系统' : '老系统'}</span>`
  const statusTag = b => b.ifred ? `<span class="tp tp-red">${b.ifred === 2 ? '红冲单' : '已红冲'}</span>` : b.status === 'DRAFT' ? '<span class="tp tp-x">草稿</span>' : b.status === 'VOID' ? '<span class="tp tp-red">已作废</span>' : ''
  const goodsText = b => b.lines.filter(l => l.body === 'body0').map(l => l.newCode || l.name).slice(0, 3).join('、')

  function RelatedViewer(host, opts) {
    const self = this
    const st = this.st = { seg: 'all', source: 'all', period: 'all', q: '', showRed: false, inactive: false, sel: null, tab: 'bills', gid: null, scroll: 0 }
    this.ctx = null
    this.pending = null
    this.lastCtx = null
    const priceHost = document.createElement('div')
    priceHost.className = 'related-price'
    const bridge = new opts.legacyViewer(priceHost, { compact: true })
    function visible(ignoreSource = false) {
      const q = st.q.trim().toLowerCase()
      if (self.ctx ? !isUsable(self.ctx) : q.length < 2) return []
      return bills.filter(b => {
        if (!types[b.billtype]) return false
        if (b.source === 'current' && b.billid === (self.ctx || self.lastCtx)?.currentId) return false
        if (!ignoreSource && st.source !== 'all' && st.source !== b.source) return false
        if (!st.showRed && b.ifred === 2) return false
        if (!st.inactive && ['DRAFT', 'VOID'].includes(b.status)) return false
        if (st.seg !== 'all' && String(b.billtype) !== st.seg) return false
        if (st.period === '3m' && b.billdate < '2026-07-21') return false
        if (st.period === 'year' && b.billdate < '2026-01-01') return false
        if (st.period === 'old' && b.billdate >= '2026-01-01') return false
        if (self.ctx && !why(b, self.ctx).length) return false
        if (q && ![b.billcode, b.contactor, b.partner_name, b.phone, b.addr, b.remark, ...b.lines.flatMap(l => [l.name, l.gcode, l.newCode])].join(' ').toLowerCase().includes(q)) return false
        return true
      }).sort((a, b) => b.billdate.localeCompare(a.billdate) || (b.postdate || '').localeCompare(a.postdate || '') || b.key.localeCompare(a.key))
    }
    this.total = () => visible().length
    this.open = (context, tab = 'bills', gid) => {
      this.ctx = { ...context }
      this.lastCtx = null
      this.pending = null
      Object.assign(st, { source: 'all', period: 'all', seg: 'all', q: '', showRed: false, inactive: false, sel: null, tab, scroll: 0 })
      if (gid) st.gid = String(gid)
      this.render()
    }
    this.receive = context => {
      if (JSON.stringify(this.ctx) === JSON.stringify(context)) { this.pending = null; this.render(); return }
      if (st.sel && st.tab === 'bills') { this.pending = context; this.render() }
      else this.open(context, st.tab, st.gid)
    }
    function scopeBar() {
      const c = self.ctx
      if (!c) return `<div class="related-context"><span>手动搜索 · 渝北店</span><button type="button" class="related-link" data-rematch>按当前单据匹配</button></div>`
      return `<div class="related-context">
        <div class="related-context-top"><strong>${esc(c.label)}</strong><span>渝北店</span><button type="button" class="related-link" data-manual>手动搜索</button></div>
        <div class="related-context-values">${c.phone ? `<span>电话 ${esc(c.phone)}</span>` : ''}${c.addr ? `<span title="${esc(c.addr)}">${esc(c.addr)}</span>` : ''}</div>
        <div class="related-scope"><span class="seg" role="group" aria-label="查询范围">
          <button type="button" data-scope="address" aria-pressed="${c.scope === 'address'}" class="${c.scope === 'address' ? 'on' : ''}">当前地址</button>
          ${!c.walk ? `<button type="button" data-scope="customer" aria-pressed="${c.scope === 'customer'}" class="${c.scope === 'customer' ? 'on' : ''}">整个客户</button>` : ''}</span>
          <span class="related-scope-hint">${c.walk ? '散客按电话 / 地址匹配' : c.scope === 'customer' ? '包含该客户其他地址的单据' : '同一地址账本，或电话 / 地址匹配'}</span>
        </div></div>`
    }
    function sourceBar() {
      const all = visible(true)
      return `<div class="related-sources" role="group" aria-label="单据来源">${[['all', '全部来源'], ['current', '本系统'], ['legacy', '老系统']].map(([key, label]) => {
        const n = key === 'all' ? all.length : all.filter(b => b.source === key).length
        return `<button type="button" data-source="${key}" aria-pressed="${st.source === key}" class="${st.source === key ? 'on' : ''}">${label} <span>${n}</span></button>`
      }).join('')}</div>`
    }
    function filters() {
      return `<div class="related-filters">
        <label>类型 <select data-kind>${[['all', '全部单据'], ['601', '销售出库'], ['602', '销售退货'], ['603', '老系统换货']].map(([value, label]) => `<option value="${value}" ${st.seg === value ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
        <label>日期 <select data-period>${[['all', '全部日期'], ['3m', '近 3 个月'], ['year', '2026 年'], ['old', '2025 及以前']].map(([value, label]) => `<option value="${value}" ${st.period === value ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
        <details class="related-more" ${st.moreOpen ? 'open' : ''}><summary>更多筛选${st.showRed || st.inactive ? ' · 已开启' : ''}</summary><div>
          <label><input type="checkbox" data-red ${st.showRed ? 'checked' : ''}>显示红冲单</label>
          <label><input type="checkbox" data-inactive ${st.inactive ? 'checked' : ''}>显示草稿 / 作废单</label>
        </div></details>
        <label class="related-search-label" for="related-search">${self.ctx ? '范围内搜索' : '搜索单据'}</label><input class="search" id="related-search" data-q placeholder="单号 / 联系人 / 电话 / 地址 / 编号 / 货号" value="${esc(st.q)}" type="search">
      </div>`
    }
    function cards(rows) {
      if (!rows.length) {
        const missing = self.ctx && !isUsable(self.ctx)
        const manual = !self.ctx && st.q.trim().length < 2
        return `<div class="empty related-empty"><strong>${missing ? '还没有可匹配的条件' : manual ? '输入关键词查询单据' : '没有符合条件的相关单据'}</strong>
          <p>${missing ? '填写至少 7 位电话或 6 个字的地址后，结果会跟随更新。' : manual ? '输入至少 2 个字的单号、电话、地址或商品编号。' : '可以调整日期、来源或单据类型后再查。'}</p>
          ${!missing && !manual ? `<button type="button" class="btn btn-sm" data-reset>重置筛选</button>${self.ctx && !self.ctx.walk && self.ctx.scope !== 'customer' ? '<button type="button" class="btn btn-sm" data-scope="customer">查整个客户</button>' : ''}` : ''}
        </div>`
      }
      return `<div class="cards">${rows.map(b => `<button type="button" class="crd related-card ${b.ifred || b.status === 'VOID' ? 'is-red' : ''}" data-id="${b.key}">
        <span class="l1">${sourceTag(b)}<span class="tp ${b.billtype === 601 ? 'tp-601' : b.billtype === 602 ? 'tp-602' : 'tp-x'}">${types[b.billtype]}</span><span class="related-card-code">${esc(b.billcode)}</span>${statusTag(b)}<span class="sp"></span><span class="date">${b.billdate}</span></span>
        <span class="l2"><span>${esc(b.contactor || b.partner_name || '—')}</span><span>${esc(b.phone || '')}</span><span class="related-hits">${why(b, self.ctx).map(hit => `<span class="why">${hit}</span>`).join('')}</span></span>
        <span class="related-card-address">${esc(b.addr || '未填写地址')}</span>
        <span class="l3"><span class="g">${esc(goodsText(b))}</span><span class="amt">${money(b.total_money)}</span></span>
      </button>`).join('')}</div>`
    }
    function detail(b, standalone = false) {
      const original = b.source === 'current' ? `<a class="btn btn-sm" href="?original=${encodeURIComponent(b.billid)}&amp;role=${opts.isAdmin() ? 'admin' : 'clerk'}" target="_blank" rel="noopener">打开原单 ↗</a>` : ''
      return `<div class="related-detail-source">${sourceTag(b)}<span>${b.source === 'current' ? '演示数据 · 只读' : '来肯云商 · 历史记录'}</span>${statusTag(b)}<span class="sp"></span>${standalone ? '' : original}</div>${bridge.detail(b)}`
    }
    this.showOriginal = id => {
      const b = current.find(b => b.billid === id)
      if (!b) return
      document.querySelectorAll('.pt-screen').forEach(el => el.classList.remove('active'))
      document.querySelector('.pt-tabs').hidden = true
      document.querySelector('.pt-bar h1').textContent = `${types[b.billtype]}原单预览（演示）`
      document.title = `${b.billcode} · 原单预览（演示）`
      const section = document.createElement('section')
      section.className = 'pt-screen active related-original'
      section.innerHTML = `<p class="pt-note">本系统演示原单 · 在独立页面查看，不影响正在填写的单据。</p><div class="win">${detail(b, true)}</div>`
      document.body.append(section)
    }
    this.render = () => {
      st.moreOpen = host.querySelector('.related-more')?.open ?? st.moreOpen
      const active = host.contains(document.activeElement) ? document.activeElement : null
      const focusAttribute = active?.getAttributeNames().find(a => a.startsWith('data-'))
      const focusSelector = focusAttribute ? `[${focusAttribute}="${CSS.escape(active.getAttribute(focusAttribute))}"]` : null
      const caret = active?.selectionStart
      const rows = visible()
      const selected = bills.find(b => b.key === st.sel)
      const banner = self.pending ? `<div class="related-pending"><span>开单页已切换到 <b>${esc(self.pending.label)}</b>，当前详情已保留。</span><button type="button" class="btn btn-sm" data-accept>查看新结果</button></div>` : ''
      const detailView = selected && st.tab === 'bills'
      host.innerHTML = `<div class="lg compact related-view">${scopeBar()}${banner}
        <div class="wtabs" role="group" aria-label="查询内容"><button type="button" data-tab="bills" aria-pressed="${st.tab === 'bills'}" class="${st.tab === 'bills' ? 'on' : ''}">单据 <span>${rows.length}</span></button><button type="button" data-tab="goods" aria-pressed="${st.tab === 'goods'}" class="${st.tab === 'goods' ? 'on' : ''}">商品价格 <small>老系统</small></button></div>
        ${st.tab === 'goods' ? '<div class="related-price-slot"></div>' : detailView ? `<div class="lg-detail related-detail">${detail(selected)}</div>` : `${sourceBar()}${filters()}<div class="lg-list">${cards(rows)}</div>`}
        <div class="related-footer"><span>${detailView ? '只读查看' : st.tab === 'goods' ? '仅查老系统价格' : `${rows.length} 张 · ${st.period === 'all' ? '全部日期' : '已筛选日期'} · 日期新到旧`}</span><button type="button" class="related-link" data-reset>重置筛选</button></div>
      </div>`
      if (st.tab === 'goods') {
        bridge.ctx = this.ctx ? { ...this.ctx, cust: this.ctx.scope === 'customer' ? this.ctx.cust : '', on: { phone: true, addr: true, cust: true } } : null
        bridge.st.tab = 'goods'
        if (st.gid) bridge.st.gid = st.gid
        bridge.render()
        host.querySelector('.related-price-slot').append(priceHost)
      }
      const list = host.querySelector('.lg-list')
      if (list) list.scrollTop = st.scroll
      const focusTarget = this.nextFocus || focusSelector
      const focusElement = focusTarget && host.querySelector(focusTarget)
      if (focusElement) { focusElement.focus({ preventScroll: true }); if (caret != null && focusElement.type === 'search') focusElement.setSelectionRange(caret, caret) }
      this.nextFocus = null
      opts.onContext?.(this.ctx)
    }
    host.addEventListener('click', e => {
      if (e.target.closest('.related-price')) return
      const target = e.target.closest('button')
      if (!target) return
      if (target.dataset.id || target.dataset.tab) st.scroll = host.querySelector('.lg-list')?.scrollTop ?? st.scroll
      if (target.dataset.scope && self.ctx) { self.ctx.scope = target.dataset.scope; st.scroll = 0 }
      else if (target.dataset.source) { st.source = target.dataset.source; st.scroll = 0 }
      else if (target.dataset.tab) st.tab = target.dataset.tab
      else if (target.dataset.id) { st.sel = target.dataset.id; self.nextFocus = '[data-close]' }
      else if (target.hasAttribute('data-close')) { self.nextFocus = `[data-id="${CSS.escape(st.sel)}"]`; st.sel = null }
      else if (target.hasAttribute('data-manual')) { self.lastCtx = self.ctx; self.ctx = null; st.sel = null; st.q = ''; self.nextFocus = '[data-q]' }
      else if (target.hasAttribute('data-rematch')) { self.ctx = self.lastCtx; self.lastCtx = null; st.q = '' }
      else if (target.hasAttribute('data-reset')) { Object.assign(st, { source: 'all', seg: 'all', period: 'all', q: '', showRed: false, inactive: false, sel: null, scroll: 0 }); if (self.ctx) self.ctx.scope = 'address' }
      else if (target.hasAttribute('data-accept')) { const next = self.pending; self.open(next); self.nextFocus = '[data-tab="bills"]' }
      else return
      self.render()
    })
    host.addEventListener('input', e => {
      if (e.target.matches('[data-q]')) { st.q = e.target.value; st.scroll = 0; self.render() }
    })
    host.addEventListener('change', e => {
      const target = e.target
      if (target.hasAttribute('data-kind')) st.seg = target.value
      else if (target.hasAttribute('data-period')) st.period = target.value
      else if (target.hasAttribute('data-red')) st.showRed = target.checked
      else if (target.hasAttribute('data-inactive')) st.inactive = target.checked
      else return
      st.scroll = 0
      self.render()
    })
    host.addEventListener('keydown', e => {
      if (e.key === 'Escape' && st.sel) { self.nextFocus = `[data-id="${CSS.escape(st.sel)}"]`; st.sel = null; self.render(); e.stopPropagation() }
    })
  }
  window.RELATED_BILLS_DEMO = { Viewer: RelatedViewer, customers, contextOf, countFor }
})()
