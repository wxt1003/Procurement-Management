import { build } from 'esbuild'
import electronPath from 'electron'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'

const sourceDatabase = path.resolve(process.argv[2] || 'procurement.db')
const reportTimestamp = new Date().toISOString().replace(/[:.]/g, '-')
const reportJsonPath = path.resolve(
  process.argv[3] || path.join('reports', `account-consistency-audit-${reportTimestamp}.json`),
)
const tempRoot = path.resolve('.tmp')
await mkdir(tempRoot, { recursive: true })
const workDir = await mkdtemp(path.join(tempRoot, 'procurement-account-audit-'))
const outputFile = path.join(workDir, 'account-consistency-audit.cjs')
const databaseCopy = path.join(workDir, 'audit-copy.db')

try {
  await build({
    entryPoints: [path.resolve('backend/account-consistency-audit.ts')],
    outfile: outputFile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['better-sqlite3'],
    logLevel: 'silent',
  })

  const exitCode = await new Promise((resolve, reject) => {
    const child = spawn(electronPath, [outputFile, sourceDatabase, databaseCopy, reportJsonPath], {
      cwd: process.cwd(),
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: 'inherit',
      windowsHide: true,
    })
    child.once('error', reject)
    child.once('exit', code => resolve(code ?? 1))
  })
  if (exitCode !== 0) process.exitCode = exitCode
} finally {
  await rm(workDir, { recursive: true, force: true })
}
