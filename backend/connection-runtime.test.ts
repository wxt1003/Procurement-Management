import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import * as contract from '../electron/remoteConfigContract'
import * as auth from './connectionAuth'

const require = createRequire(path.resolve('package.json'))
const { transformSync } = require('esbuild') as typeof import('esbuild')
const code = transformSync(`${fs.readFileSync('electron/main.ts', 'utf8')}
globalThis.configure = (url, password) => { remoteApiBaseUrl = url; activeConnectionPassword = password; registerConnectionHeaders() };`, {
  loader: 'ts', format: 'cjs',
  define: { 'import.meta.url': JSON.stringify(pathToFileURL(path.resolve('electron/main.ts')).href) },
}).code
let interceptor!: (details: any, callback: (result: any) => void) => void
const module = { exports: {} }
const context: any = {
  module, exports: module.exports, URL, process: { env: {}, platform: 'win32' }, console: { error() {} },
  require: (name: string) => {
    if (name === 'electron') return {
      app: { on() {}, whenReady: () => new Promise(() => {}) }, Menu: { setApplicationMenu() {} },
      session: { defaultSession: { webRequest: { onBeforeSendHeaders: (fn: typeof interceptor) => { interceptor = fn } } } },
    }
    if (name === './remoteConfigContract') return contract
    if (name === '../backend/connectionAuth') return auth
    if (name.startsWith('.')) return {}
    return require(name)
  },
}
vm.runInNewContext(code, context)
const password = 'RuntimeConnection2026!'
context.configure('http://192.168.0.8:31230', password)
function headersFor(url: string, headers: Record<string, string> = {}) {
  let result!: Record<string, string>
  interceptor({ url, requestHeaders: { ...headers } }, output => { result = output.requestHeaders })
  return result
}
for (const endpoint of ['/api/health', '/api/auth/login', '/api/events?token=session-token', '/api/client-update/download']) {
  assert.equal(headersFor('http://192.168.0.8:31230' + endpoint)['X-Connection-Password'], password)
}
assert.equal(headersFor('http://192.168.0.8:31230/index.html')['X-Connection-Password'], undefined)
assert.equal(headersFor('http://192.168.0.9:31230/api/health')['X-Connection-Password'], undefined)
assert.equal(headersFor('http://192.168.0.8:31231/api/health')['X-Connection-Password'], undefined)
assert.equal(headersFor('http://192.168.0.8:31230/api/health', { 'X-Connection-Password': 'ManuallyEnteredTestKey' })['X-Connection-Password'], 'ManuallyEnteredTestKey')
context.configure('', password)
assert.equal(headersFor(contract.LOCAL_API_BASE_URL + '/api/health')['X-Connection-Password'], password)
console.log('✅ 桌面端普通请求、实时同步、连接测试覆盖及凭据作用域测试通过')
