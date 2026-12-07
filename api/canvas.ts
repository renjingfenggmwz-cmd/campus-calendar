// Vercel Function 入口：薄壳，逻辑全在 server/canvasProxy.ts
import { configFromEnv, handleCanvasProxy } from '../server/canvasProxy';

/**
 * 默认配置（可在 Vercel 的环境变量里覆盖）：
 * - CANVAS_HOST_ALLOWLIST：允许转发的 Canvas 域名，逗号分隔；子域名自动包含。
 *   instructure.com 是 Canvas 官方托管的学校；自建 Canvas 的学校把域名加进来。
 * - ALLOWED_ORIGINS：允许跨域调用的网页来源。部署在同一域名下的网页不需要列出。
 */
const DEFAULTS = {
  CANVAS_HOST_ALLOWLIST: 'instructure.com',
  ALLOWED_ORIGINS: 'https://renjingfenggmwz-cmd.github.io',
};

const cfg = configFromEnv({ ...DEFAULTS, ...pick(process.env) });

export function GET(req: Request): Promise<Response> {
  return handleCanvasProxy(req, cfg);
}
export function OPTIONS(req: Request): Promise<Response> {
  return handleCanvasProxy(req, cfg);
}

/** 只取有值的环境变量，空字符串不覆盖默认值 */
function pick(env: Record<string, string | undefined>) {
  return Object.fromEntries(Object.entries(env).filter(([, v]) => v));
}
