<script setup lang="ts">
/**
 * 「个人信息」弹窗（左下角账户菜单，2026-10-25）：改自己的显示名称、头像，改密码。
 *
 * · 用户名、所属门店、管理员身份不在这里改——那是管理员在用户管理里定的。
 * · 密码三个框都空 = 不改密码；填了任何一个就要填全，新密码两次一致、至少 8 位（同后端 validatePassword）。
 *   改密码要验原密码，后端 PUT /api/auth/password 原样复用。改成后这个账号所有已登录的地方都失效
 *   （包括这台），所以提示一下、退出并回到登录页，用新密码重新登录。原密码填错不会被踢出去（后端回 422）。
 * · 先存资料再改密码：原密码填错时资料已经存上，提示里说清楚只是密码没改成。
 */
import { computed, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import Dialog from 'primevue/dialog'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Password from 'primevue/password'
import AvatarPicker from './AvatarPicker.vue'
import PushPlusConfigDialog from './PushPlusConfigDialog.vue'
import { getAuthUser } from '../../services/authSession'
import { changeMyPassword, logout, updateMyProfile } from '../../services/authService'
import { useAppToast } from '../../composables/useAppToast'

const props = defineProps<{ visible: boolean }>()
const emit = defineEmits<{ close: [] }>()

const appToast = useAppToast()
const router = useRouter()
const user = ref(getAuthUser())
const form = reactive({ displayName: '', avatar: '', oldPassword: '', newPassword: '', confirmPassword: '' })
const errors = reactive({ displayName: '', oldPassword: '', newPassword: '', confirmPassword: '' })
const saving = ref(false)
const showPushConfig = ref(false)

function onPushConfigSaved() {
  user.value = getAuthUser()
}

watch(() => props.visible, (open) => {
  if (!open) return
  user.value = getAuthUser()
  form.displayName = user.value?.displayName ?? ''
  form.avatar = user.value?.avatar ?? ''
  form.oldPassword = ''
  form.newPassword = ''
  form.confirmPassword = ''
  Object.assign(errors, { displayName: '', oldPassword: '', newPassword: '', confirmPassword: '' })
})

const profileChanged = computed(() =>
  form.displayName.trim() !== (user.value?.displayName ?? '') || form.avatar !== (user.value?.avatar ?? ''))
const wantsPassword = computed(() => Boolean(form.oldPassword || form.newPassword || form.confirmPassword))

function validate() {
  Object.assign(errors, { displayName: '', oldPassword: '', newPassword: '', confirmPassword: '' })
  const name = form.displayName.trim()
  if (!name) errors.displayName = '显示名称不能为空'
  else if (name.length > 30) errors.displayName = '显示名称最多 30 个字'
  if (wantsPassword.value) {
    if (!form.oldPassword) errors.oldPassword = '请输入原密码'
    if (form.newPassword.length < 8) errors.newPassword = '新密码至少 8 位'
    else if (!form.newPassword.trim()) errors.newPassword = '新密码不能全是空格'
    if (form.confirmPassword !== form.newPassword) errors.confirmPassword = '两次输入的新密码不一致'
  }
  return !Object.values(errors).some(Boolean)
}

async function save() {
  if (saving.value || !validate()) return
  if (!profileChanged.value && !wantsPassword.value) {
    emit('close')
    return
  }
  saving.value = true
  let profileSaved = false
  try {
    if (profileChanged.value) {
      await updateMyProfile({ displayName: form.displayName.trim(), avatar: form.avatar })
      profileSaved = true
    }
    if (wantsPassword.value) {
      await changeMyPassword({ oldPassword: form.oldPassword, newPassword: form.newPassword })
      appToast.success('密码已修改', '请用新密码重新登录', 3500)
      emit('close')
      // 改完密码原来的登录已经失效：退出（清会话、停同步），回登录页
      await logout().catch(() => {})
      void router.push('/login')
      return
    }
    appToast.success('个人信息已保存', '', 2000)
    emit('close')
  } catch (err) {
    appToast.error(profileSaved ? '资料已保存，但密码没改成' : '保存失败', err)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Dialog
    :visible="visible" modal header="个人信息" :draggable="false"
    :style="{ width: '440px', maxWidth: 'calc(100vw - 32px)' }"
    @update:visible="value => { if (!value) emit('close') }"
  >
    <div class="pf-body">
      <section class="pf-section">
        <h3 class="pf-title">基本资料</h3>
        <div class="pf-field">
          <label class="pf-label">用户名</label>
          <div class="pf-readonly">{{ user?.username }}<span class="pf-hint">登录用，不能修改</span></div>
        </div>
        <div class="pf-field">
          <label class="pf-label" for="pf-name">显示名称 <span class="pf-req">*</span></label>
          <InputText
            id="pf-name" v-model="form.displayName" maxlength="30" :invalid="!!errors.displayName"
            @input="errors.displayName = ''"
          />
          <small v-if="errors.displayName" class="pf-err">{{ errors.displayName }}</small>
          <small v-else class="pf-hint">单据上的经手人、制单人都显示这个名字</small>
        </div>
        <div class="pf-field">
          <label class="pf-label">头像</label>
          <AvatarPicker v-model="form.avatar" />
        </div>
      </section>

      <section class="pf-section">
        <div class="pf-push-row">
          <div class="pf-push-meta">
            <h3 class="pf-title">
              <span>微信备忘推送</span>
              <span class="pf-push-pill" :class="user?.pushplusConfigured ? 'is-on' : 'is-off'">
                {{ user?.pushplusConfigured ? '已开启' : '未配置' }}
              </span>
            </h3>
            <span class="pf-hint">通过 PushPlus 接收同事推送的备忘与到期提醒</span>
          </div>
          <Button size="small" severity="secondary" outlined @click="showPushConfig = true">
            {{ user?.pushplusConfigured ? '管理配置' : '配置推送' }}
          </Button>
        </div>
      </section>

      <section class="pf-section">
        <h3 class="pf-title">修改密码 <span class="pf-hint">不改密码就留空</span></h3>
        <div class="pf-field">
          <label class="pf-label" for="pf-old">原密码</label>
          <Password
            input-id="pf-old" v-model="form.oldPassword" :feedback="false" toggle-mask fluid
            :invalid="!!errors.oldPassword" autocomplete="current-password" @input="errors.oldPassword = ''"
          />
          <small v-if="errors.oldPassword" class="pf-err">{{ errors.oldPassword }}</small>
        </div>
        <div class="pf-field">
          <label class="pf-label" for="pf-new">新密码</label>
          <Password
            input-id="pf-new" v-model="form.newPassword" :feedback="false" toggle-mask fluid
            :invalid="!!errors.newPassword" autocomplete="new-password" @input="errors.newPassword = ''"
          />
          <small v-if="errors.newPassword" class="pf-err">{{ errors.newPassword }}</small>
          <small v-else class="pf-hint">至少 8 位</small>
        </div>
        <div class="pf-field">
          <label class="pf-label" for="pf-confirm">确认新密码</label>
          <Password
            input-id="pf-confirm" v-model="form.confirmPassword" :feedback="false" toggle-mask fluid
            :invalid="!!errors.confirmPassword" autocomplete="new-password" @input="errors.confirmPassword = ''"
            @keydown.enter="save"
          />
          <small v-if="errors.confirmPassword" class="pf-err">{{ errors.confirmPassword }}</small>
        </div>
      </section>
    </div>

    <template #footer>
      <Button size="small" severity="secondary" outlined :disabled="saving" @click="emit('close')">取消</Button>
      <Button size="small" :loading="saving" @click="save">保存</Button>
    </template>
  </Dialog>

  <PushPlusConfigDialog
    :visible="showPushConfig"
    @close="showPushConfig = false"
    @saved="onPushConfigSaved"
  />
</template>

<style scoped>
.pf-body { display: flex; flex-direction: column; gap: 16px; }
.pf-section { display: flex; flex-direction: column; gap: 10px; }
.pf-section + .pf-section { padding-top: 16px; border-top: 1px solid var(--fui-stroke-2); }
.pf-title {
  margin: 0; display: flex; align-items: baseline; gap: 8px;
  font-size: var(--fui-fs-base); font-weight: 600; color: var(--fui-text-1);
}
.pf-field { display: flex; flex-direction: column; gap: 4px; }
.pf-label { font-size: var(--fui-fs-sm); font-weight: 600; color: var(--fui-text-2); }
.pf-req { color: var(--fui-danger-fg); }
.pf-readonly {
  display: flex; align-items: baseline; gap: 8px; padding: 6px 0;
  font-size: var(--fui-fs-base); color: var(--fui-text-1);
}
.pf-hint { font-size: var(--fui-fs-xs); font-weight: 400; color: var(--fui-text-3); }
.pf-err { font-size: var(--fui-fs-xs); color: var(--fui-danger-fg); }
.pf-push-row {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
}
.pf-push-meta { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.pf-push-pill {
  display: inline-flex; align-items: center; height: 18px; padding: 0 6px;
  border-radius: var(--fui-radius-full); font-size: var(--fui-fs-xs); font-weight: 500;
}
.pf-push-pill.is-on { background-color: var(--fui-success-bg); color: var(--fui-success-fg); }
.pf-push-pill.is-off { background-color: var(--fui-neutral-bg-3); color: var(--fui-text-3); }
</style>
