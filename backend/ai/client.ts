/**
 * AI 接口适配层：把「发消息 + 工具调用」统一成一种格式，按配置翻译成两种协议。
 * · openai：POST {baseUrl}/chat/completions（DeepSeek / 通义千问 / Kimi / 智谱 / Ollama 都兼容这个格式）
 * · anthropic：POST {baseUrl}/v1/messages（Claude）
 * 只用 Node 自带的 fetch，不引 SDK：两家的请求体都很简单，SDK 只会把安装包撑大。
 */
import type { AiSettings } from '../db/aiSettings'

export interface AiTool {
  name: string
  description: string
  /** JSON Schema（object） */
  parameters: Record<string, unknown>
}

export interface AiToolCall {
  id: string
  name: string
  args: Record<string, unknown>
}

export type AiMessage =
  | { role: 'user'; text: string }
  | { role: 'assistant'; text: string; toolCalls?: AiToolCall[] }
  | { role: 'tool'; results: Array<{ id: string; name: string; content: string }> }

export interface AiReply {
  text: string
  toolCalls: AiToolCall[]
  inputTokens: number
  outputTokens: number
}

export interface AiRequest {
  system: string
  messages: AiMessage[]
  tools?: AiTool[]
  maxTokens?: number
}

export class AiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
  }
}

export async function callAi(settings: AiSettings, apiKey: string, request: AiRequest): Promise<AiReply> {
  if (!apiKey && settings.provider === 'anthropic') throw new AiError('没有设置 API Key')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), settings.timeoutSec * 1000)
  try {
    return settings.provider === 'anthropic'
      ? await callAnthropic(settings, apiKey, request, controller.signal)
      : await callOpenAi(settings, apiKey, request, controller.signal)
  } catch (error) {
    if (error instanceof AiError) throw error
    if ((error as Error)?.name === 'AbortError') throw new AiError(`超过 ${settings.timeoutSec} 秒没有返回`)
    throw new AiError(`连不上 AI 接口：${(error as Error)?.message ?? error}`)
  } finally {
    clearTimeout(timer)
  }
}

async function postJson(url: string, headers: Record<string, string>, body: unknown, signal: AbortSignal) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal })
  const text = await res.text()
  let data: any = null
  try { data = text ? JSON.parse(text) : null } catch { /* 非 JSON 的错误页 */ }
  if (!res.ok) {
    const message = data?.error?.message ?? data?.message ?? text.slice(0, 200)
    throw new AiError(`AI 接口返回 ${res.status}：${message || '未知错误'}`, res.status)
  }
  if (!data) throw new AiError('AI 接口返回的不是 JSON')
  return data
}

/* ── OpenAI 兼容 ── */

async function callOpenAi(settings: AiSettings, apiKey: string, request: AiRequest, signal: AbortSignal): Promise<AiReply> {
  const messages: unknown[] = [{ role: 'system', content: request.system }]
  for (const message of request.messages) {
    if (message.role === 'user') messages.push({ role: 'user', content: message.text })
    else if (message.role === 'assistant') {
      messages.push({
        role: 'assistant',
        content: message.text || null,
        ...(message.toolCalls?.length
          ? { tool_calls: message.toolCalls.map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } })) }
          : {}),
      })
    } else {
      for (const result of message.results) messages.push({ role: 'tool', tool_call_id: result.id, content: result.content })
    }
  }
  const body: Record<string, unknown> = { model: settings.model, messages, max_tokens: request.maxTokens ?? 1500, temperature: 0.3 }
  if (request.tools?.length) {
    body.tools = request.tools.map(tool => ({ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.parameters } }))
  }
  const data = await postJson(`${settings.baseUrl}/chat/completions`, apiKey ? { Authorization: `Bearer ${apiKey}` } : {}, body, signal)
  const message = data?.choices?.[0]?.message
  if (!message) throw new AiError('AI 接口没有返回内容')
  const toolCalls: AiToolCall[] = (message.tool_calls ?? []).map((call: any, index: number) => ({
    id: String(call.id ?? `call_${index}`),
    name: String(call.function?.name ?? ''),
    args: parseArgs(call.function?.arguments),
  }))
  return {
    text: typeof message.content === 'string' ? message.content : '',
    toolCalls,
    inputTokens: Number(data?.usage?.prompt_tokens ?? 0),
    outputTokens: Number(data?.usage?.completion_tokens ?? 0),
  }
}

function parseArgs(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object') return raw as Record<string, unknown>
  try {
    const parsed = JSON.parse(String(raw ?? '{}'))
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

/* ── Anthropic ── */

async function callAnthropic(settings: AiSettings, apiKey: string, request: AiRequest, signal: AbortSignal): Promise<AiReply> {
  const messages: unknown[] = []
  for (const message of request.messages) {
    if (message.role === 'user') messages.push({ role: 'user', content: message.text })
    else if (message.role === 'assistant') {
      const content: unknown[] = []
      if (message.text) content.push({ type: 'text', text: message.text })
      for (const call of message.toolCalls ?? []) content.push({ type: 'tool_use', id: call.id, name: call.name, input: call.args })
      messages.push({ role: 'assistant', content })
    } else {
      messages.push({ role: 'user', content: message.results.map(result => ({ type: 'tool_result', tool_use_id: result.id, content: result.content })) })
    }
  }
  const body: Record<string, unknown> = { model: settings.model, system: request.system, messages, max_tokens: request.maxTokens ?? 1500 }
  if (request.tools?.length) {
    body.tools = request.tools.map(tool => ({ name: tool.name, description: tool.description, input_schema: tool.parameters }))
  }
  const base = settings.baseUrl.replace(/\/v1$/, '')
  const data = await postJson(`${base}/v1/messages`, { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }, body, signal)
  const blocks: any[] = Array.isArray(data?.content) ? data.content : []
  return {
    text: blocks.filter(block => block.type === 'text').map(block => String(block.text ?? '')).join('\n'),
    toolCalls: blocks.filter(block => block.type === 'tool_use').map(block => ({
      id: String(block.id), name: String(block.name), args: parseArgs(block.input),
    })),
    inputTokens: Number(data?.usage?.input_tokens ?? 0),
    outputTokens: Number(data?.usage?.output_tokens ?? 0),
  }
}
