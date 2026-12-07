// 校园日历 Canvas 转发服务（自动生成，勿手改；源码见 server/）

// server/standalone.ts
import { createServer } from "node:http";

// server/canvasProxy.ts
var PATH_ALLOW = [
  /^\/api\/v1\/courses(\/\d+(\/assignments)?)?$/,
  /^\/api\/v1\/users\/self\/(todo|upcoming_events)$/,
  /^\/api\/v1\/planner\/items$/,
  /^\/api\/v1\/announcements$/,
  /^\/api\/v1\/users\/self\/profile$/
  // 用于“测试连接”
];
var PASS_HEADERS = ["content-type", "link", "x-rate-limit-remaining", "x-request-cost"];
async function handleCanvasProxy(req, cfg2) {
  const origin = req.headers.get("origin") ?? "";
  const cors = corsHeaders(origin, cfg2.allowedOrigins);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "GET") return json(405, { error: "method_not_allowed" }, cors);
  const host2 = (req.headers.get("x-canvas-host") ?? "").trim().toLowerCase();
  if (!isAllowedHost(host2, cfg2.hostAllowlist)) return json(400, { error: "host_not_allowed" }, cors);
  const p = new URL(req.url).searchParams.get("p") ?? "";
  let target;
  try {
    target = new URL(p, `https://${host2}`);
  } catch {
    return json(400, { error: "bad_path" }, cors);
  }
  if (target.host !== host2 || !PATH_ALLOW.some((re) => re.test(target.pathname))) {
    return json(403, { error: "path_not_allowed" }, cors);
  }
  const auth = req.headers.get("authorization");
  if (!auth?.startsWith("Bearer ")) return json(401, { error: "missing_token" }, cors);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg2.timeoutMs ?? 15e3);
  try {
    const upstream = await fetch(target, {
      method: "GET",
      headers: { authorization: auth, accept: "application/json+canvas-string-ids, application/json" },
      redirect: "manual",
      // 不跟随跳转（Token 失效时 Canvas 可能 302 到登录页）
      signal: ctrl.signal
    });
    const headers = new Headers(cors);
    headers.set("cache-control", "no-store");
    for (const h of PASS_HEADERS) {
      const v = upstream.headers.get(h);
      if (v) headers.set(h, v);
    }
    if (upstream.status >= 300 && upstream.status < 400) {
      return json(401, { error: "upstream_redirect", hint: "Token \u53EF\u80FD\u5931\u6548\u6216\u5B66\u6821\u542F\u7528\u4E86 SSO \u62E6\u622A" }, headers);
    }
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch (e) {
    const aborted = e instanceof Error && e.name === "AbortError";
    return json(aborted ? 504 : 502, { error: aborted ? "upstream_timeout" : "upstream_unreachable" }, cors);
  } finally {
    clearTimeout(timer);
  }
}
function isAllowedHost(host2, allow) {
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host2)) return false;
  if (/(^|\.)(localhost|local|internal)$/.test(host2)) return false;
  if (allow.includes("*")) return true;
  return allow.some((a) => host2 === a || host2.endsWith(`.${a}`));
}
function corsHeaders(origin, allowed) {
  const h = new Headers({
    "access-control-allow-methods": "GET, OPTIONS",
    "access-control-allow-headers": "authorization, x-canvas-host",
    "access-control-expose-headers": "link, x-rate-limit-remaining",
    "access-control-max-age": "600",
    vary: "origin"
  });
  if (allowed.includes(origin)) h.set("access-control-allow-origin", origin);
  return h;
}
function json(status, body, headers) {
  const h = new Headers(headers);
  h.set("content-type", "application/json");
  return new Response(JSON.stringify(body), { status, headers: h });
}
var PROXY_DEFAULTS = {
  CANVAS_HOST_ALLOWLIST: "instructure.com,shufe.edu.cn,sufe.edu.cn",
  ALLOWED_ORIGINS: "https://renjingfenggmwz-cmd.github.io"
};
function configWithDefaults(env) {
  const set = Object.fromEntries(Object.entries(env).filter(([, v]) => v));
  return configFromEnv({ ...PROXY_DEFAULTS, ...set });
}
function configFromEnv(env) {
  const list = (v) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return {
    hostAllowlist: list(env.CANVAS_HOST_ALLOWLIST),
    allowedOrigins: list(env.ALLOWED_ORIGINS),
    timeoutMs: Number(env.CANVAS_TIMEOUT_MS) || void 0
  };
}

// server/standalone.ts
var cfg = configWithDefaults(process.env);
var port = Number(process.env.PORT) || 8787;
var host = process.env.HOST || "127.0.0.1";
var server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    if (url.pathname !== "/api/canvas" && url.pathname !== "/") {
      res.writeHead(404, { "content-type": "application/json" }).end('{"error":"not_found"}');
      return;
    }
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === "string") headers.set(k, v);
    }
    const r = await handleCanvasProxy(new Request(url, { method: req.method, headers }), cfg);
    const out = {};
    r.headers.forEach((v, k) => out[k] = v);
    res.writeHead(r.status, out);
    res.end(Buffer.from(await r.arrayBuffer()));
  } catch {
    if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
    res.end('{"error":"internal"}');
  }
});
server.listen(port, host, () => {
  console.log(`Canvas \u8F6C\u53D1\u670D\u52A1\u5DF2\u542F\u52A8\uFF1Ahttp://${host}:${port}/api/canvas`);
  console.log(`\u5141\u8BB8\u7684 Canvas \u57DF\u540D\uFF1A${cfg.hostAllowlist.join(", ")}`);
  console.log(`\u5141\u8BB8\u7684\u7F51\u9875\u6765\u6E90\uFF1A${cfg.allowedOrigins.join(", ") || "\uFF08\u4EC5\u540C\u57DF\u540D\uFF09"}`);
});
