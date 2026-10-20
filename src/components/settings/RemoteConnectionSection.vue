<script setup lang="ts">
/** 设置页的「远程连接」卡片，表单本体在 RemoteConnectionPanel（登录页也用它） */
import RemoteConnectionPanel from './RemoteConnectionPanel.vue'
import { useSectionCollapse } from './useSectionCollapse'

const { sectionOpen, toggleSection } = useSectionCollapse()
</script>

<template>
  <section class="settings-section" :class="{ 'is-collapsed': !sectionOpen }">
    <div class="section-header section-header--toggle" role="button" tabindex="0" :aria-expanded="sectionOpen" @click="toggleSection" @keydown.enter.prevent="toggleSection" @keydown.space.prevent="toggleSection">
      <div class="section-icon remote-icon"><FluentIcon name="desktop" :size="20" /></div>
      <div class="section-info">
        <h2 class="section-title">远程连接</h2>
        <p class="section-desc">开启后本机不再启动数据服务，直接连接局域网内的服务端；修改后需重启软件生效</p>
      </div>
      <FluentIcon :name="sectionOpen ? 'chevron-down' : 'chevron-right'" :size="16" class="section-chevron" />
    </div>
    <!-- display: contents：展开时版面和没有这层一样；收起时 v-show 整块藏掉 -->
    <div v-show="sectionOpen" class="section-body">
      <RemoteConnectionPanel />
    </div>
  </section>
</template>

<style scoped src="./settings-section.css"></style>
<style scoped>
.remote-icon {
  background: var(--fui-brand-subtle);
}

.remote-icon i {
  color: var(--fui-brand);
}
</style>
