import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { validateConnectionPassword } from '../backend/connectionAuth'

interface SecretStorage {
  isEncryptionAvailable(): boolean
  encryptString(value: string): Buffer
  decryptString(value: Buffer): string
}

/** Only these small credentials are OS-protected; business database files stay ordinary SQLite. */
export function createConnectionCredentials(file: string, storage: SecretStorage) {
  let saved: Record<string, string> = {}
  if (fs.existsSync(file)) saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  const cache = new Map<string, string>()
  const get = (key: string) => {
    if (cache.has(key)) return cache.get(key)!
    if (!saved[key]) return ''
    if (!storage.isEncryptionAvailable()) throw new Error('系统凭据存储暂不可用，无法读取连接密码')
    const value = storage.decryptString(Buffer.from(saved[key], 'base64'))
    cache.set(key, value)
    return value
  }
  const set = (key: string, value: string) => {
    validateConnectionPassword(value)
    if (!storage.isEncryptionAvailable()) throw new Error('系统凭据存储暂不可用，无法安全保存连接密码')
    const next = { ...saved, [key]: storage.encryptString(value).toString('base64') }
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const temporary = file + '.tmp'
    try {
      fs.writeFileSync(temporary, JSON.stringify(next, null, 2), { mode: 0o600 })
      fs.renameSync(temporary, file)
    } finally { fs.rmSync(temporary, { force: true }) }
    saved = next
    cache.set(key, value)
  }
  return {
    get, set,
    hostPassword() {
      const current = get('host')
      if (current) return current
      const generated = crypto.randomBytes(24).toString('base64url')
      set('host', generated)
      return generated
    },
  }
}
