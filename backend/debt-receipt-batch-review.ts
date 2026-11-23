import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { CURRENT_SCHEMA_VERSION } from './schema'
import { getSetting, type AppDatabase } from './db/core'
import { linkExactDebtReceiptBatch, previewDebtReceiptBatchReview } from './db/money/debtReceiptBatchReview'

function buildPreview(db: AppDatabase, database: string) {
  const schemaVersion = Number(getSetting(db, 'schema_version'))
  if (schemaVersion !== CURRENT_SCHEMA_VERSION) {
    throw new Error(`账套版本 ${schemaVersion || '未知'} 与脚本版本 ${CURRENT_SCHEMA_VERSION} 不一致，请使用对应版本的账套。`)
  }
  const review = previewDebtReceiptBatchReview(db)
  const fingerprint = createHash('sha256').update(JSON.stringify({
    database, schemaVersion, generation: getSetting(db, 'database_generation'), ...review,
  })).digest('hex')
  return { database, schemaVersion, fingerprint, ...review }
}

async function main() {
  const [databaseArg, mode, planFile, ...extra] = process.argv.slice(2)
  if (!databaseArg || databaseArg === '--help' || (mode !== undefined && (mode !== '--apply' || !planFile || extra.length))) {
    console.log('预览: npm run receipts:review -- <账套.db>\n执行: 退出连接该账套的应用和服务端后，运行 npm run receipts:review -- <账套.db> --apply <预览报告.json>')
    if (databaseArg && databaseArg !== '--help') process.exitCode = 1
    return
  }
  const database = fs.realpathSync(databaseArg)
  const apply = mode === '--apply'
  const db = new Database(database, { readonly: !apply, fileMustExist: true, timeout: 2_000 })
  try {
    const preview = db.transaction(() => buildPreview(db, database))()
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
    if (!apply) {
      const reportPath = path.resolve('reports', `debt-receipt-review-${path.parse(database).name}-${timestamp}.json`)
      fs.mkdirSync(path.dirname(reportPath), { recursive: true })
      fs.writeFileSync(reportPath, `${JSON.stringify(preview, null, 2)}\n`, { flag: 'wx' })
      console.log(JSON.stringify({
        mode: 'preview', database, reportPath,
        eligible: preview.eligible.length, manual: preview.manual.length,
        retainedPreviousLinks: preview.eligible.filter(pair => pair.hasPreviousLink).length,
      }, null, 2))
      return
    }

    const approved = JSON.parse(fs.readFileSync(planFile, 'utf8')) as { database?: string; fingerprint?: string }
    const requireSamePreview = (fingerprint: string) => {
      if (approved?.database !== database || approved.fingerprint !== fingerprint) {
        throw new Error('账套或待复核数据已变化，请对实际账套重新生成预览。')
      }
    }
    requireSamePreview(preview.fingerprint)
    if (!preview.eligible.length) {
      console.log('暂无符合批量复核条件的收款。')
      return
    }

    const backupPath = path.join(path.dirname(database), 'backups', `before-receipt-review-${path.parse(database).name}-${timestamp}.db`)
    fs.mkdirSync(path.dirname(backupPath), { recursive: true })
    const dataVersion = db.pragma('data_version', { simple: true })
    await db.backup(backupPath)
    db.pragma('foreign_keys = ON')
    db.pragma('locking_mode = EXCLUSIVE')
    const remaining = db.transaction(() => {
      if (db.pragma('data_version', { simple: true }) !== dataVersion) {
        throw new Error('备份期间账套有新写入，请退出应用和服务端后重新预览。')
      }
      const fresh = buildPreview(db, database)
      requireSamePreview(fresh.fingerprint)
      linkExactDebtReceiptBatch(db, fresh.eligible)
      return previewDebtReceiptBatchReview(db).manual.length
    }).exclusive()
    console.log(JSON.stringify({ mode: 'apply', database, linked: preview.eligible.length, manual: remaining, backupPath }, null, 2))
  } finally {
    db.close()
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error))
  if (String(error?.code ?? '').startsWith('SQLITE_BUSY')) console.error('账套仍在使用，请退出连接该账套的应用和服务端。')
  process.exitCode = 1
})
