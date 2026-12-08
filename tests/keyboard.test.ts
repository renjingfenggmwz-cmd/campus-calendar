import { describe, expect, it } from 'vitest';
import { computeKeyboardLayout } from '../src/ui/keyboard';

describe('软键盘弹层抬升布局', () => {
  it('较矮弹层（如 AI 秘书）整体抬升至键盘正上方，不被键盘遮挡', () => {
    // iPhone 844px 高，AI 秘书面板高 320px，贴底位于 top=482，键盘高 350px（keyboardTop=494）
    const r = computeKeyboardLayout({
      baseline: 844,
      kbh: 350,
      safeTop: 64,
      sheetTop: 482,
      sheetHeight: 320,
    });
    expect(r.keyboardTop).toBe(494);
    expect(r.targetTop).toBe(166);
    expect(r.lift).toBe(-316);
    expect(r.targetTop + 320).toBeLessThanOrEqual(r.keyboardTop - 8);
    expect(r.pad).toBe(0);
  });

  it('中等高度弹层（如 AI 设置）抬升到顶部安全区，仅对被盖住的底部补留白', () => {
    const r = computeKeyboardLayout({
      baseline: 844,
      kbh: 350,
      safeTop: 64,
      sheetTop: 360,
      sheetHeight: 442,
    });
    expect(r.targetTop).toBe(64);
    expect(r.lift).toBe(-296);
    expect(r.pad).toBe(12);
  });

  it('高弹层（如新建日程）保持靠近顶部不挤压，底部按遮挡高度留白供滚动', () => {
    const r = computeKeyboardLayout({
      baseline: 844,
      kbh: 350,
      safeTop: 64,
      sheetTop: 77,
      sheetHeight: 725,
    });
    expect(r.targetTop).toBe(64);
    expect(r.lift).toBe(-13);
    expect(r.pad).toBe(295);
  });

  it('小屏设备（如 iPhone SE）不会将面板顶过顶部安全区', () => {
    const r = computeKeyboardLayout({
      baseline: 667,
      kbh: 330,
      safeTop: 32,
      sheetTop: 330,
      sheetHeight: 320,
    });
    expect(r.targetTop).toBe(32);
    expect(r.lift).toBe(-298);
    expect(r.pad).toBe(15);
  });
});
