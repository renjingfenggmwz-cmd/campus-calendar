import { Segmented } from '../glass/Segmented';
import { Sheet } from './Sheet';
import type { AppearanceSettings, Tag } from '../../core/model/types';
import { backgroundCss, BG_PRESETS, TAG_LABEL } from '../format';

export const DEFAULT_TAG_COLORS: Record<Tag, string> = {
  academic: '#0a84ff',
  deadline: '#ff453a',
  monitor: '#ff9f0a',
  life: '#30d158',
};

export type UiAppearance = AppearanceSettings;

const SCHEMES = [
  { value: 'light' as const, label: '浅色' },
  { value: 'dark' as const, label: '深色' },
  { value: 'auto' as const, label: '跟随系统' },
];

interface Props {
  value: UiAppearance;
  onChange(v: UiAppearance): void;
  onClose(): void;
  onReset(): void;
}

export function AppearanceSheet({ value, onChange, onClose, onReset }: Props) {
  const set = (patch: Partial<UiAppearance>) => onChange({ ...value, ...patch });
  const colors = { ...DEFAULT_TAG_COLORS, ...value.tagColors };
  const solid = value.background.kind === 'solid' ? value.background.color : '#f2f2f7';

  return (
    <Sheet label="外观" onClose={onClose}>
        <h3>外观</h3>
        <div className="sheet-sub">改动实时生效，并保存在本机</div>

        <section>
          <div className="section-title">模式</div>
          <Segmented
            ariaLabel="模式"
            value={value.scheme}
            onChange={(scheme) => set({ scheme })}
            options={SCHEMES}
          />
        </section>

        <section>
          <div className="section-title">背景</div>
          <div className="swatches">
            {BG_PRESETS.map((p) => (
              <button
                key={p.name}
                className={`swatch${p.dark ? ' darkbg' : ''}`}
                style={{ background: backgroundCss(p.value, 0) }}
                aria-pressed={JSON.stringify(p.value) === JSON.stringify(value.background)}
                onClick={() => set({ background: p.value, scheme: p.dark ? 'dark' : 'light' })}
              >
                <small>{p.name}</small>
              </button>
            ))}
          </div>
          <label className="row">
            自定义纯色
            <input type="color" value={solid} onChange={(e) => set({ background: { kind: 'solid', color: e.target.value } })} />
          </label>
          <label className="row">
            流动纹理
            <input type="checkbox" checked={(value.pattern ?? 'flow') === 'flow'} onChange={(e) => set({ pattern: e.target.checked ? 'flow' : 'none' })} style={{ width: 20, height: 20, accentColor: 'var(--accent)' }} />
          </label>
          <label className="row">
            背景深浅
            <input type="range" min={-0.4} max={0.6} step={0.05} value={value.depth ?? 0} onChange={(e) => set({ depth: Number(e.target.value) })} />
          </label>
        </section>

        <section>
          <div className="section-title">玻璃质感</div>
          <label className="row">
            模糊
            <input type="range" min={0} max={48} step={1} value={value.glass.blur} onChange={(e) => set({ glass: { ...value.glass, blur: Number(e.target.value) } })} />
          </label>
          <label className="row">
            通透度
            <input type="range" min={0.15} max={0.9} step={0.05} value={1.05 - value.glass.opacity} onChange={(e) => set({ glass: { ...value.glass, opacity: 1.05 - Number(e.target.value) } })} />
          </label>
        </section>

        <section>
          <div className="section-title">四色身份</div>
          {(Object.keys(DEFAULT_TAG_COLORS) as Tag[]).map((t) => (
            <label className="row" key={t}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <i className="dot" style={{ background: colors[t] }} />
                {TAG_LABEL[t]}
              </span>
              <input type="color" value={colors[t]} onChange={(e) => set({ tagColors: { ...value.tagColors, [t]: e.target.value } })} />
            </label>
          ))}
        </section>

        <section>
          <button className="btn ghost" onClick={onReset}>重置演示数据</button>
        </section>
    </Sheet>
  );
}
