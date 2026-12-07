/** Canvas 同步编排：读设置和密钥 → 建客户端 → 调用幂等同步 */
import { createCanvasClient, CanvasError } from '../integrations/canvas/client';
import { syncCanvas, type SyncReport } from '../integrations/canvas/sync';
import { createCanvasSyncStore } from '../data/canvasStore';
import type { ServiceDeps } from './deps';
import { normalizeHost, type SettingsService } from './settings';

export class CanvasNotConfiguredError extends Error {}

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

  async function sync(): Promise<SyncReport> {
    const { s, client: c } = await client();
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
      if (e instanceof CanvasError) {
        const reason =
          e.status === 401 ? 'Token 无效或已过期'
          : e.status === 400 && e.code === 'host_not_allowed' ? '该学校域名不在代理白名单中'
          : e.status === 504 ? '连接学校 Canvas 超时（可能需要校园网）'
          : e.status === 502 ? '无法连接学校 Canvas'
          : `Canvas 返回错误 ${e.status}`;
        return { ok: false, reason };
      }
      return { ok: false, reason: '网络错误，请检查网络连接' };
    }
  }

  const status = () => db.syncState.get('canvas');
  const newAnnouncements = () => db.announcements.where('aiStatus').equals('new').reverse().sortBy('postedAt');

  return { sync, testConnection, status, newAnnouncements };
}

export type CanvasService = ReturnType<typeof createCanvasService>;
