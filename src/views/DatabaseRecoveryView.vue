<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import appIconUrl from '../../build/icon.ico'

const emit = defineEmits<{ recovered: [] }>()
const password = ref('')
const visible = ref(false)
const busy = ref(false)
const error = ref('')
const input = ref<HTMLInputElement>()
const desktop = window.desktop
onMounted(() => input.value?.focus())

async function recover() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const result = await desktop!.recoverPlaintextDatabases(password.value)
    if (!result.ok) { error.value = result.message; return }
    password.value = ''
    emit('recovered')
  } catch { error.value = '恢复失败，请关闭其他本机实例后重试' }
  finally {
    busy.value = false
    if (error.value) { await nextTick(); input.value?.focus() }
  }
}
</script>

<template>
  <div class="recovery-page">
    <header class="recovery-titlebar">
      <span><img :src="appIconUrl" alt="" />AIO DataCenter</span>
      <button type="button" :disabled="busy" aria-label="关闭" @click="desktop?.closeWindow?.()">关闭</button>
    </header>
    <main>
      <section aria-labelledby="recovery-heading">
        <h1 id="recovery-heading">恢复普通数据库</h1>
        <p>检测到上一版本已加密的数据文件。输入原加密密码，将数据库和备份一次性恢复为普通 SQLite 文件。</p>
        <p>恢复完成后不再需要解密数据库，客户端通过独立的连接密码访问数据服务。</p>
        <form method="post" :aria-busy="busy" @submit.prevent="recover">
          <label for="previous-database-password">原数据库加密密码</label>
          <div class="recovery-input">
            <input id="previous-database-password" ref="input" v-model="password" name="previous-database-password"
              :type="visible ? 'text' : 'password'" autocomplete="current-password" required :disabled="busy"
              aria-describedby="recovery-error" :aria-invalid="error ? true : undefined" @input="error = ''" />
            <button type="button" :aria-pressed="visible" :disabled="busy" @click="visible = !visible">{{ visible ? '隐藏' : '显示' }}</button>
          </div>
          <p id="recovery-error" role="alert">{{ error }}</p>
          <button type="submit" class="recovery-submit" :disabled="busy">{{ busy ? '正在恢复，请勿关闭…' : '恢复普通数据库并启动' }}</button>
          <p v-if="busy" role="status">这一步只执行一次，大数据库可能需要几分钟。</p>
        </form>
      </section>
    </main>
  </div>
</template>

<style scoped>
.recovery-page { min-height: 100dvh; background: var(--fui-neutral-bg-2); color: var(--fui-text-1); }
.recovery-titlebar { display: flex; align-items: center; justify-content: space-between; height: 44px; padding-inline: 20px; -webkit-app-region: drag; }
.recovery-titlebar span { display: flex; align-items: center; gap: 10px; font-size: 13px; }
.recovery-titlebar img { width: 20px; height: 20px; }
.recovery-titlebar button { -webkit-app-region: no-drag; }
main { min-height: calc(100dvh - 44px); display: grid; place-items: center; padding: 32px 24px; box-sizing: border-box; }
section { width: min(100%, 460px); }
h1 { font-size: 24px; font-weight: 600; margin: 0 0 24px; }
p { font-size: 14px; line-height: 1.7; color: var(--fui-text-2); margin: 0 0 16px; }
form { display: grid; gap: 16px; margin-block-start: 24px; }
label { font-size: 14px; font-weight: 500; }
.recovery-input { display: flex; gap: 8px; }
input { flex: 1; min-width: 0; height: 48px; padding: 12px; box-sizing: border-box; border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-md); font: inherit; font-size: 16px; background: var(--fui-neutral-bg-1); color: inherit; }
button { padding: 10px 16px; border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-md); background: var(--fui-neutral-bg-1); color: inherit; font: inherit; cursor: pointer; }
input:focus-visible, button:focus-visible { outline: 2px solid var(--fui-brand); outline-offset: 3px; }
.recovery-submit { min-height: 48px; background: var(--fui-brand); color: var(--fui-on-brand); border-color: var(--fui-brand); }
button:disabled { opacity: .6; cursor: wait; }
#recovery-error { color: var(--fui-danger-fg); margin: 0; }
#recovery-error:empty { display: none; }
</style>
