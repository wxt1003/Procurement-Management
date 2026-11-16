import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { pipeline } from 'node:stream/promises'
import Database from 'better-sqlite3'
import CipherDatabase from 'better-sqlite3-multiple-ciphers'

const HEADER = Buffer.from('SQLite format 3\0')
const RECOVERY_COPY = '.before-plain-recovery'
const markerPath = (primary: string) => path.join(path.dirname(primary), '.sqlite-recovery.pending')

function plaintext(file: string) {
  const handle = fs.openSync(file, 'r')
  try {
    const header = Buffer.alloc(16)
    return fs.readSync(handle, header, 0, 16, 0) === 16 && header.equals(HEADER)
  } finally { fs.closeSync(handle) }
}

function filesIn(dir: string): string[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name)
    return entry.isDirectory() ? filesIn(file) : entry.isFile() && /\.db(?:\.gz|\.encryption-backup|\.before-plain-recovery)?$/.test(entry.name) ? [file] : []
  })
}

/** On ordinary starts this reads only the 16-byte headers of live files, never backup contents. */
export function needsDatabaseRecovery(primary: string) {
  if (fs.existsSync(markerPath(primary))) return true
  const dir = path.dirname(primary)
  return [primary, path.join(dir, 'accounts.db'), ...filesIn(path.join(dir, 'stores')).filter(file => file.endsWith('.db'))]
    .some(file => fs.existsSync(file) && fs.statSync(file).size > 0 && !plaintext(file))
}

function openForRecovery(file: string, password: string) {
  const db = new CipherDatabase(file, { fileMustExist: true })
  try {
    if (!plaintext(file)) {
      const key = Buffer.from(password, 'utf8')
      try { db.key(key) } finally { key.fill(0) }
    }
    db.pragma('temp_store = MEMORY')
    db.prepare('SELECT count(*) FROM sqlite_master').get()
    return db
  } catch {
    db.close()
    throw new Error('原加密密码错误或数据库已损坏，请使用之前设置的加密密码')
  }
}

function verifyPlaintext(file: string) {
  const db = new Database(file, { readonly: true, fileMustExist: true })
  try {
    if (db.pragma('quick_check', { simple: true }) !== 'ok') throw new Error('恢复后的数据库校验失败')
  } finally { db.close() }
}

function makePlaintext(file: string, password: string, keepRecoveryCopy: boolean) {
  if (plaintext(file)) return
  const db = openForRecovery(file, password)
  try {
    if (String(db.pragma('journal_mode = DELETE', { simple: true })).toLowerCase() !== 'delete') {
      throw new Error('数据库正在使用，请关闭其他本机程序后重试')
    }
    const recovery = file + RECOVERY_COPY
    if (keepRecoveryCopy && !fs.existsSync(recovery)) db.prepare('VACUUM INTO ?').run(recovery)
    db.rekey(Buffer.alloc(0))
  } finally { db.close() }
  verifyPlaintext(file)
}

/** Explicit one-time rollback for installations that already ran the previous encryption version. */
export async function recoverPlaintextDatabases(primary: string, password: unknown) {
  if (typeof password !== 'string' || !password || password.includes('\0')) throw new Error('请输入原数据库加密密码')
  const dir = path.dirname(primary)
  let files = [primary, path.join(dir, 'accounts.db'), primary + '.encryption-backup', path.join(dir, 'accounts.db.encryption-backup'),
    primary + RECOVERY_COPY, path.join(dir, 'accounts.db') + RECOVERY_COPY,
    ...filesIn(path.join(dir, 'stores')), ...filesIn(path.join(dir, 'backups')),
  ].filter(file => fs.existsSync(file) && fs.statSync(file).size > 0)
  for (const file of [primary, path.join(dir, 'accounts.db')]) {
    if (!fs.existsSync(file)) continue
    const db = openForRecovery(file, password)
    try {
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'app_settings'").get()) {
        const row = db.prepare("SELECT value FROM app_settings WHERE key = 'backup_custom_dir'").get() as { value?: string } | undefined
        if (row?.value) files.push(...filesIn(row.value))
      }
      if (db.prepare("SELECT 1 FROM pragma_table_info('organizations') WHERE name = 'db_file'").get()) {
        for (const row of db.prepare("SELECT db_file FROM organizations WHERE db_file <> ''").all() as Array<{ db_file: string }>) {
          const store = path.resolve(dir, row.db_file)
          if (fs.existsSync(store)) files.push(store)
          if (fs.existsSync(store + RECOVERY_COPY)) files.push(store + RECOVERY_COPY)
        }
      }
    } finally { db.close() }
  }
  files = [...new Set(files)]
  const compressed: Array<{ file: string; staging: string }> = []
  try {
    // Validate every old key before modifying a live database.
    for (const file of files) {
      if (file.endsWith('.gz')) {
        const staging = file + '.recovering'
        compressed.push({ file, staging })
        await pipeline(fs.createReadStream(file), zlib.createGunzip(), fs.createWriteStream(staging, { mode: 0o600 }))
        const db = openForRecovery(staging, password)
        db.close()
      } else {
        const db = openForRecovery(file, password)
        db.close()
      }
    }
    fs.writeFileSync(markerPath(primary), 'one-time plaintext recovery pending')
    for (const file of files.filter(file => !file.endsWith('.gz') && !file.endsWith(RECOVERY_COPY))) {
      makePlaintext(file, password, true)
    }
    for (const { file, staging } of compressed) {
      makePlaintext(staging, password, false)
      const zipped = staging + '.gz'
      try {
        await pipeline(fs.createReadStream(staging), zlib.createGzip(), fs.createWriteStream(zipped, { mode: 0o600 }))
        fs.renameSync(zipped, file)
      } finally { fs.rmSync(zipped, { force: true }) }
    }
    for (const file of files.filter(file => !file.endsWith('.gz'))) {
      fs.rmSync(file.endsWith(RECOVERY_COPY) ? file : file + RECOVERY_COPY, { force: true })
    }
    fs.rmSync(markerPath(primary), { force: true })
  } finally {
    for (const { staging } of compressed) fs.rmSync(staging, { force: true })
  }
}
