/** CanvasSyncStore 的 Dexie 实现 */
import type { CalendarEvent, Item, Task } from '../core/model/types';
import { dateOf } from '../core/time/tz';
import type { CanvasSyncStore } from '../integrations/canvas/sync';
import type { AppDB } from './db';

export function createCanvasSyncStore(db: AppDB): CanvasSyncStore {
  return {
    transaction: (fn) =>
      db.transaction('rw', [db.events, db.tasks, db.courses, db.announcements], fn),

    async getItemsByExternalKeys(keys) {
      if (keys.length === 0) return [];
      const [evs, tks] = await Promise.all([
        db.events.where('externalKey').anyOf(keys).toArray(),
        db.tasks.where('externalKey').anyOf(keys).toArray(),
      ]);
      return [...evs, ...tks];
    },

    async listCanvasItemsInWindow(host, from, to) {
      const isMine = (i: Item) => i.source.kind === 'canvas' && i.source.host === host;
      const [evs, tks] = await Promise.all([
        db.events
          .where('rangeStart')
          .belowOrEqual(dateOf(to))
          .filter((e) => e.rangeEnd >= dateOf(from) && isMine(e))
          .toArray(),
        db.tasks.where('due').between(from, to, true, true).filter(isMine).toArray(),
      ]);
      return [...evs, ...tks];
    },

    async putItems(items) {
      const evs = items.filter((i): i is CalendarEvent => i.type === 'event');
      const tks = items.filter((i): i is Task => i.type === 'task');
      if (evs.length) await db.events.bulkPut(evs);
      if (tks.length) await db.tasks.bulkPut(tks);
    },

    async getCoursesByExternalKeys(keys) {
      return keys.length ? db.courses.where('externalKey').anyOf(keys).toArray() : [];
    },

    async putCourses(courses) {
      await db.courses.bulkPut(courses);
    },

    async insertNewAnnouncements(list) {
      if (list.length === 0) return [];
      const existing = await db.announcements.bulkGet(list.map((a) => a.externalKey));
      const fresh = list.filter((_, i) => !existing[i]);
      if (fresh.length) await db.announcements.bulkAdd(fresh);
      return fresh;
    },

    async getSyncState() {
      return (await db.syncState.get('canvas')) ?? { id: 'canvas' };
    },

    async putSyncState(s) {
      await db.syncState.put(s);
    },
  };
}
