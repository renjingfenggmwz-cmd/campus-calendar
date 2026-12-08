export interface RefractSurface {
  x: number; y: number; w: number; h: number;
  radius: number; rim: number; edge: number; power: number;
  blur: number; saturate: number; contrast: number; brightness: number;
  keep: number; dispersion: number;
}
export interface RefractSource {
  el: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement;
  moving?: boolean;
  external?: boolean;
}
export interface Refraction {
  readonly failed: boolean;
  setEnabled(on: boolean): void;
  frame(): void;
  reset(): void;
  wake(): void;
}
export function createRefraction(
  canvas: HTMLCanvasElement,
  opts: { source: () => RefractSource | null | undefined; surfaces: () => RefractSurface[]; maxScale?: number },
): Refraction | null;
