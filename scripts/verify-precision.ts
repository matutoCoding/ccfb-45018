/**
 * 像素密度公式交叉校核（验收材料）
 * 对照 1：有限差分数值投影（独立数值路径）
 * 对照 2：行业经典公式 ppm = f·W / (sw·D)，在垂直光轴的平面上应严格成立
 * 运行：npx tsx scripts/verify-precision.ts
 */
import { CameraOptics, type OpticsParams, type PlacementPose } from '../src/core/optics';

const MODEL: OpticsParams = {
  sensorWidthMm: 6.4,
  sensorHeightMm: 3.6,
  resolutionW: 1920,
  resolutionH: 1080,
  focalMm: 4,
};

function numeric(opt: CameraOptics, wx: number, wz: number, y: number) {
  const eps = 1e-4;
  const p0 = opt.project(wx, y, wz);
  const px = opt.project(wx + eps, y, wz);
  const pz = opt.project(wx, y, wz + eps);
  const jx = [ (px.u - p0.u) / eps, (px.v - p0.v) / eps ];
  const jz = [ (pz.u - p0.u) / eps, (pz.v - p0.v) / eps ];
  const vx = wx - opt.pose.cx;
  const vz = wz - opt.pose.cz;
  const h = Math.hypot(vx, vz);
  const eRx = vx / h, eRz = vz / h, eTx = -eRz, eTz = eRx;
  return {
    ppmR: Math.hypot(jx[0] * eRx + jz[0] * eRz, jx[1] * eRx + jz[1] * eRz),
    ppmT: Math.hypot(jx[0] * eTx + jz[0] * eTz, jx[1] * eTx + jz[1] * eTz),
  };
}

console.log('=== 1) 雅可比解析解 vs 有限差分（全俯角 × 视场内多点）===');
let maxErr = 0;
const rows: string[] = [];
for (const tilt of [10, 20, 30, 45, 60, 75, 89]) {
  for (const az of [0, 47, 137, 270]) {
    const pose: PlacementPose = { cx: 0, cy: 6, cz: 0, azimuthDeg: az, tiltDeg: tilt };
    const opt = new CameraOptics(MODEL, pose);
    const g = 6 / Math.tan((tilt * Math.PI) / 180);
    let localMax = 0;
    for (const off of [-0.5, 0, 0.4]) {
      for (const side of [-0.4, 0, 0.4]) {
        const wx = side * Math.max(g, 1);
        const wz = -g * (1 + off);
        if (!opt.project(wx, 0, wz).visible) continue;
        const ana = opt.densityAt(wx, wz);
        const num = numeric(opt, wx, wz, 0);
        const err = Math.max(
          Math.abs(ana.ppmRadial - num.ppmR) / num.ppmR,
          Math.abs(ana.ppmTangent - num.ppmT) / num.ppmT,
        );
        localMax = Math.max(localMax, err);
        maxErr = Math.max(maxErr, err);
      }
    }
    rows.push(`俯角 ${String(tilt).padStart(2)}° 方位 ${String(az).padStart(3)}° 最大相对误差 ${(localMax * 100).toFixed(3)}%`);
  }
}
console.log(rows.join('\n'));
console.log(`—— 全场景最大误差：${(maxErr * 100).toFixed(3)}%（要求 <3%）${maxErr < 0.03 ? ' ✅' : ' ❌'}\n`);

console.log('=== 2) 垂直光轴平面：本实现与经典公式 f·W/(sw·D) 严格一致 ===');
// 取光轴上一点，构造垂直于光轴的平面 y 方向偏移，验证切向密度
let classicMaxErr = 0;
for (const tilt of [15, 30, 45, 60, 80]) {
  const opt = new CameraOptics(MODEL, { cx: 0, cy: 6, cz: 0, azimuthDeg: 0, tiltDeg: tilt });
  const T = (tilt * Math.PI) / 180;
  const g = 6 / Math.tan(T);
  const d = opt.densityAt(0, -g);
  // 切向（垂直于视线的水平分量）对应经典"垂直光轴面"密度
  const classic = opt.classicFormulaPpm(d.slantM);
  const err = Math.abs(d.ppmTangent - classic) / classic;
  classicMaxErr = Math.max(classicMaxErr, err);
  console.log(`俯角 ${tilt}° 斜距 ${d.slantM.toFixed(2)}m 切向 ${d.ppmTangent.toFixed(1)} vs 经典 ${classic.toFixed(1)}  误差 ${(err * 100).toFixed(3)}%`);
}
console.log(`—— 与经典公式最大偏差：${(classicMaxErr * 100).toFixed(3)}%${classicMaxErr < 0.03 ? ' ✅' : ' ❌'}\n`);

console.log('=== 3) 平面近似的系统性偏差（说明为何必须用雅可比）===');
for (const tilt of [15, 30, 45, 60]) {
  const opt = new CameraOptics(MODEL, { cx: 0, cy: 6, cz: 0, azimuthDeg: 0, tiltDeg: tilt });
  const g = 6 / Math.tan((tilt * Math.PI) / 180);
  const d = opt.densityAt(0, -g);
  const classic = opt.classicFormulaPpm(d.slantM);
  const num = numeric(opt, 0, -g, 0);
  const groundTruth = Math.min(num.ppmR, num.ppmT);
  const approxErr = Math.abs(classic - groundTruth) / groundTruth;
  console.log(`俯角 ${tilt}° 经典斜距公式对地面有效密度的误差 ${(approxErr * 100).toFixed(1)}%（本实现误差 ${(Math.abs(d.ppm - groundTruth) / groundTruth * 100).toFixed(3)}%）`);
}
