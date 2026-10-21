/**
 * 老系统单据浮窗：开单页打开、推送匹配条件；浮窗收起 / 显示。
 *
 * 桌面版走 Electron（electron/legacyWindow.ts）：单例窗口压在主窗口上面，令牌由主进程转交。
 * 浏览器里（开发调试）退化成 window.open 一个小窗：同源的 window.open 会复制 sessionStorage，
 * 登录状态自然带过去；条件用 BroadcastChannel 推。
 */
import type { LegacyWindowContext, LegacyWindowVisibility } from '../../electron/remoteConfigContract'
import { getAuthToken, getAuthUser } from './authSession'

export type { LegacyWindowContext, LegacyWindowVisibility }

const CHANNEL = 'lk361-legacy-window'
const WINDOW_NAME = 'lk361-legacy'
let seq = 0

function browserChannel() {
  return typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL)
}

export function contextToQuery(context: LegacyWindowContext) {
  const query: Record<string, string> = {}
  for (const key of ['phone', 'addr', 'cust', 'label', 'tab'] as const) {
    if (context[key]) query[key] = String(context[key])
  }
  if (context.goodsIds?.length) query.goodsIds = context.goodsIds.join(',')
  if (context.goodsId) query.goodsId = String(context.goodsId)
  return query
}

export function contextFromQuery(query: Record<string, unknown>): LegacyWindowContext {
  const text = (value: unknown) => (typeof value === 'string' ? value : '')
  return {
    phone: text(query.phone),
    addr: text(query.addr),
    cust: text(query.cust),
    label: text(query.label),
    tab: query.tab === 'goods' ? 'goods' : 'bills',
    goodsIds: text(query.goodsIds).split(',').map(Number).filter(Boolean),
    goodsId: Number(query.goodsId) || undefined,
  }
}

/** 打开浮窗（已开就换条件并提到前面） */
export async function openLegacyWindow(context: LegacyWindowContext) {
  const payload = { ...context, seq: ++seq }
  const desktop = window.desktop
  if (desktop?.openLegacyWindow) {
    await desktop.openLegacyWindow({ token: getAuthToken() ?? '', user: getAuthUser() }, payload)
    return
  }
  const url = `${window.location.pathname}${window.location.search}#/legacy-window?${new URLSearchParams(contextToQuery(payload))}`
  const opened = window.open(url, WINDOW_NAME, 'width=520,height=860')
  opened?.focus()
}

/** 开单页换了客户 / 明细：推给开着的浮窗（浮窗关着「跟随」时不换） */
export function pushLegacyContext(context: LegacyWindowContext) {
  const payload = { ...context, seq: ++seq }
  const desktop = window.desktop
  if (desktop?.pushLegacyContext) {
    void desktop.pushLegacyContext(payload)
    return
  }
  const channel = browserChannel()
  channel?.postMessage({ type: 'context', context: { ...payload, source: 'push' } })
  channel?.close()
}

/** 浮窗里：收到新的条件 */
export function onLegacyContext(callback: (context: LegacyWindowContext) => void): () => void {
  const desktop = window.desktop
  if (desktop?.onLegacyContext) return desktop.onLegacyContext(callback)
  const channel = browserChannel()
  if (!channel) return () => {}
  channel.onmessage = (event) => {
    if (event.data?.type === 'context') callback(event.data.context as LegacyWindowContext)
  }
  return () => channel.close()
}

/** 浮窗里：收起。浏览器里没有主窗口的小条，就不收 */
export function canHideLegacyWindow() {
  return Boolean(window.desktop?.hideLegacyWindow)
}

export function hideLegacyWindow(label: string) {
  return window.desktop?.hideLegacyWindow?.(label)
}

/** 浮窗里：自己画的标题栏上的最大化 / 关闭。浏览器里没有 */
export function hasLegacyWindowControls() {
  return Boolean(window.desktop?.toggleLegacyMaximize)
}

export function toggleLegacyMaximize() {
  return window.desktop?.toggleLegacyMaximize?.() ?? Promise.resolve(false)
}

export function closeLegacySelf() {
  return window.desktop?.closeLegacySelf?.()
}

/** 主窗口：浮窗显示 / 收起 / 关闭 */
export function onLegacyWindowVisibility(callback: (state: LegacyWindowVisibility, label: string) => void): () => void {
  return window.desktop?.onLegacyWindowVisibility?.(callback) ?? (() => {})
}

export function showLegacyWindow() {
  return window.desktop?.showLegacyWindow?.()
}

export function closeLegacyWindow() {
  return window.desktop?.closeLegacyWindow?.()
}

/** 浮窗启动时：从主进程取主窗口交来的登录会话。不是浮窗或拿不到时返回 null */
export async function readLegacyBootstrap() {
  if (!window.location.hash.startsWith('#/legacy-window')) return null
  return (await window.desktop?.getLegacyBootstrap?.()) ?? null
}
