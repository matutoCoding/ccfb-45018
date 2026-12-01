// DXF 导入：dxf-parser 解析后按图层映射为 Footprint
// 图层名约定（大小写不敏感）：
//   BUILDING/建筑 → building；WALL/围墙 → wall；TREE/树木 → tree；GATE/门岗 → building
// 高度来源优先级：实体 elevation(组码38) > 图层默认高度表 > 类型缺省值
import DxfParser from 'dxf-parser';
import type { Footprint, FootprintKind } from '../types';

const LAYER_KIND: Record<string, FootprintKind> = {
  building: 'building',
  建筑: 'building',
  wall: 'wall',
  围墙: 'wall',
  tree: 'tree',
  树木: 'tree',
  gate: 'building',
  门岗: 'building',
  other: 'other',
};

const DEFAULT_HEIGHT: Record<FootprintKind, number> = {
  building: 10,
  wall: 2.5,
  tree: 6,
  other: 3,
};

export interface DxfImportResult {
  footprints: Footprint[];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  warnings: string[];
}

interface DxfEntity {
  type: string;
  layer?: string;
  elevation?: number;
  vertices?: { x: number; y: number; z?: number }[];
  closed?: boolean;
  center?: { x: number; y: number };
  radius?: number;
  startPoint?: { x: number; y: number };
  endPoint?: { x: number; y: number };
}

function kindOfLayer(layerName = ''): FootprintKind {
  const key = layerName.trim().toLowerCase();
  return LAYER_KIND[key] ?? 'other';
}

let uid = 0;
function nextId(kind: string): string {
  uid += 1;
  return `dxf-${kind}-${uid}`;
}

/** 圆转 16 边多边形（树木冠幅） */
function circlePolygon(cx: number, cy: number, r: number, seg = 16) {
  const pts: { x: number; z: number }[] = [];
  for (let i = 0; i < seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    pts.push({ x: cx + Math.cos(a) * r, z: cy + Math.sin(a) * r });
  }
  return pts;
}

export function parseDxf(text: string): DxfImportResult {
  const parser = new DxfParser();
  const doc = parser.parseSync(text) as unknown as {
    entities?: DxfEntity[];
  };
  const warnings: string[] = [];
  const footprints: Footprint[] = [];
  const bounds = {
    minX: Infinity,
    maxX: -Infinity,
    minZ: Infinity,
    maxZ: -Infinity,
  };

  const ingest = (pts: { x: number; z: number }[], ent: DxfEntity, kind: FootprintKind, name: string) => {
    if (pts.length < 3) {
      warnings.push(`忽略顶点不足的实体：图层 ${ent.layer ?? '?'}`);
      return;
    }
    const heightM =
      typeof ent.elevation === 'number' && ent.elevation > 0
        ? ent.elevation
        : DEFAULT_HEIGHT[kind];
    footprints.push({
      id: nextId(kind),
      kind,
      name,
      points: pts,
      heightM,
      ...(kind === 'tree' ? { opacity: 0.9 } : {}),
    });
    for (const p of pts) {
      bounds.minX = Math.min(bounds.minX, p.x);
      bounds.maxX = Math.max(bounds.maxX, p.x);
      bounds.minZ = Math.min(bounds.minZ, p.z);
      bounds.maxZ = Math.max(bounds.maxZ, p.z);
    }
  };

  for (const ent of doc.entities ?? []) {
    const kind = kindOfLayer(ent.layer);
    if (ent.type === 'LWPOLYLINE' || ent.type === 'POLYLINE') {
      const pts = (ent.vertices ?? []).map((v) => ({ x: v.x, z: v.y }));
      ingest(pts, ent, kind, `${ent.layer ?? '轮廓'}-${footprints.length + 1}`);
    } else if (ent.type === 'CIRCLE' && ent.center && ent.radius) {
      ingest(
        circlePolygon(ent.center.x, ent.center.y, ent.radius),
        ent,
        kind === 'other' ? 'tree' : kind,
        `${ent.layer ?? '圆形'}-${footprints.length + 1}`,
      );
    } else if (ent.type === 'LINE' && ent.startPoint && ent.endPoint) {
      // 单线无法成面，按零宽度墙处理为两点（上层会过滤 <3 点），此处仅警告
      warnings.push('检测到独立 LINE，未形成闭合面，已跳过（请在 CAD 中闭合为多段线）');
    }
  }

  if (!footprints.length) {
    warnings.push('DXF 中未识别到闭合多段线或圆，请检查图层命名（BUILDING/WALL/TREE/GATE）');
  }
  if (!Number.isFinite(bounds.minX)) {
    Object.assign(bounds, { minX: -50, maxX: 50, minZ: -50, maxZ: 50 });
  } else {
    // 外扩 5m 余量
    bounds.minX -= 5;
    bounds.maxX += 5;
    bounds.minZ -= 5;
    bounds.maxZ += 5;
  }
  return { footprints, bounds, warnings };
}
