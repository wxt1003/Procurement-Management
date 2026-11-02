import assert from 'node:assert/strict'
import { usePagedList } from './usePagedList'

interface Result { rows: number[]; total: number; page: number; pageSize: number; summary: number }
function deferred() {
  let resolve!: (result: Result) => void
  let reject!: (error: Error) => void
  const promise = new Promise<Result>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
async function main() {
  const requests: ReturnType<typeof deferred>[] = []
  let summary = 0
  let failures = 0
  const list = usePagedList<number, { search: string }, Result>({
    defaultFilters: () => ({ search: '' }),
    load: () => { const request = deferred(); requests.push(request); return request.promise },
    onLoaded: result => { summary = result.summary },
    onError: () => { summary = 0; failures++ },
  })
  const result = (value: number): Result => ({ rows: [value], total: value, page: 1, pageSize: 25, summary: value * 100 })
  const old = list.reload()
  list.filters.value.search = 'new'
  const latest = list.applyFilters()
  requests[1].resolve(result(2))
  await latest
  assert.deepEqual(list.rows.value, [2])
  assert.equal(summary, 200)
  requests[0].resolve(result(1))
  await old
  assert.deepEqual(list.rows.value, [2], '旧筛选的晚到响应不能覆盖列表')
  assert.equal(summary, 200, '合计和列表必须一起接受响应')

  const staleFailure = list.reload({ silent: true })
  const newest = list.reload()
  requests[2].reject(new Error('outdated'))
  await staleFailure
  assert.equal(list.loading.value, true, '旧请求结束不能清除新请求的加载状态')
  assert.equal(failures, 0)
  requests[3].resolve(result(3))
  await newest
  assert.equal(summary, 300)
  const failed = list.reload()
  requests[4].reject(new Error('offline'))
  await failed
  assert.equal(failures, 1)
  assert.ok(list.error.value instanceof Error, '请求失败必须能与空结果区分')
  assert.equal(list.loading.value, false)
  assert.equal(list.refreshing.value, false)
  console.log('分页列表乱序响应 / 合计同步 / 请求失败测试通过')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
