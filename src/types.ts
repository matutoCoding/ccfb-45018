// 全局数据模型与类型定义

/** 相机类型：枪机（固定焦距/方向）或球机（PTZ，可调焦距与云台） */
export type CameraKind = 'bullet' | 'ptz';

/** 传感器与镜头参数（摄像机库条目） */
export interface CameraModel {
  id: string;
  name: string;
  kind: CameraKind;
  /** 图像传感器宽度，毫米 */
  sensorWidthMm: number;
  /** 图像传感器高度，毫米 */
  sensorHeightMm: number;
  /** 水平像素数 */
  resolutionW: number;
  /** 垂直像素数 */
  resolutionH: number;
  /** 枪机：固定焦距 mm；球机：最广焦距 mm（变焦广角端） */
  focalMinMm: number;
  /** 最长焦距 mm（长焦端，枪机与 focalMinMm 相同） */
  focalMaxMm: number;
  /** 红外补光有效距离，米；0 表示无红外/不支持夜视 */
  irDistanceM: number;
  /** 设备单价，元 */
  unitPrice: number;
  /** 安装辅材/支架单价，元 */
  mountPrice: number;
  manufacturer?: string;
  note?: string;
}

/** 三维位置/姿态统一使用世界坐标，单位米，Y 轴向上 */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** 布点实例：园区中的一台已部署相机 */
export interface CameraPlacement {
  id: string;
  modelId: string;
  /** 相机光学中心位置（含安装高度） */
  position: Vec3;
  /** 朝向角，度：绕 Y 轴，0 = 朝 -Z（three.js 默认），顺时针为正 */
  azimuthDeg: number;
  /** 俯角，度：光轴相对水平面的下倾角，0 水平、90 垂直向下 */
  tiltDeg: number;
  /** 当前使用焦距 mm（球机可在 min/max 间变化） */
  focalMm: number;
  /** 球机巡航：参与覆盖分析的焦距档位；空则只用 focalMm */
  patrolFocalsMm?: number[];
  enabled: boolean;
  label?: string;
}

/** 园区障碍物类型 */
export type FootprintKind = 'building' | 'tree' | 'wall' | 'other';

/** 带高度的底面拉伸体（DXF 导入或手工绘制均生成此结构） */
export interface Footprint {
  id: string;
  kind: FootprintKind;
  name: string;
  /** 底面多边形（XZ 平面，按顺序闭合），单位米 */
  points: { x: number; z: number }[];
  /** 拉伸高度，米 */
  heightM: number;
  /** 树木冠层通透比例 0~1：0 完全遮挡，1 完全不遮挡（冬季落叶近似） */
  opacity?: number;
}

/** 重点区域（覆盖合规判定用） */
export interface Zone {
  id: string;
  name: string;
  /** 多边形（XZ 平面） */
  points: { x: number; z: number }[];
  /** 要求的最低像素密度等级，ppm（像素/米） */
  requiredPpm: number;
  /** 判定目标高度，米：人脸/车牌通常取 1.5 / 0.6 */
  targetHeightM: number;
  /** 合规采样点达标比例阈值，默认 0.95 */
  passRatio?: number;
}

/** 园区工程 */
export interface CampusProject {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** 园区边界（米），网格与鸟瞰范围依据 */
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  footprints: Footprint[];
  placements: CameraPlacement[];
  zones: Zone[];
}

/** 像素密度等级（参考 EN 62676-4 / GB/T 31132 监测等级换算） */
export interface DensityBand {
  /** 等级标识 */
  key: string;
  label: string;
  /** 下限 ppm（含） */
  minPpm: number;
  /** 色带颜色（CSS hex） */
  color: string;
}

/** 应用设置 */
export interface AppSettings {
  id: 'singleton';
  /** 密度分级 */
  bands: DensityBand[];
  /** 覆盖分析网格间距，米 */
  gridSizeM: number;
  /** 默认安装高度，米 */
  defaultMountHeightM: number;
  /** 是否启用红外夜视模式分析 */
  nightMode: boolean;
  /** 合规达标比例默认值 */
  defaultPassRatio: number;
}

/** 单个地面网格单元的分析结果 */
export interface CellResult {
  /** 综合有效 ppm（水平/纵深取小者，全相机取最大） */
  ppm: number;
  /** 最佳相机的水平 ppm */
  ppmH: number;
  /** 最佳相机的纵深 ppm */
  ppmV: number;
  /** 提供该最佳覆盖的相机 id；空字符串=无覆盖 */
  cameraId: string;
  /** 是否被遮挡（视线被建筑/树木拦截） */
  occluded: boolean;
  /** 是否在红外距离之外（夜视模式下） */
  beyondIr: boolean;
  /** 是否处于某相机视锥内（不论遮挡） */
  inFrustum: boolean;
}

/** 重点区域合规结果 */
export interface ZoneCompliance {
  zoneId: string;
  zoneName: string;
  requiredPpm: number;
  sampled: number;
  passed: number;
  passRatio: number;
  threshold: number;
  compliant: boolean;
  /** 不达标样本位置（用于三维高亮，最多保留 200 个） */
  failPoints: { x: number; z: number; ppm: number }[];
}

/** Worker 返回的完整分析结果 */
export interface CoverageResult {
  version: number;
  analyzedAt: number;
  nightMode: boolean;
  gridSizeM: number;
  cols: number;
  rows: number;
  originX: number;
  originZ: number;
  /** 长度 cols*rows 的扁平结果数组 */
  cells: CellResult[];
  /** 每台相机的统计 */
  perCamera: CameraCoverageStat[];
  zoneCompliance: ZoneCompliance[];
  /** 分析耗时（Worker 内计时），毫秒 */
  elapsedMs: number;
  /** 参与分析的相机数量 */
  cameraCount: number;
}

export interface CameraCoverageStat {
  cameraId: string;
  /** 视锥覆盖网格数（含遮挡） */
  frustumCells: number;
  /** 无遮挡可见网格数 */
  visibleCells: number;
  /** 各密度等级可见面积，平方米，按 band key 索引 */
  areaByBand: Record<string, number>;
  /** 最大有效斜距，米 */
  maxSlantM: number;
  /** 夜视下红外距离外的网格数 */
  beyondIrCells: number;
}

/** 预览帧渲染请求（主线程渲染器执行） */
export interface PreviewRenderJob {
  placementId: string;
  width: number;
  height: number;
  /** 像素化块尺寸（屏幕像素），0 = 不做像素化 */
  pixelBlock: number;
}
