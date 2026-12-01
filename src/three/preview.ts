// 单相机画面预览：从该相机位姿渲染园区场景到离屏 target，
// 再降采样回贴产生像素化效果（模拟实际分辨率下的可辨识度）
import * as THREE from 'three';
import type { CameraPlacement, CameraModel, Footprint } from '../types';
import { DEG2RAD } from '../core/geometry';

export interface PreviewOptions {
  width: number;
  height: number;
  /** 像素化块尺寸（输出画面像素），0 关闭 */
  pixelBlock: number;
  nightMode: boolean;
}

export class CameraPreviewRenderer {
  private readonly cam: THREE.PerspectiveCamera;
  private readonly target: THREE.WebGLRenderTarget;
  private readonly lowTarget: THREE.WebGLRenderTarget;
  private readonly quadScene: THREE.Scene;
  private readonly quadCam: THREE.OrthographicCamera;
  private readonly quad: THREE.Mesh;
  private readonly nightTint: THREE.Color;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
  ) {
    this.cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 500);
    // 预览独立补光，避免主场景阴影/雾导致画面发暗
    scene.add(new THREE.HemisphereLight(0xffffff, 0x9fb3c8, 1.1));
    const key = new THREE.DirectionalLight(0xffffff, 0.9);
    key.position.set(40, 70, 30);
    scene.add(key);
    this.target = new THREE.WebGLRenderTarget(640, 360, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.lowTarget = new THREE.WebGLRenderTarget(160, 90, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
    });
    this.quadScene = new THREE.Scene();
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.MeshBasicMaterial({ map: this.target.texture }),
    );
    this.quadScene.add(this.quad);
    this.nightTint = new THREE.Color(0x2a3d66);
  }

  configure(placement: CameraPlacement, model: CameraModel): void {
    const A = placement.azimuthDeg * DEG2RAD;
    const T = placement.tiltDeg * DEG2RAD;
    const d = new THREE.Vector3(
      -Math.sin(A) * Math.cos(T),
      -Math.sin(T),
      -Math.cos(A) * Math.cos(T),
    );
    this.cam.position.set(
      placement.position.x,
      placement.position.y,
      placement.position.z,
    );
    this.cam.lookAt(this.cam.position.clone().add(d));
    const hfov =
      2 * Math.atan(model.sensorWidthMm / (2 * placement.focalMm));
    this.cam.fov = (2 * Math.atan(model.sensorHeightMm / (2 * placement.focalMm))) / DEG2RAD;
    this.cam.aspect = model.resolutionW / model.resolutionH;
    this.cam.updateProjectionMatrix();
    void hfov;
  }

  /**
   * 渲染一帧到调用方提供的 2D canvas。
   * 像素化：先把场景渲染到高分辨率 target，再以低分辨率 target 降采样，
   * 最后用 Nearest 放大回目标 canvas。
   * 预览相机视角下隐藏所有布点 glyph（避免镜头/球罩遮挡自身画面）。
   */
  render(
    outCanvas: HTMLCanvasElement,
    footprints: Footprint[],
    opts: PreviewOptions,
  ): void {
    const { width, height, pixelBlock, nightMode } = opts;
    outCanvas.width = width;
    outCanvas.height = height;

    // 隐藏布点模型（glyph 组上带 placementId 标记）
    const hidden: THREE.Object3D[] = [];
    this.scene.traverse((o) => {
      if (o.userData.placementId && o.visible) {
        o.visible = false;
        hidden.push(o);
      }
    });

    // 离屏渲染场景
    const prevBg = this.scene.background;
    if (nightMode) this.scene.background = this.nightTint;
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(this.scene, this.cam);
    this.renderer.setRenderTarget(null);
    this.scene.background = prevBg;
    for (const o of hidden) o.visible = true;

    const ctx = outCanvas.getContext('2d');
    if (!ctx) return;

    if (pixelBlock <= 1) {
      // 直接 blit
      const buf = new Uint8Array(width * height * 4);
      this.readTargetToBuffer(this.target, width, height, buf);
      const img = new ImageData(new Uint8ClampedArray(buf.buffer), width, height);
      ctx.putImageData(img, 0, 0);
      return;
    }

    // 降采样：把高 target 内容以 Nearest 画到低 target
    const lowW = Math.max(2, Math.round(width / pixelBlock));
    const lowH = Math.max(2, Math.round(height / pixelBlock));
    this.lowTarget.setSize(lowW, lowH);
    const postMat = this.quad.material as THREE.MeshBasicMaterial;
    postMat.map = this.target.texture;
    this.renderer.setRenderTarget(this.lowTarget);
    this.renderer.render(this.quadScene, this.quadCam);
    this.renderer.setRenderTarget(null);

    const buf = new Uint8Array(lowW * lowH * 4);
    this.readTargetToBuffer(this.lowTarget, lowW, lowH, buf);
    // 先清画布，再用关闭平滑的放大绘制实现块状像素
    const tmp = document.createElement('canvas');
    tmp.width = lowW;
    tmp.height = lowH;
    tmp.getContext('2d')!.putImageData(
      new ImageData(new Uint8ClampedArray(buf.buffer), lowW, lowH),
      0,
      0,
    );
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(tmp, 0, 0, width, height);
    void footprints;
  }

  private readTargetToBuffer(
    rt: THREE.WebGLRenderTarget,
    w: number,
    h: number,
    buf: Uint8Array,
  ): void {
    const prev = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(rt);
    this.renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);
    this.renderer.setRenderTarget(prev);
    // WebGL 像素原点在左下，翻转到画布左上
    const row = w * 4;
    const tmp = new Uint8Array(row);
    for (let y = 0; y < h / 2; y++) {
      const a = y * row;
      const b = (h - 1 - y) * row;
      tmp.set(buf.subarray(a, a + row));
      buf.copyWithin(a, b, b + row);
      buf.set(tmp, b);
    }
  }

  dispose(): void {
    this.target.dispose();
    this.lowTarget.dispose();
    this.quad.geometry.dispose();
    (this.quad.material as THREE.Material).dispose();
  }
}
