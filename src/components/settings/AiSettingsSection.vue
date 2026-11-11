<script setup lang="ts">
/**
 * AI 接口配置（Scheme 1 直展面板，数据分析看板第二期）。只给系统管理员。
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

type Provider = AiSettingsView['provider']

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

function selectPreset(preset: { label: string; baseUrl: string; model: string }) {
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
  <form class="ai-stack" @submit.prevent="save">
    <section class="erp-panel-box">
      <div class="erp-panel-box-head">
        <div class="erp-panel-box-title">
          <span>模型与端点设置</span>
          <span class="status-dot-badge" :class="form.enabled ? 'ok' : 'neutral'">
            {{ form.enabled ? `已启用 · ${form.model || '未指定模型'}` : '未启用' }}
          </span>
          <span class="status-dot-badge brand tnum">
            今日已调用 {{ view?.usedToday ?? 0 }} / {{ form.dailyLimit }} 次
          </span>
        </div>

        <div class="ai-head-actions">
          <span class="ai-preset-label">快速预设：</span>
          <button
            v-for="preset in PRESETS[form.provider]"
            :key="preset.label"
            type="button"
            class="ai-preset-btn"
            :class="{ active: form.baseUrl === preset.baseUrl && form.model === preset.model }"
            @click="selectPreset(preset)"
          >
            {{ preset.label }}
          </button>
        </div>
      </div>

      <div class="erp-panel-box-body">
        <div class="ai-top-switch">
          <label class="ai-check">
            <input v-model="form.enabled" type="checkbox">
            <strong>启用 AI 分析</strong>
            <span>（关闭后经营简报退回规则模板，问数据不可用）</span>
          </label>
        </div>

        <div class="ai-grid-3">
          <div class="field">
            <label class="field-label">协议类型</label>
            <select v-model="form.provider" class="ai-select" @change="onProviderChange">
              <option value="openai">OpenAI 兼容接口</option>
              <option value="anthropic">Anthropic Claude</option>
            </select>
          </div>
          <div class="field">
            <label class="field-label">接口地址 (Base URL) <span class="req">*</span></label>
            <InputText v-model="form.baseUrl" size="small" class="full tnum" />
          </div>
          <div class="field">
            <label class="field-label">模型名称 (Model) <span class="req">*</span></label>
            <InputText v-model="form.model" size="small" class="full tnum" />
          </div>

          <div class="field">
            <label class="field-label">API Key（服务端加密存储）</label>
            <div class="ai-key">
              <InputText v-model="apiKey" type="password" size="small" class="full tnum" :placeholder="keyPlaceholder" autocomplete="off" />
              <span v-if="view?.keySet" class="ai-key-btn">
                <Button type="button" size="small" severity="secondary" outlined :disabled="busy" @click="clearKey">清除</Button>
              </span>
            </div>
          </div>

          <div class="field">
            <label class="field-label">超时（秒） / 每日上限</label>
            <div class="ai-inline-pair">
              <input v-model.number="form.timeoutSec" type="number" min="5" max="300" class="ai-select tnum" title="请求超时秒数">
              <input v-model.number="form.dailyLimit" type="number" min="1" class="ai-select tnum" title="整个门店每日调用上限">
            </div>
          </div>

          <div class="field">
            <label class="field-label">数据脱敏与发送授权（电话、地址、明细永不发送）</label>
            <div class="ai-privacy-checks">
              <label class="ai-check"><input v-model="form.allowGoodsCodes" type="checkbox"> 商品编号与规格</label>
              <label class="ai-check"><input v-model="form.allowCost" type="checkbox"> 毛利与成本</label>
              <label class="ai-check"><input v-model="form.allowCustomerNames" type="checkbox"> 客户名称</label>
            </div>
          </div>
        </div>

        <small v-if="error" class="form-err">{{ error }}</small>

        <div class="ai-footer-bar">
          <small class="ai-hint">提示：测试连接使用的是已保存的配置，修改地址或 Key 后请先点击「保存配置」。</small>
          <div class="ai-actions">
            <span v-if="testResult" class="ai-test" :class="testResult.ok ? 'is-ok' : 'is-bad'">{{ testResult.text }}</span>
            <Button
              type="button"
              size="small"
              severity="secondary"
              outlined
              :loading="testing"
              :disabled="!view?.keySet && form.provider === 'anthropic'"
              @click="test"
            >
              <span>测试连通性</span>
            </Button>
            <Button type="submit" size="small" :loading="busy">
              <FluentIcon name="checkmark" :size="14" />
              <span>保存配置</span>
            </Button>
          </div>
        </div>
      </div>
    </section>

    <section v-if="logs.length" class="erp-panel-box">
      <div class="erp-panel-box-head">
        <h2 class="erp-panel-box-title">
          <span>最近调用记录</span>
          <span class="erp-panel-box-sub">仅记录调用耗时与 Token 消耗，不存发送和返回正文</span>
        </h2>
      </div>
      <table class="ai-table">
        <thead>
          <tr>
            <th>时间</th>
            <th>账号</th>
            <th>用途</th>
            <th>模型</th>
            <th class="num">输入 / 输出 Token</th>
            <th class="num">耗时</th>
            <th>结果</th>
          </tr>
        </thead>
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
    </section>
  </form>
</template>

<style scoped src="./settings-section.css"></style>
<style scoped>
.ai-stack {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.ai-head-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.ai-preset-label {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.ai-preset-btn {
  height: 24px;
  padding: 0 8px;
  border-radius: var(--fui-radius-sm);
  border: 1px solid var(--fui-stroke-1);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-2);
  font-family: inherit;
  font-size: var(--fui-fs-xs);
  font-weight: 500;
  cursor: pointer;
  transition: all 0.12s ease;
}

.ai-preset-btn:hover {
  background: var(--fui-neutral-hover);
  color: var(--fui-text-1);
}

.ai-preset-btn.active {
  border-color: var(--fui-brand);
  background: var(--fui-brand-subtle);
  color: var(--fui-brand);
  font-weight: 600;
}

.ai-top-switch {
  padding-bottom: 8px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
}

.ai-grid-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

@media (max-width: 960px) {
  .ai-grid-3 {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

.ai-select {
  width: 100%;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--fui-stroke-1);
  border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-1);
  color: var(--fui-text-1);
  font: inherit;
  font-size: var(--fui-fs-base);
}

.ai-inline-pair {
  display: flex;
  gap: 8px;
}

.ai-key {
  display: flex;
  gap: 8px;
}

.ai-key-btn {
  flex-shrink: 0;
  white-space: nowrap;
}

.ai-privacy-checks {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 30px;
  flex-wrap: wrap;
}

.ai-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fui-fs-sm);
  color: var(--fui-text-2);
  cursor: pointer;
}

.ai-footer-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--fui-stroke-subtle);
  flex-wrap: wrap;
}

.ai-hint {
  font-size: var(--fui-fs-xs);
  color: var(--fui-text-3);
}

.ai-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-left: auto;
}

.ai-test {
  font-size: var(--fui-fs-sm);
}

.is-ok {
  color: var(--fui-success-fg);
}

.is-bad {
  color: var(--fui-danger-fg);
}

.ai-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--fui-fs-sm);
}

.ai-table th {
  padding: 8px 16px;
  text-align: left;
  font-size: var(--fui-fs-xs);
  font-weight: 600;
  color: var(--fui-text-3);
  border-bottom: 1px solid var(--fui-stroke-2);
  background: var(--fui-neutral-bg-2);
}

.ai-table td {
  padding: 6px 16px;
  border-bottom: 1px solid var(--fui-stroke-subtle);
  white-space: nowrap;
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ai-table tr:last-child td {
  border-bottom: none;
}

.ai-table .num {
  text-align: right;
  font-family: var(--fui-font-number);
  font-variant-numeric: tabular-nums;
}
</style>
