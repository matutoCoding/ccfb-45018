import { h } from '../dom';
import { store } from '../../store';
import { toast } from '../../app';
import { parseDxf } from '../../core/dxfImport';
import { createScene, type SceneHandles } from '../../three/scene';
import { attachViewport, type ViewportController } from '../viewport';
import type { Footprint, FootprintKind } from '../../types';
import { uid } from '../../db/idb';

const KIND_LABEL: Record<FootprintKind, string> = {
  building: '建筑',
  wall: '围墙',
  tree: '树木',
  other: '其他',
};

export function renderCampusPage(root: HTMLElement): void {
  const project = store.project;
  if (!project) return;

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
    handles.setCoverage(store.coverage, store.settings.bands);
  }

  queueMicrotask(() => {
    if (!store.project) return;
    handles = createScene(canvas, store.project.bounds);
    controller = attachViewport(canvas, handles, handles.orbitTarget);
    refresh3d();
    controller.onPick((id) => store.selectPlacement(id));
  });

  // 左侧：导入与障碍物列表
  const fileInput = h('input', {
    type: 'file',
    accept: '.dxf',
    style: 'display:none',
    onchange: async (e: Event) => {
      const input = e.target as HTMLInputElement;
      const file = input.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const result = parseDxf(text);
        if (!store.project) return;
        store.project.footprints.push(...result.footprints);
        store.project.bounds = result.bounds;
        await store.persistProject();
        toast(`导入 ${result.footprints.length} 个对象${result.warnings.length ? `，${result.warnings.length} 条警告` : ''}`);
        if (result.warnings.length) console.warn(result.warnings);
      } catch (err) {
        toast(`DXF 解析失败：${err instanceof Error ? err.message : err}`, true);
      }
      input.value = '';
    },
  }) as HTMLInputElement;

  const addFootprint = (kind: FootprintKind): void => {
    if (!store.project) return;
    const fp: Footprint = {
      id: uid('fp'),
      kind,
      name: `${KIND_LABEL[kind]} ${store.project.footprints.length + 1}`,
      points: [
        { x: -5, z: -5 },
        { x: 5, z: -5 },
        { x: 5, z: 5 },
        { x: -5, z: 5 },
      ],
      heightM: kind === 'wall' ? 2.5 : kind === 'tree' ? 7 : 10,
      ...(kind === 'tree' ? { opacity: 0.9 } : {}),
    };
    store.project.footprints.push(fp);
    void store.persistProject();
    toast('已添加对象，可在下方修改高度（顶点坐标可在数据面板编辑）');
  };

  const list = h('div', {});
  function renderList(): void {
    list.replaceChildren();
    if (!store.project) return;
    for (const fp of store.project.footprints) {
      const row = h(
        'div',
        {
          class: 'check-line',
          style: 'justify-content:space-between;border-bottom:1px solid var(--line);padding:8px 0',
        },
        h('div', {}, h('strong', {}, fp.name), h('div', { class: 'muted', style: 'font-size:12px' }, `${KIND_LABEL[fp.kind]} · 高 ${fp.heightM}m · ${fp.points.length} 顶点`)),
        h(
          'button',
          {
            class: 'small danger',
            onclick: async () => {
              if (!store.project) return;
              store.project.footprints = store.project.footprints.filter((x) => x.id !== fp.id);
              await store.persistProject();
            },
          },
          '删除',
        ),
      );
      list.append(row);
    }
  }
  renderList();

  const heightEditor = h('div', {});
  function renderEditor(): void {
    heightEditor.replaceChildren();
    if (!store.project) return;
    for (const fp of store.project.footprints) {
      heightEditor.append(
        h(
          'label',
          { class: 'field' },
          h('span', {}, `${fp.name}（高度 m）`),
          h('input', {
            type: 'number',
            step: '0.5',
            value: fp.heightM,
            onchange: async (e: Event) => {
              fp.heightM = Number((e.target as HTMLInputElement).value);
              await store.persistProject();
            },
          }),
        ),
      );
    }
  }
  renderEditor();

  const info = h(
    'div',
    { class: 'panel' },
    h('h2', {}, '园区平面与三维建模'),
    h('p', { class: 'muted', style: 'line-height:1.7' }, '导入 DXF 平面图，按图层 BUILDING / WALL / TREE / GATE 自动识别；实体 Elevation（组码 38）作为拉伸高度，树木按冠层通透度参与遮挡。'),
    h('div', { class: 'row wrap' },
      h('button', { class: 'primary', onclick: () => fileInput.click() }, '导入 DXF 平面'),
      h('button', { onclick: () => addFootprint('building') }, '+ 建筑'),
      h('button', { onclick: () => addFootprint('wall') }, '+ 围墙'),
      h('button', { onclick: () => addFootprint('tree') }, '+ 树木'),
      h('button', {
        class: 'small',
        style: 'margin-left:auto',
        onclick: async () => {
          if (!confirm('重置为内置示例园区？当前手工修改将被覆盖。')) return;
          await store.resetSampleProject();
          toast('已重置为示例园区');
        },
      }, '重置示例数据'),
      fileInput,
    ),
    h('h3', {}, `对象列表（${project.footprints.length}）`),
    list,
    h('h3', {}, '高度调整'),
    heightEditor,
    h('h3', {}, '操作提示'),
    h('ul', { class: 'muted', style: 'padding-left:18px;line-height:1.8' },
      h('li', {}, '左键拖动旋转视角，Shift+拖动平移，滚轮缩放'),
      h('li', {}, '右键拖动也可平移'),
      h('li', {}, '灰色体块为建筑/围墙，半透明绿色为树木冠层'),
    ),
  );

  // 订阅刷新：store 变化后重建列表与场景
  const rerender = () => {
    renderList();
    renderEditor();
    refresh3d();
  };
  const unsub = store.subscribe(rerender);
  // 页面替换时清理（通过观察 root 脱离 DOM）
  new MutationObserver(() => {
    if (!root.isConnected) {
      unsub();
      controller?.dispose();
      handles?.dispose();
    }
  }).observe(document.body, { childList: true, subtree: true });

  root.replaceChildren(h('div', { class: 'grid-2' }, info, viewport));
}
