<script setup lang="ts">
/**
 * 数据分析 › AI 助手：完整的经营简报（含「发送给模型的数据」）+ 问数据。
 * 问数据时模型只能调用后端登记的指标查询，每个回答下面列出查了哪些、带什么参数，方便核对；
 * 没有「查看成本」权限时毛利类查询会被拒（后端工具里拦）。
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import Button from 'primevue/button'
import { useAiAssistant } from '../../composables/analytics/useAiAssistant'
import { isSystemAdmin } from '../../services/authSession'

const props = defineProps<{
  warehouseId: number
  reloadKey: number
}>()

const router = useRouter()
const { state, loading, generating, briefError, loadBrief, generate, messages, asking, ask, clearChat } = useAiAssistant()
const isAdmin = isSystemAdmin()

function load() {
  if (props.warehouseId) void loadBrief(props.warehouseId)
}
onMounted(load)
watch(() => [props.warehouseId, props.reloadKey], load)

const status = computed(() => state.value?.status ?? null)
const brief = computed(() => state.value?.brief ?? null)
const showPayload = ref(false)
const payloadText = computed(() => (brief.value ? JSON.stringify(brief.value.payload, null, 2) : ''))

const EXAMPLES = computed(() => [
  '最近 7 天卖得怎么样？和去年同期比呢？',
  status.value?.level === 'cost' ? '上个月哪些编号毛利最低？' : '上个月卖得最多的 10 个编号是哪些？',
  '哪些货快卖断了？',
  '今年和去年 1 月到现在比怎么样？',
  '最近谁不来买了？',
])

const input = ref('')
const logRef = ref<HTMLElement | null>(null)
async function send(text = input.value) {
  if (!text.trim() || asking.value || !props.warehouseId) return
  input.value = ''
  const pending = ask(text, props.warehouseId)
  await nextTick()
  logRef.value?.scrollTo({ top: logRef.value.scrollHeight })
  await pending
  await nextTick()
  logRef.value?.scrollTo({ top: logRef.value.scrollHeight })
}

function argsText(args: Record<string, unknown>) {
  const parts = Object.entries(args).map(([key, value]) => `${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`)
  return parts.length ? parts.join('  ') : '无参数'
}

function openSettings() {
  void router.push('/settings')
}
</script>

<template>
  <div v-if="status && (!status.enabled || !status.ready)" class="an-card">
    <div class="an-empty an-ai-off">
      <strong>{{ !status.enabled ? 'AI 还没有启用' : 'AI 还没有填 API Key' }}</strong>
      <span>规则洞察（总览里的「值得注意」）不受影响。</span>
      <span v-if="isAdmin">在「参数设置 → 系统配置 → AI 接口」里选择接口、填 Key、启用。</span>
      <span v-else>请管理员在「参数设置 → 系统配置 → AI 接口」里配置。</span>
      <Button v-if="isAdmin" size="small" class="an-ai-off-btn" @click="openSettings">
        <FluentIcon name="settings" :size="14" />
        <span>去配置</span>
      </Button>
    </div>
  </div>

  <div v-else class="an-grid">
    <section class="an-card an-s7" aria-label="AI 经营简报">
      <header class="an-card-head">
        <div>
          <h3 class="an-card-title">AI 经营简报</h3>
          <p class="an-card-sub">
            <template v-if="brief">{{ brief.model }} · 今天 {{ brief.createdAt.slice(11, 16) }} 生成 · 输入 {{ brief.inputTokens }} / 输出 {{ brief.outputTokens }} token</template>
            <template v-else-if="generating">正在生成，一般 10–30 秒…</template>
            <template v-else>今天还没有生成</template>
            <template v-if="status"> · 今天已调用 {{ status.usedToday }} / {{ status.dailyLimit }} 次</template>
          </p>
        </div>
        <div class="an-card-right">
          <Button size="small" severity="secondary" outlined :disabled="!brief" @click="showPayload = !showPayload">
            {{ showPayload ? '收起数据' : '发送给模型的数据' }}
          </Button>
          <Button size="small" :loading="generating" @click="generate(warehouseId, true)">
            <FluentIcon name="arrow-clockwise" :size="14" />
            <span>重新生成</span>
          </Button>
        </div>
      </header>
      <div class="an-card-body an-brief">
        <p v-if="briefError" class="an-ai-error">{{ briefError }}</p>
        <template v-if="brief">
          <p class="an-brief-lead">{{ brief.content.lead }}</p>
          <template v-if="brief.content.focus.length">
            <h4 class="an-brief-h">值得关注</h4>
            <ul class="an-brief-list"><li v-for="(item, index) in brief.content.focus" :key="index">{{ item }}</li></ul>
          </template>
          <template v-if="brief.content.actions.length">
            <h4 class="an-brief-h">建议</h4>
            <ul class="an-brief-list"><li v-for="(item, index) in brief.content.actions" :key="index">{{ item }}</li></ul>
          </template>
          <p class="an-ai-note">简报只能引用下面「发送给模型的数据」里的数字。{{ status?.level === 'cost' ? '这一份含毛利，只给有查看成本权限的人看。' : '这一份不含毛利。' }}</p>
        </template>
        <div v-else-if="loading || generating" class="an-empty">正在生成…</div>
        <div v-else class="an-empty">点「重新生成」生成今天的简报</div>
      </div>
      <pre v-if="showPayload && brief" class="an-payload">{{ payloadText }}</pre>
    </section>

    <section class="an-card an-s5" aria-label="问数据">
      <header class="an-card-head">
        <div>
          <h3 class="an-card-title">问数据</h3>
          <p class="an-card-sub">AI 只能调用登记过的指标查询，每个回答下面列出查了什么</p>
        </div>
        <div class="an-card-right">
          <button v-if="messages.length" type="button" class="sk-link" :disabled="asking" @click="clearChat">清空</button>
        </div>
      </header>
      <div ref="logRef" class="an-chat-log">
        <p v-if="!messages.length" class="an-chat-hint">可以问销售、库存方面的问题，比如下面这些。欠款、进货的数据还没接入。</p>
        <div v-for="(message, index) in messages" :key="index" class="an-msg" :class="`is-${message.role}`">
          <template v-if="message.role === 'assistant'">
            <div v-if="message.toolCalls?.length" class="an-tools">
              <span
                v-for="(call, i) in message.toolCalls" :key="i" class="an-tool" :class="{ 'is-failed': !call.ok }"
                :title="call.ok ? argsText(call.args) : call.error"
              >
                <FluentIcon :name="call.ok ? 'checkmark' : 'dismiss'" :size="12" />
                {{ call.label }}<span class="an-tool-args">{{ argsText(call.args) }}</span>
              </span>
            </div>
            <div class="an-msg-text" :class="{ 'is-error': message.error }">{{ message.text }}</div>
          </template>
          <div v-else class="an-msg-text">{{ message.text }}</div>
        </div>
        <div v-if="asking" class="an-msg is-assistant"><div class="an-msg-text an-thinking">正在查数据…</div></div>
      </div>
      <div class="an-chips">
        <button v-for="text in EXAMPLES" :key="text" type="button" class="an-chip" :disabled="asking" @click="send(text)">{{ text }}</button>
      </div>
      <form class="an-chat-input" @submit.prevent="send()">
        <input v-model="input" class="sk-input" maxlength="500" placeholder="比如：上个月哪些编号卖得最多？" :disabled="asking">
        <Button type="submit" size="small" :disabled="asking || !input.trim()">发送</Button>
      </form>
    </section>
  </div>
</template>

<style scoped src="../stock/stock-page.css"></style>
<style scoped src="./analytics.css"></style>
<style scoped>
.an-ai-off { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 48px 16px; }
.an-ai-off-btn { margin-top: 8px; }
.an-ai-error {
  margin: 0 0 8px; padding: 8px 12px; border-radius: var(--fui-radius-md);
  background: var(--fui-warning-bg); color: var(--fui-warning-fg); font-size: var(--fui-fs-sm);
}
.an-ai-note { margin: 12px 0 0; font-size: var(--fui-fs-xs); color: var(--fui-text-3); }
.an-payload {
  margin: 0; padding: 12px 16px; max-height: 320px; overflow: auto;
  border-top: 1px solid var(--fui-stroke-subtle); background: var(--fui-neutral-bg-2);
  font-family: Consolas, monospace; font-size: var(--fui-fs-xs); color: var(--fui-text-2); white-space: pre;
}

.an-chat-log { height: 420px; overflow: auto; padding: 12px 16px; display: flex; flex-direction: column; gap: 12px; }
.an-chat-hint { margin: 0; font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.an-msg { max-width: 92%; font-size: var(--fui-fs-base); line-height: 1.7; }
.an-msg.is-user { align-self: flex-end; }
.an-msg.is-user .an-msg-text { padding: 8px 12px; border-radius: var(--fui-radius-lg); background: var(--fui-brand); color: var(--fui-on-brand); }
.an-msg.is-assistant { align-self: flex-start; }
.an-msg-text { white-space: pre-line; color: var(--fui-text-1); }
.an-msg-text.is-error { color: var(--fui-danger-fg); }
.an-thinking { color: var(--fui-text-3); }
.an-tools { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 6px; }
.an-tool {
  display: inline-flex; align-items: center; gap: 4px; max-width: 100%;
  height: 22px; padding: 0 8px; border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md);
  background: var(--fui-neutral-bg-2); color: var(--fui-text-2); font-size: var(--fui-fs-xs);
}
.an-tool.is-failed { border-color: var(--fui-danger-stroke); background: var(--fui-danger-bg); color: var(--fui-danger-fg); }
.an-tool-args { margin-left: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--fui-text-3); font-family: var(--fui-font-number); }
.an-chips { display: flex; flex-wrap: wrap; gap: 6px; padding: 10px 16px; border-top: 1px solid var(--fui-stroke-subtle); }
.an-chip {
  height: 26px; padding: 0 10px; border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-full);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-2); font: inherit; font-size: var(--fui-fs-sm); cursor: pointer;
}
.an-chip:hover:not(:disabled) { border-color: var(--fui-brand); color: var(--fui-brand); }
.an-chip:disabled { opacity: .5; cursor: not-allowed; }
.an-chat-input { display: flex; gap: 8px; padding: 0 16px 12px; }
.an-chat-input .sk-input { flex: 1; }
</style>
