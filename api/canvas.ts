// Vercel Function 入口：薄壳，逻辑全在 server/canvasProxy.ts
import { configWithDefaults, handleCanvasProxy } from '../server/canvasProxy';

const cfg = configWithDefaults(process.env);

export function GET(req: Request): Promise<Response> {
  return handleCanvasProxy(req, cfg);
}
export function OPTIONS(req: Request): Promise<Response> {
  return handleCanvasProxy(req, cfg);
}
