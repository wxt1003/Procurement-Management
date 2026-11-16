import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import Database from 'better-sqlite3'
import CipherDatabase from 'better-sqlite3-multiple-ciphers'
import { needsDatabaseRecovery, recoverPlaintextDatabases } from './databaseRecovery'

async function main() {
  const root = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'database-recovery-'))
  const password = "Previous'密码-2026!"
  const primary = path.join(root, 'procurement.db')
  try {
    assert.equal(needsDatabaseRecovery(primary), false)
    fs.mkdirSync(path.join(root, 'stores'))
    fs.mkdirSync(path.join(root, 'backups'))
    const files = [primary, path.join(root, 'accounts.db'), path.join(root, 'stores', 'store-2.db'), path.join(root, 'backups', 'old.db')]
    for (const file of files) {
      const db = new CipherDatabase(file)
      db.key(Buffer.from(password))
      db.pragma('journal_mode = WAL')
      db.exec('CREATE TABLE sample(value TEXT)')
      db.prepare('INSERT INTO sample VALUES (?)').run('original-data-survives')
      db.close()
    }
    const zipped = path.join(root, 'backups', 'old.db.gz')
    fs.writeFileSync(zipped, zlib.gzipSync(fs.readFileSync(files[3]!)))
    assert.equal(needsDatabaseRecovery(primary), true)
    const original = fs.readFileSync(primary)
    await assert.rejects(recoverPlaintextDatabases(primary, 'incorrect-password'), /原加密密码/)
    assert.deepEqual(fs.readFileSync(primary), original)
    await recoverPlaintextDatabases(primary, password)
    assert.equal(needsDatabaseRecovery(primary), false)
    for (const file of files) {
      const db = new Database(file, { readonly: true })
      assert.equal((db.prepare('SELECT value FROM sample').get() as any).value, 'original-data-survives')
      db.close()
      assert.equal(fs.existsSync(file + '.before-plain-recovery'), false)
    }
    const restored = path.join(root, 'restored.db')
    fs.writeFileSync(restored, zlib.gunzipSync(fs.readFileSync(zipped)))
    const plain = new Database(restored, { readonly: true })
    assert.equal((plain.prepare('SELECT value FROM sample').get() as any).value, 'original-data-survives')
    plain.close()
    // A subsequent ordinary start needs neither the old key nor a recovery pass over backups.
    assert.equal(needsDatabaseRecovery(primary), false)
    console.log('✅ 加密旧库一次性恢复、原数据保留、历史备份恢复和错误密码保护测试通过')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
