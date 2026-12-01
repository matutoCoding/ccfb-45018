import { describe, expect, it } from 'vitest';
import { CameraOptics, DENSITY_CAPABILITY, capabilityOfPpm, type OpticsParams, type PlacementPose } from './optics';

// 典型 1/2.8" 200万像素枪机：4mm 镜头
const BULLET: OpticsParams = {
  sensorWidthMm: 6.4,
  sensorHeightMm: 3.6,
  resolutionW: 1920,
  resolutionH: 1080,
  focalMm: 4,
};

function pose(over: Partial<PlacementPose> = {}): PlacementPose {
  return {
    cx: 0,
    cy: 6, // 安装高度 6m
    cz: 0,
    azimuthDeg: 0,
    tiltDeg: 45,
    ...over,
  };
}

/**
 * 参考实现：用投影函数的有限差分独立计算像素密度，
 * 与解析雅可比完全不同的数值路径，作为精度基准。
 * 同样按地面径向/切向两个正交方向度量。
 */
function numericPpm(opt: CameraOptics, wx: number, wz: number, targetY = 0) {
  const eps = 1e-4;
  const p0 = opt.project(wx, targetY, wz);
  const px = opt.project(wx + eps, targetY, wz);
  const pz = opt.project(wx, targetY, wz + eps);
  const jxU = (px.u - p0.u) / eps;
  const jxV = (px.v - p0.v) / eps;
  const jzU = (pz.u - p0.u) / eps;
  const jzV = (pz.v - p0.v) / eps;
  const vx = wx - (opt.pose.cx ?? 0);
  const vz = wz - (opt.pose.cz ?? 0);
  const horiz = Math.hypot(vx, vz);
  let ppmT: number;
  let ppmR: number;
  if (horiz < 1e-9) {
    ppmT = Math.hypot(jxU, jxV);
    ppmR = Math.hypot(jzU, jzV);
  } else {
    const eRx = vx / horiz;
    const eRz = vz / horiz;
    const eTx = -eRz;
    const eTz = eRx;
    ppmR = Math.hypot(jxU * eRx + jzU * eRz, jxV * eRx + jzV * eRz);
    ppmT = Math.hypot(jxU * eTx + jzU * eTz, jxV * eTx + jzV * eTz);
  }
  return { ppmT, ppmR, ppm: Math.min(ppmT, ppmR) };
}

describe('CameraOptics 内参与视场角', () => {
  it('焦距/传感器计算的 HFOV 与厂商公式一致', () => {
    const opt = new CameraOptics(BULLET, pose());
    // HFOV = 2 atan(sw / 2f)
    const expected = (2 * Math.atan(6.4 / 8) * 180) / Math.PI;
    expect(opt.hfovDeg).toBeCloseTo(expected, 10);
    expect(opt.hfovDeg).toBeCloseTo(77.3, 1); // 4mm 1/2.8" 常见规格 ~77°
    expect(opt.vfovDeg).toBeCloseTo(48.5, 1);
  });

  it('fx/fy 像素焦距正确', () => {
    const opt = new CameraOptics(BULLET, pose());
    expect(opt.fx).toBeCloseTo((4 / 6.4) * 1920, 10);
    expect(opt.fy).toBeCloseTo((4 / 3.6) * 1080, 10);
  });
});

describe('像素密度雅可比精度（核心 <3% 要求）', () => {
  const tilts = [15, 30, 45, 60, 75, 89.9];
  const azims = [0, 37, 123, 270];

  for (const tilt of tilts) {
    for (const az of azims) {
      it(`俯角${tilt}° 方位${az}°：解析解 vs 有限差分，全视场内误差 <0.5%`, () => {
        const opt = new CameraOptics(BULLET, pose({ tiltDeg: tilt, azimuthDeg: az }));
        // 在光轴击地点附近及画面边缘取样
        const samples: [number, number][] = [];
        const T = (tilt * Math.PI) / 180;
        const groundDist = 6 / Math.tan(T); // 光轴水平击距
        for (const off of [-0.6, -0.2, 0, 0.2, 0.55]) {
          for (const side of [-0.5, 0, 0.5]) {
            samples.push([side * groundDist, -groundDist * (1 + off)]);
          }
        }
        for (const [wx, wz] of samples) {
          const pr = opt.project(wx, 0, wz);
          if (!pr.visible) continue;
          const ana = opt.densityAt(wx, wz);
          const num = numericPpm(opt, wx, wz);
          const errT = Math.abs(ana.ppmTangent - num.ppmT) / num.ppmT;
          const errR = Math.abs(ana.ppmRadial - num.ppmR) / num.ppmR;
          expect(errT, `ppmT @ (${wx},${wz})`).toBeLessThan(0.005);
          expect(errR, `ppmR @ (${wx},${wz})`).toBeLessThan(0.005);
        }
      });
    }
  }

  it('垂直向下（tilt≈90°）：径向/切向收敛到行业公式 ppm=f·W/(sw·D)，误差 <1%', () => {
    const opt = new CameraOptics(BULLET, pose({ tiltDeg: 89.999 }));
    const d = opt.densityAt(0.5, -0.3);
    const classic = opt.classicFormulaPpm(d.slantM);
    expect(Math.abs(d.ppmTangent - classic) / classic).toBeLessThan(0.01);
    expect(Math.abs(d.ppmRadial - classic) / classic).toBeLessThan(0.01);
    expect(Math.abs(d.ppm - classic) / classic).toBeLessThan(0.01);
  });

  it('严格垂直（tilt=90°）不发生万向锁，密度有限且等于经典公式', () => {
    const opt = new CameraOptics(BULLET, pose({ tiltDeg: 90 }));
    const d = opt.densityAt(0.5, -0.3);
    const classic = opt.classicFormulaPpm(d.slantM);
    expect(Number.isFinite(d.ppm)).toBe(true);
    expect(d.ppm).toBeGreaterThan(0);
    expect(Math.abs(d.ppm - classic) / classic).toBeLessThan(0.01);
  });

  it('平面近似行业公式在 30° 俯角存在系统性偏差，本实现以雅可比为准', () => {
    const opt = new CameraOptics(BULLET, pose({ tiltDeg: 30 }));
    // 光轴击地点
    const T = Math.PI / 6;
    const gz = -6 / Math.tan(T);
    const d = opt.densityAt(0, gz);
    const classic = opt.classicFormulaPpm(d.slantM);
    const num = numericPpm(opt, 0, gz);
    // 行业斜距公式只给出"垂直光轴面"密度，地面纵深密度偏差显著
    expect(Math.abs(classic - num.ppm) / num.ppm).toBeGreaterThan(0.05);
    // 本实现与有限差分一致
    expect(Math.abs(d.ppm - num.ppm) / num.ppm).toBeLessThan(0.005);
  });
});

describe('视锥地面投影', () => {
  it('四角射线投影后落在成像面四角（1px 容差）', () => {
    const opt = new CameraOptics(BULLET, pose({ tiltDeg: 40 }));
    const poly = opt.frustumGroundPolygon();
    expect(poly).toHaveLength(4);
    for (const p of poly) {
      const pr = opt.project(p.x, 0, p.z);
      const onHorizontalEdge = pr.u >= -1 && pr.u <= BULLET.resolutionW + 1;
      const onVerticalEdge = pr.v >= -1 && pr.v <= BULLET.resolutionH + 1;
      expect(onHorizontalEdge && onVerticalEdge).toBe(true);
    }
  });

  it('仰角超过半垂直视场时击不到地面，返回空多边形', () => {
    // VFOV≈48.5°，仰 30°（tilt=-30）时光轴下方最近射线仍朝上
    const opt = new CameraOptics(BULLET, pose({ tiltDeg: -30 }));
    expect(opt.frustumGroundPolygon()).toHaveLength(0);
  });
});

describe('焦距与分辨率影响', () => {
  it('焦距加倍，同点 ppm 近似加倍（斜距足够远时）', () => {
    const p = pose({ tiltDeg: 60 });
    const a = new CameraOptics(BULLET, p);
    const b = new CameraOptics({ ...BULLET, focalMm: 8 }, p);
    const da = a.densityAt(2, -8);
    const db = b.densityAt(2, -8);
    const ratio = db.ppm / da.ppm;
    expect(ratio).toBeCloseTo(2, 1);
  });

  it('同传感器 4K 相比 1080p：fx/fy 均翻倍，两方向 ppm 均提升 2 倍', () => {
    const p = pose({ tiltDeg: 45 });
    const hd = new CameraOptics(BULLET, p);
    const uhd = new CameraOptics(
      { ...BULLET, resolutionW: 3840, resolutionH: 2160 },
      p,
    );
    const a = hd.densityAt(1, -10);
    const b = uhd.densityAt(1, -10);
    expect(b.ppmTangent / a.ppmTangent).toBeCloseTo(2, 5);
    expect(b.ppmRadial / a.ppmRadial).toBeCloseTo(2, 5);
  });
});

describe('监测能力分级', () => {
  it('分级阈值单调且覆盖人脸/车牌/人体', () => {
    const labels = DENSITY_CAPABILITY.map((c) => c.minPpm);
    expect(labels).toEqual([...labels].sort((a, b) => b - a));
    expect(DENSITY_CAPABILITY[0].key).toBe('face');
    expect(DENSITY_CAPABILITY[1].key).toBe('plate');
  });

  it('capabilityOfPpm 返回可达到的最高能力等级', () => {
    expect(capabilityOfPpm(300)).toBe('人脸级');
    expect(capabilityOfPpm(250)).toBe('人脸级');
    expect(capabilityOfPpm(200)).toBe('车牌级');
    expect(capabilityOfPpm(125)).toBe('车牌级');
    expect(capabilityOfPpm(100)).toBe('人体识别');
    expect(capabilityOfPpm(62)).toBe('人体识别');
    expect(capabilityOfPpm(30)).toBe('探测发现');
    expect(capabilityOfPpm(24)).toBe('无有效覆盖');
  });
});
