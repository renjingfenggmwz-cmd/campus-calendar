/**
 * BYOK 密钥存储。
 *
 * - 单独一个 IndexedDB 库，和业务数据物理隔离：备份导出、清空数据都不会碰到它。
 * - sessionOnly：存进 sessionStorage，关闭标签页即失效（适合公共电脑）。
 * - 诚实说明：浏览器本地存储无法抵御 XSS。真正的防线是严格 CSP 和不引入第三方脚本；
 *   这里不做“伪加密”（密钥和解密钥匙放在同一个浏览器里，加密并不增加安全性）。
 */
import Dexie, { type Table } from 'dexie';
import type { SecretName, SecretStore } from '../core/model/types';

interface SecretRow {
  name: SecretName;
  value: string;
  savedAt: string;
}

class SecretsDB extends Dexie {
  kv!: Table<SecretRow, SecretName>;
  constructor(name: string) {
    super(name);
    this.version(1).stores({ kv: 'name' });
  }
}

/** sessionStorage 不可用时（Node 测试、隐私模式异常）退回内存 */
function sessionBackend(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  try {
    if (typeof sessionStorage !== 'undefined') return sessionStorage;
  } catch {
    /* 某些隐私模式下访问会抛错 */
  }
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

export function createSecretStore(dbName = 'campus-planner-secrets'): SecretStore & { clearAll(): Promise<void> } {
  const db = new SecretsDB(dbName);
  const session = sessionBackend();
  const sk = (n: SecretName) => `cp-secret:${n}`;

  return {
    async get(name) {
      return session.getItem(sk(name)) ?? (await db.kv.get(name))?.value;
    },
    async set(name, value, opts) {
      const v = value.trim();
      if (opts?.sessionOnly) {
        session.setItem(sk(name), v);
        await db.kv.delete(name); // 切换为“仅本次会话”时，清掉持久化的旧值
      } else {
        session.removeItem(sk(name));
        await db.kv.put({ name, value: v, savedAt: new Date().toISOString() });
      }
    },
    async remove(name) {
      session.removeItem(sk(name));
      await db.kv.delete(name);
    },
    async clearAll() {
      for (const n of ['deepseekApiKey', 'canvasToken'] as SecretName[]) session.removeItem(sk(n));
      await db.kv.clear();
    },
  };
}
