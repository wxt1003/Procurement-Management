/**
 * 最近选过的库位（按时间倒序，最多 8 个），存在 localStorage。
 * 全站共用同一份响应式列表：在一行选完库位后，下一行打开库位选择器立刻能看到它置顶。
 */
import { ref } from 'vue'
import { readStorage, writeStorage } from '../utils/safeStorage'

const STORAGE_KEY = 'pm.recentLocations.v1'
const MAX_RECENT = 8

function loadRecent(): string[] {
  const raw = readStorage(STORAGE_KEY)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.trim() !== '')
      .slice(0, MAX_RECENT)
  } catch {
    return []
  }
}

const recentLocations = ref<string[]>(loadRecent())

export function recordRecentLocation(name: string) {
  const clean = name.trim()
  if (!clean) return
  const next = [clean, ...recentLocations.value.filter(item => item !== clean)].slice(0, MAX_RECENT)
  recentLocations.value = next
  writeStorage(STORAGE_KEY, JSON.stringify(next))
}

export function useRecentLocations() {
  return {
    recentLocations,
    recordRecentLocation,
  }
}
