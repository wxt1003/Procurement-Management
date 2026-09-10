import { defineConfig } from 'vite'
import electron from 'vite-plugin-electron/simple'
import vue from '@vitejs/plugin-vue'
import Icons from 'unplugin-icons/vite'
import Components from 'unplugin-vue-components/vite'
import IconsResolver from 'unplugin-icons/resolver'
import packageJson from './package.json'

export default defineConfig({
  // Vite 默认 host 是字符串 'localhost'，Node 17+ 按 verbatim 顺序解析它，本机
  // AAAA 记录优先，于是只监听 IPv6 的 ::1；而 Electron/Chromium 加载
  // VITE_DEV_SERVER_URL (http://localhost:5173) 时先解析到 IPv4 127.0.0.1，
  // 两边对不上就是 ERR_CONNECTION_REFUSED。显式钉死 IPv4 回环即可。
  server: {
    host: '127.0.0.1',
  },
  define: {
    __APP_VERSION__: JSON.stringify(packageJson.version),
  },
  plugins: [
    vue(),
    Components({
      resolvers: [
        IconsResolver({
          prefix: 'i',
          enabledCollections: ['fluent'],
        }),
      ],
      dts: 'src/components.d.ts',
    }),
    Icons({
      compiler: 'vue3',
      autoInstall: false,
    }),
    electron({
      main: {
        entry: 'electron/main.ts',
        vite: {
          build: {
            rollupOptions: {
              external: ['better-sqlite3'],
            },
          },
        },
      },
      preload: {
        input: 'electron/preload.ts',
        vite: {
          build: {
            rollupOptions: {
              output: {
                // package.json 是 "type": "module"，而 preload 必须编译成 CommonJS
                // （sandbox 下不支持 import）。用 .cjs 后缀避免 Electron 按 ESM 解析。
                entryFileNames: '[name].cjs',
                chunkFileNames: '[name].cjs',
              },
            },
          },
        },
      },
    }),
  ],
})
