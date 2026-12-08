/**
 * JSON 备份导出与恢复面板。
 * - 导出文件不含 Canvas 令牌、DeepSeek Key 和背景图片。
 * - 导入支持“合并（保留较新条目）”和“覆盖恢复（二次确认）”，并逐条报告结果。
 */
import { useRef, useState, type ChangeEvent } from 'react';
import type { LocalDate } from '../../core/model/types';
import { deliverFile } from '../../platform/download';
import type { Services } from '../../services';
import type { ImportReport } from '../../services/backup';
import { Segmented } from '../glass/Segmented';
import { Sheet } from './Sheet';

interface Props {
  app: Services;
  today: LocalDate;
  onImported(msg: string): void;
  onClose(): void;
}

interface Preview {
  name: string;
  raw: string;
  exportedAt?: string;
  counts?: { semesters: number; courses: number; events: number; tasks: number };
}

type Status = { kind: 'idle' } | { kind: 'busy'; msg: string } | { kind: 'ok'; msg: string } | { kind: 'err'; msg: string };

export function BackupSheet({ app, today, onImported, onClose }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [includeDrafts, setIncludeDrafts] = useState(false);
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [preview, setPreview] = useState<Preview>();
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [report, setReport] = useState<ImportReport>();

  const busy = status.kind === 'busy';

  const exportJson = async () => {
    setStatus({ kind: 'busy', msg: '正在生成备份文件…' });
    setReport(undefined);
    try {
      const file = await app.backup.exportBackup({ includeDrafts });
      const filename = `你财课程表_备份_${today.replaceAll('-', '')}.json`;
      const content = JSON.stringify(file, null, 2);
      const how = await deliverFile(filename, content, 'application/json;charset=utf-8');
      if (how === 'cancelled') {
        setStatus({ kind: 'idle' });
        return;
      }
      const { events, tasks, semesters } = file.data;
      setStatus({
        kind: 'ok',
        msg: `已导出备份（${semesters.length} 个学期、${events.length} 个日程、${tasks.length} 个待办）。不含任何密钥。`,
      });
    } catch (e) {
      setStatus({ kind: 'err', msg: e instanceof Error ? e.message : String(e) });
    }
  };

  const onPickFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setConfirmReplace(false);
    setReport(undefined);
    try {
      const raw = await file.text();
      let exportedAt: string | undefined;
      let counts: Preview['counts'];
      try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (parsed && parsed.format === 'campus-planner-backup' && typeof parsed.data === 'object' && parsed.data) {
          const d = parsed.data as Record<string, unknown>;
          exportedAt = typeof parsed.exportedAt === 'string' ? parsed.exportedAt : undefined;
          counts = {
            semesters: Array.isArray(d.semesters) ? d.semesters.length : 0,
            courses: Array.isArray(d.courses) ? d.courses.length : 0,
            events: Array.isArray(d.events) ? d.events.length : 0,
            tasks: Array.isArray(d.tasks) ? d.tasks.length : 0,
          };
        }
      } catch {
        /* 格式错误交由 importBackup 统一给出中文说明 */
      }
      setPreview({ name: file.name, raw, exportedAt, counts });
      setStatus({ kind: 'idle' });
    } catch (err) {
      setStatus({ kind: 'err', msg: err instanceof Error ? err.message : '读取文件失败' });
    }
  };

  const runImport = async () => {
    if (!preview) return;
    if (mode === 'replace' && !confirmReplace) {
      setConfirmReplace(true);
      return;
    }
    setConfirmReplace(false);
    setStatus({ kind: 'busy', msg: mode === 'replace' ? '正在覆盖恢复…' : '正在合并导入…' });
    try {
      const r = await app.backup.importBackup(preview.raw, mode);
      setReport(r);
      const summary = formatReport(r);
      setStatus({ kind: 'ok', msg: summary });
      setPreview(undefined);
      onImported(summary);
    } catch (e) {
      setStatus({ kind: 'err', msg: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <Sheet label="JSON 备份与恢复" onClose={onClose}>
      <h3>备份与恢复</h3>
      <div className="sheet-sub">换手机或清理 Safari 数据前，建议先导出一份 JSON 备份</div>

      <section>
        <div className="section-title">导出备份</div>
        <label className="row">
          包含 AI 待确认草稿
          <input type="checkbox" className="switch" checked={includeDrafts} onChange={(e) => setIncludeDrafts(e.target.checked)} />
        </label>
        <div className="actions">
          <button className="btn primary" disabled={busy} onClick={exportJson}>导出 JSON 备份</button>
        </div>
        <div className="hint">
          包含学期与校历、课程、日程、待办和外观设置；<b>不包含</b> Canvas 访问令牌、DeepSeek API Key 和自定义背景图。
        </div>
      </section>

      <section>
        <div className="section-title">从备份恢复</div>
        <input ref={fileRef} type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={onPickFile} />
        <div className="actions" style={{ marginTop: 0 }}>
          <button className="btn" disabled={busy} onClick={() => fileRef.current?.click()}>
            {preview ? '重新选择文件' : '选择备份文件 (.json)'}
          </button>
        </div>

        {preview && (
          <div className="backup-preview">
            <div className="backup-name">{preview.name}</div>
            {preview.counts ? (
              <div className="hint" style={{ marginTop: 4 }}>
                内含 {preview.counts.semesters} 个学期、{preview.counts.events} 个日程、{preview.counts.tasks} 个待办
                {preview.counts.courses > 0 ? `、${preview.counts.courses} 门课程` : ''}
                {preview.exportedAt ? ` · 导出于 ${formatTime(preview.exportedAt)}` : ''}
              </div>
            ) : (
              <div className="hint err" style={{ marginTop: 4 }}>
                未能识别为标准备份结构；点击导入后会显示详细校验原因。
              </div>
            )}

            <div style={{ marginTop: 12 }}>
              <Segmented<'merge' | 'replace'>
                ariaLabel="导入方式"
                value={mode}
                onChange={(v) => { setMode(v); setConfirmReplace(false); }}
                options={[
                  { value: 'merge', label: '合并导入' },
                  { value: 'replace', label: '覆盖恢复' },
                ]}
              />
            </div>
            <div className="hint">
              {mode === 'merge'
                ? '推荐：与本机现有内容合并，同一条目保留较新的一份，不会丢掉本机新建的日程。'
                : '将清空本机现有日程、待办与学期，完全按备份文件还原（本机密钥和背景图会保留）。'}
            </div>

            <div className="actions">
              <button
                className={mode === 'replace' ? `btn danger${confirmReplace ? ' confirm' : ''}` : 'btn primary'}
                disabled={busy}
                onClick={runImport}
                onBlur={() => setConfirmReplace(false)}
              >
                {mode === 'replace' ? (confirmReplace ? '再点一次确认覆盖恢复' : '覆盖恢复') : '开始合并导入'}
              </button>
              <button className="btn ghost" disabled={busy} onClick={() => { setPreview(undefined); setConfirmReplace(false); }}>
                取消
              </button>
            </div>
          </div>
        )}
      </section>

      {status.kind !== 'idle' && <div className={`status ${status.kind}`}>{status.msg}</div>}

      {report && report.skippedInvalid.length > 0 && (
        <details className="hint" style={{ marginTop: 10 }}>
          <summary>已跳过 {report.skippedInvalid.length} 条格式异常的条目（点击查看）</summary>
          <ol>
            {report.skippedInvalid.slice(0, 10).map((item, idx) => (
              <li key={`${item.id}-${idx}`}>{item.reason}</li>
            ))}
          </ol>
        </details>
      )}
    </Sheet>
  );
}

function formatReport(r: ImportReport): string {
  const verb = r.mode === 'replace' ? '已覆盖恢复' : '已合并导入';
  const parts = [
    r.imported.events ? `${r.imported.events} 个日程` : '',
    r.imported.tasks ? `${r.imported.tasks} 个待办` : '',
    r.imported.semesters ? `${r.imported.semesters} 个学期` : '',
    r.imported.courses ? `${r.imported.courses} 门课程` : '',
  ].filter(Boolean);
  const head = parts.length ? `${verb}：${parts.join('、')}` : `${verb}（没有需要更新的新条目）`;
  const extra = [
    r.skippedOlder > 0 ? `跳过 ${r.skippedOlder} 条较旧记录` : '',
    r.skippedInvalid.length > 0 ? `跳过 ${r.skippedInvalid.length} 条异常记录` : '',
  ].filter(Boolean);
  return extra.length ? `${head}（${extra.join('，')}）` : head;
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}
