// 高度场遮挡检测：把建筑/树木/围墙栅格化为最大高度场，
// 对相机→地面点的视线做 supercover 遍历，逐格比对视线高度。

import { pointInPolygon } from './geometry';
import type { Footprint } from '../types';

export interface HeightField {
  cols: number;
  rows: number;
  cell: number;
  originX: number;
  originZ: number;
  /** 长度 cols*rows，每格最大实体高度（米），地面为 0 */
  maxHeight: Float32Array;
  /** 树木通透度（1 表示无实体），与 maxHeight 同形；非树木格为 0 */
  transparency: Float32Array;
}

export function buildHeightField(
  footprints: Footprint[],
  originX: number,
  originZ: number,
  cols: number,
  rows: number,
  cell: number,
): HeightField {
  const maxHeight = new Float32Array(cols * rows);
  const transparency = new Float32Array(cols * rows);
  for (const fp of footprints) {
    // 先求包围盒对应的格范围，减少 pointInPolygon 调用
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of fp.points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    const i0 = Math.max(0, Math.floor((minX - originX) / cell));
    const i1 = Math.min(cols - 1, Math.floor((maxX - originX) / cell));
    const j0 = Math.max(0, Math.floor((minZ - originZ) / cell));
    const j1 = Math.min(rows - 1, Math.floor((maxZ - originZ) / cell));
    const isTree = fp.kind === 'tree';
    const trans = isTree ? 1 - (fp.opacity ?? 0.9) : 0;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const cx = originX + (i + 0.5) * cell;
        const cz = originZ + (j + 0.5) * cell;
        if (!pointInPolygon({ x: cx, z: cz }, fp.points)) continue;
        const idx = j * cols + i;
        if (fp.heightM > maxHeight[idx]) {
          maxHeight[idx] = fp.heightM;
          transparency[idx] = trans;
        }
      }
    }
  }
  return { cols, rows, cell, originX, originZ, maxHeight, transparency };
}

export interface OcclusionResult {
  blocked: boolean;
  /** 首个遮挡格索引（调试/可视化用），-1 表示无遮挡 */
  blockerIndex: number;
}

/**
 * 视线遮挡判定（Amanatides-Woo 风格网格遍历）。
 * 从相机 (cx,cy,cz) 到地面点 (tx, targetY, tz)，沿途任一格内
 * 实体高度高于该格处视线高度即判定遮挡；树木按通透度放行部分视线，
 * 工程上采用：视线低于实体高度*(1-通透度) 即被遮挡。
 */
export function rayOccluded(
  hf: HeightField,
  cx: number,
  cy: number,
  cz: number,
  tx: number,
  tz: number,
  targetY: number,
): OcclusionResult {
  const dx = tx - cx;
  const dz = tz - cz;
  const horiz = Math.hypot(dx, dz);
  if (horiz < 1e-9) return { blocked: false, blockerIndex: -1 };

  let i = Math.floor((cx - hf.originX) / hf.cell);
  let j = Math.floor((cz - hf.originZ) / hf.cell);
  const stepX = dx > 0 ? 1 : -1;
  const stepZ = dz > 0 ? 1 : -1;
  const tDeltaX = Math.abs(hf.cell / dx);
  const tDeltaZ = Math.abs(hf.cell / dz);
  const boundaryX = hf.originX + (stepX > 0 ? (i + 1) * hf.cell : i * hf.cell);
  const boundaryZ = hf.originZ + (stepZ > 0 ? (j + 1) * hf.cell : j * hf.cell);
  let tMaxX = dx !== 0 ? Math.abs((boundaryX - cx) / dx) : Infinity;
  let tMaxZ = dz !== 0 ? Math.abs((boundaryZ - cz) / dz) : Infinity;

  const steps = Math.ceil(horiz / hf.cell) + 1;
  const totalDrop = cy - targetY;
  for (let s = 0; s < steps; s++) {
    if (i < 0 || j < 0 || i >= hf.cols || j >= hf.rows) break;
    const idx = j * hf.cols + i;
    const h = hf.maxHeight[idx];
    if (h > 0) {
      // 用格中心沿射线的参数估算视线高度
      const gx = hf.originX + (i + 0.5) * hf.cell;
      const gz = hf.originZ + (j + 0.5) * hf.cell;
      const t =
        Math.abs(dx) > Math.abs(dz)
          ? (gx - cx) / (dx || 1e-12)
          : (gz - cz) / (dz || 1e-12);
      const tc = Math.min(1, Math.max(0, t));
      const rayY = cy - totalDrop * tc;
      const effectiveH = h * (1 - hf.transparency[idx]);
      if (rayY < effectiveH) {
        return { blocked: true, blockerIndex: idx };
      }
    }
    if (tMaxX < tMaxZ) {
      i += stepX;
      tMaxX += tDeltaX;
    } else {
      j += stepZ;
      tMaxZ += tDeltaZ;
    }
  }
  return { blocked: false, blockerIndex: -1 };
}
