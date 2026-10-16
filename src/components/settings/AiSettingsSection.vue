<script setup lang="ts">
/**
 * AI 接口配置（数据分析看板第二期）。只给系统管理员（父组件控制，后端同样拦截）。
 * 供应商未定 → 两种接口格式 + 常用预设，地址和模型名都能改。
 * API Key 只存服务端（加密），这里读不回明文，只显示末 4 位；留空保存 = 不改。
 */
import { computed, onMounted, reactive, ref } from 'vue'
import InputText from 'primevue/inputtext'
import Button from 'primevue/button'
import {
  getAiCallLogs,
  getAiSettings,
  saveAiSettings,
  testAiConnection,
  type AiCallLog,
  type AiSettingsView,
} from '../../services/analyticsService'
import { useAppToast } from '../../composables/useAppToast'
import { errMsg } from '../../utils/errors'
import { useSectionCollapse } from './useSectionCollapse'

type Provider = AiSettingsView['provider']

const { sectionOpen, toggleSection } = useSectionCollapse()
const PRESETS: Record<Provider, Array<{ label: string; baseUrl: string; model: string }>> = {
  openai: [
    { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
    { label: '通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
    { label: 'Kimi（月之暗面）', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-32k' },
    { label: '智谱', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-plus' },
    { label: '本地 Ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:14b' },
  ],
  anthropic: [
    { label: 'Claude Sonnet 5.5', baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-5-5' },
    { label: 'Claude Haiku 5.5（便宜、快）', baseUrl: 'https://api.anthropic.com', model: 'claude-haiku-5-5' },
  ],
}

const appToast = useAppToast()
const view = ref<AiSettingsView | null>(null)
const form = reactive({
  enabled: false,
  provider: 'openai' as Provider,
  baseUrl: '',
  model: '',
  timeoutSec: 60,
  dailyLimit: 200,
  allowGoodsCodes: true,
  allowCost: false,
  allowCustomerNames: false,
})
const apiKey = ref('')
const busy = ref(false)
const testing = ref(false)
const testResult = ref<{ ok: boolean; text: string } | null>(null)
const error = ref('')
const logs = ref<AiCallLog[]>([])

function fill(next: AiSettingsView) {
  view.value = next
  Object.assign(form, {
    enabled: next.enabled, provider: next.provider, baseUrl: next.baseUrl, model: next.model,
    timeoutSec: next.timeoutSec, dailyLimit: next.dailyLimit,
    allowGoodsCodes: next.allowGoodsCodes, allowCost: next.allowCost, allowCustomerNames: next.allowCustomerNames,
  })
}

async function load() {
  try {
    fill(await getAiSettings())
    logs.value = await getAiCallLogs()
  } catch (err) {
    error.value = errMsg(err, '读取 AI 配置失败')
  }
}
onMounted(load)

function applyPreset(event: Event) {
  const index = Number((event.target as HTMLSelectElement).value)
  const preset = PRESETS[form.provider][index]
  if (!preset) return
  form.baseUrl = preset.baseUrl
  form.model = preset.model
}

function onProviderChange() {
  const preset = PRESETS[form.provider][0]
  form.baseUrl = preset.baseUrl
  form.model = preset.model
}

const keyPlaceholder = computed(() => (view.value?.keySet ? `已设置 ····${view.value.keyTail}（留空 = 不改）` : '未设置'))

async function save() {
  busy.value = true
  error.value = ''
  try {
    const next = await saveAiSettings({ ...form, ...(apiKey.value.trim() ? { apiKey: apiKey.value.trim() } : {}) })
    fill(next)
    apiKey.value = ''
    appToast.success('已保存', form.enabled ? 'AI 已启用' : 'AI 已停用', 2500)
  } catch (err) {
    error.value = errMsg(err, '保存失败')
  } finally {
    busy.value = false
  }
}

async function clearKey() {
  busy.value = true
  try {
    fill(await saveAiSettings({ apiKey: '' }))
    appToast.info('已清除 API Key', '', 2000)
  } catch (err) {
    error.value = errMsg(err, '清除失败')
  } finally {
    busy.value = false
  }
}

async function test() {
  testing.value = true
  testResult.value = null
  try {
    const result = await testAiConnection()
    testResult.value = { ok: true, text: `连接成功 · ${result.model} · ${(result.durationMs / 1000).toFixed(1)} 秒 · 回复「${result.reply}」` }
  } catch (err) {
    testResult.value = { ok: false, text: errMsg(err, '连接失败') }
  } finally {
    testing.value = false
    logs.value = await getAiCallLogs().catch(() => logs.value)
  }
}

const PURPOSE_LABEL: Record<AiCallLog['purpose'], string> = { brief: '经营简报', ask: '问数据', test: '测试连接' }
</script>

<template>
  <section class="settings-section ai-section" :class="{ 'is-collapsed': !sectionOpen }">
    <div class="section-header section-header--toggle" role="button" tabindex="0" :aria-expanded="sectionOpen" @click="toggleSection" @keydown.enter.prevent="toggleSection" @keydown.space.prevent="toggleSection">
      <div class="section-icon"><FluentIcon name="chart" :size="20" /></div>
      <div class="section-info">
        <h2 class="section-title">AI 接口</h2>
        <p class="section-desc">数据分析看板的经营简报和问数据。只发汇总数字，电话、地址、单据明细永远不发</p>
      </div>
      <FluentIcon :name="sectionOpen ? 'chevron-down' : 'chevron-right'" :size="16" class="section-chevron" />
    </div>
    <!-- display: contents：展开时版面和没有这层一样；收起时 v-show 整块藏掉 -->
    <div v-show="sectionOpen" class="section-body">

      <form class="settings-body" @submit.prevent="save">
        <label class="ai-check"><input v-model="form.enabled" type="checkbox"> 启用 AI 分析（关掉后简报退回规则模板，问数据不可用）</label>

        <div class="field-row ai-row">
          <div class="field">
            <label class="field-label">接口类型</label>
            <select v-model="form.provider" class="ai-select" @change="onProviderChange">
              <option value="openai">OpenAI 兼容（DeepSeek / 通义千问 / Kimi / 智谱 / Ollama）</option>
              <option value="anthropic">Anthropic Claude</option>
            </select>
          </div>
          <div class="field">
            <label class="field-label">预设</label>
            <select class="ai-select" @change="applyPreset">
              <option value="">选一个预设填入地址和模型…</option>
              <option v-for="(preset, index) in PRESETS[form.provider]" :key="preset.label" :value="index">{{ preset.label }}</option>
            </select>
          </div>
        </div>
        <div class="field-row ai-row">
          <div class="field">
            <label class="field-label">接口地址 <span class="req">*</span></label>
            <InputText v-model="form.baseUrl" size="small" class="full" />
          </div>
          <div class="field">
            <label class="field-label">模型名称 <span class="req">*</span></label>
            <InputText v-model="form.model" size="small" class="full" />
          </div>
        </div>
        <div class="field">
          <label class="field-label">API Key</label>
          <div class="ai-key">
            <InputText v-model="apiKey" type="password" size="small" class="full" :placeholder="keyPlaceholder" autocomplete="off" />
            <span v-if="view?.keySet" class="ai-key-btn">
              <Button type="button" size="small" severity="secondary" outlined :disabled="busy" @click="clearKey">清除</Button>
            </span>
          </div>
          <small class="ai-hint">加密存在服务端，保存后读不回来；换电脑恢复备份后需要重新填。本地 Ollama 可以不填。</small>
        </div>
        <div class="field-row ai-row">
          <div class="field">
            <label class="field-label">超时（秒）</label>
            <input v-model.number="form.timeoutSec" type="number" min="5" max="300" class="ai-select">
          </div>
          <div class="field">
            <label class="field-label">每日调用上限（整个门店）</label>
            <input v-model.number="form.dailyLimit" type="number" min="1" class="ai-select">
            <small class="ai-hint">今天已用 {{ view?.usedToday ?? 0 }} 次；到上限后当天只显示规则模板</small>
          </div>
        </div>
        <div class="field">
          <label class="field-label">允许发送</label>
          <label class="ai-check"><input type="checkbox" checked disabled> 汇总指标（销售额、单数、库存量等）——必须</label>
          <label class="ai-check"><input v-model="form.allowGoodsCodes" type="checkbox"> 商品编号、规格</label>
          <label class="ai-check"><input v-model="form.allowCost" type="checkbox"> 毛利、成本（只在有「查看成本」权限的人使用时发）</label>
          <label class="ai-check"><input v-model="form.allowCustomerNames" type="checkbox"> 客户名称（关着时发「客户 #12」这样的代号）</label>
          <label class="ai-check"><input type="checkbox" disabled> 电话、地址、单据明细——永远不发</label>
        </div>

        <small v-if="error" class="form-err">{{ error }}</small>
        <div class="ai-actions">
          <Button type="submit" size="small" :loading="busy">
            <FluentIcon name="checkmark" :size="14" />
            <span>保存</span>
          </Button>
          <Button type="button" size="small" severity="secondary" outlined :loading="testing" :disabled="!view?.keySet && form.provider === 'anthropic'" @click="test">测试连接</Button>
          <span v-if="testResult" class="ai-test" :class="testResult.ok ? 'is-ok' : 'is-bad'">{{ testResult.text }}</span>
        </div>
        <small class="ai-hint">测试用的是已保存的配置，改了先保存再测。</small>

        <div v-if="logs.length" class="ai-logs">
          <div class="field-label">最近的调用（不存发送和返回的内容）</div>
          <table class="ai-table">
            <thead><tr><th>时间</th><th>账号</th><th>用途</th><th>模型</th><th class="num">输入 / 输出 token</th><th class="num">耗时</th><th>结果</th></tr></thead>
            <tbody>
              <tr v-for="log in logs.slice(0, 20)" :key="log.id">
                <td class="num">{{ log.createdAt.slice(5, 16) }}</td>
                <td>{{ log.userName || '—' }}</td>
                <td>{{ PURPOSE_LABEL[log.purpose] ?? log.purpose }}</td>
                <td>{{ log.model }}</td>
                <td class="num">{{ log.inputTokens }} / {{ log.outputTokens }}</td>
                <td class="num">{{ (log.durationMs / 1000).toFixed(1) }} 秒</td>
                <td :class="log.ok ? 'is-ok' : 'is-bad'" :title="log.error">{{ log.ok ? '成功' : log.error || '失败' }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </form>
    </div>
  </section>
</template>

<style scoped src="./settings-section.css"></style>
<style scoped>
/* 带调用记录表，在设置页的两列版面里占整行 */
/* 带调用记录表，展开时占满两列；收起时和别的卡片一样只占一列 */
.ai-section:not(.is-collapsed) { column-span: all; }
.ai-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; }
.ai-select {
  width: 100%; height: 30px; padding: 0 8px;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1); font: inherit; font-size: var(--fui-fs-base);
}
.ai-key { display: flex; gap: 8px; }
.ai-key-btn { flex-shrink: 0; white-space: nowrap; }
.ai-check { display: flex; align-items: center; gap: 6px; font-size: var(--fui-fs-base); color: var(--fui-text-2); }
.ai-hint { font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.ai-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ai-test { font-size: var(--fui-fs-sm); }
.is-ok { color: var(--fui-success-fg); }
.is-bad { color: var(--fui-danger-fg); }
.ai-logs { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
.ai-table { width: 100%; border-collapse: collapse; font-size: var(--fui-fs-sm); }
.ai-table th {
  padding: 6px 8px; text-align: left; font-size: var(--fui-fs-xs); font-weight: 600; color: var(--fui-text-3);
  border-bottom: 1px solid var(--fui-stroke-2); background: var(--fui-neutral-bg-2);
}
.ai-table td { padding: 6px 8px; border-bottom: 1px solid var(--fui-stroke-subtle); white-space: nowrap; max-width: 240px; overflow: hidden; text-overflow: ellipsis; }
.ai-table .num { text-align: right; font-family: var(--fui-font-number); font-variant-numeric: tabular-nums; }
</style>
