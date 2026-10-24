/**
 * lk361 销售汇总 → 新系统（数据分析看板的同比、停用日前的数字）。只导汇总，不导原始单据。
 *
 * 运行（在项目根目录，**晚上**跑——白天门店还在用，不要和营业抢资源）：
 *   node lk361/run-import.mjs sales                    试导：复制 procurement.db 到 lk361/.work/sales-trial.db 再导
 *   node lk361/run-import.mjs sales --apply            正式导入 procurement.db（先备份到 backups/）
 *   --db 路径：要导入的数据库，默认项目根目录的 procurement.db；正式库在 %APPDATA%\procurement-management\procurement.db
 *   其他参数：--until 2026-10-15（只导这一天及以前，停用后再导一次用）
 *            --archive 路径（备份库，默认 lk361/lk361_archive.db）
 * 可以反复运行：每次整表重写三张汇总表（lk361_sales_daily / _goods_month / _goods_day）。
 * 停用日在「参数设置 → 系统设置」里看和改；没设时取导入数据的最后一天。
 */
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { getLk361SalesStatus, importLk361Sales, openAppDatabase } from '../backend/db'

const ROOT = process.cwd()
const TRIAL_DB = path.join(ROOT, 'lk361', '.work', 'sales-trial.db')

const argv = process.argv.slice(2)
const option = (name: string) => {
  const index = argv.indexOf(`--${name}`)
  return index >= 0 ? argv[index + 1] : undefined
}
/** 路径里的 %APPDATA% / $env:APPDATA 自己展开：PowerShell 不展开 %…%，原样传进来会被当成相对路径 */
const expandEnv = (text: string) => text
  .replace(/%([A-Za-z_][A-Za-z0-9_]*)%/g, (whole, name: string) => process.env[name] ?? whole)
  .replace(/\$env:([A-Za-z_][A-Za-z0-9_]*)/gi, (whole, name: string) => process.env[name] ?? whole)
const DB_OPTION = option('db')
/** 目标库：--db 指定，默认项目根目录的 procurement.db */
const LIVE_DB = path.resolve(DB_OPTION ? expandEnv(DB_OPTION) : path.join(ROOT, 'procurement.db'))
const APPLY = argv.includes('--apply')
const ARCHIVE = path.resolve(option('archive') ?? path.join(ROOT, 'lk361', 'lk361_archive.db'))
const UNTIL = option('until')

async function main() {
  if (!fs.existsSync(LIVE_DB)) throw new Error(`找不到 ${LIVE_DB}`)
  if (!fs.existsSync(ARCHIVE)) throw new Error(`找不到 lk361 存档 ${ARCHIVE}`)
  let target = TRIAL_DB
  const source = new Database(LIVE_DB, { readonly: true })
  if (APPLY) {
    // 备份放在目标库旁边的 backups/，和程序自己的备份在一处
    const backupDir = path.join(path.dirname(LIVE_DB), 'backups')
    fs.mkdirSync(backupDir, { recursive: true })
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
    const backup = path.join(backupDir, `procurement-before-lk361-sales-${stamp}.db`)
    await source.backup(backup)
    console.log(`已备份 ${LIVE_DB} → ${backup}`)
    target = LIVE_DB
  } else {
    fs.mkdirSync(path.dirname(TRIAL_DB), { recursive: true })
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(TRIAL_DB + suffix, { force: true })
    await source.backup(TRIAL_DB)
    console.log(`试导：已复制 ${LIVE_DB} → ${path.relative(ROOT, TRIAL_DB)}（原库不动）`)
  }
  source.close()

  const db = openAppDatabase(target)
  try {
    const started = Date.now()
    const result = importLk361Sales(db, ARCHIVE, { until: UNTIL })
    const status = getLk361SalesStatus(db)
    console.log(`导入完成（${((Date.now() - started) / 1000).toFixed(1)} 秒）：`)
    console.log(`  按天汇总   ${result.days} 天（${result.firstDate} ~ ${result.lastDate}）`)
    console.log(`  编号 × 月  ${result.goodsMonthRows} 行`)
    console.log(`  编号 × 天  ${result.goodsDayRows} 行（只留最后 13 个月）`)
    console.log(`  生效的停用日：${status.effectiveCutoff}${status.cutoffSetting ? '（设置里填的）' : '（没设，取导入数据的最后一天）'}`)
    if (!APPLY) console.log('这是试导。确认无误后加 --apply 导入正式库（运行前关掉进销存程序）。')
  } finally {
    db.close()
  }
}

main().catch(error => {
  console.error('导入失败：', error instanceof Error ? error.message : error)
  process.exitCode = 1
})
