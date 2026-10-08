/**
 * 单据「更多信息」的显示文字。送货方式、卸货要求存的是代码（backend/db/salesMoreInfo.ts）。
 * 出库单、退货单统一讲「送货」（2026-10-08 用户定）；MoreInfoKind 留着，退货单以后要换说法时只改这里。
 */
import type { SalesDeliveryMethod, SalesMoreInfo, SalesMoreInfoDto, SalesUnloading } from '../types'

/** 'RETURN' = 退货单，以及冲退货单的红冲单；其余是出库单 */
export type MoreInfoKind = 'OUT' | 'RETURN'

interface MoreInfoText {
  section: string
  method: string
  date: string
  unloading: string
  methods: Record<SalesDeliveryMethod, string>
  unloadings: Record<SalesUnloading, string>
}

export const MORE_INFO_TEXT: Record<MoreInfoKind, MoreInfoText> = {
  OUT: {
    section: '送货信息',
    method: '送货方式',
    date: '预计送达',
    unloading: '卸货',
    methods: { OWN_VEHICLE: '自有车辆送货', THIRD_PARTY: '第三方货运', CUSTOMER: '客户自提' },
    unloadings: { DOWNSTAIRS: '送到楼下', ELEVATOR: '送货上楼（有电梯）', STAIRS: '送货上楼（步梯，另计搬运费）' },
  },
  RETURN: {
    section: '退货信息',
    method: '退货方式',
    date: '预计送达',
    unloading: '卸货',
    methods: { OWN_VEHICLE: '自有车辆送货', THIRD_PARTY: '第三方货运', CUSTOMER: '客户自行送回' },
    unloadings: { DOWNSTAIRS: '送到楼下', ELEVATOR: '送货上楼（有电梯）', STAIRS: '送货上楼（步梯，另计搬运费）' },
  },
}

export function emptyMoreInfo(): SalesMoreInfoDto {
  return { salespersonId: 0, deliveryMethod: '', driver: '', vehicleNo: '', deliveryDate: '', unloading: '', bizRemark: '' }
}

/** 从单据上取出可编辑的那几个字段（不含名字快照） */
export function moreInfoOf(order: SalesMoreInfo): SalesMoreInfoDto {
  return {
    salespersonId: order.salespersonId ?? 0,
    deliveryMethod: order.deliveryMethod ?? '',
    driver: order.driver ?? '',
    vehicleNo: order.vehicleNo ?? '',
    deliveryDate: order.deliveryDate ?? '',
    unloading: order.unloading ?? '',
    bizRemark: order.bizRemark ?? '',
  }
}

/** 提交前去掉文字两头的空格 */
export function toMoreInfoDto(info: SalesMoreInfoDto): SalesMoreInfoDto {
  return { ...info, driver: info.driver.trim(), vehicleNo: info.vehicleNo.trim(), bizRemark: info.bizRemark.trim() }
}

/** 页签上的数字：填了几项 */
export function filledMoreInfoCount(info: SalesMoreInfoDto) {
  const x = toMoreInfoDto(info)
  return [x.salespersonId, x.bizRemark, x.deliveryMethod, x.driver, x.vehicleNo, x.deliveryDate, x.unloading]
    .filter(Boolean).length
}

export function sameMoreInfo(a: SalesMoreInfoDto, b: SalesMoreInfoDto) {
  const x = toMoreInfoDto(a)
  const y = toMoreInfoDto(b)
  return x.salespersonId === y.salespersonId && x.deliveryMethod === y.deliveryMethod && x.driver === y.driver
    && x.vehicleNo === y.vehicleNo && x.deliveryDate === y.deliveryDate && x.unloading === y.unloading
    && x.bizRemark === y.bizRemark
}
