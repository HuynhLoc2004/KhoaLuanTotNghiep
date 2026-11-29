import { SystemLogModel, LogModule } from '../models/SystemLog.js';

export interface BenchmarkLogInput {
  module: LogModule;
  action: string;
  label: string;
  engineOrMethod: string;
  durationMs: number;
  resolutionOrMesh: string;
  sizeBytes: number;
  inputCount?: number;
  extra?: Record<string, any>;
}

/**
 * Ghi nhận thông số đo kiểm thời gian & đầu ra ra Terminal và SystemLog (CSDL).
 */
export async function logBenchmark(input: BenchmarkLogInput): Promise<void> {
  const durationSec = Number((input.durationMs / 1000).toFixed(2));
  const sizeMB = Number((input.sizeBytes / (1024 * 1024)).toFixed(2));
  const sizeKB = Math.round(input.sizeBytes / 1024);

  console.log(
    `\n==================== [BENCHMARK ${input.module}] ====================\n` +
      `  Tác vụ         : ${input.label}\n` +
      `  Phương thức    : ${input.engineOrMethod}\n` +
      (input.inputCount !== undefined ? `  Đầu vào        : ${input.inputCount} ảnh/khung hình\n` : '') +
      `  Thời gian xử lý: ${durationSec} giây (${input.durationMs} ms)\n` +
      `  Độ phân giải/3D: ${input.resolutionOrMesh}\n` +
      `  Dung lượng tệp : ${sizeMB} MB (${sizeKB} KB)\n` +
      `=====================================================================\n`
  );

  try {
    await SystemLogModel.create({
      level: 'SUCCESS',
      module: input.module,
      action: input.action,
      message: `[BENCHMARK] ${input.label} | ${input.engineOrMethod} | ${durationSec}s | ${input.resolutionOrMesh} | ${sizeMB}MB`,
      durationMs: Math.round(input.durationMs),
      details: {
        engineOrMethod: input.engineOrMethod,
        inputCount: input.inputCount,
        durationSec,
        resolutionOrMesh: input.resolutionOrMesh,
        sizeBytes: input.sizeBytes,
        sizeMB,
        ...input.extra,
      },
      tags: ['benchmark', input.module.toLowerCase()],
    });
  } catch (err: any) {
    console.warn('[Benchmark Logger] Không thể ghi SystemLog:', err?.message || err);
  }
}
