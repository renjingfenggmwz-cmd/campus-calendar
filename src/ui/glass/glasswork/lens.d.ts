export interface LensOptions {
  rim?: number;
  edge?: number;
  power?: number;
  dispersion?: number;
  radius?: number | null;
  corner?: number | null;
  enabled?: boolean;
  property?: string;
}
export interface Lens {
  supported: boolean;
  bezel: number;
  update(options?: LensOptions): void;
  refresh(): void;
  destroy(): void;
}
export const LENS_DEFAULTS: Required<LensOptions>;
export function isLensSupported(): boolean;
export function liquidGlass(el: HTMLElement, options?: LensOptions): Lens;
