/**
 * 数据分析 AI 的前端状态：经营简报 + 问数据的对话。模块级单例——首页的简报卡片和「AI 助手」页签
 * 共用一份，切页签不重复请求、不丢对话。
 *
 * 「每天首次登录后生成」（2026-10-12 用户定）：打开首页时取今天的简报，没有就自动生成一次；
 * 后端同一天同一权限级别只生成一份，多人同时打开也只调一次模型。生成失败不自动重试，免得刷爆调用上限。
 */
import { ref } from 'vue'
import {
  askAi,
  generateAiBrief,
  getAiBrief,
  type AiBriefState,
  type AskToolCall,
} from '../../services/analyticsService'
import { errMsg } from '../../utils/errors'

export interface ChatMessage {
  role: 'user' | 'assistant'
  text: string
  toolCalls?: AskToolCall[]
  error?: boolean
}

const state = ref<AiBriefState | null>(null)
const loading = ref(false)
const generating = ref(false)
const briefError = ref('')
/** 这次打开程序里已经自动生成过的「日期 + 级别」，失败了也不再自动来第二次 */
const autoTried = new Set<string>()

const messages = ref<ChatMessage[]>([])
const asking = ref(false)

async function loadBrief(warehouseId: number, auto = true) {
  loading.value = true
  try {
    state.value = await getAiBrief()
    briefError.value = ''
  } catch (err) {
    briefError.value = errMsg(err, '读取简报失败')
    return
  } finally {
    loading.value = false
  }
  const s = state.value
  const key = `${new Date().toDateString()}|${s.status.level}`
  if (auto && s.status.ready && !s.brief && !autoTried.has(key)) {
    autoTried.add(key)
    await generate(warehouseId, false)
  }
}

async function generate(warehouseId: number, force: boolean) {
  if (generating.value) return
  generating.value = true
  briefError.value = ''
  try {
    await generateAiBrief(warehouseId, force)
    // 重新取一次：拿到存好的简报和更新后的调用次数
    state.value = await getAiBrief()
  } catch (err) {
    briefError.value = errMsg(err, '生成简报失败')
  } finally {
    generating.value = false
  }
}

async function ask(question: string, warehouseId: number) {
  const text = question.trim()
  if (!text || asking.value) return
  const history = messages.value.filter(item => !item.error).slice(-6).map(item => ({ role: item.role, text: item.text }))
  messages.value.push({ role: 'user', text })
  asking.value = true
  try {
    const result = await askAi(text, history, warehouseId)
    messages.value.push({ role: 'assistant', text: result.answer, toolCalls: result.toolCalls })
    if (state.value) state.value.status.usedToday += 1
  } catch (err) {
    messages.value.push({ role: 'assistant', text: errMsg(err, '没能回答'), error: true })
  } finally {
    asking.value = false
  }
}

function clearChat() {
  messages.value = []
}

export function useAiAssistant() {
  return { state, loading, generating, briefError, loadBrief, generate, messages, asking, ask, clearChat }
}
