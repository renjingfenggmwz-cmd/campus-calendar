import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import type { Id, Instant, LocalDate } from '../src/core/model/types';
import { weekMatches } from '../src/core/time/teachingWeek';
import { AppDB } from '../src/data/db';
import { createSecretStore } from '../src/data/secrets';
import { parseEamsInput, parseWeekExpression, SUFE_PERIODS, weeksToWeekSpec } from '../src/integrations/eams/parse';
import { createServices } from '../src/services';

const D = (s: string) => s as LocalDate;

function setup() {
  const tag = Math.random().toString(36).slice(2);
  let n = 0;
  return createServices({
    db: new AppDB(`eams-${tag}`),
    secrets: createSecretStore(`eams-sec-${tag}`),
    clock: { now: () => '2026-12-07T06:00:00.000Z' as Instant },
    newId: () => `id-${String(++n).padStart(4, '0')}` as Id,
  });
}

describe('树维教务周次解析', () => {
  it('解析复杂混合单双周表达式并无损转成 WeekSpec', () => {
    const a = parseWeekExpression('[4] 单[7-11] [18]');
    expect(a).toEqual([4, 7, 9, 11, 18]);
    const specA = weeksToWeekSpec(a);
    for (let w = 1; w <= 20; w++) expect(weekMatches(w, specA)).toBe(a.includes(w));

    const b = parseWeekExpression('[3] [5-6] 双[8-10] [12-17]');
    expect(b).toEqual([3, 5, 6, 8, 10, 12, 13, 14, 15, 16, 17]);
    const specB = weeksToWeekSpec(b);
    for (let w = 1; w <= 20; w++) expect(weekMatches(w, specB)).toBe(b.includes(w));

    expect(weeksToWeekSpec(parseWeekExpression('单[1-9]'))).toEqual({ from: 1, to: 9, parity: 'odd' });
    expect(weeksToWeekSpec(parseWeekExpression('双[2-10]'))).toEqual({ from: 2, to: 10, parity: 'even' });
  });
});

describe('树维教务 HTML 与复制文本解析', () => {
  it('解析 HTML 课表与考试表，自动跳过未发布行与重要通知并反推第 1 周周一', () => {
    const html = `
      <table class="gridtable">
        <tr><th>序号</th><th>课程代码</th><th>课程名称</th><th>学分</th><th>课程序号</th><th>教师</th><th>上课安排</th><th>校区</th></tr>
        <tr>
          <td>1</td><td>200001</td><td>示例微积分</td><td>4</td><td>0101</td><td>张老师</td>
          <td>张老师 星期二 10:05-12:40 [3-18] 教学楼101<br/>张老师 星期五 10:05-12:40 [3-18] 教学楼101</td>
          <td>国定路校区</td>
        </tr>
        <tr>
          <td>2</td><td>200002</td><td>示例通识课</td><td>2</td><td>0102</td><td>李老师</td>
          <td>李老师 星期二 18:00-19:40 [4] 单[7-11] [18] 阶梯教室<br/>李老师 星期二 18:00-19:40 [3] [5-6] 双[8-10] [12-17] 在线教学</td>
          <td>其他校区</td>
        </tr>
      </table>
      <table class="formTable">
        <tr><td></td><td>课程序号</td><td>课程名称</td><td>排考组</td><td>考试日期</td><td>考试安排</td><td>考试地点</td><td>考试情况</td><td>其它说明</td></tr>
        <tr><td></td><td>0101</td><td>示例微积分</td><td>期末考</td><td>2026-12-15</td><td>2026-12-15 15:30-17:30 第16周 星期二</td><td>二教405</td><td>正常</td><td>无</td></tr>
        <tr><td>0102</td><td>示例体育课</td><td>随堂考</td><td colspan="4">[考试情况尚未发布]</td><td>无</td></tr>
        <tr><td colspan="9">重要通知：请携带学生证参加考试</td></tr>
      </table>
    `;

    const res = parseEamsInput(html);
    expect(res.courseCount).toBe(2);
    expect(res.activities).toHaveLength(4);
    expect(res.exams).toHaveLength(1);
    expect(res.exams[0]).toMatchObject({
      courseName: '示例微积分',
      date: '2026-12-15',
      startTime: '15:30',
      endTime: '17:30',
      room: '二教405',
      week: 16,
    });
    expect(res.skippedExams).toHaveLength(1);
    expect(res.inferredWeek1Monday).toBe('2026-08-31');
  });

  it('兼容浏览器全选复制的纯文本格式', () => {
    const pasted = [
      '序号',
      '课程代码',
      '课程名称',
      '\t\t1',
      '200101\t示例线性代数\t学科共同课\t3\t\t\t\t0201',
      '王老师',
      '\t\t中文',
      '\t\t\t王老师 星期一 15:25-17:05 [3-14] 一教201',
      '王老师 星期三 13:20-15:00 [3-14] 一教201',
      '国定路校区',
      '',
      '0201\t示例线性代数\t提前考\t2026-12-15\t2026-12-15 15:30-17:30 第16周 星期二\t二教301\t正常\t无',
      '0202\t示例实验课\t大作业\t[考试情况尚未发布]\t无',
    ].join('\n');

    const res = parseEamsInput(pasted);
    expect(res.courseCount).toBe(1);
    expect(res.activities).toHaveLength(2);
    expect(res.activities[0]).toMatchObject({ weekday: 1, startTime: '15:25', endTime: '17:05', room: '一教201' });
    expect(res.exams).toHaveLength(1);
    expect(res.skippedExams).toHaveLength(1);
    expect(res.inferredWeek1Monday).toBe('2026-08-31');
  });

  it('精准解析真实树维教务多层嵌套 <table>（外层 indexpanel 包裹两行节次网格 + 无 <br> 课程摘要表 + 嵌套考试表）', () => {
    const nestedHtml = `
      <table class="indexpanel">
        <tr><td>
          <table class="gridtable">
            <tr><th rowspan="2">星期节次</th><th>第一节</th><th>第二节</th><th>第三节</th><th>第四节</th><th>第五节</th><th>第六节</th></tr>
            <tr><th>8:00-8:45</th><th>8:55-9:40</th><th>10:05-10:50</th><th>11:00-11:45</th><th>11:55-12:40</th><th>13:20-14:05</th></tr>
            <tr><th>星期一</th><td id="TD0_0"></td></tr>
          </table>
          说明：课表中显示本学期全部课程
          <table id="grid12042826911" class="gridtable">
            <tr><th>序号</th><th>课程代码</th><th>课程名称</th><th>课程类别</th><th>学分</th><th>课程序号</th><th>教师</th><th>授课语言</th><th>修读类别</th><th>是否挂牌</th><th>起始周</th><th>开课日期</th><th>上课安排</th><th>校区</th><th>备注</th></tr>
            <tr class="griddata-even">
              <td>1</td><td>100693</td><td><a href="#">示例数分</a></td><td>学科共同课</td><td>6</td><td><a href="#">0412</a></td><td>教师甲</td><td>中文</td><td></td><td></td><td>3</td><td></td>
              <td>\t\t教师甲 星期二 10:05-12:40 [3-18] 国定路梯四 教师甲 星期五 10:05-12:40 [3-18] 国定路梯四 \n</td>
              <td>国定路校区</td><td></td>
            </tr>
            <tr class="griddata-odd">
              <td>2</td><td>103486</td><td><a href="#">示例军事</a></td><td>通识课</td><td>2</td><td><a href="#">0381</a></td><td>教师乙</td><td>中文</td><td></td><td></td><td>3</td><td></td>
              <td>\t\t教师乙 星期二 18:00-19:40 [4] 单[7-11] [18] 国定路梯三 教师乙 星期二 18:00-19:40 [3] [5-6] 双[8-10] [12-17] 在线教学（直播/慕课） \n</td>
              <td>其他校区</td><td></td>
            </tr>
          </table>
        </td></tr>
      </table>
      <table>
        <tr><td>
          <div id="examTableFrame" class="ajax_container">
            <table class="formTable">
              <tr><td></td><td>课程序号</td><td>课程名称</td><td>排考组</td><td>考试日期</td><td>考试安排</td><td>考试地点</td><td>考试情况</td><td>其它说明</td></tr>
              <tr class="brightStyle"><td><input type="radio"></td><td>0412</td><td>示例数分</td><td>期末考</td><td>2027-01-04</td><td>2027-01-04 14:00-16:00 第19周 星期一</td><td>三教404</td><td>正常</td><td>无</td></tr>
              <tr class="grayStyle"><td><input type="radio"></td><td>0381</td><td>示例军事</td><td>期末考</td><td>2027-01-04</td><td>2027-01-04 18:30-20:00 第19周 星期一</td><td></td><td>正常</td><td>无</td></tr>
              <tr class="grayStyle"><td></td><td>1006</td><td>示例网球</td><td>随堂考</td><td colspan="3">[考试情况尚未发布]</td><td></td><td>无</td></tr>
              <tr><td colspan="9">重要通知：请提前入场</td></tr>
            </table>
          </div>
        </td></tr>
      </table>
    `;

    const res = parseEamsInput(nestedHtml);
    expect(res.periods).toHaveLength(6);
    expect(res.periods?.[2]).toEqual({ period: 3, start: '10:05', end: '10:50' });
    expect(res.courseCount).toBe(2);
    expect(res.activities).toHaveLength(4);
    expect(res.activities.map((a) => [a.courseName, a.weekday, a.room])).toEqual([
      ['示例数分', 2, '国定路梯四'],
      ['示例数分', 5, '国定路梯四'],
      ['示例军事', 2, '国定路梯三'],
      ['示例军事', 2, '在线教学（直播/慕课）'],
    ]);
    expect(res.exams).toHaveLength(2);
    expect(res.exams[0]).toMatchObject({ courseName: '示例数分', date: '2027-01-04', room: '三教404' });
    expect(res.exams[1]).toMatchObject({ courseName: '示例军事', date: '2027-01-04', room: undefined });
    expect(res.skippedExams).toHaveLength(1);
    expect(res.inferredWeek1Monday).toBe('2026-08-31');
  });

  it('仅有网格单元格 TD*_0 时兜底解析，且识别空白 AJAX 壳页给出清晰提示', () => {
    const gridOnly = `
      <table class="gridtable">
        <tr><td id="TD24_0" colspan="2" title="教师乙 示例军事(0381);(3 5-6 双8-10 12-17,在线教学);(4 单7-11 18,梯三)"></td></tr>
      </table>
    `;
    const r1 = parseEamsInput(gridOnly);
    expect(r1.activities).toHaveLength(2);
    expect(r1.activities[0]).toMatchObject({ courseName: '示例军事', weekday: 2, startTime: '18:00', endTime: '19:40', room: '在线教学' });
    expect(r1.activities[1]).toMatchObject({ courseName: '示例军事', weekday: 2, weeks: [4, 7, 9, 11, 18], room: '梯三' });

    const emptyShell = `<table class="indexpanel"><tr><td><div id="contentDiv" class="ajax_container"></div></td></tr></table>`;
    const r2 = parseEamsInput(emptyShell);
    expect(r2.activities).toHaveLength(0);
    expect(r2.hint).toContain('网页，全部');
  });
});

describe('树维教务服务层幂等导入', () => {
  it('写入课程与考试、同步学期作息与开学周一，重复导入自动去重', async () => {
    const app = setup();
    const parsed = parseEamsInput(`
      <table>
        <tr><th>课程代码</th><th>课程名称</th><th>教师</th><th>上课安排</th><th>校区</th></tr>
        <tr><td>200001</td><td>示例微积分</td><td>张老师</td><td>张老师 星期二 10:05-12:40 [3-18] 教学楼101</td><td>国定路校区</td></tr>
      </table>
      <table>
        <tr><td></td><td>课程序号</td><td>课程名称</td><td>排考组</td><td>考试日期</td><td>考试安排</td><td>考试地点</td><td>考试情况</td></tr>
        <tr><td></td><td>0101</td><td>示例微积分</td><td>期末考</td><td>2026-12-15</td><td>2026-12-15 15:30-17:30 第16周 星期二</td><td>二教405</td><td>正常</td></tr>
      </table>
    `);

    const first = await app.eams.importParsed(parsed);
    expect(first).toMatchObject({ coursesCreated: 1, examsCreated: 1, skippedDuplicate: 0, semesterUpdated: true });

    const s = await app.settings.get();
    const sem = await app.semesters.get(s.activeSemesterId!);
    expect(sem?.week1Monday).toBe('2026-08-31');
    expect(sem?.periods).toEqual(SUFE_PERIODS);

    const agenda = await app.events.dayAgenda(D('2026-12-15'));
    expect(agenda.position?.label).toBe('第 16 周 · 周二');
    expect(agenda.segments.map((x) => x.occurrence.title)).toEqual(['示例微积分', '示例微积分 考试']);

    // 第二次重复导入：全部去重跳过
    const second = await app.eams.importParsed(parsed);
    expect(second).toMatchObject({ coursesCreated: 0, examsCreated: 0, skippedDuplicate: 2 });
  });
});
