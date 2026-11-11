<script setup lang="ts">
/** 设置页的「远程连接」直展面板（Scheme 1），表单本体在 RemoteConnectionPanel（登录页也用它） */
import RemoteConnectionPanel from './RemoteConnectionPanel.vue'
</script>

<template>
  <section class="erp-panel-box">
    <div class="erp-panel-box-head">
      <h2 class="erp-panel-box-title">
        <span>运行模式与远程连接</span>
        <span class="erp-panel-box-sub">开启远程连接后本机不再启动数据服务，直接连接局域网内的服务端；修改后需重启软件生效</span>
      </h2>
    </div>
    <div class="erp-panel-box-body">
      <RemoteConnectionPanel />
    </div>
  </section>
</template>

<style scoped src="./settings-section.css"></style>
