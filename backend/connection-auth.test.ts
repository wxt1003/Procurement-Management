import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { startApiServer, type ApiServerHandle } from './server'
import { createConnectionAuth, CONNECTION_PASSWORD_HEADER } from './connectionAuth'
import { createConnectionCredentials } from '../electron/connectionCredentials'

async function main() {
  const root = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'connection-auth-'))
  let server: ApiServerHandle | undefined
  try {
    const password = 'ConnectionTest2026!'
    const auth = createConnectionAuth(password)
    assert.equal(auth.accepts({ headers: {} } as any), false)
    assert.equal(auth.accepts({ headers: { 'x-connection-password': password } } as any), true)
    assert.equal(auth.accepts({ headers: { 'x-connection-password': [password, password] } } as any), false)
    assert.equal(auth.accepts({ headers: { 'x-connection-password': 'x'.repeat(10000) } } as any), false)
    assert.throws(() => auth.setPassword('bad\r\nheader'), /连接密码/)
    const credentialFile = path.join(root, 'connection-credentials.json')
    let encryptions = 0
    const storage = {
      isEncryptionAvailable: () => true,
      encryptString: (value: string) => { encryptions++; return Buffer.from('os-protected:' + value) },
      decryptString: (value: Buffer) => value.toString().slice('os-protected:'.length),
    }
    const credentials = createConnectionCredentials(credentialFile, storage)
    const generated = credentials.hostPassword()
    assert.equal(credentials.hostPassword(), generated)
    assert.equal(encryptions, 1)
    assert.equal(fs.readFileSync(credentialFile, 'utf8').includes(generated), false)
    assert.equal(createConnectionCredentials(credentialFile, storage).hostPassword(), generated)
    credentials.set('remote:http://127.0.0.1:31230', password)
    assert.equal(credentials.get('remote:http://127.0.0.1:31230'), password)
    const unavailable = createConnectionCredentials(path.join(root, 'unavailable.json'), { ...storage, isEncryptionAvailable: () => false })
    assert.throws(() => unavailable.hostPassword(), /凭据存储/)

    const primary = path.join(root, 'procurement.db')
    server = await startApiServer({ dbPath: primary, port: 0, host: '127.0.0.1', connectionPassword: password })
    for (const endpoint of ['/api/health', '/api/auth/status', '/api/goods', '/api/events', '/api/client-update/download']) {
      const missing: Response = await fetch(server.baseUrl + endpoint)
      assert.equal(missing.status, 401, endpoint + ' must check the connection password')
      assert.equal((await missing.json() as any).error.code, 'CONNECTION_AUTH_REQUIRED')
      assert.equal((await fetch(server.baseUrl + endpoint, { headers: { [CONNECTION_PASSWORD_HEADER]: 'incorrect-key' } })).status, 401)
    }
    const headers = { [CONNECTION_PASSWORD_HEADER]: password }
    assert.equal((await fetch(server.baseUrl + '/api/health', { headers })).status, 200)
    assert.equal((await fetch(server.baseUrl + '/api/goods', { headers })).status, 401, '连接成功后仍需系统账号认证')
    const preflight = await fetch(server.baseUrl + '/api/health', { method: 'OPTIONS', headers: { Origin: 'http://localhost:5173' } })
    assert.equal(preflight.status, 204)
    assert.match(preflight.headers.get('access-control-allow-headers')!, /X-Connection-Password/)
    server.setConnectionPassword!('ChangedConnection2026!')
    assert.equal((await fetch(server.baseUrl + '/api/health', { headers })).status, 401)
    assert.equal((await fetch(server.baseUrl + '/api/health', { headers: { [CONNECTION_PASSWORD_HEADER]: 'ChangedConnection2026!' } })).status, 200)
    await server.close()
    server = undefined
    assert.equal(fs.readFileSync(primary).subarray(0, 16).toString(), 'SQLite format 3\0')
    assert.equal(fs.readFileSync(path.join(root, 'accounts.db')).subarray(0, 16).toString(), 'SQLite format 3\0')
    console.log('✅ 独立连接密码、全接口校验、密码变更、系统凭据保存及普通 SQLite 文件测试通过')
  } finally { await server?.close(); fs.rmSync(root, { recursive: true, force: true }) }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
