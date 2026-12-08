/**
 * <Glass>：液态玻璃表面（材质和折射来自 Glasswork，见 ./glasswork/README.md）。
 *
 * - 材质：styles.css「液态玻璃」一节，四条声明（着色、背景滤镜、边缘光、文字色）。
 * - 边缘折射：
 *   · Chrome / Edge：lens.js 给每个表面生成一张边缘位移贴图，接在 backdrop-filter 最后
 *     （var(--glass-lens,)），背景在玻璃边缘向内弯折，红蓝略微分开。
 *   · Safari / iPhone：不支持上面的写法，由 Backdrop.tsx 里的 WebGL（refract.js）把背景的折射画在玻璃下面。
 */
import { useLayoutEffect, useRef, type CSSProperties, type HTMLAttributes, type ReactNode, type Ref } from 'react';
import { liquidGlass } from './glasswork/lens.js';
import { glassMode } from './mode';

/** 兼容旧代码：以前用来传模糊值，现在材质全在 CSS 里 */
export function GlassProvider({ children }: { blur?: number; children: ReactNode }) {
  return <>{children}</>;
}

type Tag = 'div' | 'button' | 'aside' | 'section';

export interface GlassProps extends HTMLAttributes<HTMLElement> {
  as?: Tag;
  /** 圆角；'pill' = 高度的一半 */
  radius?: number | 'pill';
  /** 折射边最宽多少 px（小表面会自动收窄） */
  rim?: number;
  /** 按下回弹 */
  interactive?: boolean;
  /** clear：更通透（小控件）；regular：更密、更好读（卡片） */
  variant?: 'clear' | 'regular';
  disabled?: boolean;
  type?: 'button' | 'submit';
  ref?: Ref<HTMLElement>;
}

/** Glasswork 推荐的折射参数 */
const LENS = { edge: 1.1, power: 2.6, dispersion: 0.15 };

export function Glass({ as = 'div', radius = 28, rim, interactive, variant = 'regular', className = '', style, children, ref: externalRef, ...rest }: GlassProps) {
  const ref = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const lens = liquidGlass(el, { ...LENS, rim: rim ?? (variant === 'clear' ? 28 : 40), enabled: glassMode() === 'lens' });
    return () => lens.destroy();
  }, [rim, variant]);

  const Tag = as as 'div';
  const merged: CSSProperties = { borderRadius: radius === 'pill' ? 999 : radius, ...style };

  return (
    <Tag
      ref={(el: HTMLDivElement | null) => {
        ref.current = el;
        if (typeof externalRef === 'function') externalRef(el);
        else if (externalRef) (externalRef as { current: HTMLElement | null }).current = el;
      }}
      className={`lg lg-${variant}${interactive ? ' lg-interactive' : ''} ${className}`}
      data-rim={rim ?? (variant === 'clear' ? 28 : 40)}
      style={merged}
      {...(rest as HTMLAttributes<HTMLDivElement>)}
    >
      {children}
    </Tag>
  );
}
