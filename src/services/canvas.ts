/** Canvas 同步编排：读设置和密钥 → 建客户端 → 调用幂等同步 */
import { createCanvasClient, CanvasError } from '../integrations/canvas/client';
import { syncCanvas, type SyncReport } from '../integrations/canvas/sync';
import { createCanvasSyncStore } from '../data/canvasStore';
import type { ServiceDeps } from './deps';
import { normalizeHost, type SettingsService } from './settings';

export class CanvasNotConfiguredError extends Error {}

/** 把各种失败翻译成用户看得懂的原因 */
export function explain(e: unknown): string {
  if (e instanceof CanvasNotConfiguredError) return e.message;
  if (e instanceof CanvasError) {
    if (e.status === 401 && e.code === 'upstream_redirect') return '学校 Canvas 把请求转去了登录页：令牌可能已失效，或学校要求统一身份认证';
    if (e.status === 401) return '令牌无效、已过期或已被删除，请重新生成一个';
    if (e.status === 400 && e.code === 'host_not_allowed') return '这个学校网址不在转发服务的允许名单里';
    if (e.status === 400 && e.code === 'bad_host') return '学校网址格式不对，请检查';
    if (e.status === 403) return '学校 Canvas 拒绝了访问（令牌权限不够，或需要校园网）';
    if (e.status === 404 || e.status === 405) return '转发服务不可用：在线版还没有部署转发服务，暂时只能在本机开发版里同步';
    if (e.status === 504) return '连接学校 Canvas 超时（可能需要校园网）';
    if (e.status === 502) return '连不上学校 Canvas，请检查网址';
    return `Canvas 返回错误 ${e.status}`;
  }
  return '网络错误，请检查网络连接';
}

export function createCanvasService(deps: ServiceDeps, settings: SettingsService) {
  const { db, clock, newId, secrets } = deps;

  async function client() {
    const s = await settings.get();
    const token = await secrets.get('canvasToken');
    if (!s.canvas.enabled || !s.canvas.host) throw new CanvasNotConfiguredError('请先在设置中开启 Canvas 并填写学校域名');
    if (!token) throw new CanvasNotConfiguredError('请先填写 Canvas Access Token');
    return {
      s,
      client: createCanvasClient({ host: s.canvas.host, token, fetchImpl: deps.fetchImpl, proxyBase: deps.canvasProxyBase }),
    };
  }

  /** 同步；失败时抛出可以直接展示给用户的中文原因 */
  async function sync(): Promise<SyncReport> {
    const { s, client: c } = await client();
    return runSync(c, s).catch((e) => {
      throw new Error(explain(e));
    });
  }

  function runSync(c: ReturnType<typeof createCanvasClient>, s: Awaited<ReturnType<typeof settings.get>>) {
    return syncCanvas(c, createCanvasSyncStore(db), {
      host: s.canvas.host!,
      timeZone: s.timezone,
      now: clock.now,
      newId,
      lookbackDays: s.canvas.lookbackDays,
      lookaheadDays: s.canvas.lookaheadDays,
      defaultReminders: s.defaultReminders,
    });
  }

  /** 设置页“测试连接”：不写任何数据 */
  async function testConnection(host: string, token: string): Promise<{ ok: true } | { ok: false; reason: string }> {
    const c = createCanvasClient({ host: normalizeHost(host), token, fetchImpl: deps.fetchImpl, proxyBase: deps.canvasProxyBase });
    try {
      await c.profile();
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: explain(e) };
    }
  }

  const status = () => db.syncState.get('canvas');
  const newAnnouncements = () => db.announcements.where('aiStatus').equals('new').reverse().sortBy('postedAt');

  return { sync, testConnection, status, newAnnouncements };
}

export type CanvasService = ReturnType<typeof createCanvasService>;
