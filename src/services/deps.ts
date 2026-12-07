import type { Clock, IdGen } from '../core/model/id';
import type { Item, PinnedField, SecretStore } from '../core/model/types';
import type { AppDB } from '../data/db';

/** 服务层统一依赖：全部可注入，测试时换成固定时钟、递增 ID、mock fetch */
export interface ServiceDeps {
  db: AppDB;
  clock: Clock;
  newId: IdGen;
  secrets: SecretStore;
  fetchImpl?: typeof fetch;
  /** Canvas 代理地址，默认 '/api/canvas' */
  canvasProxyBase?: string;
}

export class NotFoundError extends Error {
  constructor(what: string, id: string) {
    super(`${what} 不存在：${id}`);
  }
}

/** 远端（Canvas）拥有的字段：用户手动改了就 pin 住，之后同步不再覆盖 */
const REMOTE_OWNED: PinnedField[] = ['title', 'due', 'start', 'end', 'location', 'status'];

export function pinChangedFields<T extends Item>(old: T, patch: Partial<T>): PinnedField[] | undefined {
  if (old.source.kind !== 'canvas') return old.pinnedFields;
  const pins = new Set(old.pinnedFields ?? []);
  const before = old as unknown as Record<string, unknown>;
  const after = patch as unknown as Record<string, unknown>;
  for (const f of REMOTE_OWNED) {
    if (f in after && after[f] !== before[f]) pins.add(f);
  }
  return pins.size ? [...pins] : undefined;
}
