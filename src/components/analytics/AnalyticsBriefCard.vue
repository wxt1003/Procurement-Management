<script setup lang="ts">
/**
 * 首页的「AI 经营简报」卡片。AI 没配置、生成中、生成失败时显示规则模板版（template，由总览按当期数字拼），
 * 生成好之后原地换成 AI 写的。完整版和「发送给模型的数据」在「AI 助手」页签。
 */
import { computed, onMounted, watch } from 'vue'
import { useAiAssistant } from '../../composables/analytics/useAiAssistant'
import type { AiBriefContent } from '../../services/analyticsService'

const props = defineProps<{
  warehouseId: number
  reloadKey: number
  /** 规则模板版：AI 不可用或还没生成好时显示 */
  template: AiBriefContent | null
}>()

const emit = defineEmits<{ open: [] }>()

const { state, generating, briefError, loadBrief } = useAiAssistant()

function load() {
  if (props.warehouseId) void loadBrief(props.warehouseId)
}
onMounted(load)
watch(() => [props.warehouseId, props.reloadKey], load)

const brief = computed(() => state.value?.brief ?? null)
const content = computed(() => brief.value?.content ?? props.template)
const meta = computed(() => {
  const s = state.value?.status
  if (brief.value) return { tag: 'AI 生成', tone: 'done', text: `${brief.value.model} · ${brief.value.createdAt.slice(11, 16)} 生成` }
  if (generating.value) return { tag: '生成中', tone: 'info', text: '先显示规则模板，AI 写好后自动替换' }
  if (!s?.enabled) return { tag: '规则模板', tone: 'draft', text: 'AI 未启用' }
  if (!s.ready) return { tag: '规则模板', tone: 'draft', text: 'AI 还没填 API Key' }
  if (briefError.value) return { tag: '规则模板', tone: 'pending', text: briefError.value }
  return { tag: '规则模板', tone: 'draft', text: '' }
})
</script>

<template>
  <section class="an-card" aria-label="AI 经营简报">
    <header class="an-card-head">
      <div class="an-brief-head">
        <h3 class="an-card-title">AI 经营简报</h3>
        <p class="an-card-sub an-brief-meta">
          <span class="pill pill--plain" :class="`pill--${meta.tone}`">{{ meta.tag }}</span>
          <span class="an-brief-meta-text" :title="meta.text">{{ meta.text }}</span>
        </p>
      </div>
      <div class="an-card-right">
        <button type="button" class="sk-link" @click="emit('open')">展开 →</button>
      </div>
    </header>
    <div class="an-card-body an-brief">
      <template v-if="content">
        <p class="an-brief-lead">{{ content.lead }}</p>
        <template v-if="content.focus.length">
          <h4 class="an-brief-h">值得关注</h4>
          <ul class="an-brief-list"><li v-for="(item, index) in content.focus" :key="index">{{ item }}</li></ul>
        </template>
        <template v-if="brief && content.actions.length">
          <h4 class="an-brief-h">建议</h4>
          <ul class="an-brief-list"><li v-for="(item, index) in content.actions" :key="index">{{ item }}</li></ul>
        </template>
      </template>
      <div v-else class="an-empty">加载中…</div>
    </div>
  </section>
</template>

<style scoped src="../stock/stock-page.css"></style>
<style scoped src="./analytics.css"></style>
<style scoped>
.an-brief-head { min-width: 0; }
.an-brief-meta { display: flex; align-items: center; gap: 6px; min-width: 0; }
.an-brief-meta-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
