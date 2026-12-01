// 三维视口控制器：自适应尺寸、简易轨道控制（旋转/平移/缩放）、射线拾取布点相机
import * as THREE from 'three';
import type { SceneHandles } from '../three/scene';

export interface ViewportController {
  resize: () => void;
  dispose: () => void;
  onPick: (cb: (placementId: string | null) => void) => void;
}

export function attachViewport(
  canvas: HTMLCanvasElement,
  handles: SceneHandles,
  orbitTarget?: THREE.Vector3,
): ViewportController {
  const { renderer, camera, scene } = handles;
  // 轨道旋转中心：优先用场景给定的观察目标（园区中心），否则取相机前方点
  const target = orbitTarget
    ? orbitTarget.clone()
    : camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(30).add(camera.position);

  const state = {
    mode: '' as '' | 'rotate' | 'pan',
    lastX: 0,
    lastY: 0,
    spherical: new THREE.Spherical().setFromVector3(
      camera.position.clone().sub(target),
    ),
  };

  const pickCb: ((id: string | null) => void)[] = [];
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();

  function resize(): void {
    const w = canvas.clientWidth || 800;
    const h = canvas.clientHeight || 600;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function applySpherical(): void {
    state.spherical.phi = THREE.MathUtils.clamp(state.spherical.phi, 0.15, Math.PI / 2 - 0.03);
    state.spherical.radius = THREE.MathUtils.clamp(state.spherical.radius, 8, 600);
    camera.position.setFromSpherical(state.spherical).add(target);
    camera.lookAt(target);
  }

  function onDown(e: PointerEvent): void {
    canvas.setPointerCapture(e.pointerId);
    state.mode = e.button === 2 || e.shiftKey ? 'pan' : 'rotate';
    state.lastX = e.clientX;
    state.lastY = e.clientY;
  }

  function onMove(e: PointerEvent): void {
    if (!state.mode) return;
    const dx = e.clientX - state.lastX;
    const dy = e.clientY - state.lastY;
    state.lastX = e.clientX;
    state.lastY = e.clientY;
    if (state.mode === 'rotate') {
      state.spherical.theta -= dx * 0.006;
      state.spherical.phi -= dy * 0.006;
      applySpherical();
    } else {
      const panScale = state.spherical.radius * 0.0016;
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1);
      target.addScaledVector(right, -dx * panScale);
      target.addScaledVector(up, dy * panScale);
      applySpherical();
    }
  }

  function onUp(e: PointerEvent): void {
    state.mode = '';
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  }

  function onWheel(e: WheelEvent): void {
    e.preventDefault();
    state.spherical.radius *= 1 + Math.sign(e.deltaY) * 0.08;
    applySpherical();
  }

  function onClick(e: MouseEvent): void {
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(scene.children, true);
    let found: string | null = null;
    for (const hit of hits) {
      let obj: THREE.Object3D | null = hit.object;
      while (obj) {
        if (obj.userData.placementId) {
          found = obj.userData.placementId as string;
          break;
        }
        obj = obj.parent;
      }
      if (found) break;
    }
    for (const cb of pickCb) cb(found);
  }

  function onContext(e: Event): void {
    e.preventDefault();
  }

  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('click', onClick);
  canvas.addEventListener('contextmenu', onContext);
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  let raf = 0;
  const loop = () => {
    renderer.render(scene, camera);
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);

  return {
    resize,
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('click', onClick);
      canvas.removeEventListener('contextmenu', onContext);
    },
    onPick(cb) {
      pickCb.push(cb);
    },
  };
}
