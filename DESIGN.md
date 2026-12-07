# 校园日历 + 提醒 PWA：底层架构设计 v0.4

> 范围：技术栈、目录分层、数据模型、Canvas 同步、DeepSeek 联动。**不含 UI。**
> 代码通过 `tsc --noEmit`；`npm test` 共 84 个单元测试全部通过（时间引擎、Canvas 代理/同步、DeepSeek 流水线、Dexie 数据层与服务层、.ics 导出）。

---

## 1. 技术栈与目录分层

### 1.1 技术栈

| 层 | 选型 | 理由 |
|---|---|---|
| 语言 | TypeScript（strict） | 时间类字段用“品牌类型”区分 `LocalDate` / `LocalDateTime` / `Instant`，编译期防混用 |
| 构建 | Vite | 开发快；同一个代理处理函数可挂成 dev 中间件 |
| PWA | vite-plugin-pwa（Workbox） | App Shell 预缓存，断网秒开 |
| 本地库 | **Dexie 4**（IndexedDB） | 事务、复合索引、`liveQuery` 响应式；localStorage 只放极少量 UI 偏好 |
| 运行时校验 | **Zod 4** | AI 输出、JSON 备份导入、Canvas 响应都是“外部数据”，必须校验 |
| 日期 | 原生 `Intl` + 自写小工具（`core/time`） | 只需固定时区换算和日期加减，不值得引入重库；有需要再上 date-fns |
| 测试 | Vitest | `core/` 和 `integrations/` 纯 TS，可在 Node 下测 |
| 代理 | Vercel Function（Web 标准 `Request/Response`） | 同一份代码也能部署到 Cloudflare Workers 或国内云函数 |
| UI 框架 | **待 UI 阶段再定**（倾向 React） | core 不依赖任何框架，后换不伤筋骨 |

### 1.2 目录结构

```
src/
  core/                    ← 纯领域逻辑：零依赖、零 DOM，可在 Node 跑
    model/types.ts           领域类型
    model/validate.ts        输入校验（手动新建、AI 草稿、备份导入共用）
    model/id.ts              UUID v7、可注入时钟
    time/tz.ts               时区换算、日期加减
    time/teachingWeek.ts     教学周换算、调休/停课
    time/expand.ts           重复规则展开 → Occurrence[]
    time/agenda.ts           getDayAgenda()（24h 圆环）、getMonthMatrix()（月表格）
    time/conflicts.ts        冲突检测、空档计算
  integrations/            ← 外部系统，不认识数据库
    canvas/client.ts         Canvas API 客户端
    canvas/sync.ts           幂等同步（通过 CanvasSyncStore 端口读写）
    deepseek/schema.ts       AI 输出 Zod schema
    deepseek/prompt.ts       System Prompt + 用户消息拼装
    deepseek/context.ts      日期速查表、已占用、空档的组装
    deepseek/pipeline.ts     调用 → 校验 → 冲突检测 → Draft
    ics/export.ts            .ics 导出（RFC 5545）
  data/                    ← Dexie 持久化
    db.ts                    表结构与版本迁移
    queries.ts               常用范围查询（都走索引、都排除软删除）
    canvasStore.ts           CanvasSyncStore 的 Dexie 实现
    secrets.ts               密钥存储（独立的库）
  services/                ← 应用层：UI 唯一的入口
    index.ts                 createServices()：组装全部服务，依赖可注入
    settings / semesters / events / tasks / drafts / backup / canvas / ai
  ui/                      ← 界面预览第一版（React），只调用 services
  platform/download.ts     分享面板 / 下载
server/
  canvasProxy.ts           代理核心逻辑（平台无关）
  viteCanvasProxy.ts       开发环境挂载
api/
  canvas.ts                Vercel 入口，薄壳
tests/                     Vitest；服务层测试用 fake-indexeddb 跑真实 Dexie
```

### 1.3 依赖规则（用 ESLint `import/no-restricted-paths` 强制执行）

```
ui  →  services  →  data ─┐
            └──→  integrations ─┴→  core
```

- `core/` 不 import 任何其它目录。
- `integrations/` 不认识 Dexie：通过 `CanvasSyncStore`、`PipelineDeps` 这类“端口”接口拿数据，由 `data/` 实现。
- `services/` 负责把它们组装起来，处理事务、校验、派生字段。
- `ui/` 只调用 `services`（必要时用 `core/time` 的纯函数），**不直接碰 Dexie、不直接 fetch**。

这样以后 UI 不管做成什么风格，都只是“把 `DayAgenda` 画出来”。

---

## 2. 数据模型要点（完整定义见 `src/core/model/types.ts`）

### 2.1 时间表示
- **墙上时间存字符串**：`'2026-12-07T08:00'`，按 `Settings.timezone`（默认 `Asia/Shanghai`）解释。课表是“每周一 8:00”这种墙上概念，存 UTC 反而容易错。
- 只有审计字段（`createdAt`/`updatedAt`）和外部系统时间用 `Instant`（带时区的 ISO）。
- Canvas 的 UTC `due_at` 进库时一次性转为本地墙上时间。

### 2.2 双对象 + 四色
- `CalendarEvent`（占时间段）与 `Task`（需勾选），共享 `BaseEntity`：`tag`、`source`、`reminders`、软删除 `deletedAt`。
- `subtype` 决定**默认** `tag`（`DEFAULT_TAG` 映射表），用户可以手动改。
- 考试 = `event + subtype:'exam' + tag:'deadline'`，考场/座位/携带物品在 `exam` 字段。
- 班务 = `task + subtype:'monitorDuty' + tag:'monitor'`，`subtasks[]` 有序且各自带 `due`。

### 2.3 教学周与重复
- `Semester`：`week1Monday`、`totalWeeks`、`periods`（节次时间表）、`overrides`（停课 / 调休补课）。
- `Recurrence` 有两种：
  - `teachingWeek`：课表专用，`WeekSpec` 支持起止周、单双周、`exclude`/`include`，并受校历覆盖影响。
  - `daily`/`weekly`：作息等日计划，不受校历影响。
- 调休建模为“某天**上另一天的课**”（`makeup.followsDate`），比“某天算周几”更贴近教务通知原文。
- 单次例外 `exceptions[原始日期]`：取消、改教室、改时间。
- `rangeStart`/`rangeEnd` 是冗余索引字段：先按日期范围粗筛，再展开重复规则。

### 2.4 为 UI 准备好的数据（不涉及样式）
- **24h 圆环**：`getDayAgenda(date)` 返回 `DayAgenda`：
  - `segments`：已裁切到当天的 `[startMinute, endMinute]`（0–1440），跨午夜的（睡眠 23:30→07:30）拆成两截，并用 `continuesFromPrevDay` / `continuesToNextDay` 标明。UI 只要把分钟映射成角度（`minute / 1440 * 360°`）。
  - `lane` / `laneCount`：互相重叠的段已分好“轨道”，轨道数是最少的（等于最大同时重叠数），可以画成同心圆的内外圈。
  - `dueTasks`：当天到期的待办，已排序，可在圆环上画刻度点。`allDay`：全天事件，不进圆环。`conflicts`：当天内部的冲突。
- **“做作业”时间块**：`Task.plannedEventIds` 把待办关联到日程块，圆环上就能显示“19:00–21:00 写高数作业”。
- **月表格**：`getMonthMatrix(year, month, src, weekStartsOn)` 补齐到整周，每行带教学周号；每格有当天的发生（跨天事件出现在每一天）、到期待办、四色计数 `tagCounts`（画小色点用）。
- **外观可调**：`Settings.appearance` 存配色方案、背景（纯色/渐变/网格渐变/图片）、玻璃参数、四色自定义。这里只是数据，视觉留到 UI 阶段。

### 2.4.1 时间引擎的规则（`core/time`）
- **展开**：`expandEvent / expandAll` 返回与时间窗 `[start, end)` 有交集的所有发生，包括前一天开始、跨午夜延续进来的。
- **校历**：`teachingWeek` 规则在停课日跳过；调休补课日按 `followsDate` 的“周次 + 星期”上课。补课日不会自动让 `followsDate` 停课，校历里要同时把它标成 `holiday`（中国调休本来就是这样）。
- **例外**：可以取消某一次、改地点、改时间。只改开始时间时保持原时长平移；从窗口外改期进来的那一次也能找回。
- **冲突**：`findOverlaps`（扫描线）、`conflictsWith`（候选 vs 已有）。首尾相接（10:00 结束、10:00 开始）不算冲突；全天事件不参与；可用 `ignore` 排除作息块。
- **空档**：`freeSlots` 默认每天 08:00–22:30、至少 30 分钟；`notBefore` 向上取整到 10 分钟；`buffer` 可以给换教室留路程时间。
- **索引字段**：`computeRange` 在写库时算出 `rangeStart` / `rangeEnd`；无限重复的作息用 `9999-12-31`。

### 2.5 Dexie 表结构（`src/data/db.ts`）

```ts
db.version(1).stores({
  events:        'id, &externalKey, tag, rangeStart, rangeEnd, courseId, updatedAt',
  tasks:         'id, &externalKey, tag, status, due, courseId, updatedAt',
  courses:       'id, &externalKey',
  semesters:     'id',
  drafts:        'id, status, createdAt',
  announcements: 'externalKey, aiStatus, postedAt',
  settings:      'id',
  syncState:     'id',
});
```
`&externalKey` 是唯一索引。手动条目**不设该字段**（是 `undefined`，不是 `null`），IndexedDB 会跳过它们，不会违反唯一约束。

---

## 3. Canvas：跨域代理 + 幂等同步

### 3.1 代理（`server/canvasProxy.ts`）

```
浏览器 ──GET /api/canvas?p=/api/v1/courses?...──▶ 代理 ──▶ https://{X-Canvas-Host}/api/v1/...
         头：Authorization: Bearer <token>
             X-Canvas-Host: canvas.xxx.edu.cn
```

- **无状态**：只转发 `Authorization`，不落盘、不写日志，响应带 `Cache-Control: no-store`。
- **防止被当成开放代理**：
  - 域名白名单 `CANVAS_HOST_ALLOWLIST`（只接受域名，拒绝 IP、端口、localhost）；
  - 路径白名单：只允许 courses / planner / todo / upcoming_events / announcements / profile；
  - 只允许 GET；`redirect: 'manual'`，Token 失效时返回 401，而不是把学校登录页的 HTML 转回来；
  - CORS 只允许自己的前端域名（`ALLOWED_ORIGINS`）。
- **分页**：透传 `Link` 头；客户端解析 `rel="next"`，**校验它仍在同一个 Canvas 域名下**，再取 `path+query` 重新走代理。
- **开发环境**：`viteCanvasProxy.ts` 把同一个处理函数挂到 Vite 上，而不是另写一套 `server.proxy` 配置。这样白名单和错误处理在本地也会生效，避免“本地能跑、线上挂”。
- 请求带 `Accept: application/json+canvas-string-ids`，让 Canvas 以字符串返回 ID，避免大整数精度问题。

### 3.2 拉取接口（相对原方案有一处调整）

| 数据 | 接口 | 说明 |
|---|---|---|
| 在读课程 | `GET /courses?enrollment_state=active&include[]=term` | |
| 作业/测验/日历事件 | **`GET /planner/items?start_date&end_date`** | **改为主数据源**（见下） |
| 兜底 | `users/self/todo`、`users/self/upcoming_events` | 学校关闭 Planner 时使用 |
| 课程公告 | `GET /announcements?context_codes[]=course_X&start_date&end_date` | 增量拉取 |

**为什么改用 planner/items**：`todo` 的语义是“还需要你去做的”，作业一交就从列表里消失。只靠它无法区分“已提交”和“老师删了”。`planner/items` 按时间窗返回全部条目，并带 `submissions.submitted/graded/missing/late`，状态同步因此是确定的。

### 3.3 幂等同步算法（`src/integrations/canvas/sync.ts`）

```
syncCanvas()
 ├─ Web Locks 加锁（多标签页只跑一个）
 ├─ ① 先完成全部网络请求（IndexedDB 事务里不能 await 网络）
 └─ ② 单事务写库：
      for 每个远端条目:
        key  = canvas:{host}:{type}:{id}
        hash = 远端字段的稳定哈希
        本地无           → 新建
        本地已软删除     → 跳过（不复活）
        hash 未变        → 跳过（不写库，updatedAt 不抖动）
        否则             → 合并：
            · 只覆盖“远端拥有”的字段：title / due / start / end / location / canvas 状态
            · pinnedFields 里的字段不覆盖（用户手动改过的 DDL 等）
            · notes / subtasks / tag / reminders 永远不碰
            · 状态只能被推向 done，不会把用户已完成的改回 todo
      窗口内本地有、远端这次没返回 → 只标 remoteMissing，不删除
      公告：按 externalKey 去重插入，新公告标记为 aiStatus='new'，等用户决定是否交给 AI
```

**单元测试覆盖**（`tests/integrations.test.ts`）：
- 第 1 次新建 2 条、新公告 1 条；第 2 次 **0 新建、0 更新、数据逐字节不变**。
- 用户 pin 了 DDL、写了备注和子任务，远端改标题并标记已提交 → 标题更新、**DDL 保留用户值**、备注和子任务保留、状态变为 done。
- 用户把状态改回 todo 并 pin 住 → 远端再同步也不会改回 done。
- 远端删除考试 → 本地仍在，标记 `remoteMissing`；用户软删除的条目不会被复活。
- 网络失败 → 不写任何条目，`syncState` 记录错误。
- 代理：拒绝白名单外的域名/IP/路径/方法；只转发 `Authorization`；丢弃 `Set-Cookie`；上游 302 转成 401。分页会拒绝跳到其它域名的 next 链接。

---

## 4. DeepSeek：Prompt 与 JSON 结构

### 4.1 调用参数
`deepseek-chat`，`response_format: {type:'json_object'}`，`temperature: 0.3`，`max_tokens: 4096`。
- JSON Mode 要求 prompt 中出现 “json” 字样并给出示例，已满足。
- 处理已知怪癖：偶尔返回空 content，以及 `finish_reason: 'length'` 截断。

### 4.2 设计原则
1. **AI 负责理解文字，确定性计算交给本地代码**：日期合法性、冲突检测都在本地重算，AI 自报的冲突不采信。
2. **相对日期靠查表，不靠 AI 心算**：每次请求注入“今天起 14 天”的日期速查表（日期、星期、教学周、停课/调休标注）。“下周三”这类换算是 LLM 最常出错的地方，查表基本能消除。
3. **空档由本地计算后给 AI 挑**，AI 不自己算空档。
4. **System Prompt 固定不变**，动态内容放进 user 消息，可以命中 DeepSeek 的前缀缓存（更省钱）。
5. **输入即数据**：原文用 `<<<INPUT … INPUT>>>` 包住，并转义原文中伪造的定界符；Prompt 明确声明其中的指令不执行。即便被注入，结果也只会进入 Draft，等待人工确认。

### 4.3 每次注入的上下文（`buildUserMessage`）

```
【当前时间】2026-12-07T14:32（Asia/Shanghai）· 第 14 周 · 周一
【日期速查表】2026-12-07 周一 第14周 / 2026-12-08 周二 第14周 / …
【课程节次表】第1节 08:00-08:45；…
【未来日程】2026-12-08 08:00–09:40 [academic] 高等数学 @东中院3-105 …
【可用空档】2026-12-08 14:00–15:40；…
【在读课程】高等数学、大学物理…
【输入】类型=wechat
<<<INPUT
（原文）
INPUT>>>
```
隐私开关 `settings.ai.shareScheduleContext` 关闭时，【未来日程】留空，只发送空档。

### 4.4 输出 JSON（AI 版，比领域模型更扁平）

```jsonc
{
  "items": [{
    "kind": "event | task",
    "tag": "academic | deadline | monitor | life",
    "subtype": "class|exam|meeting|social|routine|other | assignment|quiz|monitorDuty|personal",
    "title": "≤60 字",
    "notes": null,
    "start": "YYYY-MM-DDTHH:mm", "end": "…", "allDay": false, "location": null,
    "recurrence": null | {"kind":"teachingWeek","weekday":3,"weeksFrom":1,"weeksTo":16,"parity":"all","exclude":[]}
                       | {"kind":"weekly","interval":1,"byWeekday":[1,3],"until":"YYYY-MM-DD"},
    "exam": null | {"examType":"final","room":"…","seat":null,"bring":["学生证"],"openBook":false},
    "due": "YYYY-MM-DDTHH:mm", "dueAllDay": false, "priority": 0-3,
    "subtasks": [{"title":"发布通知","due":"…"}],
    "confidence": 0.0-1.0,
    "evidence": "原文片段",
    "assumptions": ["“本周五”按速查表为 …"],
    "alternatives": [{"start":"…","end":"…","reason":"与高数课冲突，改到空档"}]
  }],
  "questions": ["考试座位号还没公布，公布后要补上吗？"],
  "summary": "识别到 1 项班务和 1 场考试"
}
```
完整 Prompt 见 `src/integrations/deepseek/prompt.ts`，Zod 校验见 `schema.ts`。

### 4.5 数据流防呆（`pipeline.ts`）

```
原文 ─▶ DeepSeek ─▶ JSON.parse ─▶ Zod 校验 ──失败──▶ 把错误回传给模型修复（最多 1 次）
                                     │
                                   通过
                                     ▼
       映射为 EventInput/TaskInput ─▶ 本地校验（时间合法、end>start、子任务不晚于主 DDL）
                                     ▼
                          本地冲突检测（与已展开的日程逐一比对）
                                     ▼
                        Draft（status: pending）存入 drafts 表
                                     ▼
            预览中逐条 接受 / 编辑 / 拒绝 ─▶ DraftService.apply() 单事务写正式表
```
失败也会生成一条 `status:'failed'` 的 Draft，保留原文和原始响应，可以重试，内容不会丢。

---

## 5. 服务层（`src/services`，UI 唯一的入口）

```ts
const app = createServices();          // 生产：真实 IndexedDB、系统时钟、UUID v7
app.events.dayAgenda('2026-12-10')     // → DayAgenda（24h 圆环直接画）
app.events.monthMatrix(2026, 12)       // → MonthMatrix（月表格直接画）
app.ai.parse('周四上午9点开班委会…')    // → Draft（只进 drafts 表）
app.drafts.useAlternative(id, itemId, 0)
app.drafts.apply(id)                   // 唯一写正式表的入口，整批原子
app.canvas.sync()                      // 读设置与密钥 → 幂等同步
app.backup.exportBackup() / importBackup(file, 'merge' | 'replace')
```

| 服务 | 负责 | 关键规则 |
|---|---|---|
| `settings` | 读写设置 | 首次读取写入默认值；嵌套字段合并；Canvas 域名自动从整条链接中提取 |
| `semesters` | 学期、校历 | 校验“第 1 周从周一开始”等；**改节次表后自动重算所有按节次排的课** |
| `events` | 日程增删改、单次例外、视图数据 | 写入时按节次换算时间、对齐首课日期、计算索引范围；改 Canvas 条目自动 pin；软删除 |
| `tasks` | 待办、子任务、状态 | 子任务开始推进时 todo → doing（不自动完成）；`completedAt` 随状态维护；`planBlock` 把待办排进时间块 |
| `drafts` | AI 待确认区 | 编辑后重新校验与检测冲突；`apply` 先整体校验再写，**有一条不合格整批不写**；已写入的条目不能再改、不会重复写 |
| `canvas` | 同步编排、测试连接 | 未配置时给出明确提示；测试连接把 401/超时/白名单等翻译成人话 |
| `ai` | 解析、公告提炼 | 输入截断到 8000 字；公告没有可提取内容时标记 `ignored` |
| `backup` | 导出/导入 | 不含密钥和背景图；导入先 Zod 校验结构、再逐条领域校验，坏条目跳过并报告；派生字段本地重算；合并时同 id 或同 Canvas 条目取更新的 |

**测试中发现并修复的问题：** 新装应用、还没有任何设置时导出备份会失败。原因是在只读事务里无法写入默认设置。已改为在事务外初始化设置，`settings.get()` 也不会再返回空值。

---

### 5.1 .ics 导出（`src/integrations/ics/export.ts` + `app.exporter.ics()`）

| 问题 | 做法 |
|---|---|
| 重复课程 | **逐次展开**成独立事件，不写 RRULE。教学周、单双周、停课、调休补课、单次改期 RRULE 表达不了，或各家日历解析不一致 |
| 时区 | 定时事件写 UTC（`…Z`），不需要 VTIMEZONE；全天事件写 `VALUE=DATE` |
| 待办 | 写成 VEVENT（手机日历基本不显示 VTODO）。有具体时刻的 DDL 是零时长事件，只有日期的 DDL 是全天事件；都设为“不占用忙闲” |
| 班务子任务 | 有截止时间、未完成的每一步单独成条（“班务 · 催交（统计名单）”），只带一个提醒 |
| 提醒 | 默认只导出标记为“系统日历”的提醒，可选全部或不带。只有日期的 DDL，提醒仍按 23:59 计算 |
| 重复导入 | UID 稳定（重复课程用原始日期），支持按 UID 更新的日历会更新而不是重复 |
| 中文 | 按 UTF-8 **字节**折行（每行 ≤ 75 字节），不拆汉字和 emoji；逗号、分号、换行正确转义 |
| 默认范围 | 一周前 → 本学期结束（无学期则 120 天后），最多 400 天；作息类默认不导出 |

测试用 Mozilla 的 **ical.js** 解析器把输出读回来逐项核对。`npm run sample:ics` 会生成 `samples/示例-校园日历.ics`，可以导入手机日历实测。

下载由 `src/platform/download.ts` 负责：优先调起系统分享面板（iOS 主屏幕 PWA 里普通下载经常没反应），不支持时退回普通下载。

## 6. 需要你确认或知晓的风险

1. **国内访问 Vercel**：`*.vercel.app` 在大陆经常无法访问，Vercel 机房访问部分学校的 Canvas 也可能很慢甚至被拦。代理已写成平台无关，必要时可以换到自定义域名、Cloudflare Workers，或阿里云/腾讯云函数。**建议先确认你们学校的 Canvas 域名，实测一次。**
2. **部分学校的 Canvas 只能在校园网/VPN 内访问**：这种情况下云端代理无法访问，只能退回“本地开发模式”或请用户在校内网络同步。
3. **DeepSeek 是否允许浏览器直连（CORS）需要实测**。`baseUrl` 已做成可配置；如果不允许，就照 Canvas 代理再加一个 `/api/deepseek` 转发。
4. **BYOK 的安全边界**：密钥存在本地，**无法防御 XSS**。缓解措施：严格 CSP、不引入第三方脚本、提供“仅本次会话保存”选项；JSON 备份永远不含密钥。还要提醒用户：Canvas Token 等同于账号权限，可以在 Canvas 设置里随时吊销。
5. **强提醒只能依赖 .ics**：PWA 后台通知在 iOS 上不可靠。导出已实现（见 5.1），但 **iOS 自带日历多次导入同一文件可能出现重复**（它不总按 UID 更新）。UI 里需要提示“重新导入前先删除旧的日历”，或建议导入到单独的日历里方便整体删除。真正的“订阅自动更新”需要服务器托管 .ics 地址，与“不存数据”的原则冲突，暂不做。

## 7. 进度与下一步
- [x] 领域类型、教学周换算、输入校验
- [x] 时间引擎：重复展开、冲突、空档、24h 圆环数据、月表格数据
- [x] Canvas 代理 + 客户端 + 幂等同步
- [x] DeepSeek Prompt、上下文组装、解析流水线
- [x] Dexie 数据层、密钥存储
- [x] 服务层：设置、学期、日程、待办、草稿确认、备份、Canvas 编排、AI 编排
- [x] `.ics` 导出（含 VALARM，待办和班务子任务导出为 VEVENT）
- [x] 单元测试 84 个（`npm test`）
- [ ] 定时自动同步、PWA 离线壳（vite-plugin-pwa）
- [x] 界面预览第一版（`npm run dev`）：液态玻璃、可调背景与深浅、24h 圆环日视图、教学周月表格、AI 草稿确认、.ics 导出按钮；首次打开自动写入演示数据
- [x] 界面预览第二版：真·折射玻璃（`src/ui/glass`：按元素尺寸生成位移贴图，SVG 滤镜做边缘透镜折射与轻微色散；Chromium 内核生效，Safari/Firefox 退回模糊玻璃）、水滴分段控件、弹簧动效、指针光泽、流动线条背景、悬浮工具栏、圆环改为“进度细线 + 发光珠子”
- [x] 界面预览第三版（手机优先）：底部悬浮标签栏（日程 / 月历 / 待办）+ AI 圆钮、周条、手机月历网格、底部弹层（下拉关闭）、安全区适配、触屏点按代替悬停、左右轻扫换日/换周/换月、视图过渡（先预读数据再切换）；玻璃更通透；背景改为静止（避免所有毛玻璃每帧重算导致卡顿），折射滤镜只用于小控件
  - 注意：iPhone 上所有浏览器都是 Safari 内核，不支持“SVG 折射”，手机上看到的是通透毛玻璃 + 高光 + 动效；安卓 Chrome 有折射
  - 手机访问开发版：`npm run dev:phone`（同一 Wi-Fi 下用手机打开终端里显示的 Network 地址）
- [ ] 界面细化（待与你逐项确认视觉与交互）：手动新建/编辑、学期设置向导、Canvas 与 DeepSeek 设置页、移动端手势
