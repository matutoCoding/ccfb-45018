// 针孔相机光学模型与像素密度精确计算
// 所有计算为解析公式 + 雅可比矩阵，不使用平面近似，保证与有限差分参考实现一致。
// 坐标系：右手系，Y 轴向上，单位米；相机光轴由方位角 azimuth 与俯角 tilt 决定。

import { DEG2RAD } from './geometry';

export interface OpticsParams {
  /** 传感器宽/高，毫米 */
  sensorWidthMm: number;
  sensorHeightMm: number;
  /** 分辨率，像素 */
  resolutionW: number;
  resolutionH: number;
  /** 焦距，毫米 */
  focalMm: number;
}

export interface PlacementPose {
  /** 光学中心世界坐标 */
  cx: number;
  cy: number;
  cz: number;
  /** 方位角（度）：0 朝 -Z，顺时针为正 */
  azimuthDeg: number;
  /** 俯角（度）：光轴相对水平面向下的角度 */
  tiltDeg: number;
}

export interface ImageProjection {
  /** 像素坐标（左上为 0,0） */
  u: number;
  v: number;
  /** 沿光轴深度，米 */
  zc: number;
  /** 是否落在成像面内且在相机前方 */
  visible: boolean;
}

export interface PpmSample {
  /** 切向（垂直于相机→目标的水平方向）像素密度，px/m */
  ppmTangent: number;
  /** 径向（沿相机→目标的水平方向）像素密度，px/m */
  ppmRadial: number;
  /** 有效像素密度，取两正交地面方向的较小者（最保守） */
  ppm: number;
  /** 斜距（相机到目标点直线距离），米 */
  slantM: number;
  /** 沿光轴深度，米 */
  depthM: number;
}

/**
 * 单台相机的光学 + 姿态模型。
 * 内参：fx = f/sw * W（像素），fy = f/sh * H；主点取画面中心。
 */
export class CameraOptics {
  readonly fx: number;
  readonly fy: number;
  readonly cxPx: number;
  readonly cyPx: number;
  readonly halfHfovTan: number;
  readonly halfVfovTan: number;
  readonly hfovDeg: number;
  readonly vfovDeg: number;

  // 姿态基向量
  readonly d: { x: number; y: number; z: number }; // 光轴（向前）
  readonly r: { x: number; y: number; z: number }; // 画面右
  readonly u: { x: number; y: number; z: number }; // 画面上

  constructor(
    readonly params: OpticsParams,
    readonly pose: PlacementPose,
  ) {
    const { sensorWidthMm: sw, sensorHeightMm: sh, resolutionW: W, resolutionH: H, focalMm: f } = params;
    this.fx = (f / sw) * W;
    this.fy = (f / sh) * H;
    this.cxPx = W / 2;
    this.cyPx = H / 2;
    this.halfHfovTan = sw / (2 * f);
    this.halfVfovTan = sh / (2 * f);
    this.hfovDeg = (2 * Math.atan(this.halfHfovTan)) / DEG2RAD;
    this.vfovDeg = (2 * Math.atan(this.halfVfovTan)) / DEG2RAD;

    const A = pose.azimuthDeg * DEG2RAD;
    const T = pose.tiltDeg * DEG2RAD;
    const sinA = Math.sin(A);
    const cosA = Math.cos(A);
    const sinT = Math.sin(T);
    const cosT = Math.cos(T);
    // 光轴：水平前向 ( -sinA, 0, -cosA ) 再绕 right 轴下俯 T
    this.d = { x: -sinA * cosT, y: -sinT, z: -cosA * cosT };
    // 画面右：直接由方位角构造，避免 tilt→90° 时 d×up 万向锁退化
    this.r = { x: cosA, y: 0, z: -sinA };
    // 画面上：right × d（正交归一，随俯角倾斜）
    this.u = {
      x: this.r.y * this.d.z - this.r.z * this.d.y,
      y: this.r.z * this.d.x - this.r.x * this.d.z,
      z: this.r.x * this.d.y - this.r.y * this.d.x,
    };
  }

  /** 世界点投影到成像面 */
  project(wx: number, wy: number, wz: number): ImageProjection {
    const vx = wx - this.pose.cx;
    const vy = wy - this.pose.cy;
    const vz = wz - this.pose.cz;
    const zc = vx * this.d.x + vy * this.d.y + vz * this.d.z;
    const xc = vx * this.r.x + vy * this.r.y + vz * this.r.z;
    const yc = vx * this.u.x + vy * this.u.y + vz * this.u.z;
    const u = this.cxPx + (this.fx * xc) / zc;
    const v = this.cyPx + (this.fy * yc) / zc;
    const visible =
      zc > 0 &&
      u >= 0 &&
      u < this.params.resolutionW &&
      v >= 0 &&
      v < this.params.resolutionH;
    return { u, v, zc, visible };
  }

  /**
   * 目标平面 y = targetY 上点 (wx, wz) 的像素密度。
   * 先求投影函数对世界坐标的雅可比（像素/米），再投影到地面切平面的
   * 两个正交方向：径向 eR（相机地面点→目标）与切向 eT（垂直于 eR）。
   * 这一定义在任意俯角（含接近 90° 垂直俯视）下均稳定，
   * 与 EN 62676-4 地面采样间距的工程定义一致。
   */
  densityAt(wx: number, wz: number, targetY = 0): PpmSample {
    const vx = wx - this.pose.cx;
    const vy = targetY - this.pose.cy;
    const vz = wz - this.pose.cz;
    const zc = vx * this.d.x + vy * this.d.y + vz * this.d.z;
    const xc = vx * this.r.x + vy * this.r.y + vz * this.r.z;
    const yc = vx * this.u.x + vy * this.u.y + vz * this.u.z;
    const zc2 = zc * zc;

    // u_px = cx + fx*xc/zc，v_px = cy + fy*yc/zc，对世界 x、z 求偏导
    const duDx = (this.fx * (this.r.x * zc - xc * this.d.x)) / zc2;
    const duDz = (this.fx * (this.r.z * zc - xc * this.d.z)) / zc2;
    const dvDx = (this.fy * (this.u.x * zc - yc * this.d.x)) / zc2;
    const dvDz = (this.fy * (this.u.z * zc - yc * this.d.z)) / zc2;

    const horiz = Math.hypot(vx, vz);
    let ppmTangent: number;
    let ppmRadial: number;
    if (horiz < 1e-9) {
      // 恰在相机正下方：两水平方向等价，直接取世界轴
      ppmTangent = Math.hypot(duDx, dvDx);
      ppmRadial = Math.hypot(duDz, dvDz);
    } else {
      const eRx = vx / horiz;
      const eRz = vz / horiz;
      // 切向 = 径向绕 Y 轴顺时针 90°
      const eTx = -eRz;
      const eTz = eRx;
      const jRadU = duDx * eRx + duDz * eRz;
      const jRadV = dvDx * eRx + dvDz * eRz;
      const jTanU = duDx * eTx + duDz * eTz;
      const jTanV = dvDx * eTx + dvDz * eTz;
      ppmRadial = Math.hypot(jRadU, jRadV);
      ppmTangent = Math.hypot(jTanU, jTanV);
    }
    const slantM = Math.hypot(vx, vy, vz);
    return {
      ppmTangent,
      ppmRadial,
      ppm: Math.min(ppmTangent, ppmRadial),
      slantM,
      depthM: zc,
    };
  }

  /**
   * 行业常用估算公式：ppm = f(mm) * W(px) / ( sensorW(mm) * 斜距D(m) )
   * 仅在目标面垂直于光轴时严格成立；保留用于与本实现交叉校核。
   */
  classicFormulaPpm(slantM: number): number {
    return (
      (this.params.focalMm * this.params.resolutionW) /
      (this.params.sensorWidthMm * slantM)
    );
  }

  /** 视锥四条角射线与目标平面 y=targetY 的交点（平面投影覆盖多边形） */
  frustumGroundPolygon(targetY = 0): { x: number; z: number }[] {
    const W = this.params.resolutionW;
    const H = this.params.resolutionH;
    const corners: [number, number][] = [
      [0, 0],
      [W, 0],
      [W, H],
      [0, H],
    ];
    const out: { x: number; z: number }[] = [];
    for (const [pu, pv] of corners) {
      const xN = (pu - this.cxPx) / this.fx;
      const yN = (pv - this.cyPx) / this.fy;
      // 像素射线方向 = d + xN*r + yN*u
      const dirX = this.d.x + xN * this.r.x + yN * this.u.x;
      const dirY = this.d.y + xN * this.r.y + yN * this.u.y;
      const dirZ = this.d.z + xN * this.r.z + yN * this.u.z;
      if (dirY >= 0) continue; // 射线不上天才能击中低处平面
      const t = (targetY - this.pose.cy) / dirY;
      if (t <= 0) continue;
      out.push({
        x: this.pose.cx + dirX * t,
        z: this.pose.cz + dirZ * t,
      });
    }
    return out;
  }

  /** 水平方位角半视场角（度），用于 Worker 粗筛 */
  get horizontalHalfAngleDeg(): number {
    return this.hfovDeg / 2;
  }
}

/**
 * 密度等级判定（ppm → 监测能力）。
 * 阈值参考 GB/T 31132 / EN 62676-4 的典型工程取值：
 *  - 人脸识别（鉴定级）：≥250 px/m（脸部 0.2m 约 50px）
 *  - 车牌识别：≥125 px/m（车牌 0.45m 宽约 ≥56px，兼顾国标摄像机识别下限）
 *  - 看清人体（识别级）：≥62 px/m
 *  - 探测/发现：≥25 px/m
 */
export const DENSITY_CAPABILITY = [
  { key: 'face', label: '人脸级', minPpm: 250 },
  { key: 'plate', label: '车牌级', minPpm: 125 },
  { key: 'person', label: '人体识别', minPpm: 62 },
  { key: 'detect', label: '探测发现', minPpm: 25 },
] as const;

export function capabilityOfPpm(ppm: number): string {
  // DENSITY_CAPABILITY 按阈值降序，取第一个 ppm 能达到的等级（即最高能力）
  for (const c of DENSITY_CAPABILITY) {
    if (ppm >= c.minPpm) return c.label;
  }
  return '无有效覆盖';
}

/** 默认色带分级 */
export const DEFAULT_BANDS = [
  { key: 'face', label: '人脸级 ≥250', minPpm: 250, color: '#d7263d' },
  { key: 'plate', label: '车牌级 ≥125', minPpm: 125, color: '#f46036' },
  { key: 'person', label: '人体识别 ≥62', minPpm: 62, color: '#f9c80e' },
  { key: 'detect', label: '探测发现 ≥25', minPpm: 25, color: '#43aa8b' },
  { key: 'none', label: '无覆盖 <25', minPpm: 0, color: '#2b2d42' },
];
