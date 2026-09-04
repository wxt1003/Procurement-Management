<script setup lang="ts">
// ─── /style-preview · PrimeVue Aura vs Fluent 2 观感对比页 ─────────────────
// 进入页面时把全局 PrimeVue 预设临时替换为“纯净 Aura（仅换 Fluent Blue 主色，
// 不加任何密度/颜色覆盖）”，离开时恢复原预设。页面本身为 public 全屏路由，
// 不经过应用侧栏/顶栏，避免应用级 CSS 干扰对比。
import { onMounted, onBeforeUnmount } from 'vue'
import Aura from '@primevue/themes/aura'
import { definePreset, usePreset } from '@primevue/themes'
import { currentPreset, setPreset, FLUENT_PRIMARY_RAMP, type PresetName } from '../primevue'
import PrimeVueAuraPane from '../components/stylepreview/PrimeVueAuraPane.vue'
import Fluent2Pane from '../components/stylepreview/Fluent2Pane.vue'

let savedPreset: PresetName = 'aura'
let swapped = false
let savedRootFontSize = ''

onMounted(() => {
  savedPreset = currentPreset.value
  // Aura token 以 rem 定义、基准 16px —— 展示期间把根字号切到 16px，离开恢复
  const html = document.documentElement
  savedRootFontSize = html.style.fontSize
  html.style.fontSize = '16px'
  try {
    // 纯净 Aura：只注入 Fluent Blue 主色 ramp，其余全部用 Aura 默认 token
    usePreset(definePreset(Aura, { semantic: { primary: FLUENT_PRIMARY_RAMP } }))
    swapped = true
  } catch (err) {
    console.error('style-preview: 切换纯净 Aura 预设失败', err)
  }
})

onBeforeUnmount(() => {
  if (swapped) {
    try {
      setPreset(savedPreset)
    } catch (err) {
      console.error('style-preview: 恢复原预设失败', err)
    }
  }
  const html = document.documentElement
  html.style.fontSize = savedRootFontSize
})
</script>

<template>
  <div class="sp-shell">
    <header class="sp-header">
      <div class="sp-h-left">
        <span class="sp-h-title">视觉对比预览</span>
        <span class="sp-h-badge">实验页</span>
      </div>
      <div class="sp-h-mid">
        左：PrimeVue 4 · Aura 纯净预设（真实组件）　—　右：Fluent 2 Web token 仿真（纯 CSS）　·　同一份采购订单样例<br />
        <span class="sp-h-sub">展示期间：全局预设临时切为纯净 Aura、根字号 16px（Aura rem 基准）——离开本页自动恢复</span>
      </div>
      <router-link to="/purchase" class="sp-h-back">← 返回应用</router-link>
    </header>

    <div class="sp-body">
      <section class="sp-col">
        <div class="sp-col-cap">
          <span class="sp-dot pv" />PrimeVue 4 · Aura
          <span class="sp-badge-real">真实组件 · light</span>
        </div>
        <div class="sp-col-scroll pv-side"><PrimeVueAuraPane /></div>
      </section>

      <section class="sp-col">
        <div class="sp-col-cap">
          <span class="sp-dot fl" />Fluent 2
          <span class="sp-badge-css">CSS token 仿真 · light</span>
        </div>
        <div class="sp-col-scroll fl-side"><Fluent2Pane /></div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.sp-shell {
  height: 100vh;
  display: flex;
  flex-direction: column;
  background: #e8ebf0;
  font-size: 13px;
  color: #1f2937;
}

/* ── 顶部说明条 ── */
.sp-header {
  height: 46px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 0 16px;
  background: #ffffff;
  border-bottom: 1px solid #d8dde5;
}
.sp-h-title { font-size: 14px; font-weight: 600; }
.sp-h-badge {
  font-size: 11px; color: #0f6cbd; background: #ebf3fc;
  padding: 2px 8px; border-radius: 9999px; margin-left: 6px;
}
.sp-h-mid { flex: 1; text-align: center; font-size: 12px; color: #6b7280; line-height: 17px; }
.sp-h-sub { color: #9ca3af; font-size: 11px; }
.sp-h-back { font-size: 12px; color: #0f6cbd; text-decoration: none; white-space: nowrap; }
.sp-h-back:hover { text-decoration: underline; }

/* ── 双栏对比 ── */
.sp-body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  padding: 12px;
}
.sp-col {
  min-width: 0;
  display: flex;
  flex-direction: column;
  background: #ffffff;
  border: 1px solid #d8dde5;
  border-radius: 10px;
  overflow: hidden;
}
.sp-col-cap {
  height: 38px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 14px;
  font-size: 13px;
  font-weight: 600;
  background: #fafbfc;
  border-bottom: 1px solid #e5e9ef;
}
.sp-dot { width: 8px; height: 8px; border-radius: 50%; }
.sp-dot.pv { background: #0f6cbd; }
.sp-dot.fl { background: #d83b01; }
.sp-badge-real, .sp-badge-css {
  font-size: 11px; font-weight: 500;
  padding: 1px 8px; border-radius: 9999px;
}
.sp-badge-real { color: #0f6cbd; background: #ebf3fc; }
.sp-badge-css  { color: #6b7280; background: #f3f4f6; }
.sp-col-scroll { flex: 1; min-height: 0; overflow: auto; }
.sp-col-scroll.pv-side { background: #eef2f6; }
.sp-col-scroll.fl-side { background: #efefef; }
</style>
