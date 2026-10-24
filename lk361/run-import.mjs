// lk361 导入脚本的启动器：把 lk361_import.ts 打包后用 Electron 自带的 Node 运行
// （better-sqlite3 是按 Electron 的 ABI 编译的，本机 node 直接加载会失败，和 npm test 同一个道理）。
// 用法见 lk361_import.ts 顶部注释；在项目根目录运行：node lk361/run-import.mjs [参数]
// 第一个参数是 sales 时改跑销售汇总导入（lk361_sales_import.ts，数据分析看板用）
import { build } from 'esbuild'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'

const runtime = process.env.TEST_RUNTIME === 'node' ? process.execPath : (await import('electron')).default
const outDir = path.resolve('.tmp')
await mkdir(outDir, { recursive: true })
const args = process.argv.slice(2)
const salesMode = args[0] === 'sales'
if (salesMode) args.shift()
const outfile = path.join(outDir, salesMode ? 'lk361-sales-import.cjs' : 'lk361-import.cjs')

await build({
  entryPoints: [path.resolve(salesMode ? 'lk361/lk361_sales_import.ts' : 'lk361/lk361_import.ts')],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['better-sqlite3'],
  define: { 'import.meta.env.VITE_API_BASE_URL': '""' },
  logLevel: 'warning',
})

// 输出不直接交给控制台：Electron 往控制台写的是 UTF-8 字节，PowerShell / cmd 默认按 GBK（代码页 936）显示，
// 中文全成乱码。改成接到这里按 UTF-8 解码后由本进程（普通 node，写控制台不受代码页影响）打印
const child = spawn(runtime, [outfile, ...args], {
  cwd: process.cwd(),
  env: process.env.TEST_RUNTIME === 'node' ? { ...process.env } : { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  stdio: ['inherit', 'pipe', 'pipe'],
  windowsHide: true,
})
child.stdout.setEncoding('utf8')
child.stderr.setEncoding('utf8')
child.stdout.on('data', text => process.stdout.write(text))
child.stderr.on('data', text => process.stderr.write(text))
child.once('close', code => { process.exitCode = code ?? 1 })
