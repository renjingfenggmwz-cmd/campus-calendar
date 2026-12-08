/**
 * 离线缓存：网络优先，失败时用上次缓存的版本。
 * 这样一有网就总是最新版，没网时也能打开（数据本来就存在本机）。
 */
const CACHE = 'campus-planner-v2';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  // 只缓存本站的 GET 请求；Canvas、DeepSeek 等外部接口一律直连
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.includes('/api/')) return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(req).then((hit) => hit ?? (req.mode === 'navigate' ? caches.match(new URL('./', self.registration.scope)) : undefined)).then((r) => r ?? Response.error()),
      ),
  );
});
