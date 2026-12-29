/**
 * 业务权限：授予、校验、按权限脱敏。
 *
 * 刻意**不做**完整 RBAC（角色表、权限矩阵、继承关系）。这里只有一张
 * user_permissions(user_id, permission_key) 薄表，带来两个性质：
 *
 * 1. **权限点是行数据，不是表结构。** 加一个权限点 = 加一个常量 + 插一行，
 *    不需要数据库迁移，不用抬 CURRENT_SCHEMA_VERSION。若改用 users 表加布尔列，
 *    每加一个权限就是一次迁移。
 * 2. **角色不是写死的人，是权限的投影。** 系统里不存在「角色 A / 角色 B」这种常量，
 *    审核员 = 任何持有 stock.inbound.approve 的账号。以后新增用户授予该权限，
 *    他立即成为审核员，不改一行代码。
 *
 * 不用 is_system_admin 冒充业务权限——那等于「要审核就得给超管」，
 * 附带获得改用户、删数据的能力，是权限放大。反过来超管天然拥有全部业务权限，
 * 因为他本来就能直接改库。
 */
import { requestContextStore } from '../requestContext'
import {
  type AppDatabase,
  createValidationError,
  nowLocal,
} from './core'

/* ── 权限点 ───────────────────────────────────────────────── */

/**
 * 命名空间区分两类权限，扩展成本相差很大：
 *
 * · `<域>.<对象>.<动作>` —— **动作权限**。在 API 入口 assertPermission() 拦一下即可，
 *   加一个新点的成本极低。
 * · `view.*`            —— **数据可见权限**。要在数据出口统一脱敏 + 前端隐藏列，
 *   成本中等，所以必须走 maskCostFields() 这个统一出口，不在各接口分散实现。
 *
 * 还有第三类「数据范围权限」（只能看自己开的单、只能看某仓库），要改每个查询的
 * WHERE 条件，成本最高。当前单仓、用户数个位数，本期不做（YAGNI）。
 */
export const PERMISSION_KEYS = {
  STOCK_INBOUND_APPROVE: 'stock.inbound.approve',
  STOCK_OUTBOUND_CREATE: 'stock.outbound.create',
  STOCK_COUNT_APPROVE: 'stock.count.approve',
  STOCK_ADJUST: 'stock.adjust',
  STOCK_REVERSE: 'stock.reverse',
  ACCOUNT_EDIT: 'account.edit',
  DEBT_REVIEW: 'debt.review',
  PURCHASE_VIEW: 'purchase.view',
  PURCHASE_EDIT: 'purchase.edit',
  PURCHASE_PAYMENT: 'purchase.payment',
} as const

export type PermissionKey = typeof PERMISSION_KEYS[keyof typeof PERMISSION_KEYS]

export interface PermissionDefinition {
  key: PermissionKey
  label: string
  description: string
  group: '进货' | '库存操作' | '销售操作' | '财务' | '数据可见'
  /** 影响账实或报表、建议只给一两个人的权限，授权界面上加「慎重」标记 */
  sensitive?: boolean
  /** 被另一个权限包含（如编辑含查看）：持有那个权限时这一项视同已有 */
  impliedBy?: PermissionKey
}

/** 前端权限勾选界面直接渲染这份清单，不在 .vue 里再抄一遍文案 */
export const PERMISSION_DEFINITIONS: PermissionDefinition[] = [
  {
    // 编辑包含查看；进货页面直接付款、退款另行授权。
    key: PERMISSION_KEYS.PURCHASE_VIEW,
    label: '查看进货管理',
    description: '可查看调货记录、采购单及导出；不能录入、修改、删除、提货、付款',
    group: '进货',
    impliedBy: PERMISSION_KEYS.PURCHASE_EDIT,
  },
  {
    key: PERMISSION_KEYS.PURCHASE_EDIT,
    label: '编辑进货管理',
    description: '可录入、修改、删除调货记录，开采购单、登记提货；含查看权限，在进货管理中直接付款及退款需单独授权',
    group: '进货',
  },
  {
    key: PERMISSION_KEYS.PURCHASE_PAYMENT,
    label: '管理采购付款 / 退款',
    description: '可在进货管理中直接登记、撤销调货记录及采购单的付款或退款，更正付款金额；需同时具备编辑进货管理权限。未授予时仍可通过每日流水「货款」登记或撤销，需具备每日流水及进货编辑权限',
    group: '进货',
    sensitive: true,
  },
  {
    key: PERMISSION_KEYS.STOCK_INBOUND_APPROVE,
    label: '审核采购入库（含查看成本）',
    description: '可核对实收、批次和入库成本并过账，直接影响库存；同时能看到进价、成本',
    group: '库存操作',
  },
  {
    key: PERMISSION_KEYS.STOCK_COUNT_APPROVE,
    label: '审核盘点单',
    description: '可提交盘点结果建账',
    group: '库存操作',
  },
  {
    key: PERMISSION_KEYS.STOCK_ADJUST,
    label: '库存调整',
    description: '手工增减库存，绕过单据。账实差异将无法追溯到具体单据，建议只给 1 人',
    group: '库存操作',
    sensitive: true,
  },
  {
    key: PERMISSION_KEYS.STOCK_OUTBOUND_CREATE,
    // 销售退货单也归这个权限（2026-10-25 用户定）：以前挂在「审核采购入库」下
    label: '开销售出库单 / 退货单',
    description: '可开销售出库单、销售退货单并过账（出库扣减库存、退货回补库存），登记收款 / 退款',
    group: '销售操作',
  },
  {
    key: PERMISSION_KEYS.STOCK_REVERSE,
    label: '红冲单据',
    description:
      '整单反向冲销已过账的出库单或入库单。红冲的单不计入销售统计，给错人会让报表失真，'
      + '且原单从此永久只读——建议只给 1~2 人',
    group: '库存操作',
    sensitive: true,
  },
  {
    // 每日流水、定金一个权限点（2026-10-10 用户定）：只分「编辑 / 只读」，不分流水和定金。
    // 没有这个权限 = 只读：页面照常能看，增删改的接口在后端拦
    key: PERMISSION_KEYS.ACCOUNT_EDIT,
    label: '编辑每日流水 / 定金',
    description: '可新增、修改、删除当日及之后的每日流水和定金记录（往日流水仅管理员可修改）；不勾选只能查看',
    group: '财务',
  },
  {
    // 地址账本防私收（2026-10-12 用户定）：每日流水对不上的收款、退货冲减要有人复核；
    // 删欠款、改小欠款也只给这个权限。店员记账照常，只是「让欠款变少」的路要过一道人
    key: PERMISSION_KEYS.DEBT_REVIEW,
    label: '复核地址账本',
    description: '可复核每日流水里对不上的账本收款与退货冲减，可删除或改小欠款记录。建议只给老板或财务',
    group: '财务',
    sensitive: true,
  },
]

const VALID_KEYS = new Set<string>(PERMISSION_DEFINITIONS.map(item => item.key))

export function isValidPermissionKey(key: unknown): key is PermissionKey {
  return typeof key === 'string' && VALID_KEYS.has(key)
}

/* ── 错误构造 ─────────────────────────────────────────────── */

export function createForbiddenError(message: string) {
  const error = new Error(message) as Error & { statusCode: number, code: string }
  error.statusCode = 403
  error.code = 'FORBIDDEN'
  return error
}

/* ── 读写 ─────────────────────────────────────────────────── */

export function getUserPermissions(db: AppDatabase, userId: number): PermissionKey[] {
  const rows = db.prepare(`
    SELECT permission_key AS key
    FROM user_permissions
    WHERE user_id = ?
    ORDER BY permission_key
  `).all(userId) as { key: string }[]
  // 过滤掉已废弃的 key：删一个权限点只是从 PERMISSION_DEFINITIONS 里拿掉，
  // 库里的残留行不该再被当成有效权限返回
  return rows.map(row => row.key).filter(isValidPermissionKey)
}

/** 整体替换某个用户的权限集合。传空数组即清空。 */
export function setUserPermissions(db: AppDatabase, userId: number, keys: unknown): PermissionKey[] {
  if (!Array.isArray(keys)) throw createValidationError('权限列表格式无效')

  const clean: PermissionKey[] = []
  for (const key of keys) {
    if (!isValidPermissionKey(key)) throw createValidationError(`未知的权限标识：${String(key)}`)
    if (!clean.includes(key)) clean.push(key)
  }

  const userExists = db.prepare('SELECT id FROM users WHERE id = ?').get(userId)
  if (!userExists) throw createValidationError('用户不存在')

  const now = nowLocal()
  db.transaction(() => {
    db.prepare('DELETE FROM user_permissions WHERE user_id = ?').run(userId)
    const insert = db.prepare(`
      INSERT INTO user_permissions (user_id, permission_key, granted_at) VALUES (?, ?, ?)
    `)
    for (const key of clean) insert.run(userId, key, now)
  })()

  return clean
}

/**
 * 持有某权限的**启用**账号数（含系统管理员——他们天然拥有全部业务权限）。
 *
 * 用途是入库流程的可用性检查：一个持审核权的账号都没有时，进货记录会一直
 * 停在待入库队列里。（职责分离已于 2026-09-23 去掉，一个人就能走完流程。）
 */
export function countUsersWithPermission(db: AppDatabase, key: PermissionKey): number {
  const row = db.prepare(`
    SELECT COUNT(*) AS count
    FROM users u
    WHERE u.is_active = 1
      AND (
        u.is_system_admin = 1
        OR EXISTS (
          SELECT 1 FROM user_permissions p
          WHERE p.user_id = u.id AND p.permission_key = ?
        )
      )
  `).get(key) as { count: number } | undefined
  return Number(row?.count ?? 0)
}

/* ── 校验 ─────────────────────────────────────────────────── */

/**
 * 权限**每次回查**，不在会话里长缓存——管理员刚撤销的权限必须立刻失效，
 * 不能等到对方重新登录。这张表只有个位数行，回查的代价可以忽略。
 */
export function userHasPermission(db: AppDatabase, userId: number, key: PermissionKey): boolean {
  const row = db.prepare('SELECT is_system_admin AS admin FROM users WHERE id = ? AND is_active = 1')
    .get(userId) as { admin: number } | undefined
  if (!row) return false
  if (row.admin === 1) return true
  const hit = db.prepare(`
    SELECT 1 FROM user_permissions WHERE user_id = ? AND permission_key = ?
  `).get(userId, key)
  return Boolean(hit)
}

/** 取当前请求的登录用户。没有请求上下文（测试、脚本、迁移）时返回 undefined。 */
export function currentUserId(): number | undefined {
  try {
    return requestContextStore.getStore()?.currentUser?.id
  } catch {
    return undefined
  }
}

export function assertPermission(db: AppDatabase, userId: number | undefined, key: PermissionKey) {
  if (!userId) throw createForbiddenError('无法确定当前用户身份')
  if (!userHasPermission(db, userId, key)) {
    const label = PERMISSION_DEFINITIONS.find(item => item.key === key)?.label ?? key
    throw createForbiddenError(`无权限执行此操作：${label}`)
  }
}

/** 判断指定用户是否为启用的系统管理员（每次回查数据库，撤权立刻生效） */
export function isUserSystemAdmin(db: AppDatabase, userId: number): boolean {
  const row = db.prepare('SELECT is_system_admin AS admin FROM users WHERE id = ? AND is_active = 1')
    .get(userId) as { admin: number } | undefined
  return row?.admin === 1
}

export const PAST_ACCOUNT_DATE_FORBIDDEN_MESSAGE = '往日流水当前为只读，暂不可修改'

/**
 * 每日流水历史日期修改保护：当日之前的流水记录仅系统管理员可新增、修改、删除或排序。
 * 没有请求上下文（迁移脚本、进程内测试）时放行，与 assertPurchasePaymentPermission / canViewCost 保持一致。
 */
export function assertCanEditAccountDate(db: AppDatabase, date: string, today = nowLocal().slice(0, 10)) {
  const userId = currentUserId()
  if (userId === undefined) return
  if (!date || date >= today) return
  if (isUserSystemAdmin(db, userId)) return
  throw createForbiddenError(PAST_ACCOUNT_DATE_FORBIDDEN_MESSAGE)
}

/** Direct purchase-payment writes require a separate grant; ledger linkage uses its own checks. */
export function assertPurchasePaymentPermission(db: AppDatabase) {
  const userId = currentUserId()
  if (userId === undefined) return // Migrations and internal scripts do not have a request user.
  assertPermission(db, userId, PERMISSION_KEYS.PURCHASE_EDIT)
  assertPermission(db, userId, PERMISSION_KEYS.PURCHASE_PAYMENT)
}

/* ── 按权限脱敏 ───────────────────────────────────────────── */

/**
 * 当前请求方能否看成本价。
 *
 * **没有请求上下文时返回 true（不脱敏）**——脱敏是 API 边界的职责，
 * server.ts 把所有已认证请求都包在 requestContextStore.run 里，真实流量必然有上下文；
 * 没有上下文的只会是测试、迁移脚本、对账脚本这类进程内直调，对它们脱敏
 * 只会让断言和报表莫名其妙地拿到 null。
 */
export function canViewCost(db: AppDatabase): boolean {
  const userId = currentUserId()
  if (userId === undefined) return true
  return userCanViewCost(db, userId)
}

/**
 * 看成本的权限**并入**「审核采购入库」（2026-09-23 用户决定）：审核时要核对、
 * 修改入库成本，不看成本审不了；实际只有两三个角色，没必要再单独分一项。
 * 原来的 view.cost 已整个删掉，库里残留的授予记录会被 getUserPermissions 过滤掉。
 */
export function userCanViewCost(db: AppDatabase, userId: number): boolean {
  return userHasPermission(db, userId, PERMISSION_KEYS.STOCK_INBOUND_APPROVE)
}

/**
 * 成本字段脱敏的**统一出口**。在各 db 模块的行映射函数（mapXxx）末尾调用一次，
 * 不要在各接口里分散实现——分散写必然漏，而漏一处就等于权限没做。
 *
 * 以后要加「能否看毛利」，就是在 PERMISSION_KEYS 加一个 view.profit、
 * 这里多一个 maskProfitFields，不动任何表。
 */
export const DEFAULT_COST_FIELDS = ['costCents', 'costPrice', 'price'] as const

// 约束用 object 而不是 Record<string, unknown>：业务行是具名 interface，
// 没有索引签名，用 Record 约束会把所有调用点都拒掉
export function maskCostFields<T extends object>(
  row: T,
  allowed: boolean,
  fields: readonly string[] = DEFAULT_COST_FIELDS,
): T {
  if (allowed) return row
  // 返回副本：调用方可能还要拿原对象去写库，就地改会把 null 写进去
  const masked = { ...row } as Record<string, unknown>
  for (const field of fields) {
    if (field in masked) masked[field] = null
  }
  return masked as T
}

/** 批量版本：一次算出权限，避免每行都回查一次数据库 */
export function maskCostFieldsAll<T extends object>(
  db: AppDatabase,
  rows: T[],
  fields?: readonly string[],
): T[] {
  const allowed = canViewCost(db)
  if (allowed) return rows
  return rows.map(row => maskCostFields(row, allowed, fields))
}
