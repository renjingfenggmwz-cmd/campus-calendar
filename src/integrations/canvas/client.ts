/**
 * Canvas API 客户端：只负责“拿数据”，不认识数据库。
 * 所有请求走同源 /api/canvas 代理（dev = Vite 中间件，prod = Vercel Function）。
 */

export interface CanvasClientOptions {
  host: string; // 'oc.example.edu.cn'
  token: string;
  proxyBase?: string; // 默认 '/api/canvas'
  fetchImpl?: typeof fetch;
}

export class CanvasError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(`Canvas ${status}: ${code}`);
  }
}

/* ---------- Canvas DTO（只声明用到的字段；用 string id，见 Accept 头） ---------- */

export interface CanvasCourse {
  id: string;
  name: string;
  course_code?: string;
  workflow_state?: string;
  term?: { name?: string; start_at?: string | null; end_at?: string | null };
}

export interface CanvasPlannerItem {
  course_id?: string;
  plannable_id: string;
  plannable_type:
    | 'assignment'
    | 'quiz'
    | 'discussion_topic'
    | 'calendar_event'
    | 'planner_note'
    | 'wiki_page'
    | 'announcement'
    | 'assessment_request';
  plannable_date?: string;
  html_url?: string;
  plannable: {
    id: string;
    title: string;
    due_at?: string | null;
    todo_date?: string | null;
    start_at?: string | null;
    end_at?: string | null;
    all_day?: boolean;
    location_name?: string | null;
    points_possible?: number | null;
  };
  submissions?:
    | false
    | { submitted?: boolean; graded?: boolean; late?: boolean; missing?: boolean; excused?: boolean };
  planner_override?: { marked_complete?: boolean; dismissed?: boolean } | null;
}

export interface CanvasAnnouncementDTO {
  id: string;
  title: string;
  message: string; // HTML
  posted_at: string;
  context_code: string; // 'course_123'
  html_url?: string;
}

/* ---------- 客户端 ---------- */

export function createCanvasClient(opts: CanvasClientOptions) {
  const base = opts.proxyBase ?? '/api/canvas';
  const f = opts.fetchImpl ?? fetch;

  async function getPage<T>(pathWithQuery: string): Promise<{ data: T[]; next?: string }> {
    const res = await f(`${base}?p=${encodeURIComponent(pathWithQuery)}`, {
      headers: { authorization: `Bearer ${opts.token}`, 'x-canvas-host': opts.host },
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new CanvasError(res.status, body.error ?? res.statusText);
    }
    return { data: (await res.json()) as T[], next: nextLink(res.headers.get('link'), opts.host) };
  }

  /** 跟随 Link: rel="next" 拉完所有分页；maxPages 防止异常数据导致死循环 */
  async function getAll<T>(pathWithQuery: string, maxPages = 20): Promise<T[]> {
    const out: T[] = [];
    let next: string | undefined = pathWithQuery;
    for (let i = 0; next && i < maxPages; i++) {
      const page: { data: T[]; next?: string } = await getPage<T>(next);
      out.push(...page.data);
      next = page.next;
    }
    return out;
  }

  return {
    profile: () => getPage<unknown>('/api/v1/users/self/profile'),

    /** 在读课程 */
    courses: () =>
      getAll<CanvasCourse>('/api/v1/courses?enrollment_state=active&include[]=term&per_page=100'),

    /**
     * 主数据源：planner/items 一次返回作业/测验/讨论/日历事件，并带提交状态。
     * todo / upcoming_events 的问题是“交了就消失”，无法区分“已提交”和“被删除”。
     */
    plannerItems: (startDate: string, endDate: string) =>
      getAll<CanvasPlannerItem>(
        `/api/v1/planner/items?start_date=${encodeURIComponent(startDate)}&end_date=${encodeURIComponent(endDate)}&per_page=100`,
      ),

    /** 兜底：个别学校关闭了 Planner 时使用 */
    todo: () => getAll<unknown>('/api/v1/users/self/todo?per_page=100'),
    upcomingEvents: () => getAll<unknown>('/api/v1/users/self/upcoming_events'),

    announcements: (courseIds: string[], startDate: string, endDate: string) => {
      if (courseIds.length === 0) return Promise.resolve([] as CanvasAnnouncementDTO[]);
      const ctx = courseIds.map((id) => `context_codes[]=course_${id}`).join('&');
      return getAll<CanvasAnnouncementDTO>(
        `/api/v1/announcements?${ctx}&start_date=${encodeURIComponent(startDate)}&end_date=${encodeURIComponent(endDate)}&per_page=50`,
      );
    },
  };
}

export type CanvasClient = ReturnType<typeof createCanvasClient>;

/** 解析 Link 头，只接受同一 Canvas 域名的 next 链接，返回 path+query 交给代理 */
function nextLink(link: string | null, host: string): string | undefined {
  if (!link) return undefined;
  for (const part of link.split(',')) {
    const m = part.match(/<([^>]+)>;\s*rel="next"/);
    if (!m) continue;
    const u = new URL(m[1]);
    if (u.host !== host) return undefined;
    return u.pathname + u.search;
  }
  return undefined;
}
