/**
 * 独立运行的 Canvas 转发服务：给自己的云服务器用（宝塔 / 1Panel / 任意 Linux）。
 * 只依赖 Node 18+ 自带的模块，打包成一个文件：npm run build:proxy → deploy/canvas-proxy.mjs
 *
 *   node canvas-proxy.mjs
 *
 * 环境变量（都可不填）：
 *   PORT=8787  HOST=127.0.0.1（只让本机的 Nginx 访问；直接对外开放请设 0.0.0.0）
 *   CANVAS_HOST_ALLOWLIST=instructure.com,oc.example.edu.cn
 *   ALLOWED_ORIGINS=https://renjingfenggmwz-cmd.github.io
 *
 * 前面放 Nginx 反向代理并配好 HTTPS 证书：网页是 https，转发服务也必须是 https。
 */
import { createServer } from 'node:http';
import { configWithDefaults, handleCanvasProxy } from './canvasProxy';

const cfg = configWithDefaults(process.env);
const port = Number(process.env.PORT) || 8787;
const host = process.env.HOST || '127.0.0.1';

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    // 只处理 /api/canvas（也接受反向代理去掉前缀后的 /）
    if (url.pathname !== '/api/canvas' && url.pathname !== '/') {
      res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"not_found"}');
      return;
    }
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === 'string') headers.set(k, v);
    }
    const r = await handleCanvasProxy(new Request(url, { method: req.method, headers }), cfg);
    const out: Record<string, string> = {};
    r.headers.forEach((v, k) => (out[k] = v));
    res.writeHead(r.status, out);
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch {
    if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
    res.end('{"error":"internal"}');
  }
});

server.listen(port, host, () => {
  console.log(`Canvas 转发服务已启动：http://${host}:${port}/api/canvas`);
  console.log(`允许的 Canvas 域名：${cfg.hostAllowlist.join(', ')}`);
  console.log(`允许的网页来源：${cfg.allowedOrigins.join(', ') || '（仅同域名）'}`);
});
