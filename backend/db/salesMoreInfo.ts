/**
 * 销售单 / 退货单的「更多信息」（原型 sales-workbench.html S2 的 Transport + More Info 页签）：
 * 业务员、业务备注、送货方式、司机、车牌、预计送达日期、卸货要求。
 * 业务备注和单头的 remark 是两回事：remark 打印在单据上，业务备注只在系统里看。
 *
 * 这些字段不影响库存和金额，所以草稿随单据一起存；过账后也能单独改（司机、车牌常常是派车时才定），
 * 作废的单不能改。业务员从「考勤打卡」的人员里选，单据上同时记下当时的名字——人员改名或删除后，
 * 老单据照样显示当时的业务员。
 *
 * 送货方式、卸货要求存代码，显示文字见 src/domain/salesMoreInfo.ts。
 */
import type { SalesMoreInfoInput } from '../models'
import { type AppDatabase, createValidationError } from './core'

export const DELIVERY_METHODS = ['OWN_VEHICLE', 'THIRD_PARTY', 'CUSTOMER'] as const
export const UNLOADING_OPTIONS = ['DOWNSTAIRS', 'ELEVATOR', 'STAIRS'] as const

/** 司机、车牌这类短文本的长度上限 */
const TEXT_MAX = 30
/** 业务备注的长度上限 */
const REMARK_MAX = 200

export interface SalesMoreInfo {
  /** attendance_employees.id；0 = 没指定 */
  salespersonId: number
  /** 选定时的人员名字快照 */
  salespersonName: string
  /** DELIVERY_METHODS 之一；空串 = 没指定 */
  deliveryMethod: string
  driver: string
  vehicleNo: string
  /** YYYY-MM-DD；空串 = 没指定 */
  deliveryDate: string
  /** UNLOADING_OPTIONS 之一；空串 = 没指定 */
  unloading: string
  bizRemark: string
}

export function rowToMoreInfo(row: Record<string, unknown>): SalesMoreInfo {
  return {
    salespersonId: Number(row.salesperson_id ?? 0),
    salespersonName: String(row.salesperson_name ?? ''),
    deliveryMethod: String(row.delivery_method ?? ''),
    driver: String(row.driver ?? ''),
    vehicleNo: String(row.vehicle_no ?? ''),
    deliveryDate: String(row.delivery_date ?? ''),
    unloading: String(row.unloading ?? ''),
    bizRemark: String(row.biz_remark ?? ''),
  }
}

function readCode(value: unknown, allowed: readonly string[], label: string) {
  const code = String(value ?? '').trim()
  if (code && !allowed.includes(code)) throw createValidationError(`${label}不正确：${code}`)
  return code
}

function readText(value: unknown, label: string, max = TEXT_MAX) {
  const text = String(value ?? '').trim()
  if (text.length > max) throw createValidationError(`${label}最多 ${max} 个字`)
  return text
}

/**
 * 归一「更多信息」。没传的字段沿用 before（单据原来的值），新建单没有 before 就是空。
 */
export function normalizeMoreInfo(
  db: AppDatabase,
  data: SalesMoreInfoInput,
  before?: Record<string, unknown>,
): SalesMoreInfo {
  const current = rowToMoreInfo(before ?? {})

  let salespersonId = current.salespersonId
  let salespersonName = current.salespersonName
  if (data.salespersonId !== undefined) {
    const id = Number(data.salespersonId ?? 0)
    if (!Number.isInteger(id) || id < 0) throw createValidationError('业务员不正确')
    // 没换人就不再查：人员后来被删了，老单据照样能保存别的字段
    if (id !== current.salespersonId) {
      if (id === 0) {
        salespersonName = ''
      } else {
        const employee = db.prepare(`
          SELECT name FROM attendance_employees WHERE id = ? AND COALESCE(deleted_at, '') = ''
        `).get(id) as { name: string } | undefined
        if (!employee) throw createValidationError('所选业务员不存在或已从考勤人员里删除，请重新选择')
        salespersonName = employee.name
      }
      salespersonId = id
    }
  }

  let deliveryDate = current.deliveryDate
  if (data.deliveryDate !== undefined) {
    deliveryDate = String(data.deliveryDate ?? '').trim()
    if (deliveryDate && !/^\d{4}-\d{2}-\d{2}$/.test(deliveryDate)) throw createValidationError('预计送达日期格式不正确')
  }

  return {
    salespersonId,
    salespersonName,
    deliveryMethod: data.deliveryMethod === undefined
      ? current.deliveryMethod
      : readCode(data.deliveryMethod, DELIVERY_METHODS, '送货方式'),
    driver: data.driver === undefined ? current.driver : readText(data.driver, '司机'),
    vehicleNo: data.vehicleNo === undefined ? current.vehicleNo : readText(data.vehicleNo, '车牌'),
    deliveryDate,
    unloading: data.unloading === undefined
      ? current.unloading
      : readCode(data.unloading, UNLOADING_OPTIONS, '卸货要求'),
    bizRemark: data.bizRemark === undefined ? current.bizRemark : readText(data.bizRemark, '备注', REMARK_MAX),
  }
}

export function writeMoreInfo(db: AppDatabase, orderId: number, info: SalesMoreInfo) {
  db.prepare(`
    UPDATE sales_orders
    SET salesperson_id = ?, salesperson_name = ?, delivery_method = ?, driver = ?, vehicle_no = ?,
        delivery_date = ?, unloading = ?, biz_remark = ?
    WHERE id = ?
  `).run(
    info.salespersonId, info.salespersonName, info.deliveryMethod, info.driver, info.vehicleNo,
    info.deliveryDate, info.unloading, info.bizRemark, orderId,
  )
}
