/**
 * Canvas 无状态转发：只用 Web 标准 Request/Response，
 * 同一份代码可跑在 Vercel、Cloudflare Workers、国内云函数和 Vite 开发服务器里。
 *
 * 约定：
 *   GET /api/canvas?p=<encodeURIComponent('/api/v1/courses?per_page=100')>
 *   X-Canvas-Host: oc.example.edu.cn
 *   Authorization: Bearer <用户自己的 token>
 *
 * 不落盘、不记日志、不缓存。
 */

export interface ProxyConfig {
  /** 允许转发的 Canvas 域名，逗号分隔；'*' 表示任意公网域名（不推荐） */
  hostAllowlist: string[];
  /** 允许调用代理的前端来源 */
  allowedOrigins: string[];
  timeoutMs?: number;
}

/** 只放行只读接口，且必须在 /api/v1/ 下 */
const PATH_ALLOW = [
  /^\/api\/v1\/courses(\/\d+(\/assignments)?)?$/,
  /^\/api\/v1\/users\/self\/(todo|upcoming_events)$/,
  /^\/api\/v1\/planner\/items$/,
  /^\/api\/v1\/announcements$/,
  /^\/api\/v1\/users\/self\/profile$/, // 用于“测试连接”
];

/** 透传给前端的响应头（Link 用于分页） */
const PASS_HEADERS = ['content-type', 'link', 'x-rate-limit-remaining', 'x-request-cost'];

export async function handleCanvasProxy(req: Request, cfg: ProxyConfig): Promise<Response> {
  const origin = req.headers.get('origin') ?? '';
  const cors = corsHeaders(origin, cfg.allowedOrigins);

  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'GET') return json(405, { error: 'method_not_allowed' }, cors);

  // 1. 校验目标域名（防止被当成开放代理 / SSRF）
  const host = (req.headers.get('x-canvas-host') ?? '').trim().toLowerCase();
  if (!isAllowedHost(host, cfg.hostAllowlist)) return json(400, { error: 'host_not_allowed' }, cors);

  // 2. 校验路径
  const p = new URL(req.url).searchParams.get('p') ?? '';
  let target: URL;
  try {
    target = new URL(p, `https://${host}`);
  } catch {
    return json(400, { error: 'bad_path' }, cors);
  }
  if (target.host !== host || !PATH_ALLOW.some((re) => re.test(target.pathname))) {
    return json(403, { error: 'path_not_allowed' }, cors);
  }

  // 3. 只转发 Authorization，丢弃 Cookie 等一切其它头
  const auth = req.headers.get('authorization');
  if (!auth?.startsWith('Bearer ')) return json(401, { error: 'missing_token' }, cors);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs ?? 15_000);
  try {
    const upstream = await fetch(target, {
      method: 'GET',
      headers: { authorization: auth, accept: 'application/json+canvas-string-ids, application/json' },
      redirect: 'manual', // 不跟随跳转（Token 失效时 Canvas 可能 302 到登录页）
      signal: ctrl.signal,
    });

    const headers = new Headers(cors);
    headers.set('cache-control', 'no-store');
    for (const h of PASS_HEADERS) {
      const v = upstream.headers.get(h);
      if (v) headers.set(h, v);
    }
    if (upstream.status >= 300 && upstream.status < 400) {
      return json(401, { error: 'upstream_redirect', hint: 'Token 可能失效或学校启用了 SSO 拦截' }, headers);
    }
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch (e) {
    const aborted = e instanceof Error && e.name === 'AbortError';
    return json(aborted ? 504 : 502, { error: aborted ? 'upstream_timeout' : 'upstream_unreachable' }, cors);
  } finally {
    clearTimeout(timer);
  }
}

function isAllowedHost(host: string, allow: string[]): boolean {
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) return false; // 只接受域名，拒绝 IP 与端口
  if (/(^|\.)(localhost|local|internal)$/.test(host)) return false;
  if (allow.includes('*')) return true;
  return allow.some((a) => host === a || host.endsWith(`.${a}`));
}

function corsHeaders(origin: string, allowed: string[]): Headers {
  const h = new Headers({
    'access-control-allow-methods': 'GET, OPTIONS',
    'access-control-allow-headers': 'authorization, x-canvas-host',
    'access-control-expose-headers': 'link, x-rate-limit-remaining',
    'access-control-max-age': '600',
    vary: 'origin',
  });
  if (allowed.includes(origin)) h.set('access-control-allow-origin', origin);
  return h;
}

function json(status: number, body: unknown, headers: HeadersInit): Response {
  const h = new Headers(headers);
  h.set('content-type', 'application/json');
  return new Response(JSON.stringify(body), { status, headers: h });
}

/**
 * 线上默认配置（环境变量可覆盖，空值不覆盖）：
 * - CANVAS_HOST_ALLOWLIST：允许转发的 Canvas 域名，逗号分隔，子域名自动包含。
 *   instructure.com 是 Canvas 官方托管的学校；自建 Canvas 的学校把自己的域名加进来。
 * - ALLOWED_ORIGINS：允许跨域调用的网页来源。和转发服务同一域名的网页不需要列出。
 */
export const PROXY_DEFAULTS = {
  CANVAS_HOST_ALLOWLIST: 'instructure.com,shufe.edu.cn,sufe.edu.cn',
  ALLOWED_ORIGINS: 'https://renjingfenggmwz-cmd.github.io',
};

/** 默认配置 + 环境变量（只取有值的） */
export function configWithDefaults(env: Record<string, string | undefined>): ProxyConfig {
  const set = Object.fromEntries(Object.entries(env).filter(([, v]) => v));
  return configFromEnv({ ...PROXY_DEFAULTS, ...set });
}

export function configFromEnv(env: Record<string, string | undefined>): ProxyConfig {
  const list = (v?: string) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return {
    hostAllowlist: list(env.CANVAS_HOST_ALLOWLIST),
    allowedOrigins: list(env.ALLOWED_ORIGINS),
    timeoutMs: Number(env.CANVAS_TIMEOUT_MS) || undefined,
  };
}
