// Vercel Function 入口：薄壳，逻辑全在 server/canvasProxy.ts
import { configFromEnv, handleCanvasProxy } from '../server/canvasProxy';

const cfg = configFromEnv(process.env);

export function GET(req: Request): Promise<Response> {
  return handleCanvasProxy(req, cfg);
}
export function OPTIONS(req: Request): Promise<Response> {
  return handleCanvasProxy(req, cfg);
}
