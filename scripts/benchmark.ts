// 性能基准：50 台相机覆盖分析，验证 5 秒约束
// 运行：npm run bench
import { runCoverageAnalysis, type AnalyzerInput } from '../src/core/analyzer';
import { SAMPLE_CAMERA_MODELS, SAMPLE_FOOTPRINTS, SAMPLE_ZONES } from '../src/data/sampleCampus';
import type { CameraPlacement } from '../src/types';

function buildFiftyPlacements(): CameraPlacement[] {
  const list: CameraPlacement[] = [];
  // 沿园区四周与内部规则布 50 个点，朝向场地中心
  const models = SAMPLE_CAMERA_MODELS;
  let n = 0;
  const push = (x: number, y: number, z: number, az: number, tilt: number, focal: number) => {
    const model = models[n % models.length];
    list.push({
      id: `bench-cam-${n + 1}`,
      modelId: model.id,
      position: { x, y, z },
      azimuthDeg: az,
      tiltDeg: tilt,
      focalMm: focal,
      enabled: true,
      label: `基准机位 ${n + 1}`,
      ...(model.kind === 'ptz' ? { patrolFocalsMm: [model.focalMinMm, model.focalMinMm * 4] } : {}),
    });
    n += 1;
  };
  // 周界 32 台
  for (let i = 0; i < 32; i++) {
    const t = i / 32;
    const x = -55 + 110 * t;
    push(x, 6, -42, 180, 20 + (i % 3) * 5, 4 + (i % 2) * 4);
  }
  // 内部 18 台，网格朝向中心
  for (let ix = 0; ix < 6; ix++) {
    for (let iz = 0; iz < 3; iz++) {
      const x = -45 + ix * 18;
      const z = -25 + iz * 22;
      const az = (Math.atan2(-x, -z) * 180) / Math.PI;
      push(x, 7, z, az, 30 + (ix % 2) * 10, 4);
    }
  }
  return list;
}

function main(): void {
  const placements = buildFiftyPlacements();
  const input: AnalyzerInput = {
    models: SAMPLE_CAMERA_MODELS,
    placements,
    footprints: SAMPLE_FOOTPRINTS,
    zones: SAMPLE_ZONES,
    bounds: { minX: -60, maxX: 60, minZ: -45, maxZ: 45 },
    gridSizeM: 1,
    nightMode: false,
    defaultPassRatio: 0.95,
  };

  // 预热（JIT/内联）
  runCoverageAnalysis(input);

  const rounds = 3;
  const times: number[] = [];
  let last: ReturnType<typeof runCoverageAnalysis> | null = null;
  for (let i = 0; i < rounds; i++) {
    const t0 = performance.now();
    last = runCoverageAnalysis(input);
    times.push(performance.now() - t0);
  }
  const avg = times.reduce((a, b) => a + b, 0) / rounds;
  const cells = last!.cols * last!.rows;
  const covered = last!.cells.filter((c) => c.cameraId).length;
  const occluded = last!.cells.filter((c) => c.occluded).length;

  console.log('=== 50 台相机覆盖分析基准 ===');
  console.log(`网格: ${last!.cols} × ${last!.rows} = ${cells} 格，间距 ${last!.gridSizeM}m`);
  console.log(`各轮耗时: ${times.map((t) => `${t.toFixed(0)}ms`).join(', ')}`);
  console.log(`平均耗时: ${avg.toFixed(0)} ms（约束 < 5000 ms）`);
  console.log(`Worker 内自计时: ${last!.elapsedMs.toFixed(0)} ms`);
  console.log(`有效覆盖格: ${covered}，遮挡格: ${occluded}`);
  console.log(`区域合规: ${last!.zoneCompliance.map((z) => `${z.zoneName}=${z.compliant ? '达标' : '报警'}`).join('; ')}`);
  console.log(avg < 5000 ? '✅ 性能约束满足（<5s）' : '❌ 超出 5 秒约束');
  if (avg >= 5000) process.exitCode = 1;
}

main();
