/**
 * <Glass>：液态玻璃材质。
 *
 * 层次（由下到上）：
 *   1. 折射：backdrop-filter 引用一个按元素尺寸生成的 SVG 滤镜
 *      （模糊 → 按位移贴图折射 → RGB 三通道错位产生轻微色散 → 提饱和）
 *   2. 着色：很薄的一层白/黑，保证文字可读，又不盖住折射
 *   3. 边缘高光：一圈随角度变化的亮边（::before）
 *   4. 光泽：跟随指针移动的柔光（::after）
 */
import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type PointerEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { displacementMap, supportsRefraction } from './displacementMap';

interface GlassSettings {
  refraction: boolean;
  blur: number;
}
const GlassContext = createContext<GlassSettings>({ refraction: false, blur: 20 });

export function GlassProvider({ blur, children }: { blur: number; children: ReactNode }) {
  const refraction = useMemo(supportsRefraction, []);
  const value = useMemo(() => ({ refraction, blur }), [refraction, blur]);
  return <GlassContext.Provider value={value}>{children}</GlassContext.Provider>;
}

type Tag = 'div' | 'button' | 'aside' | 'section';

export interface GlassProps extends HTMLAttributes<HTMLElement> {
  as?: Tag;
  /** 圆角；'pill' = 高度的一半 */
  radius?: number | 'pill';
  /** 折射边宽度（px） */
  bezel?: number;
  /** 折射强度（位移像素） */
  strength?: number;
  /** 按下回弹、指针光泽 */
  interactive?: boolean;
  /** clear：更通透（用于小控件）；regular：更易读（用于大卡片） */
  variant?: 'clear' | 'regular';
  /** 模糊倍数（相对外观设置）；0 = 不模糊，只折射（放大镜效果） */
  blurScale?: number;
  disabled?: boolean;
  type?: 'button' | 'submit';
  ref?: Ref<HTMLElement>;
}

export function Glass({
  as = 'div',
  radius = 28,
  bezel,
  strength,
  interactive,
  variant = 'regular',
  blurScale,
  className = '',
  style,
  children,
  onPointerMove,
  ref: externalRef,
  ...rest
}: GlassProps) {
  const ctx = useContext(GlassContext);
  const { blur } = ctx;
  // 折射滤镜很吃性能：只给小控件（clear）用；大卡片用普通毛玻璃，滚动和动画才跟手
  const refraction = ctx.refraction && variant === 'clear';
  const ref = useRef<HTMLElement>(null);
  const [size, setSize] = useState<{ w: number; h: number }>();
  const rawId = useId();
  const filterId = `lg${rawId.replace(/[^a-zA-Z0-9]/g, '')}`;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !refraction) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const w = Math.round(el.offsetWidth / 2) * 2;
        const h = Math.round(el.offsetHeight / 2) * 2;
        setSize((s) => (s && s.w === w && s.h === h ? s : { w, h }));
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [refraction]);

  const r = radius === 'pill' ? (size ? size.h / 2 : 999) : radius;
  const small = (size?.h ?? 100) < 80;
  // 小控件：整颗胶囊都是透镜；大卡片：只有边缘一圈
  const bz = bezel ?? (small ? (size?.h ?? 40) * 0.45 : 30);
  const k = strength ?? (small ? 28 : 48);
  const map = useMemo(() => (refraction && size ? displacementMap(size.w, size.h, r, bz) : ''), [refraction, size, r, bz]);
  const stdDev = (blur * (blurScale ?? 0.22)).toFixed(1);

  const Tag = as as 'div';
  const merged: CSSProperties = {
    borderRadius: radius === 'pill' ? 999 : radius,
    ...(map ? { backdropFilter: `url(#${filterId})`, WebkitBackdropFilter: `url(#${filterId})` } : null),
    ...style,
  };

  return (
    <Tag
      ref={(el: HTMLDivElement | null) => {
        ref.current = el;
        if (typeof externalRef === 'function') externalRef(el);
        else if (externalRef) (externalRef as { current: HTMLElement | null }).current = el;
      }}
      className={`lg lg-${variant}${map ? ' lg-refract' : ' lg-fallback'}${interactive ? ' lg-interactive' : ''} ${className}`}
      style={merged}
      onPointerMove={(e: PointerEvent<HTMLDivElement>) => {
        if (interactive || variant === 'regular') {
          const box = e.currentTarget.getBoundingClientRect();
          e.currentTarget.style.setProperty('--mx', `${e.clientX - box.left}px`);
          e.currentTarget.style.setProperty('--my', `${e.clientY - box.top}px`);
        }
        onPointerMove?.(e as never);
      }}
      {...(rest as HTMLAttributes<HTMLDivElement>)}
    >
      {map && size && (
        <svg className="lg-defs" width="0" height="0" aria-hidden focusable="false">
          <filter id={filterId} x="0" y="0" width={size.w} height={size.h} filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
            <feGaussianBlur in="SourceGraphic" stdDeviation={stdDev} edgeMode="duplicate" result="blur" />
            <feImage href={map} x="0" y="0" width={size.w} height={size.h} preserveAspectRatio="none" result="map" />
            <feDisplacementMap in="blur" in2="map" scale={k} xChannelSelector="R" yChannelSelector="G" result="dR" />
            <feColorMatrix in="dR" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="r" />
            <feDisplacementMap in="blur" in2="map" scale={k * 0.965} xChannelSelector="R" yChannelSelector="G" result="dG" />
            <feColorMatrix in="dG" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="g" />
            <feDisplacementMap in="blur" in2="map" scale={k * 0.93} xChannelSelector="R" yChannelSelector="G" result="dB" />
            <feColorMatrix in="dB" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="b" />
            <feBlend in="r" in2="g" mode="screen" result="rg" />
            <feBlend in="rg" in2="b" mode="screen" result="rgb" />
            <feColorMatrix in="rgb" type="saturate" values="1.7" result="sat" />
            <feComponentTransfer in="sat"><feFuncR type="linear" slope="1.06" /><feFuncG type="linear" slope="1.06" /><feFuncB type="linear" slope="1.06" /></feComponentTransfer>
          </filter>
        </svg>
      )}
      {/* 没有折射滤镜（iPhone 上的 Safari）时：边缘一圈更模糊、更亮的“厚玻璃”带，模拟光在边缘被弯折 */}
      {!map && variant === 'clear' && <span className="lg-edge" aria-hidden />}
      {children}
    </Tag>
  );
}
