/**
 * AI 秘书设置：填 DeepSeek API Key → 查余额验证 → 保存。
 * Key 只存在本机的密钥库，请求直接从浏览器发给 DeepSeek，不经过任何中转。
 */
import { useEffect, useState } from 'react';
import type { Settings } from '../../core/model/types';
import type { Services } from '../../services';
import { Sheet } from './Sheet';

interface Props {
  app: Services;
  settings: Settings;
  onSettings(s: Settings): void;
  onClose(): void;
}

type Status = { kind: 'idle' } | { kind: 'busy' } | { kind: 'ok'; msg: string } | { kind: 'err'; msg: string };

export function AiSettingsSheet({ app, settings, onSettings, onClose }: Props) {
  const [key, setKey] = useState('');
  const [hasKey, setHasKey] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const ai = settings.ai;

  useEffect(() => {
    app.deps.secrets.get('deepseekApiKey').then((k) => setHasKey(!!k));
  }, [app]);

  const ready = ai.enabled && hasKey;

  const save = async () => {
    setStatus({ kind: 'busy' });
    const r = await app.ai.testKey(key);
    if (!r.ok) return setStatus({ kind: 'err', msg: r.reason });
    await app.deps.secrets.set('deepseekApiKey', key);
    onSettings(await app.settings.update({ ai: { enabled: true } }));
    setHasKey(true);
    setKey('');
    setStatus({ kind: 'ok', msg: `已保存，可以用了${r.balance ? `。账户余额 ${r.balance}` : ''}` });
  };

  const check = async () => {
    const k = await app.deps.secrets.get('deepseekApiKey');
    if (!k) return;
    setStatus({ kind: 'busy' });
    const r = await app.ai.testKey(k);
    setStatus(r.ok ? { kind: 'ok', msg: `Key 正常${r.balance ? `，余额 ${r.balance}` : ''}` } : { kind: 'err', msg: r.reason });
  };

  const remove = async () => {
    await app.deps.secrets.remove('deepseekApiKey');
    onSettings(await app.settings.update({ ai: { enabled: false } }));
    setHasKey(false);
    setStatus({ kind: 'ok', msg: '已删除 Key。' });
  };

  const toggleShare = async (on: boolean) => onSettings(await app.settings.update({ ai: { shareScheduleContext: on } }));

  return (
    <Sheet label="AI 秘书设置" onClose={onClose}>
      <h3>AI 秘书</h3>
      <div className="sheet-sub">{ready ? '已设置 DeepSeek API Key' : '粘贴群通知，AI 帮你整理成日程和待办。需要一个 DeepSeek API Key'}</div>

      <section>
        <div className="section-title">DeepSeek API Key</div>
        <input
          className="input field"
          type="password"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder={hasKey ? '已保存（如需更换，在这里粘贴新的）' : '以 sk- 开头'}
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
        <details className="hint">
          <summary>怎么获取 Key？</summary>
          <ol>
            <li>打开 DeepSeek 开放平台 platform.deepseek.com，用手机号注册登录。</li>
            <li>在「充值」里充一点钱（几块钱就能用很久，解析一条通知通常不到 1 分钱）。</li>
            <li>进入「API keys」→「创建 API key」，名字随便写，复制生成的 Key（只显示一次）。</li>
            <li>粘贴到上面，点「保存并测试」。Key 相当于你账户的密码，不要发给别人。</li>
          </ol>
        </details>
      </section>

      {status.kind !== 'idle' && <div className={`status ${status.kind}`}>{status.kind === 'busy' ? '正在验证…' : status.msg}</div>}

      <div className="actions">
        {(!ready || key.trim()) && (
          <button className="btn primary" disabled={!key.trim() || status.kind === 'busy'} onClick={save}>
            保存并测试
          </button>
        )}
        {ready && !key.trim() && <button className="btn primary" disabled={status.kind === 'busy'} onClick={check}>测试 Key</button>}
        {hasKey && <button className="btn ghost" disabled={status.kind === 'busy'} onClick={remove}>删除 Key</button>}
      </div>

      <section style={{ marginTop: 22 }}>
        <label className="row">
          解析时参考未来 {ai.contextDays} 天的日程（用来避开冲突）
          <input type="checkbox" checked={ai.shareScheduleContext} onChange={(e) => toggleShare(e.target.checked)} style={{ width: 20, height: 20, accentColor: 'var(--accent)', flex: 'none' }} />
        </label>
        <div className="hint">打开时，会把这几天日程的标题和时间一起发给 DeepSeek；关掉后只发你粘贴的那段文字。</div>
      </section>

      <div className="hint" style={{ marginTop: 18 }}>
        Key 只保存在这台设备上，不会出现在备份文件里。解析请求从你的手机直接发给 DeepSeek，不经过其他服务器。AI 的结果会先放进待确认区，你确认后才会写进日历。
      </div>
    </Sheet>
  );
}
