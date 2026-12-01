import { h } from '../dom';
import { store } from '../../store';
import { createScene, type SceneHandles } from '../../three/scene';
import { CameraPreviewRenderer } from '../../three/preview';

export function renderPreviewPage(root: HTMLElement): void {
  if (!store.project) return;

  let pixelBlock = 6;
  let disposed = false;

  const hiddenCanvas = h('canvas', { style: 'display:none' }) as HTMLCanvasElement;
  const hiddenHandles: SceneHandles = createScene(hiddenCanvas, store.project.bounds);
  hiddenHandles.setFootprints(store.project.footprints);
  hiddenHandles.setPlacements(
    store.project.placements,
    (id) => {
      const m = store.cameraModels.find((x) => x.id === id);
      return m ? { min: m.focalMinMm, max: m.focalMaxMm, kind: m.kind, sensorW: m.sensorWidthMm, sensorH: m.sensorHeightMm } : undefined;
    },
    null,
  );
  const preview = new CameraPreviewRenderer(hiddenHandles.renderer, hiddenHandles.scene);

  const grid = h('div', { class: 'preview-grid' });

  function renderCards(): void {
    grid.replaceChildren();
    if (!store.project) return;
    for (const p of store.project.placements) {
      const model = store.cameraModels.find((m) => m.id === p.modelId);
      if (!model) continue;
      const out = h('canvas') as HTMLCanvasElement;
      const head = h('div', { class: 'head' },
        h('span', {}, p.label ?? p.id),
        h('span', { class: `badge ${model.kind}` }, model.kind === 'ptz' ? '球机' : '枪机'),
      );
      const meta = h('div', { class: 'meta' },
        h('span', {}, `${model.resolutionW}×${model.resolutionH} · f=${p.focalMm}mm`),
        h('span', {}, `方位 ${p.azimuthDeg.toFixed(0)}° 俯 ${p.tiltDeg.toFixed(0)}°`),
      );
      const card = h('div', { class: 'preview-card' }, head, out, meta);
      grid.append(card);
      queueMicrotask(() => {
        if (disposed) return;
        preview.configure(p, model);
        preview.render(out, store.project!.footprints, {
          width: 320,
          height: Math.round((320 * model.resolutionH) / model.resolutionW),
          pixelBlock,
          nightMode: store.settings.nightMode,
        });
      });
    }
  }

  const blockSlider = h('input', {
    type: 'range', min: '1', max: '16', step: '1', value: pixelBlock,
    oninput: (e: Event) => {
      pixelBlock = Number((e.target as HTMLInputElement).value);
      readout.textContent = `${pixelBlock} px/块`;
      renderCards();
    },
  });
  const readout = h('span', { class: 'value-readout' }, `${pixelBlock} px/块`);

  const controls = h('div', { class: 'panel', style: 'margin-bottom:14px' },
    h('h2', {}, '实时画面预览'),
    h('p', { class: 'muted' }, '每个机位按真实内参/姿态离屏渲染三维园区，再降采样模拟实际画面的像素化效果。块越大表示远端目标可辨识度越低。'),
    h('div', { class: 'row' },
      h('span', {}, '像素化强度：'),
      blockSlider,
      readout,
      h('span', { class: 'spacer' }),
      h('button', { onclick: () => renderCards() }, '刷新全部画面'),
      h('label', { class: 'check-line', style: 'margin:0' },
        h('input', {
          type: 'checkbox',
          checked: store.settings.nightMode,
          onchange: (e: Event) => {
            void store.saveSettings({ nightMode: (e.target as HTMLInputElement).checked }).then(renderCards);
          },
        }),
        h('span', {}, '夜间着色'),
      ),
    ),
  );

  renderCards();
  root.replaceChildren(h('div', {}, controls, grid, hiddenCanvas));

  new MutationObserver(() => {
    if (!root.isConnected && !disposed) {
      disposed = true;
      preview.dispose();
      hiddenHandles.dispose();
    }
  }).observe(document.body, { childList: true, subtree: true });
}
