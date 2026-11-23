import { build } from 'esbuild'
import electronPath from 'electron'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'

const tempRoot = path.resolve('.tmp')
await mkdir(tempRoot, { recursive: true })
const workDir = await mkdtemp(path.join(tempRoot, 'debt-receipt-review-'))
const outputFile = path.join(workDir, 'review.cjs')

try {
  await build({
    entryPoints: ['backend/debt-receipt-batch-review.ts'],
    outfile: outputFile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['better-sqlite3'],
    logLevel: 'silent',
  })
  const exitCode = await new Promise((resolve, reject) => {
    const child = spawn(electronPath, [outputFile, ...process.argv.slice(2)], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: 'inherit',
      windowsHide: true,
    })
    child.once('error', reject)
    child.once('exit', code => resolve(code ?? 1))
  })
  process.exitCode = exitCode
} finally {
  await rm(workDir, { recursive: true, force: true })
}
