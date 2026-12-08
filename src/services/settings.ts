import type { Settings } from '../core/model/types';
import { SCHEMA_VERSION } from '../data/db';
import type { ServiceDeps } from './deps';

export const DEFAULT_SETTINGS: Settings = {
  id: 'singleton',
  timezone: 'Asia/Shanghai',
  weekStartsOn: 1,
  defaultReminders: {
    academic: [{ minutesBefore: 15, channel: 'local' }],
    deadline: [
      { minutesBefore: 24 * 60, channel: 'ics' },
      { minutesBefore: 120, channel: 'ics' },
    ],
    monitor: [{ minutesBefore: 60, channel: 'ics' }],
    life: [{ minutesBefore: 30, channel: 'local' }],
  },
  ai: {
    enabled: false,
    model: 'deepseek-chat',
    baseUrl: 'https://api.deepseek.com',
    shareScheduleContext: true,
    contextDays: 7,
  },
  canvas: { enabled: false, autoSyncMinutes: 0, lookbackDays: 14, lookaheadDays: 120 },
  appearance: {
    scheme: 'auto',
    background: { kind: 'mesh', colors: ['#9fbfe6', '#e9dcc8', '#ffffff', '#eef3f9'], seed: 11 },
    glass: { blur: 24, tint: 0.5, opacity: 0.6 },
  },
  schemaVersion: SCHEMA_VERSION,
};

export type SettingsPatch = Partial<Omit<Settings, 'id' | 'ai' | 'canvas' | 'appearance'>> & {
  ai?: Partial<Settings['ai']>;
  canvas?: Partial<Settings['canvas']>;
  appearance?: Partial<Settings['appearance']>;
};

export function createSettingsService({ db }: ServiceDeps) {
  async function get(): Promise<Settings> {
    const s = await db.settings.get('singleton');
    if (s) return s;
    // 首次启动写入默认值；用 add 而不是 put，避免并发首次启动时互相覆盖。
    // 在只读事务里写入会失败，此时直接返回默认值，不让调用方拿到 undefined。
    await db.settings.add(DEFAULT_SETTINGS).catch(() => undefined);
    return (await db.settings.get('singleton')) ?? DEFAULT_SETTINGS;
  }

  async function update(patch: SettingsPatch): Promise<Settings> {
    return db.transaction('rw', db.settings, async () => {
      const cur = await get();
      const next: Settings = {
        ...cur,
        ...patch,
        id: 'singleton',
        ai: { ...cur.ai, ...patch.ai },
        canvas: { ...cur.canvas, ...patch.canvas },
        appearance: { ...cur.appearance, ...patch.appearance },
      };
      if (next.canvas.host) next.canvas.host = normalizeHost(next.canvas.host);
      await db.settings.put(next);
      return next;
    });
  }

  return { get, update };
}

/** 用户可能粘贴 'https://oc.xxx.edu.cn/courses/123'，只留域名 */
export function normalizeHost(input: string): string {
  const s = input.trim().toLowerCase();
  try {
    return new URL(s.includes('://') ? s : `https://${s}`).host;
  } catch {
    return s;
  }
}

export type SettingsService = ReturnType<typeof createSettingsService>;
