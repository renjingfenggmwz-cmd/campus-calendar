/**
 * 把生成的文件交给用户（浏览器能力，只在 UI 层调用）。
 *
 * - 优先用系统分享面板（navigator.share + files）：iOS 主屏幕 PWA 里普通下载经常无反应，
 *   分享面板可以直接选“日历”或“存储到文件”。
 * - 不支持时退回 <a download>：桌面浏览器、安卓 Chrome；iOS Safari 打开 .ics 会直接弹出“添加到日历”。
 */
export type DeliverResult = 'shared' | 'downloaded' | 'cancelled';

export async function deliverFile(filename: string, content: string, mime = 'text/calendar;charset=utf-8'): Promise<DeliverResult> {
  const file = new File([content], filename, { type: mime });

  if (typeof navigator !== 'undefined' && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename });
      return 'shared';
    } catch (e) {
      // 用户主动取消分享面板时不再弹下载
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    // 给浏览器一点时间开始下载再释放
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
  return 'downloaded';
}
