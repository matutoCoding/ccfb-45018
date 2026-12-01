// 点位清单与设备清单、预算汇总
import type {
  CameraModel,
  CameraPlacement,
  CoverageResult,
} from '../types';

export interface DeviceLine {
  modelId: string;
  modelName: string;
  kind: string;
  quantity: number;
  unitPrice: number;
  mountPrice: number;
  lineTotal: number;
}

export interface PlacementLine {
  placementId: string;
  label: string;
  modelName: string;
  position: string;
  azimuthDeg: number;
  tiltDeg: number;
  focalMm: number;
  irDistanceM: number;
  visibleCells: number;
  maxSlantM: number;
}

export interface BudgetSummary {
  devices: DeviceLine[];
  placements: PlacementLine[];
  deviceTotal: number;
  mountTotal: number;
  /** 施工/线缆/交换机等按设备主材比例估算，默认 35% */
  installationTotal: number;
  grandTotal: number;
  cameraCount: number;
}

const INSTALL_RATIO = 0.35;

export function buildBudget(
  placements: CameraPlacement[],
  models: CameraModel[],
  coverage: CoverageResult | null,
): BudgetSummary {
  const modelById = new Map(models.map((m) => [m.id, m]));
  const countByModel = new Map<string, number>();
  for (const p of placements) {
    if (!p.enabled) continue;
    countByModel.set(p.modelId, (countByModel.get(p.modelId) ?? 0) + 1);
  }

  const devices: DeviceLine[] = [];
  let deviceTotal = 0;
  let mountTotal = 0;
  for (const [modelId, quantity] of countByModel) {
    const m = modelById.get(modelId);
    if (!m) continue;
    const lineTotal = (m.unitPrice + m.mountPrice) * quantity;
    devices.push({
      modelId,
      modelName: m.name,
      kind: m.kind === 'ptz' ? '球机' : '枪机',
      quantity,
      unitPrice: m.unitPrice,
      mountPrice: m.mountPrice,
      lineTotal,
    });
    deviceTotal += m.unitPrice * quantity;
    mountTotal += m.mountPrice * quantity;
  }
  devices.sort((a, b) => b.quantity - a.quantity);

  const statById = new Map(coverage?.perCamera.map((s) => [s.cameraId, s]));
  const placementLines: PlacementLine[] = placements
    .filter((p) => p.enabled)
    .map((p) => {
      const m = modelById.get(p.modelId);
      const st = statById.get(p.id);
      return {
        placementId: p.id,
        label: p.label ?? p.id,
        modelName: m?.name ?? '（型号缺失）',
        position: `(${p.position.x.toFixed(1)}, ${p.position.y.toFixed(1)}, ${p.position.z.toFixed(1)})`,
        azimuthDeg: p.azimuthDeg,
        tiltDeg: p.tiltDeg,
        focalMm: p.focalMm,
        irDistanceM: m?.irDistanceM ?? 0,
        visibleCells: st?.visibleCells ?? 0,
        maxSlantM: st?.maxSlantM ?? 0,
      };
    });

  const installationTotal = Math.round(deviceTotal * INSTALL_RATIO);
  return {
    devices,
    placements: placementLines,
    deviceTotal,
    mountTotal,
    installationTotal,
    grandTotal: deviceTotal + mountTotal + installationTotal,
    cameraCount: placementLines.length,
  };
}

export function formatYuan(v: number): string {
  return `¥${v.toLocaleString('zh-CN')}`;
}
