// 基础向量/几何工具（纯函数，可在 Worker 与测试中复用，不依赖 three.js）

export interface Vec2 {
  x: number;
  z: number;
}

export interface V3 {
  x: number;
  y: number;
  z: number;
}

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** 多边形面积（Shoelace），平方米；顶点在 XZ 平面 */
export function polygonArea(points: Vec2[]): number {
  let s = 0;
  for (let i = 0, n = points.length; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    s += a.x * b.z - b.x * a.z;
  }
  return Math.abs(s) * 0.5;
}

/** 点是否在多边形内（XZ 平面，ray casting，含边界） */
export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const zi = poly[i].z;
    const xj = poly[j].x;
    const zj = poly[j].z;
    const intersect =
      zi > p.z !== zj > p.z &&
      p.x < ((xj - xi) * (p.z - zi)) / (zj - zi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** 多边形内规则网格采样点数（用于重点区域合规统计） */
export function samplePointsInPolygon(
  poly: Vec2[],
  spacing: number,
): Vec2[] {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of poly) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  const out: Vec2[] = [];
  for (let x = minX + spacing / 2; x < maxX; x += spacing) {
    for (let z = minZ + spacing / 2; z < maxZ; z += spacing) {
      const p = { x, z };
      if (pointInPolygon(p, poly)) out.push(p);
    }
  }
  return out;
}

/**
 * 线段与 XZ 平面内多边形求交（二维，用于地面遮挡体水平截面）。
 * 返回沿线段参数 t ∈ [0,1] 的进入/离开区间数组。
 */
export function segmentPolygonIntervals(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  poly: Vec2[],
): [number, number][] {
  const dx = bx - ax;
  const dz = bz - az;
  const ts: number[] = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % n];
    const ex = q.x - p.x;
    const ez = q.z - p.z;
    const denom = dx * ez - dz * ex;
    if (Math.abs(denom) < 1e-12) continue;
    const t = ((p.x - ax) * ez - (p.z - az) * ex) / denom;
    const u = ((p.x - ax) * dz - (p.z - az) * dx) / denom;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) ts.push(t);
  }
  // 端点在多边形内的情况
  const aInside = pointInPolygon({ x: ax, z: az }, poly);
  const bInside = pointInPolygon({ x: bx, z: bz }, poly);
  if (aInside) ts.push(0);
  if (bInside) ts.push(1);
  ts.sort((a, b) => a - b);
  const intervals: [number, number][] = [];
  for (let i = 0; i + 1 < ts.length; i += 2) {
    intervals.push([ts[i], ts[i + 1]]);
  }
  return intervals;
}

/** 三维叉积 */
export function cross(a: V3, b: V3): V3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function dot(a: V3, b: V3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function normalize(v: V3): V3 {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}
