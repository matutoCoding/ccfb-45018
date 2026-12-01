import { h, appendAll } from '../dom';
import { store } from '../../store';
import { toast, navigate } from '../../app';
import { createScene, type SceneHandles } from '../../three/scene';
import { attachViewport, type ViewportController } from '../viewport';
import type { CameraPlacement } from '../../types';

export function renderPlacementPage(root: HTMLElement): void {
  if (!store.project) return;
  let handles: SceneHandles | null = null;
  let controller: ViewportController | null = null;

  const canvas = h('canvas', { class: 'view3d' }) as HTMLCanvasElement;
  const viewport = h('div', { class: 'viewport panel', style: 'padding:0' }, canvas);

  function refresh3d(): void {
    if (!handles || !store.project) return;
    handles.setFootprints(store.project.footprints);
    handles.setPlacements(
      store.project.placements,
      (id) => {
        const m = store.cameraModels.find((x) => x.id === id);
        return m ? { min: m.focalMinMm, max: m.focalMaxMm, kind: m.kind, sensorW: m.sensorWidthMm, sensorH: m.sensorHeightMm } : undefined;
      },
      store.selectedPlacementId,
    );
    handles.setZones(store.project.zones, store.coverage?.zoneCompliance ?? []);
  }

  queueMicrotask(() => {
    if (!store.project) return;
    handles = createScene(canvas, store.project.bounds);
    controller = attachViewport(canvas, handles, handles.orbitTarget);
    refresh3d();
    controller.onPick((id) => {
      store.selectPlacement(id);
      renderEditor();
    });
  });

  const editor = h('div', { class: 'panel' });

  function slider(
    label: string,
    value: number,
    min: number,
    max: number,
    step: number,
    unit: string,
    onInput: (v: number) => void,
  ) {
    const readout = h('span', { class: 'value-readout' }, `${value.toFixed(step < 1 ? 1 : 0)}${unit}`);
    return h('label', { class: 'field' },
      h('span', {}, label, ' ', readout),
      h('input', {
        type: 'range',
        min, max, step, value,
        oninput: (e: Event) => {
          const v = Number((e.target as HTMLInputElement).value);
          onInput(v);
          readout.textContent = `${v.toFixed(step < 1 ? 1 : 0)}${unit}`;
        },
      }),
    );
  }

  function renderEditor(): void {
    editor.replaceChildren();
    const p: CameraPlacement | undefined = store.project?.placements.find(
      (x) => x.id === store.selectedPlacementId,
    );
    editor.append(h('h2', {}, '布点调机'));
    if (!p) {
      editor.append(
        h('p', { class: 'muted' }, '在三维视图中点击相机图标进行调机，或新增一个点位。'),
        h('button', {
          class: 'primary',
          onclick: async () => {
            const np = store.newPlacement();
            await store.upsertPlacement(np);
            store.selectPlacement(np.id);
            renderEditor();
            refresh3d();
          },
        }, '+ 新增点位'),
        h('h3', {}, `全部点位（${store.project?.placements.length ?? 0}）`),
        placementList(),
      );
      return;
    }
    const model = store.cameraModels.find((m) => m.id === p.modelId);
    const isPtz = model?.kind === 'ptz';

    const commit = async () => {
      await store.upsertPlacement({ ...p });
      refresh3d();
    };

    appendAll(editor,
      h('div', { class: 'row', style: 'justify-content:space-between' },
        h('strong', {}, p.label ?? '未命名点位'),
        h('span', { class: `badge ${model?.kind ?? 'bullet'}` }, model?.kind === 'ptz' ? '球机' : '枪机'),
      ),
      h('label', { class: 'field', style: 'margin-top:10px' },
        h('span', {}, '点位名称'),
        h('input', { value: p.label ?? '', oninput: (e: Event) => { p.label = (e.target as HTMLInputElement).value; void commit(); } }),
      ),
      h('label', { class: 'field' },
        h('span', {}, '摄像机型号'),
        h('select', {
          onchange: async (e: Event) => {
            p.modelId = (e.target as HTMLSelectElement).value;
            const m2 = store.cameraModels.find((x) => x.id === p.modelId);
            if (m2) p.focalMm = THREE_clamp(p.focalMm, m2.focalMinMm, m2.focalMaxMm);
            await commit();
            renderEditor();
          },
        }, ...store.cameraModels.map((m) =>
          h('option', { value: m.id, selected: m.id === p.modelId }, m.name),
        )),
      ),
      h('div', { class: 'row' },
        h('label', { class: 'field', style: 'flex:1' }, h('span', {}, 'X 坐标 m'),
          h('input', { type: 'number', step: '0.5', value: p.position.x, onchange: (e: Event) => { p.position.x = Number((e.target as HTMLInputElement).value); void commit(); } })),
        h('label', { class: 'field', style: 'flex:1' }, h('span', {}, '安装高度 Y m'),
          h('input', { type: 'number', step: '0.5', value: p.position.y, onchange: (e: Event) => { p.position.y = Number((e.target as HTMLInputElement).value); void commit(); } })),
        h('label', { class: 'field', style: 'flex:1' }, h('span', {}, 'Z 坐标 m'),
          h('input', { type: 'number', step: '0.5', value: p.position.z, onchange: (e: Event) => { p.position.z = Number((e.target as HTMLInputElement).value); void commit(); } })),
      ),
      slider('方位角（0=朝 -Z，顺时针）', p.azimuthDeg, -180, 180, 1, '°', (v) => { p.azimuthDeg = v; void commit(); }),
      slider('俯角（光轴相对水平向下）', p.tiltDeg, 0, 89.9, 0.1, '°', (v) => { p.tiltDeg = v; void commit(); }),
      slider(
        isPtz ? '当前焦距（变焦）' : '焦距',
        p.focalMm,
        model?.focalMinMm ?? 1,
        model?.focalMaxMm ?? 12,
        0.1,
        'mm',
        (v) => { p.focalMm = v; void commit(); },
      ),
      isPtz
        ? h('div', {},
            h('span', { class: 'muted', style: 'font-size:12px' }, '巡航焦距档位（覆盖分析取各档并集，逗号分隔 mm）'),
            h('input', {
              value: (p.patrolFocalsMm ?? [p.focalMm]).join(','),
              onchange: async (e: Event) => {
                const vals = (e.target as HTMLInputElement).value
                  .split(/[，,]/).map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0);
                p.patrolFocalsMm = vals.length ? vals : undefined;
                await commit();
                toast('巡航档位已保存');
              },
            }),
          )
        : null,
      h('div', { class: 'check-line' },
        h('input', {
          type: 'checkbox',
          checked: p.enabled,
          onchange: (e: Event) => { p.enabled = (e.target as HTMLInputElement).checked; void commit(); },
        }),
        h('span', {}, '参与覆盖分析'),
      ),
      h('div', { class: 'row', style: 'margin-top:12px' },
        h('button', { onclick: () => { handles?.focusPlacement(p.id); } }, '聚焦该相机'),
        h('button', {
          class: 'danger',
          onclick: async () => {
            if (!confirm('删除该点位？')) return;
            await store.deletePlacement(p.id);
            renderEditor();
            refresh3d();
          },
        }, '删除点位'),
      ),
      h('h3', {}, '全部点位'),
      placementList(),
    );
  }

  function placementList() {
    return h('div', {},
      ...(store.project?.placements ?? []).map((p) =>
        h('div', {
          class: 'check-line',
          style: `justify-content:space-between;padding:7px 0;border-bottom:1px solid var(--line);cursor:pointer;${p.id === store.selectedPlacementId ? 'background:var(--brand-soft)' : ''}`,
          onclick: () => {
            store.selectPlacement(p.id);
            renderEditor();
            handles?.focusPlacement(p.id);
          },
        },
          h('div', {}, h('strong', {}, p.label ?? p.id), h('div', { class: 'muted', style: 'font-size:12px' },
            `${p.azimuthDeg.toFixed(0)}° / 俯 ${p.tiltDeg.toFixed(0)}° / ${p.focalMm}mm${p.enabled ? '' : '（停用）'}`)),
          h('button', {
            class: 'small',
            onclick: (e: Event) => {
              e.stopPropagation();
              navigate('preview');
            },
          }, '预览'),
        ),
      ),
    );
  }

  renderEditor();

  const unsub = store.subscribe(() => {
    refresh3d();
  });
  new MutationObserver(() => {
    if (!root.isConnected) {
      unsub();
      controller?.dispose();
      handles?.dispose();
    }
  }).observe(document.body, { childList: true, subtree: true });

  root.replaceChildren(h('div', { class: 'grid-2' }, editor, viewport));
}

function THREE_clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
