import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'
import {
  buildAccountConsistencyReport,
  formatAccountConsistencyReportMarkdown,
} from './account-consistency-report'
import { openAppDatabase } from './db'
import { getSetting, parseJsonObject } from './db/core'
import { DEBT_RECEIPT_MIGRATION_REPORT_SETTING, previewDebtReceiptMigration } from './db/money/debtReceiptMigration'

async function main() {
  const sourcePath = path.resolve(process.argv[2] || 'procurement.db')
  const copyPath = path.resolve(process.argv[3] || '')
  const reportJsonPath = path.resolve(process.argv[4] || 'account-consistency-audit-report.json')
  const reportMarkdownPath = reportJsonPath.replace(/\.json$/i, '') + '.md'
  if (!fs.existsSync(sourcePath)) throw new Error(`数据库不存在：${sourcePath}`)
  if (!copyPath) throw new Error('缺少临时数据库路径')

  const source = new Database(sourcePath, { readonly: true, fileMustExist: true })
  try {
    await source.backup(copyPath)
  } finally {
    source.close()
  }

  const copy = openAppDatabase(copyPath)
  try {
    const savedReceiptMigration = getSetting(copy, DEBT_RECEIPT_MIGRATION_REPORT_SETTING)
    const debtReceiptMigration = savedReceiptMigration
      ? parseJsonObject(savedReceiptMigration) : previewDebtReceiptMigration(copy)
    const report = { ...buildAccountConsistencyReport(copy, { sourceDatabase: sourcePath }), debtReceiptMigration }
    fs.mkdirSync(path.dirname(reportJsonPath), { recursive: true })
    fs.writeFileSync(reportJsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
    fs.writeFileSync(reportMarkdownPath, formatAccountConsistencyReportMarkdown(report), 'utf8')
    console.log(JSON.stringify({
      sourcePath,
      reportJsonPath,
      reportMarkdownPath,
      summary: report.summary,
      consistency: report.consistency,
      debtReceiptMigration,
    }, null, 2))
    if (report.summary.deterministicIssueCount > 0) process.exitCode = 2
  } finally {
    copy.close()
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.stack || error.message : String(error))
  process.exitCode = 1
})
