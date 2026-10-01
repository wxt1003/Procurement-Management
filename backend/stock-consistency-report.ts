/**
 * 库存一致性对账（M6 · T6.2）：`npm run audit:stock-consistency`。
 * 原型见 specs/002-inventory/prototypes/m6-reports.html 的「对账结果」。
 *
 * 和 audit:account-consistency 一样只在**生产库的副本**上跑，不改动原库。
 *
 * 校验分两级：
 * · FAILURE —— 账本身坏了（结存与流水对不上、重复过账、单据与流水不配平……），脚本以退出码 2 结束。
 * · WARNING —— 业务上允许、但需要有人看一眼的状态。**负库存的级别由负库存策略决定**：
 *   「严格禁止」时出现负数说明拦截被绕过了，是 FAILURE；「警告放行 / 不校验」时它是预期内的，是 WARNING。
 */
import {
  auditStockBalanceConsistency,
  getStockNegativePolicy,
  type AppDatabase,
  type StockNegativePolicy,
} from './db'

export type StockCheckSeverity = 'FAILURE' | 'WARNING'

export interface StockConsistencyCheck {
  code: string
  title: string
  /** 这一项断言的是什么，写给看报告的人 */
  assertion: string
  severity: StockCheckSeverity
  /** 检查了多少条（流水 / 结存格 / 单据明细行） */
  checked: number
  issueCount: number
  /** 前 20 条问题样本，用来定位 */
  samples: Array<Record<string, unknown>>
}

export interface StockConsistencyReport {
  schemaVersion: 1
  generatedAt: string
  execution: {
    mode: 'READ_ONLY_SOURCE_COPY'
    sourceDatabase: string
    sourceModified: false
  }
  negativePolicy: StockNegativePolicy
  checks: StockConsistencyCheck[]
  summary: {
    movementCount: number
    balanceCount: number
    failureCount: number
    warningCount: number
  }
}

const SAMPLE_LIMIT = 20

/*
 * 每条流水对应的来源明细行，以及按单据推出来的「应有」数量与批次。
 * 三类来源各写一段，UNION 起来给下面几项校验共用。
 */
const EXPECTED_MOVEMENTS_SQL = `
  SELECT 'sales_order_item' AS source_type, i.id AS line_id, o.order_no AS order_no,
    o.status = 'POSTED' AS doc_posted,
    i.goods_id, COALESCE(NULLIF(TRIM(i.color_code), ''), 'DF') AS color_code,
    CASE WHEN o.doc_type = 'OUT' THEN -i.qty ELSE i.qty END AS expected_qty
  FROM sales_order_items i JOIN sales_orders o ON o.id = i.order_id

  UNION ALL
  -- 入库单没有草稿态：审核那一刻建单即过账。goods_id = 0 的历史行不产生流水
  SELECT 'stock_inbound_item', i.id, o.order_no,
    1,
    i.goods_id, COALESCE(NULLIF(TRIM(i.color_code), ''), 'DF'),
    CASE WHEN o.doc_type = 'IN' THEN i.received_qty ELSE -i.received_qty END
  FROM stock_inbound_items i JOIN stock_inbound_orders o ON o.id = i.order_id
  WHERE i.goods_id > 0

  UNION ALL
  -- 盘点差额为 0 的行不写流水，不算「应有」
  SELECT 'stock_count_item', i.id, o.order_no,
    o.status = 'POSTED',
    i.goods_id, COALESCE(NULLIF(TRIM(i.color_code), ''), 'DF'),
    ROUND(i.actual_qty - i.book_qty, 4)
  FROM stock_count_items i JOIN stock_count_orders o ON o.id = i.order_id
  WHERE ROUND(i.actual_qty - i.book_qty, 4) <> 0
`

export function buildStockConsistencyReport(
  db: AppDatabase,
  options: { sourceDatabase: string; generatedAt?: string },
): StockConsistencyReport {
  const count = (sql: string) => Number((db.prepare(sql).get() as { n: number }).n ?? 0)
  const movementCount = count('SELECT COUNT(*) AS n FROM stock_movements')
  const balanceCount = count('SELECT COUNT(*) AS n FROM stock_balances')
  const policy = getStockNegativePolicy(db)
  const checks: StockConsistencyCheck[] = []

  const add = (
    code: string,
    title: string,
    assertion: string,
    severity: StockCheckSeverity,
    checked: number,
    issues: Array<Record<string, unknown>>,
  ) => {
    checks.push({ code, title, assertion, severity, checked, issueCount: issues.length, samples: issues.slice(0, SAMPLE_LIMIT) })
  }

  const all = (sql: string) => db.prepare(sql).all() as Array<Record<string, unknown>>

  add(
    'balanceMatchesMovements', '结存 = 流水合计',
    'stock_balances.qty == SUM(stock_movements.qty)，按 (编号, 色号, 仓库)；含「有流水无结存行」',
    'FAILURE', balanceCount,
    auditStockBalanceConsistency(db).map(issue => ({ ...issue })),
  )

  add(
    'idempotentPosting', '过账幂等',
    '同一 (source_type, source_line_id) 只过账一次',
    'FAILURE', movementCount,
    all(`
      SELECT source_type AS sourceType, source_line_id AS sourceLineId, COUNT(*) AS movements
      FROM stock_movements WHERE source_type <> ''
      GROUP BY source_type, source_line_id HAVING COUNT(*) > 1
    `),
  )

  add(
    'colorCodeNotBlank', '色号非空',
    "TRIM(color_code) <> ''（空色号应归 DF）",
    'FAILURE', movementCount,
    all("SELECT id, code, date FROM stock_movements WHERE TRIM(color_code) = ''"),
  )

  add(
    'noZeroQty', '零数量流水',
    '不存在 qty = 0 的流水',
    'FAILURE', movementCount,
    all('SELECT id, code, color_code AS colorCode, date FROM stock_movements WHERE qty = 0'),
  )

  add(
    'noOrphanMovements', '孤儿流水',
    'source_line_id 指向的单据明细行仍然存在',
    'FAILURE', movementCount,
    all(`
      SELECT m.id, m.date, m.code, m.source_type AS sourceType, m.source_line_id AS sourceLineId
      FROM stock_movements m
      LEFT JOIN (${EXPECTED_MOVEMENTS_SQL}) e ON e.source_type = m.source_type AND e.line_id = m.source_line_id
      WHERE m.source_type <> '' AND e.line_id IS NULL
    `),
  )

  add(
    'noUnsourcedMovements', '无来源流水',
    '每条流水都挂在某张单据的明细行上（系统没有不经单据的手工调整入口）',
    'WARNING', movementCount,
    all("SELECT id, date, code, type, remark FROM stock_movements WHERE source_type = ''"),
  )

  add(
    'movementsOnlyFromPostedDocs', '流水只来自已过账单据',
    '流水的来源单据是「已过账」——草稿、作废单不该动库存',
    'FAILURE', movementCount,
    all(`
      SELECT m.id, m.date, m.code, e.order_no AS orderNo, m.source_type AS sourceType
      FROM stock_movements m
      JOIN (${EXPECTED_MOVEMENTS_SQL}) e ON e.source_type = m.source_type AND e.line_id = m.source_line_id
      WHERE NOT e.doc_posted
    `),
  )

  const expectedPosted = count(`SELECT COUNT(*) AS n FROM (${EXPECTED_MOVEMENTS_SQL}) WHERE doc_posted`)
  add(
    'postedLinesHaveMovement', '单据与流水配平',
    '每张已过账单据的每一行（盘点差额为 0 的除外）都有且只有一条流水',
    'FAILURE', expectedPosted,
    all(`
      SELECT e.order_no AS orderNo, e.source_type AS sourceType, e.line_id AS lineId
      FROM (${EXPECTED_MOVEMENTS_SQL}) e
      LEFT JOIN stock_movements m ON m.source_type = e.source_type AND m.source_line_id = e.line_id
      WHERE e.doc_posted AND m.id IS NULL
    `),
  )

  add(
    'movementMatchesLine', '流水与明细行一致',
    '流水的编号、色号（不分大小写）、带方向的数量与来源明细行一致',
    'FAILURE', movementCount,
    all(`
      SELECT m.id, e.order_no AS orderNo, m.code,
        m.goods_id AS movementGoodsId, e.goods_id AS lineGoodsId,
        m.color_code AS movementColor, e.color_code AS lineColor,
        m.qty AS movementQty, e.expected_qty AS lineQty
      FROM stock_movements m
      JOIN (${EXPECTED_MOVEMENTS_SQL}) e ON e.source_type = m.source_type AND e.line_id = m.source_line_id
      WHERE m.goods_id <> e.goods_id
        OR m.color_code <> e.color_code COLLATE NOCASE
        OR ABS(m.qty - e.expected_qty) > 0.00001
    `),
  )

  add(
    'noNegativeBalance', '负库存',
    policy === 'FORBID'
      ? '结存 >= 0（负库存策略为「严格禁止」，出现负数说明拦截被绕过）'
      : '结存 >= 0（负库存策略允许放行，这里只做提醒）',
    policy === 'FORBID' ? 'FAILURE' : 'WARNING', balanceCount,
    all(`
      SELECT b.goods_id AS goodsId, g.code, b.color_code AS colorCode, b.warehouse_id AS warehouseId, b.qty
      FROM stock_balances b LEFT JOIN goods g ON g.id = b.goods_id
      WHERE b.qty < 0 ORDER BY b.qty
    `),
  )

  const postedSalesLines = count(`
    SELECT COUNT(*) AS n FROM sales_order_items i JOIN sales_orders o ON o.id = i.order_id
    WHERE o.status = 'POSTED' AND o.doc_type IN ('OUT', 'RETURN')
  `)
  add(
    'salesCostSnapshot', '销售成本快照',
    '已过账的出库 / 退货明细都有成本快照（缺快照的行不进毛利；多为期初建账、没走过入库审核的货）',
    'WARNING', postedSalesLines,
    all(`
      SELECT o.order_no AS orderNo, i.code, i.color_code AS colorCode, i.qty
      FROM sales_order_items i JOIN sales_orders o ON o.id = i.order_id
      WHERE o.status = 'POSTED' AND o.doc_type IN ('OUT', 'RETURN') AND i.cost_amount_cents IS NULL
      ORDER BY o.date DESC, i.id
    `),
  )

  const failing = checks.filter(check => check.issueCount > 0)
  return {
    schemaVersion: 1,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    execution: { mode: 'READ_ONLY_SOURCE_COPY', sourceDatabase: options.sourceDatabase, sourceModified: false },
    negativePolicy: policy,
    checks,
    summary: {
      movementCount,
      balanceCount,
      failureCount: failing.filter(check => check.severity === 'FAILURE').length,
      warningCount: failing.filter(check => check.severity === 'WARNING').length,
    },
  }
}

function markdownCell(value: unknown) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}

export function formatStockConsistencyReportMarkdown(report: StockConsistencyReport): string {
  const lines = [
    '# 库存一致性对账报告',
    '',
    `- 生成时间：${report.generatedAt}`,
    `- 数据源：\`${report.execution.sourceDatabase}\`（在副本上运行，原库未改动）`,
    `- 负库存策略：${report.negativePolicy}`,
    `- 流水 ${report.summary.movementCount} 条 · 结存 ${report.summary.balanceCount} 格`,
    `- 结果：**${report.summary.failureCount} 项失败**，${report.summary.warningCount} 项提醒`,
    '',
    '| 校验项 | 断言 | 级别 | 检查数 | 问题数 |',
    '|---|---|---|---:|---:|',
    ...report.checks.map(check => `| ${markdownCell(check.title)} | ${markdownCell(check.assertion)} | ${
      check.severity === 'FAILURE' ? '失败' : '提醒'} | ${check.checked} | ${check.issueCount === 0 ? '✅ 0' : check.issueCount} |`),
  ]
  for (const check of report.checks.filter(item => item.issueCount > 0)) {
    lines.push('', `## ${check.title}（${check.issueCount}）`, '')
    const keys = [...new Set(check.samples.flatMap(sample => Object.keys(sample)))]
    lines.push(`| ${keys.join(' | ')} |`, `|${keys.map(() => '---').join('|')}|`)
    for (const sample of check.samples) lines.push(`| ${keys.map(key => markdownCell(sample[key])).join(' | ')} |`)
    if (check.issueCount > check.samples.length) lines.push('', `仅列出前 ${check.samples.length} 条。`)
  }
  return `${lines.join('\n')}\n`
}
