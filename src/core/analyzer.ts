// 覆盖分析引擎：逐相机视锥筛选 → 精确雅可比密度 → 高度场遮挡 → 多机融合 → 区域合规
// 纯计算模块，无 DOM/three.js 依赖，可直接在 Worker 与 Node 基准测试中运行。

import { CameraOptics } from './optics';
import { buildHeightField, rayOccluded, type HeightField } from './occlusion';
import { samplePointsInPolygon, DEG2RAD } from './geometry';
import type {
  CameraCoverageStat,
  CameraModel,
  CameraPlacement,
  CellResult,
  CoverageResult,
  Footprint,
  Zone,
} from '../types';

export interface AnalyzerInput {
  models: CameraModel[];
  placements: CameraPlacement[];
  footprints: Footprint[];
  zones: Zone[];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  gridSizeM: number;
  nightMode: boolean;
  /** 区域合规采样间距，米；默认取 gridSizeM */
  zoneSampleM?: number;
  /** 区域合规默认达标比例 */
  defaultPassRatio?: number;
}

interface PreparedCamera {
  placement: CameraPlacement;
  model: CameraModel;
  optics: CameraOptics;
  /** 参与分析的全部焦距档（球机巡航取并集） */
  focalVariants: number[];
  /** 每个焦距档对应的光学模型（姿态相同） */
  opticsVariants: CameraOptics[];
}

function angleDiff(a: number, b: number): number {
  let d = (a - b) % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

export function runCoverageAnalysis(input: AnalyzerInput): CoverageResult {
  const t0 = now();
  const { bounds, gridSizeM } = input;
  const cols = Math.max(1, Math.ceil((bounds.maxX - bounds.minX) / gridSizeM));
  const rows = Math.max(1, Math.ceil((bounds.maxZ - bounds.minZ) / gridSizeM));
  const originX = bounds.minX;
  const originZ = bounds.minZ;
  const cellArea = gridSizeM * gridSizeM;

  const hf: HeightField = buildHeightField(
    input.footprints,
    originX,
    originZ,
    cols,
    rows,
    gridSizeM,
  );

  const modelById = new Map(input.models.map((m) => [m.id, m]));
  const cams: PreparedCamera[] = [];
  for (const p of input.placements) {
    if (!p.enabled) continue;
    const model = modelById.get(p.modelId);
    if (!model) continue;
    const optics = new CameraOptics(
      {
        sensorWidthMm: model.sensorWidthMm,
        sensorHeightMm: model.sensorHeightMm,
        resolutionW: model.resolutionW,
        resolutionH: model.resolutionH,
        focalMm: p.focalMm,
      },
      {
        cx: p.position.x,
        cy: p.position.y,
        cz: p.position.z,
        azimuthDeg: p.azimuthDeg,
        tiltDeg: p.tiltDeg,
      },
    );
    const variants =
      model.kind === 'ptz' && p.patrolFocalsMm && p.patrolFocalsMm.length
        ? [...new Set(p.patrolFocalsMm.map((v) => Math.max(model.focalMinMm, Math.min(model.focalMaxMm, v))))]
        : [p.focalMm];
    const opticsVariants = variants.map((f) => new CameraOptics({ ...optics.params, focalMm: f }, optics.pose));
    cams.push({ placement: p, model, optics, focalVariants: variants, opticsVariants });
  }

  const n = cols * rows;
  const cells: CellResult[] = new Array(n);
  for (let k = 0; k < n; k++) {
    cells[k] = {
      ppm: 0,
      ppmH: 0,
      ppmV: 0,
      cameraId: '',
      occluded: false,
      beyondIr: true,
      inFrustum: false,
    };
  }

  const stats = new Map<string, CameraCoverageStat>();
  for (const c of cams) {
    stats.set(c.placement.id, {
      cameraId: c.placement.id,
      frustumCells: 0,
      visibleCells: 0,
      areaByBand: {},
      maxSlantM: 0,
      beyondIrCells: 0,
    });
  }

  for (const cam of cams) {
    const st = stats.get(cam.placement.id)!;
    const opticsVariants = cam.opticsVariants;
    const halfH = (Math.max(...opticsVariants.map((o) => o.hfovDeg)) / 2) * DEG2RAD;
    const maxRange =
      cam.model.irDistanceM > 0
        ? cam.model.irDistanceM * 2.5 // 视锥裁剪用粗半径，红外判定另算
        : Math.hypot(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ);

    for (let j = 0; j < rows; j++) {
      const wz = originZ + (j + 0.5) * gridSizeM;
      for (let i = 0; i < cols; i++) {
        const wx = originX + (i + 0.5) * gridSizeM;
        const ddx = wx - cam.placement.position.x;
        const ddz = wz - cam.placement.position.z;
        const horiz = Math.hypot(ddx, ddz);
        if (horiz > maxRange || horiz < 1e-6) continue;
        // 水平方位角粗筛（相机朝 -Z 为 0，顺时针）
        const bearing = (Math.atan2(-ddx, -ddz)) / DEG2RAD;
        const rel = angleDiff(bearing, cam.placement.azimuthDeg);
        if (Math.abs(rel) > halfH / DEG2RAD + 1) continue;

        const idx = j * cols + i;
        const cell = cells[idx];
        let bestPpm = 0;
        let bestH = 0;
        let bestV = 0;
        let bestSlant = 0;
        let inView = false;
        let beyondIr = false;

        for (const opt of opticsVariants) {
          const pr = opt.project(wx, 0, wz);
          if (!pr.visible) continue;
          inView = true;
          const dens = opt.densityAt(wx, wz);
          if (dens.ppm > bestPpm) {
            bestPpm = dens.ppm;
            bestH = dens.ppmTangent;
            bestV = dens.ppmRadial;
            bestSlant = dens.slantM;
          }
          // 夜视：只要该点在某个焦距档超出红外距离即标记（红外与焦距无关）
          if (
            input.nightMode &&
            cam.model.irDistanceM > 0 &&
            dens.slantM > cam.model.irDistanceM
          ) {
            beyondIr = true;
          }
        }
        if (!inView) continue;

        st.frustumCells++;
        cell.inFrustum = true;
        if (bestSlant > st.maxSlantM) st.maxSlantM = bestSlant;

        const occ = rayOccluded(
          hf,
          cam.placement.position.x,
          cam.placement.position.y,
          cam.placement.position.z,
          wx,
          wz,
          0,
        );
        if (occ.blocked) {
          cell.occluded = true;
          continue;
        }
        st.visibleCells++;
        if (input.nightMode) {
          if (beyondIr) {
            st.beyondIrCells++;
          } else if (bestPpm > cell.ppm) {
            mergeCell(cell, cam.placement.id, bestPpm, bestH, bestV, false);
          }
        } else if (bestPpm > cell.ppm) {
          mergeCell(cell, cam.placement.id, bestPpm, bestH, bestV, false);
        }
      }
    }
  }

  // 分带面积统计
  const bands = BAND_THRESHOLDS;
  for (const cam of cams) {
    const st = stats.get(cam.placement.id)!;
    for (const b of bands) st.areaByBand[b.key] = 0;
  }
  for (let k = 0; k < n; k++) {
    const c = cells[k];
    if (!c.cameraId) continue;
    const st = stats.get(c.cameraId);
    if (!st) continue;
    const key = bandKeyOf(c.ppm);
    st.areaByBand[key] += cellArea;
  }

  // 重点区域合规：按目标高度平面（人脸 1.5m / 车牌 0.6m）独立采样计算
  const zoneSampleM = input.zoneSampleM ?? gridSizeM;
  const zoneCompliance = input.zones.map((z) =>
    evaluateZoneAtHeight(
      z,
      cams,
      hf,
      zoneSampleM,
      input.nightMode,
      input.defaultPassRatio ?? 0.95,
    ),
  );

  const elapsedMs = now() - t0;
  return {
    version: 1,
    analyzedAt: Date.now(),
    nightMode: input.nightMode,
    gridSizeM,
    cols,
    rows,
    originX,
    originZ,
    cells,
    perCamera: [...stats.values()],
    zoneCompliance,
    elapsedMs,
    cameraCount: cams.length,
  };
}

const BAND_THRESHOLDS = [
  { key: 'face', minPpm: 250 },
  { key: 'plate', minPpm: 125 },
  { key: 'person', minPpm: 62 },
  { key: 'detect', minPpm: 25 },
];

function bandKeyOf(ppm: number): string {
  for (const b of BAND_THRESHOLDS) if (ppm >= b.minPpm) return b.key;
  return 'none';
}

function mergeCell(
  cell: CellResult,
  cameraId: string,
  ppm: number,
  ppmH: number,
  ppmV: number,
  occluded: boolean,
): void {
  cell.ppm = ppm;
  cell.ppmH = ppmH;
  cell.ppmV = ppmV;
  cell.cameraId = cameraId;
  cell.occluded = occluded;
  cell.beyondIr = false;
}

/**
 * 重点区域合规评估：在 zone.targetHeightM 高度平面上逐采样点计算
 * 所有相机的有效像素密度（投影可见 + 高度场遮挡 + 红外距离），取最大值。
 * 这比直接读地面网格更贴合人脸（1.5m）/车牌（0.6m）的真实监测目标。
 */
function evaluateZoneAtHeight(
  zone: Zone,
  cams: PreparedCamera[],
  hf: HeightField,
  sampleM: number,
  nightMode: boolean,
  defaultRatio: number,
) {
  const samples = samplePointsInPolygon(zone.points, sampleM);
  const threshold = zone.passRatio ?? defaultRatio;
  const ty = zone.targetHeightM;
  let passed = 0;
  const failPoints: { x: number; z: number; ppm: number }[] = [];
  for (const s of samples) {
    let bestPpm = 0;
    for (const cam of cams) {
      const pos = cam.placement.position;
      // 目标点高于相机安装高度时物理上拍不到
      if (ty >= pos.y) continue;
      const occ = rayOccluded(hf, pos.x, pos.y, pos.z, s.x, s.z, ty);
      if (occ.blocked) continue;
      for (const opt of cam.opticsVariants) {
        const pr = opt.project(s.x, ty, s.z);
        if (!pr.visible) continue;
        const dens = opt.densityAt(s.x, s.z, ty);
        if (nightMode && cam.model.irDistanceM > 0 && dens.slantM > cam.model.irDistanceM) continue;
        if (dens.ppm > bestPpm) bestPpm = dens.ppm;
      }
    }
    if (bestPpm >= zone.requiredPpm) {
      passed++;
    } else if (failPoints.length < 200) {
      failPoints.push({ x: s.x, z: s.z, ppm: Math.round(bestPpm) });
    }
  }
  const sampled = Math.max(1, samples.length);
  const passRatio = passed / sampled;
  return {
    zoneId: zone.id,
    zoneName: zone.name,
    requiredPpm: zone.requiredPpm,
    sampled,
    passed,
    passRatio,
    threshold,
    compliant: passRatio >= threshold,
    failPoints,
  };
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
