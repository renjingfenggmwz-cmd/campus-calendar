/**
 * 树维教务（EAMS，如上财 eams.sufe.edu.cn）课表与考试导入面板。
 * 支持直接粘贴网页全选复制的文本，或上传保存的 .html 网页文件；纯本地解析，不经过服务器、不需要密码。
 */
import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import type { Services } from '../../services';
import { WEEKDAY } from '../format';
import { Sheet } from './Sheet';

interface Props {
  app: Services;
  onImported(msg: string): void;
  onClose(): void;
}

type Status = { kind: 'idle' } | { kind: 'busy'; msg: string } | { kind: 'ok'; msg: string } | { kind: 'err'; msg: string };

export function EamsImportSheet({ app, onImported, onClose }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [raw, setRaw] = useState('');
  const [fileName, setFileName] = useState<string>();
  const [updateSemester, setUpdateSemester] = useState(true);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  const parsed = useMemo(() => (raw.trim() ? app.eams.preview(raw) : undefined), [app, raw]);
  const hasItems = !!parsed && (parsed.activities.length > 0 || parsed.exams.length > 0);
  const busy = status.kind === 'busy';

  const onPickHtml = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      let text = new TextDecoder('utf-8').decode(buf);
      // 兼容少数以 GBK/GB18030 保存的教务网页
      if (text.includes('\uFFFD')) {
        try {
          text = new TextDecoder('gb18030').decode(buf);
        } catch {
          /* 环境不支持 gb18030 时保留 UTF-8 结果 */
        }
      }
      setRaw(text);
      setFileName(file.name);
      setStatus({ kind: 'idle' });
    } catch (err) {
      setStatus({ kind: 'err', msg: err instanceof Error ? err.message : '读取网页文件失败' });
    }
  };

  const doImport = async () => {
    if (!parsed || !hasItems) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    setStatus({ kind: 'busy', msg: '正在导入课表与考试…' });
    try {
      const r = await app.eams.importParsed(parsed, {
        updatePeriods: updateSemester,
        updateWeek1Monday: updateSemester,
      });
      const parts = [
        r.coursesCreated ? `${r.coursesCreated} 个课程时段` : '',
        r.examsCreated ? `${r.examsCreated} 场考试` : '',
        r.semesterUpdated ? '已同步学期作息' : '',
        r.skippedDuplicate ? `跳过 ${r.skippedDuplicate} 条重复` : '',
      ].filter(Boolean);
      const msg = parts.length ? `教务导入完成：${parts.join('，')}` : '这些课程和考试已经在日历里了';
      setStatus({ kind: 'ok', msg });
      onImported(msg);
    } catch (e) {
      setStatus({ kind: 'err', msg: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <Sheet label="导入教务课表与考试" onClose={onClose}>
      <h3>教务课表与考试</h3>
      <div className="sheet-sub">支持树维教务（如上财 eams.sufe.edu.cn），纯本地解析，不需要密码</div>

      <section>
        <div className="section-title">粘贴内容或上传网页文件</div>
        <textarea
          className="input"
          rows={4}
          placeholder="在教务「个人课表」或「考试安排」页全选复制后粘贴到这里（也可以两页一起贴）"
          value={fileName ? '' : raw}
          onChange={(e) => {
            setFileName(undefined);
            setRaw(e.target.value);
            setStatus({ kind: 'idle' });
          }}
        />
        <input ref={fileRef} type="file" accept=".html,.htm,.txt,text/html,text/plain" style={{ display: 'none' }} onChange={onPickHtml} />
        <div className="actions">
          <button className="btn" disabled={busy} onClick={() => fileRef.current?.click()}>
            {fileName ? `已选：${fileName}` : '上传保存的网页 (.html)'}
          </button>
          {raw && (
            <button className="btn ghost" disabled={busy} onClick={() => { setRaw(''); setFileName(undefined); setStatus({ kind: 'idle' }); }}>
              清空
            </button>
          )}
        </div>
        <details className="hint">
          <summary>怎么从教务系统导出？</summary>
          <ol>
            <li>在上财门户分别打开「个人课表」或「考试安排」。</li>
            <li>电脑端按 <code>Cmd/Ctrl + A</code> 全选、<code>Cmd/Ctrl + C</code> 复制（或 <code>Cmd/Ctrl + S</code> 保存网页为 <code>.html</code>）。</li>
            <li>粘贴到上方输入框，或上传保存的 <code>.html</code> 文件，确认预览后点击导入。重复导入会自动去重。</li>
          </ol>
        </details>
      </section>

      {parsed && (
        <section>
          <div className="backup-preview">
            {hasItems ? (
              <>
                <div className="backup-name">
                  识别结果：
                  {parsed.courseCount > 0 && ` ${parsed.courseCount} 门课（${parsed.activities.length} 个时段）`}
                  {parsed.courseCount > 0 && parsed.exams.length > 0 && ' · '}
                  {parsed.exams.length > 0 && `${parsed.exams.length} 场考试`}
                </div>
                {parsed.inferredWeek1Monday && (
                  <div className="hint" style={{ marginTop: 4 }}>
                    已根据考试周次自动推算第 1 周周一：<b>{parsed.inferredWeek1Monday}</b>
                  </div>
                )}
                {parsed.periods && (
                  <div className="hint" style={{ marginTop: 2 }}>
                    已识别作息节次表（共 {parsed.periods.length} 节）
                  </div>
                )}
                {parsed.skippedExams.length > 0 && (
                  <div className="hint" style={{ marginTop: 2 }}>
                    跳过 {parsed.skippedExams.length} 门未发布/随堂考：{parsed.skippedExams.map((x) => x.courseName).join('、')}
                  </div>
                )}

                <div className="eams-preview-list">
                  {parsed.activities.slice(0, 6).map((a, i) => (
                    <div key={`a-${i}`} className="hint">
                      · {a.courseName}（{WEEKDAY[a.weekday]} {a.startTime}–{a.endTime}{a.room ? ` · ${a.room}` : ''}）
                    </div>
                  ))}
                  {parsed.activities.length > 6 && (
                    <details className="hint">
                      <summary>展开其余 {parsed.activities.length - 6} 个课程时段</summary>
                      {parsed.activities.slice(6).map((a, i) => (
                        <div key={`am-${i}`} style={{ marginTop: 2 }}>
                          · {a.courseName}（{WEEKDAY[a.weekday]} {a.startTime}–{a.endTime}{a.room ? ` · ${a.room}` : ''}）
                        </div>
                      ))}
                    </details>
                  )}
                  {parsed.exams.slice(0, 6).map((ex, i) => (
                    <div key={`e-${i}`} className="hint">
                      · [考试] {ex.courseName}（{ex.date} {ex.startTime}–{ex.endTime}{ex.room ? ` · ${ex.room}` : ''}）
                    </div>
                  ))}
                  {parsed.exams.length > 6 && (
                    <details className="hint">
                      <summary>展开其余 {parsed.exams.length - 6} 场考试</summary>
                      {parsed.exams.slice(6).map((ex, i) => (
                        <div key={`em-${i}`} style={{ marginTop: 2 }}>
                          · [考试] {ex.courseName}（{ex.date} {ex.startTime}–{ex.endTime}{ex.room ? ` · ${ex.room}` : ''}）
                        </div>
                      ))}
                    </details>
                  )}
                </div>

                {(parsed.inferredWeek1Monday || parsed.periods || parsed.activities.length > 0) && (
                  <label className="row" style={{ marginBottom: 4 }}>
                    同步更新当前学期的开学周一与作息表
                    <input type="checkbox" className="switch" checked={updateSemester} onChange={(e) => setUpdateSemester(e.target.checked)} />
                  </label>
                )}

                <div className="actions">
                  <button className="btn primary" disabled={busy} onClick={doImport}>
                    {busy ? '正在导入…' : '确认导入到日历'}
                  </button>
                </div>
              </>
            ) : (
              <div className="hint err" style={{ marginTop: 0 }}>
                {parsed.hint ?? '未识别到树维教务课表或考试表格。请确认复制了「个人课表」下方的课程列表，或「考试安排」表格内容。'}
              </div>
            )}
          </div>
        </section>
      )}

      {status.kind !== 'idle' && <div className={`status ${status.kind}`}>{status.msg}</div>}
    </Sheet>
  );
}
