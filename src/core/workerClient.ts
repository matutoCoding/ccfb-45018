// 主线程 Worker 客户端：单例 Worker + Promise 封装
import type { CoverageResult } from '../types';
import type { AnalyzerInput } from './analyzer';

let worker: Worker | null = null;
let seq = 0;

interface Pending {
  resolve: (r: CoverageResult) => void;
  reject: (e: Error) => void;
}
const pending = new Map<number, Pending>();

function ensureWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./coverage.worker.ts', import.meta.url), {
    type: 'module',
  });
  worker.onmessage = (ev: MessageEvent) => {
    const msg = ev.data as
      | { type: 'coverage'; seq: number; result: CoverageResult }
      | { type: 'error'; seq: number; message: string };
    const p = pending.get(msg.seq);
    if (!p) return;
    pending.delete(msg.seq);
    if (msg.type === 'coverage') p.resolve(msg.result);
    else p.reject(new Error(msg.message));
  };
  worker.onerror = (e) => {
    for (const [id, p] of pending) {
      p.reject(new Error(e.message || 'Worker 运行失败'));
      pending.delete(id);
    }
  };
  return worker;
}

export function analyzeInWorker(input: AnalyzerInput): Promise<CoverageResult> {
  const w = ensureWorker();
  const id = ++seq;
  return new Promise<CoverageResult>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ ...input, __seq: id });
  });
}

/** 同步回退实现（Worker 不可用或 Node 测试环境） */
export async function analyzeFallback(input: AnalyzerInput): Promise<CoverageResult> {
  const { runCoverageAnalysis } = await import('./analyzer');
  return runCoverageAnalysis(input);
}
