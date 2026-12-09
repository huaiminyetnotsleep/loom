import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  // 保留浏览器的 Host，API 才能正确比较同源请求的 Origin；不改写 Origin。
  server: { proxy: { '/api': { target: 'http://localhost:3000', changeOrigin: false } } },
})
