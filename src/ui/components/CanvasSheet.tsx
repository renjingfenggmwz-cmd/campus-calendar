/**
 * Canvas 连接面板：填学校网址和访问令牌 → 测试连接 → 保存并同步。
 * 令牌只存在本机（单独的密钥库），不会进备份文件，也不会出现在界面上。
 */
import { useEffect, useState } from 'react';
import type { Settings, SyncState } from '../../core/model/types';
import type { Services } from '../../services';
import { Sheet } from './Sheet';

interface Props {
  app: Services;
  settings: Settings;
  onSettings(s: Settings): void;
  onSynced(msg: string): void;
  onClose(): void;
}

type Status = { kind: 'idle' } | { kind: 'busy'; what: string } | { kind: 'ok'; msg: string } | { kind: 'err'; msg: string };

export function CanvasSheet({ app, settings, onSettings, onSynced, onClose }: Props) {
  const cfg = settings.canvas;
  const [host, setHost] = useState(cfg.host ?? '');
  const [token, setToken] = useState('');
  const [hasToken, setHasToken] = useState(false);
  const [sync, setSync] = useState<SyncState>();
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  useEffect(() => {
    app.deps.secrets.get('canvasToken').then((t) => setHasToken(!!t));
    app.canvas.status().then(setSync);
  }, [app]);

  const connected = cfg.enabled && !!cfg.host && hasToken;
  const busy = status.kind === 'busy';
  const canSave = host.trim() !== '' && (token.trim() !== '' || hasToken);

  /** 保存并同步：先测试，通过了才保存 */
  const save = async () => {
    const t = token.trim() || (await app.deps.secrets.get('canvasToken')) || '';
    setStatus({ kind: 'busy', what: '正在连接…' });
    const r = await app.canvas.testConnection(host, t);
    if (!r.ok) return setStatus({ kind: 'err', msg: r.reason });
    if (token.trim()) await app.deps.secrets.set('canvasToken', t);
    const next = await app.settings.update({ canvas: { enabled: true, host, autoSyncMinutes: cfg.autoSyncMinutes || 60 } });
    onSettings(next);
    setHost(next.canvas.host ?? host);
    setToken('');
    setHasToken(true);
    await runSync();
  };

  const runSync = async () => {
    setStatus({ kind: 'busy', what: '正在同步…' });
    try {
      const r = await app.canvas.sync();
      const msg = syncSummary(r);
      setStatus({ kind: 'ok', msg });
      onSynced(msg);
    } catch (e) {
      setStatus({ kind: 'err', msg: e instanceof Error ? e.message : String(e) });
    }
    setSync(await app.canvas.status());
  };

  const disconnect = async () => {
    await app.deps.secrets.remove('canvasToken');
    const next = await app.settings.update({ canvas: { enabled: false } });
    onSettings(next);
    setHasToken(false);
    setStatus({ kind: 'ok', msg: '已断开。令牌已从本机删除，已同步的内容会保留。' });
  };

  const toggleAuto = async (on: boolean) => onSettings(await app.settings.update({ canvas: { autoSyncMinutes: on ? 60 : 0 } }));

  return (
    <Sheet label="Canvas" onClose={onClose}>
      <h3>Canvas</h3>
      <div className="sheet-sub">
        {connected ? (
          <>已连接 {cfg.host}{sync?.lastSuccessAt && ` · ${ago(sync.lastSuccessAt)}同步`}</>
        ) : (
          '导入学校 Canvas 的课程作业、截止时间和公告'
        )}
      </div>

      <section>
        <div className="section-title">学校 Canvas 网址</div>
        <input
          className="input field"
          inputMode="url"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="例如 canvas.shufe.edu.cn"
          value={host}
          onChange={(e) => setHost(e.target.value)}
        />
        <div className="hint">就是电脑上登录 Canvas 时地址栏里的网址，带不带 https:// 都可以。</div>
      </section>

      <section>
        <div className="section-title">访问令牌</div>
        <input
          className="input field"
          type="password"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder={hasToken ? '已保存（如需更换，在这里粘贴新的）' : '粘贴你生成的令牌'}
          value={token}
          onChange={(e) => setToken(e.target.value)}
        />
        <details className="hint">
          <summary>怎么获取令牌？</summary>
          <ol>
            <li>电脑上登录学校 Canvas，点左侧「账户」→「设置」。</li>
            <li>找到「允许融入的集成」，点「+ 创建新访问许可证」。</li>
            <li>用途随便写（如“日历”），<b>建议设一个过期日期</b>（比如学期末），点生成。</li>
            <li>复制令牌，粘贴到上面。令牌相当于你的 Canvas 密码，不要发给别人。</li>
          </ol>
        </details>
      </section>

      {status.kind !== 'idle' && <div className={`status ${status.kind}`}>{status.kind === 'busy' ? status.what : status.msg}</div>}

      <div className="actions">
        {(!connected || token.trim() || host !== (cfg.host ?? '')) && (
          <button className="btn primary" disabled={!canSave || busy} onClick={save}>
            {connected ? '保存并同步' : '连接并同步'}
          </button>
        )}
        {connected && !token.trim() && host === cfg.host && (
          <button className="btn primary" disabled={busy} onClick={runSync}>立即同步</button>
        )}
        {connected && <button className="btn ghost" disabled={busy} onClick={disconnect}>断开连接</button>}
      </div>

      {connected && (
        <section style={{ marginTop: 22 }}>
          <label className="row">
            打开应用时自动同步（每小时最多一次）
            <input type="checkbox" checked={cfg.autoSyncMinutes > 0} onChange={(e) => toggleAuto(e.target.checked)} style={{ width: 20, height: 20, accentColor: 'var(--accent)' }} />
          </label>
          {sync?.lastRunStats && (
            <div className="hint">
              上次结果：新增 {sync.lastRunStats.created}，更新 {sync.lastRunStats.updated}，未变 {sync.lastRunStats.unchanged}
              {sync.lastRunStats.missing > 0 && `，Canvas 上已找不到 ${sync.lastRunStats.missing}`}
            </div>
          )}
        </section>
      )}

      <div className="hint" style={{ marginTop: 18 }}>
        令牌只保存在这台设备上，不会出现在备份文件里。同步时只读取数据，不会改动 Canvas 上的任何内容。你在这里改过的时间和标题，之后同步不会被覆盖。
      </div>
    </Sheet>
  );
}

export function syncSummary(r: { created: number; updated: number; newAnnouncements: unknown[] }): string {
  const parts = [r.created && `新增 ${r.created} 项`, r.updated && `更新 ${r.updated} 项`, r.newAnnouncements.length && `${r.newAnnouncements.length} 条新公告`].filter(Boolean);
  return parts.length ? `Canvas 已同步：${parts.join('，')}` : 'Canvas 已同步，没有新内容';
}

function ago(iso: string): string {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return '刚刚';
  if (m < 60) return `${m} 分钟前`;
  if (m < 60 * 24) return `${Math.round(m / 60)} 小时前`;
  return `${Math.round(m / 1440)} 天前`;
}
