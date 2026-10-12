/**
 * 数据分析 AI（第二期）：配置与 Key 加密、两种接口格式、经营简报、问数据的工具调用与权限拦截。
 * 用本机起的假 AI 接口，不连外网。
 *
 * 守住的约束：
 * · Key 加密存、读配置永远不回明文；密钥文件丢了当作没设
 * · 简报每天每个级别只生成一次（并发也只调一次模型）；发给模型的数据不含客户名（设置关着时）
 * · 问数据：没有「查看成本」权限时毛利类工具返回无权限，结果里不出现毛利字段
 * · 每次调用都记调用记录（不存内容）；到每日上限后拒绝
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import {
  createDebtCustomer,
  createDebtLedger,
  createGoods,
  createSalesOrder,
  createUser,
  ensureDefaultOrganization,
  getDefaultWarehouseId,
  openAppDatabase,
  postSalesOrder,
  postStockMovement,
  type AppDatabase,
} from './db'
import { getAiCallLogs, getAiSettingsView, readApiKey, setAiSettings } from './db/aiSettings'
import { askAi, generateAiBrief, getAiBrief, parseBriefContent } from './ai/analyticsAi'
import { requestContextStore } from './requestContext'

const tempDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp', 'procurement-analytics-ai-'))
let db: AppDatabase | null = null

/* ── 假 AI 接口：按路径区分格式，按脚本依次回复 ── */
interface Captured { path: string; headers: http.IncomingHttpHeaders; body: any }
const captured: Captured[] = []
let script: Array<(req: Captured) => unknown> = []
const server = http.createServer((req, res) => {
  let raw = ''
  req.on('data', chunk => { raw += chunk })
  req.on('end', () => {
    const entry = { path: req.url ?? '', headers: req.headers, body: JSON.parse(raw || '{}') }
    captured.push(entry)
    const next = script.shift()
    const reply = next ? next(entry) : { error: { message: '脚本用完了' } }
    res.writeHead(next ? 200 : 500, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(reply))
  })
})

const openAiText = (text: string) => () => ({ choices: [{ message: { content: text } }], usage: { prompt_tokens: 100, completion_tokens: 20 } })
const openAiTool = (name: string, args: unknown) => () => ({
  choices: [{ message: { content: null, tool_calls: [{ id: `call_${name}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }],
  usage: { prompt_tokens: 50, completion_tokens: 10 },
})

function localToday() {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

async function main() {
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as { port: number }).port
  const baseUrl = `http://127.0.0.1:${port}`

  db = openAppDatabase(path.join(tempDir, 'analytics-ai.db'))
  const database = db
  const warehouseId = getDefaultWarehouseId(database)
  const today = localToday()

  // 一点业务数据：一个编号、一位客户、一张出库单
  const tile = createGoods(database, { code: 'YM6001', spec: '600*1200', unit: '片', price: 50 })
  postStockMovement(database, { date: today, type: 'PURCHASE_IN', goodsId: tile.id, colorCode: 'A1', qty: 100, costCents: 3000, warehouseId, sourceType: 'test_item', sourceLineId: 1 })
  const customer = createDebtCustomer(database, { name: '鑫源装饰', type: 'COMPANY' })
  const ledger = createDebtLedger(database, { customerId: customer.id, address: '城东 3 号楼' })
  const order = createSalesOrder(database, { date: today, ledgerId: ledger.id, items: [{ goodsId: tile.id, colorCode: 'A1', qty: 10, priceCents: 5000 }] })
  postSalesOrder(database, order.id)

  /* ── 1. 配置：Key 加密、读不回明文；没启用时拒绝 ── */
  let view = setAiSettings(database, { enabled: false, provider: 'openai', baseUrl: `${baseUrl}/v1/`, model: 'fake-model', apiKey: 'sk-test-1234' })
  assert.equal(view.keySet, true)
  assert.equal(view.keyTail, '1234')
  assert.equal((view as any).apiKey, undefined, '配置里不回 Key')
  assert.equal(view.baseUrl, `${baseUrl}/v1`, '去掉末尾斜杠')
  const stored = (database.prepare("SELECT value FROM app_settings WHERE key = 'ai_api_key'").get() as { value: string }).value
  assert.ok(stored.startsWith('v1:') && !stored.includes('sk-test'), '库里存的是密文')
  assert.equal(readApiKey(database), 'sk-test-1234')
  assert.ok(fs.existsSync(path.join(tempDir, '.ai-key')), '密钥文件在数据库旁边')
  await assert.rejects(() => generateAiBrief(database, warehouseId), /没有启用/)
  assert.throws(() => setAiSettings(database, { baseUrl: 'ftp://x' }), /http/)

  setAiSettings(database, { enabled: true, allowCost: true, allowCustomerNames: false })
  view = getAiSettingsView(database)
  assert.equal(view.keySet, true, '不传 apiKey 时不动原来的 Key')

  /* ── 2. 简报（OpenAI 兼容）：解析 JSON、存库、同一天不重复生成 ── */
  script = [openAiText('好的，以下是简报：{"lead":"近 7 天卖了 500 元","focus":["YM6001 卖得好"],"actions":["补货"]}')]
  const [briefA, briefB] = await Promise.all([generateAiBrief(database, warehouseId), generateAiBrief(database, warehouseId)])
  assert.equal(captured.length, 1, '并发两次只调一次模型')
  assert.equal(captured[0].path, '/v1/chat/completions')
  assert.equal(captured[0].headers.authorization, 'Bearer sk-test-1234')
  assert.equal(briefA.content.lead, '近 7 天卖了 500 元')
  assert.deepEqual(briefB.content.actions, ['补货'])
  assert.equal(briefA.level, 'cost', '没有请求上下文（测试）时视为能看成本，且设置允许')
  const sent = JSON.stringify(captured[0].body)
  assert.ok(sent.includes('近7天') && sent.includes('毛利率百分比'), '发了汇总数字，含毛利（cost 级别）')
  assert.ok(!sent.includes('城东') && !sent.includes('鑫源'), '不发地址、客户名')
  await generateAiBrief(database, warehouseId)
  assert.equal(captured.length, 1, '当天已有简报，不再调用')
  assert.equal(getAiBrief(database).brief?.content.lead, '近 7 天卖了 500 元')

  assert.deepEqual(parseBriefContent('随便说说'), { lead: '随便说说', focus: [], actions: [] }, '不是 JSON 时整段当结论')

  /* ── 3. 问数据：工具调用 → 结果回传 → 最终回答 ── */
  captured.length = 0
  script = [openAiTool('sales_summary', { from: today, to: today }), openAiText('今天净销售额 500 元。')]
  const answer = await askAi(database, { question: '今天卖了多少？', warehouseId })
  assert.equal(answer.answer, '今天净销售额 500 元。')
  assert.deepEqual(answer.toolCalls.map(call => [call.name, call.ok]), [['sales_summary', true]])
  const toolMessage = captured[1].body.messages.find((message: any) => message.role === 'tool')
  assert.ok(toolMessage.content.includes('"净销售额":500'), '工具结果按元回传给模型')
  assert.ok(captured[0].body.tools.some((tool: any) => tool.function.name === 'top_goods'), '把登记的工具交给模型')

  /* ── 4. 权限：没有「查看成本」的店员，毛利类工具被拒、结果里没有毛利 ── */
  const org = ensureDefaultOrganization(database)
  const staff = createUser(database, { username: 'xiaocai', displayName: '蔡蔡', organizationId: org.id, isSystemAdmin: false }, 'scrypt$fake$hash')
  await requestContextStore.run({ currentUser: { id: staff.id, username: 'xiaocai', displayName: '蔡蔡' } }, async () => {
    captured.length = 0
    script = [
      openAiTool('top_goods', { from: today, to: today, order_by: 'margin', ascending: true }),
      openAiTool('sales_summary', { from: today, to: today }),
      openAiText('你没有查看毛利的权限。'),
    ]
    const result = await askAi(database, { question: '哪些编号毛利最低？', warehouseId })
    assert.deepEqual(result.toolCalls.map(call => [call.name, call.ok]), [['top_goods', false], ['sales_summary', true]])
    assert.match(result.toolCalls[0].error, /无权限/)
    assert.ok(captured[0].body.messages[0].content.includes('不能查看毛利'), '系统提示里告诉模型当前用户不能看毛利')
    const summaryResult = captured[2].body.messages.filter((message: any) => message.role === 'tool').pop()
    assert.ok(!summaryResult.content.includes('毛利'), '店员拿到的汇总里没有毛利字段')
    assert.equal(getAiBrief(database).status.level, 'basic', '店员看的是不含毛利的简报')
  })

  /* ── 5. Claude 格式 ── */
  setAiSettings(database, { provider: 'anthropic', baseUrl, model: 'claude-test' })
  captured.length = 0
  script = [
    () => ({ content: [{ type: 'tool_use', id: 'tu_1', name: 'stock_summary', input: {} }], usage: { input_tokens: 30, output_tokens: 5 } }),
    () => ({ content: [{ type: 'text', text: '结存 90 片。' }], usage: { input_tokens: 40, output_tokens: 6 } }),
  ]
  const claude = await askAi(database, { question: '库存还有多少？', warehouseId })
  assert.equal(claude.answer, '结存 90 片。')
  assert.equal(captured[0].path, '/v1/messages')
  assert.equal(captured[0].headers['x-api-key'], 'sk-test-1234')
  assert.equal(captured[0].body.tools[0].input_schema.type, 'object')
  const toolResult = captured[1].body.messages.at(-1).content[0]
  assert.equal(toolResult.type, 'tool_result')
  assert.equal(toolResult.tool_use_id, 'tu_1')
  assert.equal(claude.inputTokens, 70)

  /* ── 6. 调用记录与每日上限 ── */
  const logs = getAiCallLogs(database)
  assert.ok(logs.length >= 4)
  assert.ok(logs.every(log => !('content' in log)), '调用记录不存内容')
  assert.equal(logs[0].purpose, 'ask')
  setAiSettings(database, { dailyLimit: logs.length })
  await assert.rejects(() => askAi(database, { question: '再问一次', warehouseId }), /上限/)

  // 接口报错时如实转述，并记一条失败记录
  setAiSettings(database, { dailyLimit: 1000 })
  script = []
  await assert.rejects(() => askAi(database, { question: '会失败', warehouseId }), /AI 接口返回 500/)
  assert.equal(getAiCallLogs(database)[0].ok, false)

  console.log('✅ analytics AI tests passed')
}

main()
  .catch(error => {
    console.error('❌ analytics AI tests failed:', error)
    process.exitCode = 1
  })
  .finally(() => {
    server.close()
    db?.close()
    fs.rmSync(tempDir, { recursive: true, force: true })
  })
