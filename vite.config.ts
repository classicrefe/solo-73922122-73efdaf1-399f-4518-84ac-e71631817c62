import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    host: '0.0.0.0',
    port: 5173,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
  },
  test: {
    globals: true,
    environment: 'node',
    // 沙箱环境禁止 kill 子进程，threads 池拆卸不触发 kill，且各平台均可运行
    pool: 'threads',
  },
});
