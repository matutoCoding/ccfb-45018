// 覆盖分析 Web Worker：接收结构化数据，运行纯计算引擎，回传结果
import { runCoverageAnalysis, type AnalyzerInput } from './analyzer';
import type { CoverageResult } from '../types';

interface WorkerRequest extends AnalyzerInput {
  __seq: number;
}

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const { __seq, ...input } = ev.data;
  try {
    const result: CoverageResult = runCoverageAnalysis(input);
    (self as unknown as Worker).postMessage({ type: 'coverage', seq: __seq, result });
  } catch (err) {
    (self as unknown as Worker).postMessage({
      type: 'error',
      seq: __seq,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
