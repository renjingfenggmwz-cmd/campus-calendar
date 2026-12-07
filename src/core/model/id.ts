import type { Id, Instant } from './types';

/**
 * UUID v7：前 48 位是毫秒时间戳，按创建时间天然有序，便于调试和稳定排序。
 * 同一毫秒内用递增计数保证单调。
 */
let lastMs = 0;
let counter = 0;

export function uuidv7(nowMs: number = Date.now()): Id {
  if (nowMs === lastMs) counter = (counter + 1) & 0xfff;
  else {
    lastMs = nowMs;
    counter = 0;
  }
  const rand = new Uint8Array(10);
  crypto.getRandomValues(rand);

  const b = new Uint8Array(16);
  for (let i = 0; i < 6; i++) b[i] = Math.floor(nowMs / 2 ** (8 * (5 - i))) & 0xff;
  b[6] = 0x70 | ((counter >> 8) & 0x0f); // version 7
  b[7] = counter & 0xff;
  b[8] = 0x80 | (rand[0] & 0x3f); // variant 10
  b.set(rand.subarray(1, 8), 9);

  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}` as Id;
}

/** 可注入的时钟与 ID 生成器：服务层只通过它们拿“现在”和新 ID，测试可固定 */
export interface Clock {
  now(): Instant;
}
export const systemClock: Clock = { now: () => new Date().toISOString() as Instant };
export type IdGen = () => Id;
