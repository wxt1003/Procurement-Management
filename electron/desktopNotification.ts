import fs from 'node:fs'
import { Notification, ipcMain, type BrowserWindow } from 'electron'
import {
  DESKTOP_NOTIFICATION_CHANNELS,
  sanitizeDesktopNotificationPayload,
} from './remoteConfigContract'

const MAX_ACTIVE_NOTIFICATIONS = 20

/**
 * 注册 Windows 桌面系统通知 + 任务栏闪烁 IPC。
 *
 * - 窗口最小化或不在前台时触发任务栏闪烁（win.flashFrame(true)），窗口重新聚焦后自动熄灭。
 * - 持有活跃 Notification 实例引用，避免被 GC 提前回收导致点击事件丢失。
 * - 点击系统通知后自动还原并置顶主窗口，并把 tag 回传给渲染进程定位到对应备忘。
 */
export function registerDesktopNotificationIpc(options: {
  getMainWindow: () => BrowserWindow | null
  icon: string
}): void {
  const activeNotifications = new Set<Notification>()

  ipcMain.handle(DESKTOP_NOTIFICATION_CHANNELS.show, (event, rawPayload: unknown) => {
    const win = options.getMainWindow()
    if (!win || win.isDestroyed() || event.sender !== win.webContents) {
      return false
    }

    const payload = sanitizeDesktopNotificationPayload(rawPayload)
    if (!payload) return false

    if (payload.flashTaskbar && (!win.isFocused() || win.isMinimized())) {
      try {
        win.flashFrame(true)
      } catch (error) {
        console.warn('[notification] flashFrame failed:', error)
      }
    }

    if (!Notification.isSupported()) {
      return false
    }

    try {
      const iconPath = options.icon && fs.existsSync(options.icon) ? options.icon : undefined
      const notification = new Notification({
        title: payload.title,
        body: payload.body,
        icon: iconPath,
        silent: payload.silent,
        urgency: payload.urgency,
        timeoutType: payload.urgency === 'critical' ? 'never' : 'default',
      })

      if (activeNotifications.size >= MAX_ACTIVE_NOTIFICATIONS) {
        const oldest = activeNotifications.values().next().value
        if (oldest) activeNotifications.delete(oldest)
      }
      activeNotifications.add(notification)

      const release = () => {
        activeNotifications.delete(notification)
      }

      notification.on('close', release)
      notification.on('failed', (_e, error) => {
        release()
        console.warn('[notification] failed:', error)
      })
      notification.on('click', () => {
        release()
        const target = options.getMainWindow()
        if (!target || target.isDestroyed()) return
        if (target.isMinimized()) target.restore()
        if (!target.isVisible()) target.show()
        target.flashFrame(false)
        target.focus()
        if (payload.tag) {
          target.webContents.send(DESKTOP_NOTIFICATION_CHANNELS.onClick, payload.tag)
        }
      })

      notification.show()
      return true
    } catch (error) {
      console.warn('[notification] show failed:', error)
      return false
    }
  })
}
