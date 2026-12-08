/**
 * 服务层入口：UI 只依赖这里导出的对象，不直接碰 Dexie、不直接 fetch。
 *
 *   const app = createServices();             // 生产
 *   const app = createServices({ db, clock }); // 测试：注入内存库、固定时钟
 */
import { systemClock, uuidv7 } from '../core/model/id';
import { AppDB } from '../data/db';
import { createSecretStore } from '../data/secrets';
import { createAiService } from './ai';
import { createBackupService } from './backup';
import { createCanvasService } from './canvas';
import type { ServiceDeps } from './deps';
import { createExportService } from './exporter';
import { createDraftService } from './drafts';
import { createEamsService } from './eams';
import { createEventService } from './events';
import { createSemesterService } from './semesters';
import { createSettingsService } from './settings';
import { createTaskService } from './tasks';

export function createServices(overrides: Partial<ServiceDeps> = {}) {
  const deps: ServiceDeps = {
    db: overrides.db ?? new AppDB(),
    clock: overrides.clock ?? systemClock,
    newId: overrides.newId ?? (() => uuidv7()),
    secrets: overrides.secrets ?? createSecretStore(),
    fetchImpl: overrides.fetchImpl,
    canvasProxyBase: overrides.canvasProxyBase,
  };
  const settings = createSettingsService(deps);
  const events = createEventService(deps, settings);
  const tasks = createTaskService(deps, events);
  const semesters = createSemesterService(deps, settings);
  return {
    deps,
    settings,
    events,
    tasks,
    semesters,
    drafts: createDraftService(deps, events, tasks),
    eams: createEamsService(deps, settings, semesters, events),
    backup: createBackupService(deps, settings),
    canvas: createCanvasService(deps, settings),
    ai: createAiService(deps, settings, events),
    exporter: createExportService(deps, settings),
  };
}

export type Services = ReturnType<typeof createServices>;
