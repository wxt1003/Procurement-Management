import assert from 'node:assert/strict'
import {
  contextFromQuery,
  contextToQuery,
  legacyContextIdentityKey,
  onLegacyOpenSalesOrder,
  openLegacySalesOrder,
} from './legacyWindow'

async function run() {
  const context = { phone: '13883660319', addr: '地址一号楼', cust: '工程客户', label: '收货人',
    customerId: 12, ledgerId: 34, warehouseId: 2, excludeOrderId: 56, isWalkIn: true,
    goodsIds: [7, 8], tab: 'goods' as const, goodsId: 8 }
  assert.deepEqual(contextFromQuery(contextToQuery(context)), context, '新窗口首屏必须保留身份、仓库、排除单据和商品条件')
  const empty = contextFromQuery({ customerId: 'bad', ledgerId: '', goodsIds: '', isWalkIn: '0' })
  assert.equal(empty.customerId, 0)
  assert.equal(empty.isWalkIn, false)
  assert.deepEqual(empty.goodsIds, [])
  assert.equal(legacyContextIdentityKey({}), legacyContextIdentityKey(contextFromQuery({})), '未传 ID / 散客标记与路由中的 0 / false 等价')
  assert.equal(legacyContextIdentityKey(context), legacyContextIdentityKey({ ...context, label: '新称呼', goodsIds: [99] }), '称呼和商品变化不应重置查询筛选')
  assert.notEqual(legacyContextIdentityKey(context), legacyContextIdentityKey({ ...context, ledgerId: 99 }), '不同地址必须触发查询对象变化')

  const originalWindow = globalThis.window
  try {
    // 1. Electron 桌面端：通过 preload bridge 通知主进程让主窗口跳转
    const desktopCalls: Array<{ orderId: number; label?: string }> = []
    let desktopListener: ((orderId: number) => void) | null = null
    ;(globalThis as { window?: unknown }).window = {
      desktop: {
        openSalesOrderFromLegacy: async (orderId: number, label?: string) => {
          desktopCalls.push({ orderId, label })
          return true
        },
        onLegacyOpenSalesOrder: (cb: (orderId: number) => void) => {
          desktopListener = cb
          return () => { desktopListener = null }
        },
      },
    }
    assert.equal(await openLegacySalesOrder(0, 'x'), false, '无效单据 ID 不得触发跳转')
    assert.equal(await openLegacySalesOrder(128, '张三 · 3 张'), true)
    assert.deepEqual(desktopCalls, [{ orderId: 128, label: '张三 · 3 张' }])

    const desktopReceived: number[] = []
    const stopDesktop = onLegacyOpenSalesOrder(id => desktopReceived.push(id))
    ;(desktopListener as ((id: number) => void) | null)?.(-5)
    ;(desktopListener as ((id: number) => void) | null)?.(128)
    assert.deepEqual(desktopReceived, [128], '桌面端监听应只转发正整数单据 ID')
    stopDesktop()
    assert.equal(desktopListener, null)

    // 2. 浏览器模式：通过 opener.postMessage 通知主标签页跳转，并校验 origin
    const listeners = new Set<(event: MessageEvent) => void>()
    const posted: Array<{ message: unknown; targetOrigin: string }> = []
    let openerFocused = 0
    ;(globalThis as { window?: unknown }).window = {
      location: { origin: 'http://localhost:5173' },
      opener: {
        closed: false,
        postMessage: (message: unknown, targetOrigin: string) => {
          posted.push({ message, targetOrigin })
          for (const listener of listeners) listener({ origin: targetOrigin, data: message } as MessageEvent)
        },
        focus: () => { openerFocused += 1 },
      },
      addEventListener: (type: string, cb: (event: MessageEvent) => void) => {
        if (type === 'message') listeners.add(cb)
      },
      removeEventListener: (type: string, cb: (event: MessageEvent) => void) => {
        if (type === 'message') listeners.delete(cb)
      },
    }

    const browserReceived: number[] = []
    const stopBrowser = onLegacyOpenSalesOrder(id => browserReceived.push(id))
    for (const listener of listeners) {
      listener({ origin: 'https://evil.example', data: { type: 'lk361-legacy:open-sales-order', orderId: 999 } } as MessageEvent)
    }
    assert.deepEqual(browserReceived, [], '非同源消息不得触发跳转')
    assert.equal(await openLegacySalesOrder(42), true)
    assert.equal(openerFocused, 1)
    assert.deepEqual(browserReceived, [42])
    assert.equal(posted.length, 1)
    stopBrowser()

    // 3. 浏览器独立打开浮窗（无 opener）时返回 false，由当前页面直接路由跳转
    ;(globalThis as { window?: unknown }).window = {
      location: { origin: 'http://localhost:5173' },
      opener: null,
    }
    assert.equal(await openLegacySalesOrder(42), false)
  } finally {
    if (originalWindow === undefined) delete (globalThis as { window?: unknown }).window
    else (globalThis as { window?: unknown }).window = originalWindow
  }

  console.log('legacy window context tests passed')
}

void run()
