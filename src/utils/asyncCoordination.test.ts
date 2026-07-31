import assert from 'node:assert/strict'
import { cloneJsonSnapshot, KeyedSerialTaskQueue, LatestRequestGuard } from './asyncCoordination'

async function main() {
  const guard = new LatestRequestGuard()
  const firstRequest = guard.begin()
  const secondRequest = guard.begin()
  assert.equal(guard.isCurrent(firstRequest), false)
  assert.equal(guard.isCurrent(secondRequest), true)
  guard.invalidate()
  assert.equal(guard.isCurrent(secondRequest), false)

  const linkedDeposit = new Proxy({
    orderNo: '111',
    depositAmount: 100,
    contact: new Proxy({ name: '测试联系人' }, {}),
  }, {})
  const reactiveRow = new Proxy({ syncKey: 'row-1', linkedDeposit }, {})
  const rowSnapshot = cloneJsonSnapshot(reactiveRow)
  linkedDeposit.depositAmount = 200
  assert.deepEqual(rowSnapshot, {
    syncKey: 'row-1',
    linkedDeposit: {
      orderNo: '111',
      depositAmount: 100,
      contact: { name: '测试联系人' },
    },
  })

  const queue = new KeyedSerialTaskQueue()
  const source = { amount: 1 }
  const captured: number[] = []
  let pending = true
  let releaseFirst!: () => void
  const firstGate = new Promise<void>(resolve => { releaseFirst = resolve })
  let executions = 0
  let concurrent = 0
  let maxConcurrent = 0

  const task = async () => {
    const snapshot = structuredClone(source)
    pending = false
    executions += 1
    concurrent += 1
    maxConcurrent = Math.max(maxConcurrent, concurrent)
    captured.push(snapshot.amount)
    if (executions === 1) await firstGate
    concurrent -= 1
  }

  const firstRun = queue.run('2026-07-20', task, () => pending)
  source.amount = 2
  pending = true
  const joinedRun = queue.run('2026-07-20', task, () => pending)
  assert.equal(joinedRun, firstRun)
  releaseFirst()
  await firstRun
  assert.deepEqual(captured, [1, 2])
  assert.equal(maxConcurrent, 1)
  assert.equal(queue.isRunning('2026-07-20'), false)

  console.log('按日期保存队列与加载乱序守卫测试通过')
}

main().catch(error => {
  console.error(error instanceof Error ? error.stack || error.message : String(error))
  process.exitCode = 1
})
