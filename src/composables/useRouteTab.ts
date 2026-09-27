import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

/**
 * 页签状态与地址栏 `?tab=` 同步（配合 PageTabs）。
 *
 * · 读：本页路由上的 `?tab=`；不认识的值和缺省都回到 fallback（默认页签不写进地址栏）。
 * · 写：router.replace，不增加历史记录——切页签不该让浏览器后退一格一格退页签。
 * · 页面 keepAlive：离开本页后地址栏变了，这里只在 route.path === path 时才跟随，
 *   回来时再按新地址对齐（从侧边栏点进来不带参数 = 默认页签）。
 */
export function useRouteTab<T extends string>(path: string, values: readonly T[], fallback: T) {
  const route = useRoute()
  const router = useRouter()
  const current = ref(fallback) as { value: T }

  watch(
    () => [route.path, route.query.tab] as const,
    ([currentPath, query]) => {
      if (currentPath !== path) return
      current.value = values.includes(query as T) ? query as T : fallback
    },
    { immediate: true },
  )

  return computed<T>({
    get: () => current.value,
    set: value => {
      current.value = value
      if (route.path !== path) return
      void router.replace({ query: { ...route.query, tab: value === fallback ? undefined : value } })
    },
  })
}
