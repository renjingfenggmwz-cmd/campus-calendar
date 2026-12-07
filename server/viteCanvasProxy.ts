/**
 * 开发环境：把同一个 handleCanvasProxy 挂到 Vite dev server 上，
 * 这样本地和线上走完全一样的校验逻辑（比纯 Vite proxy 配置更不容易“本地能跑线上挂”）。
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { configFromEnv, handleCanvasProxy } from './canvasProxy';

export function canvasDevProxy(): Plugin {
  return {
    name: 'canvas-dev-proxy',
    configureServer(server) {
      const cfg = configFromEnv({
        CANVAS_HOST_ALLOWLIST: process.env.CANVAS_HOST_ALLOWLIST ?? '*',
        ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS ?? '',
      });
      server.middlewares.use('/api/canvas', async (req: IncomingMessage, res: ServerResponse) => {
        const url = `http://${req.headers.host}${req.originalUrl ?? req.url}`;
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
        // 同源请求浏览器不带 Origin，开发时视为允许
        const origin = headers.get('origin') ?? '';
        const devCfg = { ...cfg, allowedOrigins: [...cfg.allowedOrigins, origin] };

        const r = await handleCanvasProxy(new Request(url, { method: req.method, headers }), devCfg);
        res.statusCode = r.status;
        r.headers.forEach((v, k) => res.setHeader(k, v));
        res.end(Buffer.from(await r.arrayBuffer()));
      });
    },
  };
}

declare module 'node:http' {
  interface IncomingMessage {
    originalUrl?: string;
  }
}
