// three.js 三维园区场景：地形网格、拉伸建筑/围墙/树木、相机模型与视锥、密度色带
import * as THREE from 'three';
import type {
  CameraPlacement,
  CoverageResult,
  Footprint,
  Zone,
} from '../types';
import { DEFAULT_BANDS } from '../core/optics';
import { DEG2RAD } from '../core/geometry';

const KIND_COLOR: Record<Footprint['kind'], number> = {
  building: 0x9aa7b8,
  wall: 0xb08968,
  tree: 0x3f7d4e,
  other: 0x8d99ae,
};

export interface SceneHandles {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  coverageMesh: THREE.Mesh;
  /** 轨道控制器应围绕旋转的目标点（园区中心） */
  orbitTarget: THREE.Vector3;
  setCoverage: (r: CoverageResult | null, bands: typeof DEFAULT_BANDS) => void;
  setFootprints: (fps: Footprint[]) => void;
  setPlacements: (
    placements: CameraPlacement[],
    modelFocal: (id: string) =>
      | { min: number; max: number; kind: string; sensorW: number; sensorH: number }
      | undefined,
    selectedId: string | null,
  ) => void;
  setZones: (zones: Zone[], compliance: CoverageResult['zoneCompliance']) => void;
  focusPlacement: (id: string) => void;
  dispose: () => void;
}

function makeFootprintMesh(fp: Footprint): THREE.Object3D {
  const shape = new THREE.Shape();
  fp.points.forEach((p, i) => {
    // Shape 在 XY 平面，最后旋转到 XZ；这里先按 (x, -z) 映射
    if (i === 0) shape.moveTo(p.x, -p.z);
    else shape.lineTo(p.x, -p.z);
  });
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: fp.heightM,
    bevelEnabled: false,
  });
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshStandardMaterial({
    color: KIND_COLOR[fp.kind],
    roughness: 0.85,
    metalness: 0.05,
    transparent: fp.kind === 'tree',
    opacity: fp.kind === 'tree' ? 0.75 : 1,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = fp.id;
  mesh.userData.footprintId = fp.id;
  if (fp.kind === 'tree') {
    // 树冠加一个略深的顶面球感：边线
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geo),
      new THREE.LineBasicMaterial({ color: 0x2d5a38 }),
    );
    mesh.add(edges);
  }
  return mesh;
}

/** 由方位角/俯角生成相机局部基（与 core/optics 保持同一约定） */
function poseBasis(azimuthDeg: number, tiltDeg: number) {
  const A = azimuthDeg * DEG2RAD;
  const T = tiltDeg * DEG2RAD;
  const d = new THREE.Vector3(
    -Math.sin(A) * Math.cos(T),
    -Math.sin(T),
    -Math.cos(A) * Math.cos(T),
  );
  const r = new THREE.Vector3(Math.cos(A), 0, -Math.sin(A));
  const up = new THREE.Vector3().crossVectors(r, d);
  // three.js 相机/物体看向自身 -Z，故旋转矩阵第三列取 -d
  const m = new THREE.Matrix4().makeBasis(r, up, d.clone().negate());
  return new THREE.Quaternion().setFromRotationMatrix(m);
}

function makeCameraGlyph(kind: string): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.35, 0.25, 0.5),
    new THREE.MeshStandardMaterial({ color: kind === 'ptz' ? 0x264653 : 0x2a2a2a, roughness: 0.5 }),
  );
  body.position.z = -0.1;
  g.add(body);
  const lens = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.13, 0.18, 16),
    new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.2, metalness: 0.4 }),
  );
  lens.rotation.x = Math.PI / 2;
  lens.position.z = -0.42;
  g.add(lens);
  if (kind === 'ptz') {
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 16, 12),
      new THREE.MeshStandardMaterial({ color: 0x264653, transparent: true, opacity: 0.85 }),
    );
    dome.position.y = 0.05;
    g.add(dome);
  }
  // 支架杆
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.04, 0.04, 1, 8),
    new THREE.MeshStandardMaterial({ color: 0x555555 }),
  );
  pole.position.y = -0.6;
  g.add(pole);
  return g;
}

function makeFrustum(hfovDeg: number, vfovDeg: number, length: number): THREE.LineSegments {
  const hw = Math.tan((hfovDeg / 2) * DEG2RAD) * length;
  const hh = Math.tan((vfovDeg / 2) * DEG2RAD) * length;
  const p = [
    new THREE.Vector3(hw, hh, -length),
    new THREE.Vector3(-hw, hh, -length),
    new THREE.Vector3(-hw, -hh, -length),
    new THREE.Vector3(hw, -hh, -length),
  ];
  const verts: number[] = [];
  const line = (a: THREE.Vector3, b: THREE.Vector3) => verts.push(a.x, a.y, a.z, b.x, b.y, b.z);
  // 远端矩形
  line(p[0], p[1]);
  line(p[1], p[2]);
  line(p[2], p[3]);
  line(p[3], p[0]);
  // 顶点四条边
  for (const q of p) line(new THREE.Vector3(0, 0, 0), q);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  return new THREE.LineSegments(
    geo,
    new THREE.LineBasicMaterial({ color: 0x4cc9f0, transparent: true, opacity: 0.55 }),
  );
}

export function createScene(canvas: HTMLCanvasElement, bounds: {
  minX: number; maxX: number; minZ: number; maxZ: number;
}): SceneHandles {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xe9ecef);
  // 雾距按园区尺度外推，避免俯瞰机位（距中心约 1.5 倍跨度）整园被雾吞掉
  const sceneSpan = Math.max(
    bounds.maxX - bounds.minX,
    bounds.maxZ - bounds.minZ,
  );
  scene.fog = new THREE.Fog(0xe9ecef, sceneSpan * 2.2, sceneSpan * 6);

  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1200);
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cz = (bounds.minZ + bounds.maxZ) / 2;
  // 按园区尺寸反推俯瞰机位，保证整个园区入画
  const span = Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ);
  const dist = span * 1.15;
  camera.position.set(cx + dist * 0.55, dist * 0.85, cz + dist * 0.75);
  camera.lookAt(cx, 0, cz);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  renderer.shadowMap.enabled = true;

  // 光照
  scene.add(new THREE.AmbientLight(0xffffff, 0.55));
  const sun = new THREE.DirectionalLight(0xffffff, 1.1);
  sun.position.set(60, 90, 40);
  sun.castShadow = true;
  scene.add(sun);

  // 地面
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(bounds.maxX - bounds.minX + 20, bounds.maxZ - bounds.minZ + 20),
    new THREE.MeshStandardMaterial({ color: 0xd8e2dc, roughness: 1 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(cx, -0.02, cz);
  ground.receiveShadow = true;
  scene.add(ground);

  // 网格辅助
  const grid = new THREE.GridHelper(
    Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) + 20,
    24,
    0x94a3b8,
    0xcbd5e1,
  );
  grid.position.set(cx, 0.01, cz);
  scene.add(grid);

  // 密度色带容器（整体在 footprint 之上一层）
  const coverageGeo = new THREE.BufferGeometry();
  const coverageMesh = new THREE.Mesh(
    coverageGeo,
    new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );
  coverageMesh.position.y = 0.12;
  coverageMesh.visible = false;
  coverageMesh.renderOrder = 10;
  coverageMesh.frustumCulled = false;
  scene.add(coverageMesh);

  const footprintGroup = new THREE.Group();
  scene.add(footprintGroup);
  const placementGroup = new THREE.Group();
  scene.add(placementGroup);
  const zoneGroup = new THREE.Group();
  scene.add(zoneGroup);

  const handles: SceneHandles = {
    scene,
    camera,
    renderer,
    coverageMesh,
    orbitTarget: new THREE.Vector3(cx, 0, cz),

    setCoverage(result, bands) {
      if (!result) {
        coverageMesh.visible = false;
        return;
      }
      const { cols, rows, originX, originZ, gridSizeM, cells } = result;
      // 每格两个三角形；按 ppm 命中色带
      const positions: number[] = [];
      const colors: number[] = [];
      const colorOf = (ppm: number) => {
        const band =
          bands.find((b) => ppm >= b.minPpm) ?? bands[bands.length - 1];
        return new THREE.Color(band.color);
      };
      const pushTri = (
        ax: number, az: number, bx: number, bz: number, dx2: number, dz2: number,
        c: THREE.Color,
      ) => {
        positions.push(ax, 0, az, bx, 0, bz, dx2, 0, dz2);
        for (let k = 0; k < 3; k++) colors.push(c.r, c.g, c.b);
      };
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          const cell = cells[j * cols + i];
          if (!cell.inFrustum) continue;
          const x0 = originX + i * gridSizeM;
          const z0 = originZ + j * gridSizeM;
          const x1 = x0 + gridSizeM;
          const z1 = z0 + gridSizeM;
          // 遮挡格用灰色斜线感：直接给暗色
          const c = cell.occluded
            ? new THREE.Color(0x4a4a4a)
            : cell.beyondIr && cell.cameraId === ''
              ? new THREE.Color(0x312e38)
              : colorOf(cell.ppm);
          // 顶点绕序需使法线朝 +Y（从上方可见）：逆时针（俯视视角）
          // 三角 1: (x0,z0)→(x0,z1)→(x1,z1)；三角 2: (x0,z0)→(x1,z1)→(x1,z0)
          pushTri(x0, z0, x0, z1, x1, z1, c);
          pushTri(x0, z0, x1, z1, x1, z0, c);
        }
      }
      coverageMesh.geometry.dispose();
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      geo.computeVertexNormals();
      coverageMesh.geometry = geo;
      coverageMesh.visible = true;
      coverageMesh.renderOrder = 10;
      coverageMesh.frustumCulled = false;
    },

    setFootprints(fps) {
      footprintGroup.clear();
      for (const fp of fps) footprintGroup.add(makeFootprintMesh(fp));
    },

    setPlacements(placements, modelFocal, selectedId) {
      placementGroup.clear();
      for (const p of placements) {
        if (!p.enabled) continue;
        const info = modelFocal(p.modelId);
        const group = new THREE.Group();
        const glyph = makeCameraGlyph(info?.kind ?? 'bullet');
        group.add(glyph);
        group.position.set(p.position.x, p.position.y, p.position.z);
        group.quaternion.copy(poseBasis(p.azimuthDeg, p.tiltDeg));
        group.userData.placementId = p.id;
        // 选中高亮环
        if (p.id === selectedId) {
          const ring = new THREE.Mesh(
            new THREE.TorusGeometry(0.6, 0.05, 8, 24),
            new THREE.MeshBasicMaterial({ color: 0xffd166 }),
          );
          ring.rotation.x = Math.PI / 2;
          ring.position.y = -0.2;
          group.add(ring);
        }
        // 视锥线（用真实传感器尺寸与当前焦距计算 HFOV/VFOV）
        if (info) {
          const f = p.focalMm;
          const hfov = (2 * Math.atan(info.sensorW / (2 * f)) * 180) / Math.PI;
          const vfov = (2 * Math.atan(info.sensorH / (2 * f)) * 180) / Math.PI;
          const frustum = makeFrustum(hfov, vfov, Math.min(40, info.max ? 25 : 18));
          frustum.userData.placementId = p.id;
          group.add(frustum);
        }
        placementGroup.add(group);
      }
    },

    setZones(zones, compliance) {
      zoneGroup.clear();
      const compById = new Map(compliance.map((c) => [c.zoneId, c]));
      for (const z of zones) {
        const shape = new THREE.Shape();
        z.points.forEach((p, i) => {
          if (i === 0) shape.moveTo(p.x, -p.z);
          else shape.lineTo(p.x, -p.z);
        });
        shape.closePath();
        const geo = new THREE.ShapeGeometry(shape);
        geo.rotateX(-Math.PI / 2);
        const comp = compById.get(z.id);
        const color = comp ? (comp.compliant ? 0x2a9d8f : 0xd7263d) : 0xe9c46a;
        const mesh = new THREE.Mesh(
          geo,
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.28, depthWrite: false }),
        );
        mesh.position.y = 0.08;
        zoneGroup.add(mesh);
        const edgePts = z.points.map((p) => new THREE.Vector3(p.x, 0.1, p.z));
        edgePts.push(new THREE.Vector3(z.points[0].x, 0.1, z.points[0].z));
        const lineGeo = new THREE.BufferGeometry().setFromPoints(edgePts);
        zoneGroup.add(
          new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color, linewidth: 2 })),
        );
      }
    },

    focusPlacement(id) {
      placementGroup.children.some((g) => {
        if (g.userData.placementId !== id) return false;
        const wp = new THREE.Vector3();
        g.getWorldPosition(wp);
        camera.position.set(wp.x + 18, wp.y + 14, wp.z + 20);
        camera.lookAt(wp);
        return true;
      });
    },

    dispose() {
      renderer.dispose();
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          const m = o.material;
          if (Array.isArray(m)) m.forEach((x) => x.dispose());
          else m.dispose();
        }
      });
    },
  };

  return handles;
}
