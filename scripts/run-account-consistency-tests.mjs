import { build } from 'esbuild'
import electronPath from 'electron'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'

const tempRoot = path.resolve('.tmp')
await mkdir(tempRoot, { recursive: true })
const buildDir = await mkdtemp(path.join(tempRoot, 'procurement-account-tests-'))
const tests = [
  'backend/auth.test.ts',
  'backend/auth-api.test.ts',
  'backend/account-payment-reminder.test.ts',
  'backend/account-consistency.test.ts',
  'backend/account-consistency-audit.test.ts',
  'backend/account-api.test.ts',
  'backend/account-concurrency-api.test.ts',
  'backend/account-row-api.test.ts',
  'backend/purchase-order.test.ts',
  'backend/purchase-order-api.test.ts',
  'backend/spec-profile.test.ts',
  'backend/spec-profile-api.test.ts',
  'backend/purchase-color-code.test.ts',
  'backend/stock-permission.test.ts',
  'backend/stock-count.test.ts',
  'backend/stock-api.test.ts',
  'backend/stock-inbound.test.ts',
  'backend/sales.test.ts',
  'backend/sales-api.test.ts',
  'backend/sales-fee.test.ts',
  'backend/sales-payment.test.ts',
  'backend/sales-walk-in.test.ts',
  'backend/debt-customer.test.ts',
  'backend/sales-stats.test.ts',
  'backend/doc-print.test.ts',
  'backend/stock-return.test.ts',
  'backend/stock-report.test.ts',
  'backend/stock-alert.test.ts',
  'backend/supplier-contact.test.ts',
  'backend/payment-method-guard.test.ts',
  'backend/payment-method-order.test.ts',
  'backend/route-auth.test.ts',
  'backend/database-rebuild.test.ts',
  'backend/http-errors.test.ts',
  'backend/online-users.test.ts',
  'backend/item-master-data.test.ts',
  'backend/stock-count-drift.test.ts',
  'src/services/dataSync.test.ts',
  'src/utils/asyncCoordination.test.ts',
  'src/utils/accountRowPersistence.test.ts',
  'src/utils/accountRecoveryDraft.test.ts',
  'src/styles/accountWorkspaceStyles.test.ts',
  'src/domain/accountPresentation.test.ts',
  'src/domain/specProfile.test.ts',
  'src/config/navigation.test.ts',
  'src/domain/specConversion.test.ts',
  'src/domain/inboundReview.test.ts',
  'src/domain/salesPresentation.test.ts',
  'src/utils/money.test.ts',
  'src/utils/logHtml.test.ts',
  'src/components/sales/salesDraft.test.ts',
]

try {
  for (const [index, entry] of tests.entries()) {
    const outputFile = path.join(buildDir, `account-test-${index}.cjs`)
    await build({
      entryPoints: [path.resolve(entry)],
      outfile: outputFile,
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node20',
      external: ['better-sqlite3'],
      define: { 'import.meta.env.VITE_API_BASE_URL': '""' },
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
    if (exitCode !== 0) {
      process.exitCode = exitCode
      break
    }
  }
} finally {
  await rm(buildDir, { recursive: true, force: true })
}
