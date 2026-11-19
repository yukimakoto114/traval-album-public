import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { lanPlugin } from './server/vite-plugin-lan.mjs'

// 阶段 0 · P0-2.1：host: true 让开发服务器监听 0.0.0.0，手机才能同 WiFi 访问
// 阶段 4 · P4-1：多页构建，showcase.html 产出独立的只读展示端
export default defineConfig({
  plugins: [vue(), lanPlugin()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: true,
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: true,
    port: 4173,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      input: {
        // 编辑端
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        // 展示端（只读 SPA）
        showcase: fileURLToPath(new URL('./showcase.html', import.meta.url)),
      },
    },
  },
})
