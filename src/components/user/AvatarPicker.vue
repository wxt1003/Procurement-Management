<script setup lang="ts">
/**
 * 头像选择：上传图片（缩到 160px 存 JPEG data URL）或点预设头像，可移除。
 * 管理员的用户弹窗（UserFormModal）和自己的「个人信息」弹窗（ProfileDialog）共用。
 */
import { ref } from 'vue'

const avatar = defineModel<string>({ required: true })

const PRESET_AVATARS = [
  { name: '蓝色商务', svg: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect width="100" height="100" rx="50" fill="%232563eb"/><circle cx="50" cy="38" r="18" fill="%23ffffff"/><path d="M22 82c0-15.5 12.5-28 28-28s28 12.5 28 28" fill="%23ffffff"/></svg>' },
  { name: '翡翠绿', svg: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect width="100" height="100" rx="50" fill="%23059669"/><circle cx="50" cy="38" r="18" fill="%23ffffff"/><path d="M22 82c0-15.5 12.5-28 28-28s28 12.5 28 28" fill="%23ffffff"/></svg>' },
  { name: '琥珀金', svg: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect width="100" height="100" rx="50" fill="%23d97706"/><circle cx="50" cy="38" r="18" fill="%23ffffff"/><path d="M22 82c0-15.5 12.5-28 28-28s28 12.5 28 28" fill="%23ffffff"/></svg>' },
  { name: '紫罗兰', svg: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect width="100" height="100" rx="50" fill="%237c3aed"/><circle cx="50" cy="38" r="18" fill="%23ffffff"/><path d="M22 82c0-15.5 12.5-28 28-28s28 12.5 28 28" fill="%23ffffff"/></svg>' },
  { name: '珊瑚红', svg: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect width="100" height="100" rx="50" fill="%23dc2626"/><circle cx="50" cy="38" r="18" fill="%23ffffff"/><path d="M22 82c0-15.5 12.5-28 28-28s28 12.5 28 28" fill="%23ffffff"/></svg>' },
  { name: '深邃灰', svg: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect width="100" height="100" rx="50" fill="%23475569"/><circle cx="50" cy="38" r="18" fill="%23ffffff"/><path d="M22 82c0-15.5 12.5-28 28-28s28 12.5 28 28" fill="%23ffffff"/></svg>' },
]

const fileInputRef = ref<HTMLInputElement | null>(null)

/** 上传的图片等比缩到最长边 160px，存成 JPEG：原图直接存进库会让每次取用户信息都很重 */
function handleFileUpload(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  const reader = new FileReader()
  reader.onload = (e) => {
    const img = new Image()
    img.onload = () => {
      const maxDim = 160
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height))
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(img.width * scale)
      canvas.height = Math.round(img.height * scale)
      canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height)
      avatar.value = canvas.toDataURL('image/jpeg', 0.85)
    }
    img.src = String(e.target?.result || '')
  }
  reader.readAsDataURL(file)
  input.value = ''
}
</script>

<template>
  <div class="ap-wrap">
    <div class="ap-preview">
      <img v-if="avatar" :src="avatar" class="ap-img" alt="头像预览" />
      <FluentIcon v-else name="person" :size="24" class="ap-empty-icon" />
    </div>

    <div class="ap-actions">
      <div class="ap-btn-row">
        <button type="button" class="ap-btn" @click="fileInputRef?.click()">
          <FluentIcon name="arrow-upload" :size="12" />
          <span>上传图片</span>
        </button>
        <button v-if="avatar" type="button" class="ap-btn is-remove" @click="avatar = ''">
          <FluentIcon name="dismiss" :size="12" />
          <span>移除</span>
        </button>
        <input ref="fileInputRef" type="file" accept="image/*" hidden @change="handleFileUpload" />
      </div>

      <div class="ap-presets">
        <span class="ap-presets-label">预设风格：</span>
        <button
          v-for="preset in PRESET_AVATARS" :key="preset.name"
          type="button" class="ap-preset" :class="{ 'is-active': avatar === preset.svg }"
          :title="preset.name" @click="avatar = preset.svg"
        >
          <img :src="preset.svg" :alt="preset.name" />
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ap-wrap {
  display: flex; align-items: center; gap: 12px; padding: 10px 12px;
  border: 1px solid var(--fui-stroke-2); border-radius: var(--fui-radius-md); background: var(--fui-neutral-bg-2);
}
.ap-preview {
  width: 48px; height: 48px; flex-shrink: 0; overflow: hidden;
  display: flex; align-items: center; justify-content: center;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-full); background: var(--fui-neutral-bg-1);
}
.ap-img { width: 100%; height: 100%; object-fit: cover; }
.ap-empty-icon { color: var(--fui-text-3); }
.ap-actions { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.ap-btn-row { display: flex; align-items: center; gap: 6px; }
.ap-btn {
  height: 24px; padding: 0 8px; display: inline-flex; align-items: center; gap: 4px;
  border: 1px solid var(--fui-stroke-1); border-radius: var(--fui-radius-sm);
  background: var(--fui-neutral-bg-1); color: var(--fui-text-1);
  font: inherit; font-size: var(--fui-fs-sm); font-weight: 500; cursor: pointer;
}
.ap-btn:hover { background: var(--fui-neutral-hover); border-color: var(--fui-text-3); }
.ap-btn.is-remove { color: var(--fui-danger-fg); border-color: var(--fui-danger-stroke); }
.ap-btn.is-remove:hover { background: var(--fui-danger-bg); border-color: var(--fui-danger-fg); }
.ap-presets { display: flex; align-items: center; gap: 6px; }
.ap-presets-label { font-size: var(--fui-fs-sm); color: var(--fui-text-3); }
.ap-preset {
  width: 24px; height: 24px; padding: 0; display: flex; align-items: center; justify-content: center;
  border: 2px solid transparent; border-radius: var(--fui-radius-full); background: none; cursor: pointer;
}
.ap-preset img { width: 100%; height: 100%; display: block; border-radius: var(--fui-radius-full); }
.ap-preset:hover { border-color: var(--fui-stroke-1); }
.ap-preset.is-active { border-color: var(--fui-brand); }
</style>
