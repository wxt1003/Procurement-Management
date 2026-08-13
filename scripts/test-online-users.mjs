import { build } from 'esbuild'
import electronPath from 'electron'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'

const tempRoot = path.resolve('.tmp')
await mkdir(tempRoot, { recursive: true })
const buildDir = await mkdtemp(path.join(tempRoot, 'online-users-test-'))

try {
  const outputFile = path.join(buildDir, 'test.cjs')
  await build({
    entryPoints: [path.resolve('backend/test-online-users-quick.ts')],
    outfile: outputFile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['better-sqlite3'],
    logLevel: 'silent',
  })

  const exitCode = await new Promise((resolve, reject) => {
    const child = spawn(electronPath, [outputFile], {
      cwd: process.cwd(),
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: 'inherit',
      windowsHide: true,
    })
    child.once('error', reject)
    child.once('exit', code => resolve(code ?? 1))
  })
  process.exitCode = exitCode
} finally {
  await rm(buildDir, { recursive: true, force: true })
}
