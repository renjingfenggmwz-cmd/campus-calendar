import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { canvasDevProxy } from './server/viteCanvasProxy';

export default defineConfig({
  // 部署到 GitHub Pages 时站点在 /<仓库名>/ 下，由构建环境变量传入；本地开发仍是 /
  base: process.env.BASE_PATH ?? '/',
  plugins: [react(), canvasDevProxy()],
  server: { port: 5173, strictPort: true },
});
