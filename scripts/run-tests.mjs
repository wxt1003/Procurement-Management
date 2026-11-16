// 测试入口：npm test
//
//   npm test                    跑 backend/ 与 src/ 下全部 *.test.ts
//   npm test -- sales stock     只跑路径里包含任一关键字的测试
//   TEST_RUNTIME=node npm test  用当前 Node 跑（CI 用；better-sqlite3 要先按 Node 编译）
//
// 默认用 Electron 自带的 Node 跑（ELECTRON_RUN_AS_NODE）：postinstall 会把 better-sqlite3
// 按 Electron 的 ABI 编译，本机直接用 node 跑会加载失败。
//
// 测试文件自动收集，不再手工维护清单——以前清单漏了两个测试，其中一个坏了很久都没人发现。
import { build } from 'esbuild'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'

const useNode = process.env.TEST_RUNTIME === 'node'
const runtime = useNode ? process.execPath : (await import('electron')).default
const filters = process.argv.slice(2)

async function collectTests(dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  return entries
    .filter(entry => entry.isFile() && entry.name.endsWith('.test.ts'))
    .map(entry => path.relative(process.cwd(), path.join(entry.parentPath ?? entry.path, entry.name)).split(path.sep).join('/'))
}

const allTests = [...await collectTests('backend'), ...await collectTests('src')].sort()
const tests = filters.length ? allTests.filter(test => filters.some(filter => test.includes(filter))) : allTests
if (tests.length === 0) {
  console.error(`没有匹配的测试：${filters.join(' ')}`)
  process.exit(1)
}

const tempRoot = path.resolve('.tmp')
await mkdir(tempRoot, { recursive: true })
const buildDir = await mkdtemp(path.join(tempRoot, 'procurement-tests-'))
const failed = []

try {
  for (const [index, entry] of tests.entries()) {
    const outputFile = path.join(buildDir, `test-${index}.cjs`)
    try {
      await build({
        entryPoints: [path.resolve(entry)],
        outfile: outputFile,
        bundle: true,
        platform: 'node',
        format: 'cjs',
        target: 'node20',
        external: ['better-sqlite3', 'better-sqlite3-multiple-ciphers'],
        define: { 'import.meta.env.VITE_API_BASE_URL': '""' },
        logLevel: 'silent',
      })
    } catch (error) {
      console.error(`✗ ${entry}（编译失败）\n${error?.message ?? error}`)
      failed.push(entry)
      continue
    }

    console.log(`\n▶ ${entry}`)
    const exitCode = await new Promise((resolve, reject) => {
      const child = spawn(runtime, [outputFile], {
        cwd: process.cwd(),
        env: useNode ? { ...process.env } : { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        stdio: 'inherit',
        windowsHide: true,
      })
      child.once('error', reject)
      child.once('exit', code => resolve(code ?? 1))
    })
    if (exitCode !== 0) failed.push(entry)
  }
} finally {
  await rm(buildDir, { recursive: true, force: true })
}

console.log(`\n${tests.length - failed.length}/${tests.length} 个测试文件通过`)
if (failed.length > 0) {
  console.error(`失败：\n  ${failed.join('\n  ')}`)
  process.exitCode = 1
}
