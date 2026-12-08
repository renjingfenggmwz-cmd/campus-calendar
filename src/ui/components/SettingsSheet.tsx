/**
 * 设置首页：所有设置从这里进（外观、Canvas、AI 秘书、数据）。
 */
import { useEffect, useState, type ReactNode } from 'react';
import type { Settings } from '../../core/model/types';
import type { Services } from '../../services';
import { BackupIcon, ChevronRight, EamsIcon, PaletteIcon, SemesterIcon, ShareIcon, Sparkles, SyncIcon, TrashIcon } from '../icons';
import { Sheet } from './Sheet';

export type SettingsPage = 'appearance' | 'semester' | 'eams' | 'canvas' | 'aiSettings' | 'backup';

interface Props {
  app: Services;
  settings: Settings;
  onOpen(page: SettingsPage): void;
  onCleared(msg: string): void;
  onExport(): void;
  onClose(): void;
}

export function SettingsSheet({ app, settings, onOpen, onCleared, onExport, onClose }: Props) {
  const [hasAiKey, setHasAiKey] = useState(false);
  const [hasCanvas, setHasCanvas] = useState(false);
  const [semesterName, setSemesterName] = useState<string>();
  const [confirm, setConfirm] = useState(false);

  useEffect(() => {
    app.deps.secrets.get('deepseekApiKey').then((k) => setHasAiKey(!!k));
    app.deps.secrets.get('canvasToken').then((k) => setHasCanvas(!!k));
    if (settings.activeSemesterId) {
      app.semesters.get(settings.activeSemesterId).then((sem) => setSemesterName(sem?.name));
    } else {
      setSemesterName(undefined);
    }
  }, [app, settings.activeSemesterId]);

  const canvasOn = settings.canvas.enabled && !!settings.canvas.host && hasCanvas;
  const aiOn = settings.ai.enabled && hasAiKey;

  const clear = async () => {
    if (!confirm) return setConfirm(true);
    const r = await app.backup.clearSchedules();
    setConfirm(false);
    onCleared(`已清空 ${r.events} 个日程、${r.tasks} 个待办，Canvas 同步的内容已保留`);
  };

  return (
    <Sheet label="设置" onClose={onClose}>
      <h3>设置</h3>
      <div className="sheet-sub">所有数据和密钥都只保存在这台设备上</div>

      <div className="set-list">
        <Row icon={<PaletteIcon />} title="外观" detail="背景、深浅、颜色" onClick={() => onOpen('appearance')} />
        <Row icon={<SemesterIcon />} title="学期与校历" detail={semesterName ?? '未设置学期'} on={!!semesterName} onClick={() => onOpen('semester')} />
        <Row icon={<EamsIcon />} title="教务课表与考试" detail="导入树维教务（上财 eams）课表与期末考" onClick={() => onOpen('eams')} />
        <Row icon={<SyncIcon />} title="Canvas 同步" detail={canvasOn ? `已连接 ${settings.canvas.host}` : '未连接'} on={canvasOn} onClick={() => onOpen('canvas')} />
        <Row icon={<Sparkles />} title="AI 秘书" detail={aiOn ? '已设置 DeepSeek Key' : '未设置 Key'} on={aiOn} onClick={() => onOpen('aiSettings')} />
      </div>

      <section style={{ marginTop: 24 }}>
        <div className="section-title">数据</div>
        <div className="set-list">
          <button className="set-row backup" onClick={() => onOpen('backup')}>
            <span className="set-ic"><BackupIcon /></span>
            <span className="set-text">
              <b>JSON 备份与恢复</b>
              <small>导出全部日程、待办和学期设置，或从备份文件合并/恢复（不含密钥）</small>
            </span>
            <span className="set-go"><ChevronRight /></span>
          </button>
          <button className="set-row export" onClick={onExport}>
            <span className="set-ic"><ShareIcon /></span>
            <span className="set-text">
              <b>导出到系统日历</b>
              <small>生成一个 .ics 文件，用 iPhone 自带的「日历」打开并添加后，课程和截止时间会出现在系统日历里，到点由系统提醒（网页本身在后台发不了通知）</small>
            </span>
          </button>
          <button className={`set-row danger${confirm ? ' confirm' : ''}`} onClick={clear} onBlur={() => setConfirm(false)}>
            <span className="set-ic"><TrashIcon /></span>
            <span className="set-text">
              <b>{confirm ? '再点一次确认清空' : '清空日程'}</b>
              <small>删除所有日程和待办，只保留 Canvas 同步的内容。不可撤销</small>
            </span>
          </button>
        </div>
      </section>
    </Sheet>
  );
}

function Row({ icon, title, detail, on, onClick }: { icon: ReactNode; title: string; detail: string; on?: boolean; onClick(): void }) {
  return (
    <button className="set-row" onClick={onClick}>
      <span className="set-ic">{icon}</span>
      <span className="set-text">
        <b>{title}</b>
        <small className={on ? 'on' : ''}>{detail}</small>
      </span>
      <span className="set-go"><ChevronRight /></span>
    </button>
  );
}
