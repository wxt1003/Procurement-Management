/**
 * 路由表：每条路由声明「方法 + 路径模板 + 谁能调」，由 server.ts 统一分发。
 *
 * 为什么不再用 if 链：
 * · **权限是必填项**。以前权限检查散落在各个 if 分支里，新加一条路由很容易忘写，
 *   结果是「只要登录就能调」。现在 `auth` 没有默认值，漏写编译不过；
 *   `route-auth.test.ts` 再把所有「普通登录用户就能写」的接口锁成一份清单，新增要过审。
 * · **不再依赖书写顺序**。以前好几处注释写着「必须排在 xxx 之前，否则会被前缀路由吃掉」。
 *   现在按路径模板匹配，`:id` 只匹配数字，静态段多的模板优先。
 * · **路径参数只解码一次**。以前先整体 decodeURIComponent 一次，个别接口又解一次，
 *   名称里带 % 的价位 / 供应商类型就改不了、删不掉。
 *
 * 路径模板语法：
 *   :id    一个纯数字段，按正整数解析（ctx.id('id')）
 *   :name  一个任意段（不含 /），解码一次后放进 ctx.params
 *   *name  剩下的全部（可含 /），解码一次；只能放在最后
 */
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { URL } from 'node:url'
import { assertPermission, type AppDatabase, type PermissionKey } from './db'
import type { User } from './models'
import type { ApiContext } from './apiContext'
import { readJsonBody } from './http'

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

/**
 * public      不需要登录（健康检查、初始化、登录）
 * user        任何已登录用户
 * admin       系统管理员
 * permission  持有其中任一业务权限（系统管理员天然拥有全部业务权限）
 */
export type RouteAuth = 'user' | 'admin' | { permission: PermissionKey | PermissionKey[] }

interface BaseContext {
  req: IncomingMessage
  res: ServerResponse
  url: URL
  /** 路径参数，已解码 */
  params: Record<string, string>
  context: ApiContext
  db: AppDatabase
  /** 读取 JSON 请求体 */
  body: () => Promise<any>
  /** 读取 :id 类路径参数（正整数） */
  id: (name?: string) => number
  /** 读取查询参数，没有为 null */
  query: (name: string) => string | null
}

export interface PublicRouteContext extends BaseContext {}

export interface RouteContext extends BaseContext {
  user: User
}

/**
 * 返回值即响应里的 data（undefined 按 null 发）。处理函数自己写了响应
 * （SSE、带特殊状态码的错误）时返回值被忽略。
 */
type Handler<C> = (ctx: C) => unknown

export type RouteDef =
  | { method: HttpMethod; path: string; auth: 'public'; handler: Handler<PublicRouteContext> }
  | {
      method: HttpMethod
      path: string
      auth: RouteAuth
      /**
       * 写请求是否校验客户端版本与数据库版本（X-Client-Version / X-Database-Generation）。
       * 默认 true。为 false 的是改造前就不校验的那一批，保留原行为，见 server.ts 注释。
       */
      versionCheck?: boolean
      handler: Handler<RouteContext>
    }

export type ProtectedRouteDef = Exclude<RouteDef, { auth: 'public' }>

interface CompiledRoute {
  def: RouteDef
  regex: RegExp
  paramNames: string[]
  paramKinds: Array<'id' | 'segment' | 'rest'>
  staticSegments: number
  hasRest: boolean
  order: number
}

export interface RouteMatch {
  def: RouteDef
  params: Record<string, string>
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function compileRoutes(defs: RouteDef[]): CompiledRoute[] {
  const seen = new Set<string>()
  const compiled = defs.map((def, order) => {
    const key = `${def.method} ${def.path}`
    if (seen.has(key)) throw new Error(`重复的路由：${key}`)
    seen.add(key)

    const segments = def.path.split('/').filter(Boolean)
    const paramNames: string[] = []
    const paramKinds: CompiledRoute['paramKinds'] = []
    let staticSegments = 0
    let hasRest = false
    const parts = segments.map((segment, index) => {
      if (segment.startsWith(':')) {
        paramNames.push(segment.slice(1))
        // 名为 id 或以 Id 结尾的参数只匹配数字，其他参数匹配一个任意段
        const isId = segment === ':id' || segment.endsWith('Id')
        paramKinds.push(isId ? 'id' : 'segment')
        return isId ? '(\\d+)' : '([^/]+)'
      }
      if (segment.startsWith('*')) {
        if (index !== segments.length - 1) throw new Error(`* 参数只能放在最后：${key}`)
        paramNames.push(segment.slice(1))
        paramKinds.push('rest')
        hasRest = true
        return '(.+)'
      }
      staticSegments += 1
      return escapeRegex(segment)
    })
    return {
      def,
      regex: new RegExp(`^/${parts.join('/')}$`),
      paramNames,
      paramKinds,
      staticSegments,
      hasRest,
      order,
    }
  })
  // 静态段多的优先；同样多时带 * 的靠后；再按声明顺序
  return compiled.sort((a, b) =>
    b.staticSegments - a.staticSegments
    || Number(a.hasRest) - Number(b.hasRest)
    || a.order - b.order)
}

/** rawPathname 是未解码的 URL 路径；参数各自解码一次 */
export function matchRoute(routes: CompiledRoute[], method: string, rawPathname: string): RouteMatch | null {
  for (const route of routes) {
    if (route.def.method !== method) continue
    const match = route.regex.exec(rawPathname)
    if (!match) continue
    const params: Record<string, string> = {}
    route.paramNames.forEach((name, index) => {
      try {
        params[name] = decodeURIComponent(match[index + 1])
      } catch {
        const error = new Error('路径参数编码无效') as Error & { statusCode: number; code: string }
        error.statusCode = 400
        error.code = 'INVALID_PATH'
        throw error
      }
    })
    return { def: route.def, params }
  }
  return null
}

export function readPositiveIdParam(params: Record<string, string>, name = 'id') {
  const id = Number(params[name])
  if (!Number.isInteger(id) || id <= 0) {
    const error = new Error('无效的 ID') as Error & { statusCode: number; code: string }
    error.statusCode = 400
    error.code = 'INVALID_ID'
    throw error
  }
  return id
}

export function createBaseContext(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  params: Record<string, string>,
  context: ApiContext,
): BaseContext {
  return {
    req,
    res,
    url,
    params,
    context,
    db: context.db,
    body: () => readJsonBody(req),
    id: (name = 'id') => readPositiveIdParam(params, name),
    query: name => url.searchParams.get(name),
  }
}

function forbidden(message: string) {
  const error = new Error(message) as Error & { statusCode: number; code: string }
  error.statusCode = 403
  error.code = 'FORBIDDEN'
  return error
}

/** 按路由声明校验当前用户。业务权限的「系统管理员全有」由 assertPermission 处理 */
export function authorizeRoute(db: AppDatabase, auth: RouteAuth, user: User) {
  if (auth === 'user') return
  if (auth === 'admin') {
    if (!user.isSystemAdmin) throw forbidden('无权限执行此操作')
    return
  }
  const keys = Array.isArray(auth.permission) ? auth.permission : [auth.permission]
  let lastError: unknown = null
  for (const key of keys) {
    try {
      assertPermission(db, user.id, key)
      return
    } catch (error) {
      lastError = error
    }
  }
  throw lastError ?? forbidden('无权限执行此操作')
}

export function isWriteMethod(method: string) {
  return method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE'
}
