import assert from 'node:assert/strict'
import {
  addBatchSplit,
  addSplit,
  alignBatch,
  applyBatchSplitPick,
  batchSplitQtyOf,
  batchStateOf,
  buildApproveLines,
  canSplitReturnBatch,
  checkBatchSplit,
  checkGroup,
  checkLine,
  checkSplit,
  createDraft,
  defaultCostPrice,
  describeQueueDay,
  effectiveLocation,
  endBatchSplit,
  endSplit,
  inboundGridColumns,
  inboundGridMinWidth,
  inboundItemSummaryView,
  inheritedLocation,
  isCostAdjusted,
  isCostAllocated,
  lineAmount,
  MAX_LOCATION_SPLITS,
  removeBatchSplit,
  removeSplit,
  returnBatchUnitCost,
  returnCostOf,
  singleReturnBatchShortage,
  splitQtyOf,
  startBatchSplit,
  startSplit,
  syncDraftCost,
  type InboundLineDraft,
} from './inboundReview'
import type { PendingInboundLine, StockBatch } from '../types'

const bt = (colorCode: string, qty: number, location = '', extra: Partial<StockBatch> = {}): StockBatch =>
  ({ colorCode, qty, location, locations: location ? [{ location, qty }] : [], lastInDate: '', disabled: false, ...extra })

function line(patch: Partial<PendingInboundLine> = {}): PendingInboundLine {
  return {
    recordId: 1, orderId: null, purchaseOrderNo: '', pickedQty: 0, address: '', date: '2026-09-23', goodsId: 10,
    code: '48006', brand: '路易多拉', spec: '400*800', specUnit: 'mm', colorCode: 'A2', unit: '片',
    orderedQty: 160, receivedQty: 0, remainingQty: 160, price: 4.6, feeRate: 0,
    batches: [bt('A2', 218, 'A-01'), bt('1', 120)],
    submitStatus: 1,
    goodsSpecId: 0,
    allocatedUnitFee: null,
    freightAllocationId: 0,
    isReturn: false,
    batchCosts: null,
    ...patch,
  }
}

/* ── 默认值 ── */
assert.equal(defaultCostPrice(line({ feeRate: 0.13 })), 4.73, '默认入库单价 = 进价 + 上车费')
assert.equal(defaultCostPrice(line({ price: null, feeRate: null })), null, '不能看成本时没有默认单价')

const draft = createDraft(line({ feeRate: 0.13 }))
assert.deepEqual(draft, { on: true, receivedQty: '160', batch: 'A2', costPrice: '4.73', location: '', splits: null, batchSplits: null, diffReason: '', track: true, autoCost: '4.73' })
assert.equal(createDraft(line({ orderId: 5, purchaseOrderNo: 'CG-1' })).track, false, '采购单备货默认不追踪开单')
assert.equal(createDraft(line({ isReturn: true })).track, false, '退货行不追踪')
assert.equal(createDraft(line({ colorCode: '' })).batch, 'DF', '没填色号就是 DF 批次')
assert.equal(createDraft(line({ price: null })).costPrice, '', '不能看成本时单价留空')

/* ── 批次 ── */
const batches = [bt('AM2', 420), bt('X2', 60), bt('DF', 82)]
assert.deepEqual(batchStateOf(batches, 'am-2'), { kind: 'merge', colorCode: 'AM2', qty: 420 }, '大小写、横线不同也是同一批')
assert.deepEqual(batchStateOf(batches, ''), { kind: 'merge', colorCode: 'DF', qty: 82 }, '留空并入 DF')
const similar = batchStateOf(batches, '2')
assert.equal(similar.kind, 'new', '「2」和「AM2」不自动合并')
assert.equal(similar.kind === 'new' && similar.suggest, 'AM2', '但要提示可能是同一批')
assert.deepEqual(batchStateOf(batches, 'MX11'), { kind: 'new', suggest: '', existing: 3 })
assert.deepEqual(batchStateOf([], 'A1'), { kind: 'new', suggest: '', existing: 0 })
assert.equal(batchStateOf([bt('DF', 1)], 'X').kind, 'new', 'DF 不参与相似提示')
assert.equal(alignBatch(batches, ' am2 '), 'AM2', '提交时对齐成库存里的写法')
assert.equal(alignBatch(batches, ' 2 '), '2', '不是同一批就原样提交')

// 已禁用的批次：不并入、不当相似提示；撞上了单独报出来
const withOff = [bt('AM2', 420), bt('A1', 0, '', { disabled: true }), bt('X2', 0, '', { disabled: true })]
assert.deepEqual(batchStateOf(withOff, 'a-1'), { kind: 'disabled', colorCode: 'A1' }, '撞上禁用批次（写法不同也算）')
assert.equal(alignBatch(withOff, 'a1'), 'A1', '撞上禁用批次时也对齐写法，提示里才对得上')
assert.deepEqual(batchStateOf(withOff, '2'), { kind: 'new', suggest: 'AM2', existing: 1 }, '禁用的 X2 不参与相似提示，也不计入已有批次')
assert.equal(batchStateOf([bt('X2', 0, '', { disabled: true })], 'X-2').kind, 'disabled')

/* ── 单行校验 ── */
const l = line()
const d = (patch: Partial<InboundLineDraft> = {}): InboundLineDraft => ({ ...createDraft(l), ...patch })
assert.equal(checkLine(l, d(), true).error, '')
assert.equal(checkLine(l, d({ receivedQty: '0' }), true).error, '实收须大于 0')
assert.equal(checkLine(l, d({ receivedQty: '' }), true).error, '实收须大于 0')
assert.equal(checkLine(l, d({ receivedQty: '161' }), true).error, '超过应收 160')
const short = checkLine(l, d({ receivedQty: '158' }), true)
assert.equal(short.diff, -2)
assert.equal(short.needReason, true, '有差异必须选原因')
assert.equal(checkLine(l, d({ receivedQty: '158', diffReason: '破损' }), true).needReason, false)
assert.equal(checkLine(l, d({ costPrice: '-1' }), true).costError, true)
assert.equal(checkLine(l, d({ costPrice: '' }), true).costError, true)
assert.equal(checkLine(l, d({ costPrice: '' }), false).costError, false, '不能看成本时不校验单价')

assert.equal(isCostAdjusted(l, d()), false)
assert.equal(isCostAdjusted(l, d({ costPrice: '4.85' })), true)
assert.equal(lineAmount(d({ receivedQty: '158' })), 726.8)
assert.equal(lineAmount(d({ costPrice: 'x' })), null)

/* ── 整车 ── */
const a = line({ recordId: 1 })
const b = line({ recordId: 2, code: '48200', remainingQty: 210, batches: [] })
const drafts = new Map<number, InboundLineDraft>([[1, createDraft(a)], [2, createDraft(b)]])
const of = (item: PendingInboundLine) => drafts.get(item.recordId)!

let group = checkGroup([a, b], of, true)
assert.equal(group.blocker, '')
assert.equal(group.qty, 370)
assert.equal(group.cost, 1702)

drafts.get(1)!.receivedQty = '158'
group = checkGroup([a, b], of, true)
assert.equal(group.blocker, '还有 1 行没选差异原因', '按钮旁边要直接说缺什么')
drafts.get(1)!.diffReason = '破损'
drafts.get(2)!.on = false
group = checkGroup([a, b], of, true)
assert.equal(group.blocker, '')
assert.equal(group.selected.length, 1, '没勾的行不入库')
assert.equal(group.diff, -2)
drafts.get(1)!.on = false
assert.equal(checkGroup([a, b], of, true).blocker, '没有勾选要入库的行')
drafts.get(1)!.on = true
drafts.get(1)!.costPrice = 'abc'
assert.equal(checkGroup([a, b], of, true).blocker, '1 行入库单价有误')
assert.equal(checkGroup([a, b], of, false).blocker, '', '不能看成本时单价不影响入库')
drafts.get(1)!.costPrice = '4.8491'
const off = line({ recordId: 3, batches: [bt('A2', 0, '', { disabled: true })] })
drafts.set(3, createDraft(off))
assert.equal(checkGroup([a, off], of, true).blocker, '1 行的批次已禁用，改成别的批次或先启用', '撞上禁用批次不能入库')
drafts.get(3)!.on = false
assert.equal(checkGroup([a, off], of, true).blocker, '', '没勾的行不管')

/* ── 过账数据 ── */
drafts.get(1)!.costPrice = '4.8491'
drafts.get(1)!.batch = 'a2'
const payload = buildApproveLines([a], of, true)
assert.deepEqual(
  payload,
  [{ recordId: 1, receivedQty: 158, colorCode: 'A2', diffReason: '破损', track: true, location: 'A-01', costPrice: 4.85 }],
  '没选库位时沿用并入批次现在的库位',
)
drafts.get(1)!.receivedQty = '160'
const noCost = buildApproveLines([a], of, false)
assert.equal('costPrice' in noCost[0], false, '不能看成本时不传单价，由后端按进价 + 上车费')
assert.equal(noCost[0].diffReason, '', '没有差异时不带着之前选过的原因')

/* ── 库位 ── */
const withLoc = line()
assert.equal(inheritedLocation(withLoc, createDraft(withLoc)), 'A-01', '并入已有批次时带出它现在的库位')
assert.equal(effectiveLocation(withLoc, { ...createDraft(withLoc), location: 'B-02' }), 'B-02', '选了就用选的')
assert.equal(effectiveLocation(withLoc, { ...createDraft(withLoc), batch: '1' }), '', '改到没记过库位的批次，沿用的也跟着变')
assert.equal(effectiveLocation(withLoc, { ...createDraft(withLoc), batch: 'NEW9' }), '', '新批次没有可沿用的库位')
const noLoc = buildApproveLines([withLoc], () => ({ ...createDraft(withLoc), batch: 'NEW9' }), false)
assert.equal('location' in noLoc[0], false, '没有库位就不传')

/* ── 日期分段 ── */
/* ── 费用分摊算出的单价（2026-10-14）：A 算分摊、B 审核，B 打开也是分摊后的单价 ── */
const allocated = line({ feeRate: 0.13, allocatedUnitFee: 0.57, freightAllocationId: 3 })
assert.equal(createDraft(allocated).costPrice, '5.30', '算过分摊的按 进价 + 上车费 + 每单位分摊 预填')
assert.equal(isCostAllocated(allocated, createDraft(allocated)), true)
assert.equal(isCostAllocated(allocated, { ...createDraft(allocated), costPrice: '5.40' }), false, '手改过就不算分摊单价')
assert.equal(createDraft(line({ price: null, allocatedUnitFee: null })).costPrice, '', '不能看成本时仍留空')

// 页面已打开（草稿按默认单价），别人算了分摊、队列刷新：没手改过的行跟着换
const opened = createDraft(line({ feeRate: 0.13 }))
assert.equal(syncDraftCost(allocated, opened), true)
assert.equal(opened.costPrice, '5.30')
assert.equal(syncDraftCost(allocated, opened), false, '预填值没变就不动')
// 手改过的行不被覆盖
const edited = { ...createDraft(line({ feeRate: 0.13 })), costPrice: '4.90' }
assert.equal(syncDraftCost(allocated, edited), false)
assert.equal(edited.costPrice, '4.90', '手改过的单价保持不动')
// 分摊作废（数量变了，后端不再给每单位分摊）：没手改过的回到默认单价
assert.equal(syncDraftCost(line({ feeRate: 0.13 }), opened), true)
assert.equal(opened.costPrice, '4.73')

/* ── 调货退货行 ── */
{
  const ret = line({ isReturn: true, orderedQty: 20, remainingQty: 20 })
  const draftOf = () => ({ ...createDraft(ret), costPrice: '' })
  assert.equal(checkLine(ret, draftOf(), true).costError, false, '退货行不填单价，不算单价有误')
  assert.equal(checkGroup([ret], draftOf, true).blocker, '', '从已有批次 A2 扣，可以审核')
  const unknown = () => ({ ...createDraft(ret), batch: 'Z9' })
  assert.match(checkGroup([ret], unknown, true).blocker, /库存里没有/, '退货不能扣库存里没有的批次')
  const dto = buildApproveLines([ret], draftOf, true)[0]
  assert.equal(dto.costPrice, undefined, '退货不传单价')
  assert.equal(dto.location, undefined, '退货不传库位')
  // 出库成本：所选批次的加权平均入库成本，没有就按进价
  const costed = line({ isReturn: true, batchCosts: { A2: 5.12 } })
  assert.deepEqual(returnCostOf(costed, createDraft(costed)), { cost: 5.12, fallback: false })
  assert.deepEqual(returnCostOf(costed, { ...createDraft(costed), batch: '1' }), { cost: 4.6, fallback: true })
}

/* ── 退货从多个批次扣（多色号分摊退货） ── */
{
  const multiRet = line({
    recordId: 99,
    isReturn: true,
    colorCode: '1',
    orderedQty: 10,
    remainingQty: 10,
    price: 5,
    batches: [bt('1', 2), bt('2', 8), bt('3', 5), bt('OLD', 0, '', { disabled: true })],
    batchCosts: { '1': 4, '2': 6 },
  })
  assert.equal(canSplitReturnBatch(multiRet), true, '有 2 个以上可选批次时允许分批退货')
  assert.equal(canSplitReturnBatch(line({ isReturn: false, batches: multiRet.batches })), false, '进货行不分批')
  assert.equal(canSplitReturnBatch(line({ isReturn: true, batches: [bt('1', 2), bt('OLD', 0, '', { disabled: true })] })), false, '只有 1 个未禁用批次时不提供分批')

  // 严格禁止负库存策略下：单批不够退时拦截并提示可从多个批次扣
  const dSingle = createDraft(multiRet)
  assert.deepEqual(singleReturnBatchShortage(multiRet, dSingle), { colorCode: '1', stock: 2, qty: 10 })
  assert.match(checkGroup([multiRet], () => dSingle, true, 'FORBID').blocker, /库存不足，可从多个批次扣/)
  assert.equal(checkGroup([multiRet], () => dSingle, true, 'WARN').blocker, '', '警告放行策略下不拦单批超扣')

  // 只有一个批次且不够退时：拦截但不提示分批
  const oneBatchRet = line({ recordId: 98, isReturn: true, colorCode: '1', orderedQty: 10, remainingQty: 10, batches: [bt('1', 2)] })
  assert.equal(checkGroup([oneBatchRet], () => createDraft(oneBatchRet), true, 'FORBID').blocker, '1 行批次库存不足')

  // 点「分批扣」：当前批 1 结存 2 < 实退 10，第一批自动填 2，第二批留空算余下 8，焦点落第二批选批次
  const dSplit = createDraft(multiRet)
  assert.deepEqual(startBatchSplit(multiRet, dSplit), { focusIndex: 1, focusPart: 'batch' })
  assert.deepEqual(dSplit.batchSplits, [
    { batch: '1', qty: '2', auto: false },
    { batch: '', qty: '', auto: true },
  ])
  assert.equal(batchSplitQtyOf(dSplit, 1), 8)
  assert.equal(checkBatchSplit(multiRet, dSplit, 'FORBID')!.error, '有批次没选', '第二批空串不视作 DF')
  assert.match(checkGroup([multiRet], () => dSplit, true, 'FORBID').blocker, /有批次没选/)

  // 选第二批「2」：2 + 8 = 10，各批都在结存内，可以审核
  applyBatchSplitPick(multiRet, dSplit, 1, '2')
  assert.equal(checkBatchSplit(multiRet, dSplit, 'FORBID')!.error, '')
  assert.equal(checkGroup([multiRet], () => dSplit, true, 'FORBID').blocker, '')
  // 加权平均出库成本：(2 * 4 + 8 * 6) / 10 = 5.60
  assert.deepEqual(returnBatchUnitCost(multiRet, '1'), { cost: 4, fallback: false })
  assert.deepEqual(returnBatchUnitCost(multiRet, '3'), { cost: 5, fallback: true })
  assert.deepEqual(returnCostOf(multiRet, dSplit), { cost: 5.6, fallback: false })
  // 过账 DTO：传 batches，不传 colorCode / location / costPrice
  assert.deepEqual(
    buildApproveLines([multiRet], () => dSplit, true),
    [{ recordId: 99, receivedQty: 10, batches: [{ colorCode: '1', qty: 2 }, { colorCode: '2', qty: 8 }], diffReason: '' }],
  )

  // 严格禁止下某批超结存被拦；警告策略下不拦但给 pieceWarn
  dSplit.batchSplits![0].qty = '3'
  const forbidShort = checkBatchSplit(multiRet, dSplit, 'FORBID')!
  assert.equal(forbidShort.error, '有批次库存不足')
  assert.equal(forbidShort.pieceErrors[0], '超过结存 2')
  const warnShort = checkBatchSplit(multiRet, dSplit, 'WARN')!
  assert.equal(warnShort.error, '')
  assert.match(warnShort.pieceWarns[0], /将转负/)

  // 批次重复、库存不存在、合计对不上校验
  dSplit.batchSplits![0].qty = '2'
  dSplit.batchSplits![1].batch = '1'
  assert.equal(checkBatchSplit(multiRet, dSplit, 'FORBID')!.error, '批次重复')
  dSplit.batchSplits![1].batch = 'Z9'
  assert.equal(checkBatchSplit(multiRet, dSplit, 'FORBID')!.error, '有批次库存里没有')
  dSplit.batchSplits![1] = { batch: '2', qty: '7', auto: false }
  assert.equal(checkBatchSplit(multiRet, dSplit, 'FORBID')!.error, '数量和实退对不上')

  // 加第三批、改实退、删批收起
  dSplit.batchSplits![1] = { batch: '2', qty: '', auto: true }
  dSplit.batchSplits![0].qty = '2'
  addBatchSplit(multiRet, dSplit)
  assert.equal(dSplit.batchSplits!.length, 3)
  assert.deepEqual(dSplit.batchSplits![1], { batch: '2', qty: '8', auto: false })
  assert.equal(dSplit.batchSplits![2].auto, true)
  dSplit.batchSplits![1].qty = '5'
  applyBatchSplitPick(multiRet, dSplit, 2, '3')
  assert.equal(batchSplitQtyOf(dSplit, 2), 3)
  assert.equal(checkBatchSplit(multiRet, dSplit, 'FORBID')!.error, '')
  // 去掉第三批、再去掉第一批 → 只剩一批时收起回单批「2」
  removeBatchSplit(multiRet, dSplit, 2)
  assert.equal(dSplit.batchSplits![1].auto, true)
  removeBatchSplit(multiRet, dSplit, 0)
  assert.equal(dSplit.batchSplits, null)
  assert.equal(dSplit.batch, '2')

  // 录入的色号在库存里不存在时进入分批：两批都空，选第一批按结存预填数量
  const missingRet = line({ ...multiRet, colorCode: 'NOPE' })
  const dMissing = createDraft(missingRet)
  assert.deepEqual(startBatchSplit(missingRet, dMissing), { focusIndex: 0, focusPart: 'batch' })
  applyBatchSplitPick(missingRet, dMissing, 0, '1')
  assert.equal(dMissing.batchSplits![0].qty, '2', '选第一批时自动按结存与未分配量的较小值预填')
  assert.equal(batchSplitQtyOf(dMissing, 1), 8)
  endBatchSplit(missingRet, dMissing)
  assert.equal(dMissing.batchSplits, null)
  assert.equal(dMissing.batch, '1')

  // 同卡片两行退同一批次，各自不超但合计超过结存：严格禁止下拦截
  const r1 = line({ recordId: 201, isReturn: true, goodsId: 50, colorCode: '2', orderedQty: 5, remainingQty: 5, batches: [bt('2', 8)] })
  const r2 = line({ recordId: 202, isReturn: true, goodsId: 50, colorCode: '2', orderedQty: 5, remainingQty: 5, batches: [bt('2', 8)] })
  const rMap = new Map([[201, createDraft(r1)], [202, createDraft(r2)]])
  assert.match(checkGroup([r1, r2], item => rMap.get(item.recordId)!, false, 'FORBID').blocker, /同批次合计退货量超过库存结存/)
}

/* ── 分放到多个库位 ── */
{
  const sl = line()
  const d = createDraft(sl)
  startSplit(sl, d)
  assert.deepEqual(d.splits, [{ location: 'A-01', qty: '160', auto: false }, { location: '', qty: '', auto: true }], '第一处是沿用的库位、数量等于实收')
  assert.equal(splitQtyOf(d, 1), 0, '余下 = 实收 − 前面几处')
  assert.equal(checkSplit(d)!.error, '有库位没选')
  d.splits![0].qty = '100'
  d.splits![1].location = 'B-02'
  assert.equal(splitQtyOf(d, 1), 60)
  assert.equal(checkSplit(d)!.error, '')
  d.receivedQty = '150'
  assert.equal(splitQtyOf(d, 1), 50, '改实收，余下跟着变')
  const of1 = () => d
  assert.deepEqual(
    buildApproveLines([sl], of1, false)[0].locations,
    [{ location: 'A-01', qty: 100 }, { location: 'B-02', qty: 50 }],
    '分放时传各处数量，不传 location',
  )
  assert.equal(buildApproveLines([sl], of1, false)[0].location, undefined)
  d.diffReason = '破损'
  assert.equal(checkGroup([sl], of1, false).blocker, '')

  d.splits![1] = { location: 'B-02', qty: '60', auto: false }
  assert.equal(checkSplit(d)!.error, '数量和实收对不上', '两处都是手填的：合计 160 ≠ 实收 150')
  assert.equal(checkGroup([sl], of1, false).blocker, '1 行分放数量和实收对不上')
  d.splits![1].location = 'A-01'
  assert.equal(checkSplit(d)!.error, '库位重复')

  d.splits![1] = { location: 'B-02', qty: '', auto: true }
  addSplit(d)
  assert.deepEqual(d.splits![1], { location: 'B-02', qty: '50', auto: false }, '再加一处：原来的余下保留数字、变成实的')
  assert.equal(d.splits![2].auto, true)
  addSplit(d)
  addSplit(d)
  assert.equal(d.splits!.length, MAX_LOCATION_SPLITS, '最多 4 处')

  removeSplit(sl, d, 3)
  assert.equal(d.splits![2].auto, true, '删掉余下，新的最后一处接着算余数')
  removeSplit(sl, d, 2)
  removeSplit(sl, d, 0)
  assert.equal(d.splits, null, '只剩一处时收起分放')
  assert.equal(d.location, 'B-02', '库位是剩下的那一处')

  const back = createDraft(sl)
  startSplit(sl, back)
  endSplit(sl, back)
  assert.equal(back.location, '', '留下的就是沿用的库位：回到「沿用」')
}

assert.deepEqual(describeQueueDay('2026-09-23', '2026-09-23'), { label: '今天 · 9月23日 周三', age: 0 })
assert.deepEqual(describeQueueDay('2026-09-22', '2026-09-23'), { label: '昨天 · 9月22日 周二', age: 1 })
assert.deepEqual(describeQueueDay('2026-09-21', '2026-09-23'), { label: '9月21日 周一', age: 2 })

assert.equal(
  inboundGridColumns(true, true),
  '34px minmax(150px, 220px) 144px 115px 80px 90px 128px minmax(160px, 1fr) 140px minmax(32px, 142px)',
  '地址列始终展示并吸收余宽，入库成本单价及前列紧凑定宽且位置恒定，收货差异在宽屏下往左收拢 110px',
)
assert.equal(
  inboundGridColumns(false, false),
  '34px minmax(150px, 220px) 144px 115px 80px 90px minmax(160px, 1fr) 112px',
)
assert.equal(inboundGridMinWidth(true, true), 1195)
assert.equal(inboundGridMinWidth(false, false), 987)

/* ── 入库单历史「入库摘要」：前 2 个不重复编号 + 「等共 N 项商品」 ── */
assert.deepEqual(inboundItemSummaryView({ itemCount: 0, itemSummaries: [] }), {
  codes: '', countText: '', truncated: false, title: '',
})
assert.deepEqual(
  inboundItemSummaryView({
    itemCount: 1,
    itemSummaries: [{ code: '1261', colorCode: 'DF', qty: 30, unit: '片' }],
  }),
  { codes: '1261', countText: '共1项商品', truncated: false, title: '1261 × 30片' },
)
assert.deepEqual(
  inboundItemSummaryView({
    itemCount: 6,
    itemSummaries: [
      { code: '1261', colorCode: 'DF', qty: 10, unit: '片' },
      { code: '2507', colorCode: 'A1', qty: 20, unit: '片' },
      { code: '3308', colorCode: 'DF', qty: 5, unit: '片' },
      { code: '4102', colorCode: 'DF', qty: 8, unit: '片' },
      { code: '5190', colorCode: 'B2', qty: 4, unit: '箱' },
      { code: '6011', colorCode: 'DF', qty: 2, unit: '箱' },
    ],
  }),
  {
    codes: '1261、2507',
    countText: '等共6项商品',
    truncated: true,
    title: '1261 × 10片\n2507（A1）× 20片\n3308 × 5片\n4102 × 8片\n5190（B2）× 4箱\n6011 × 2箱',
  },
  '超过 2 个不重复编号时展示前 2 个 + 等共N项商品',
)
assert.deepEqual(
  inboundItemSummaryView({
    itemCount: 3,
    itemSummaries: [
      { code: '1261', colorCode: 'A1', qty: 10, unit: '片' },
      { code: '1261', colorCode: 'A2', qty: 12, unit: '片' },
      { code: '2507', colorCode: 'DF', qty: 5, unit: '片' },
    ],
  }),
  {
    codes: '1261、2507',
    countText: '共3项商品',
    truncated: false,
    title: '1261（A1）× 10片\n1261（A2）× 12片\n2507 × 5片',
  },
  '同编号不同色号去重展示，不加「等」',
)
assert.deepEqual(
  inboundItemSummaryView({ itemCount: 4 }),
  { codes: '', countText: '共4项商品', truncated: false, title: '' },
  '缺少明细摘要数据时退化展示总项数',
)

console.log('待入库审核（默认单价、批次匹配、行与整车校验、过账数据、库位、日期分段、列布局、入库摘要）测试通过')
