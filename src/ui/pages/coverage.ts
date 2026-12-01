import { h, appendAll } from '../dom';
import { store } from '../../store';
import { toast } from '../../app';
import { createScene, type SceneHandles } from '../../three/scene';
import { attachViewport, type ViewportController } from '../viewport';
import { capabilityOfPpm } from '../../core/optics';
import { uid } from '../../db/idb';
import type { CoverageResult, Zone } from '../../types';

export function renderCoveragePage(root: HTMLElement): void {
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
    handles.setCoverage(store.coverage, store.settings.bands);
  }

  queueMicrotask(() => {
    if (!store.project) return;
    handles = createScene(canvas, store.project.bounds);
    controller = attachViewport(canvas, handles, handles.orbitTarget);
    refresh3d();
  });

  const side = h('div', { class: 'panel' });

  function zoneEditor(): HTMLElement {
    const box = h('div', {});
    const drawZone = (z: Zone): HTMLElement =>
      h('div', {
        style: 'border:1px solid var(--line);border-radius:8px;padding:10px;margin-bottom:8px;background:#f8fafc',
      },
        h('div', { class: 'row', style: 'justify-content:space-between' },
          h('strong', {}, z.name),
          h('button', {
            class: 'small danger',
            onclick: async () => {
              if (!confirm(`删除区域「${z.name}」？`)) return;
              await store.deleteZone(z.id);
              refresh3d();
              renderSide();
            },
          }, '删除'),
        ),
        h('label', { class: 'field', style: 'margin-top:8px' }, h('span', {}, '要求最低像素密度 ppm'),
          h('input', {
            type: 'number', step: '1', value: z.requiredPpm,
            onchange: async (e: Event) => {
              z.requiredPpm = Number((e.target as HTMLInputElement).value);
              await store.upsertZone(z);
            },
          })),
        h('label', { class: 'field' }, h('span', {}, `监测目标高度 m（对应能力：${capabilityOfPpm(z.requiredPpm)}）`),
          h('input', {
            type: 'number', step: '0.1', value: z.targetHeightM,
            onchange: async (e: Event) => {
              z.targetHeightM = Number((e.target as HTMLInputElement).value);
              await store.upsertZone(z);
            },
          })),
        h('div', { class: 'muted', style: 'font-size:12px' },
          `多边形 ${z.points.length} 顶点 · 达标比例阈值 ${Math.round((z.passRatio ?? 0.95) * 100)}%`),
      );

    appendAll(box,
      ...(store.project?.zones ?? []).map(drawZone),
      h('button', {
        class: 'small',
        style: 'width:100%',
        onclick: async () => {
          const b = store.project!.bounds;
          const cx = (b.minX + b.maxX) / 2;
          const cz = (b.minZ + b.maxZ) / 2;
          const z: Zone = {
            id: uid('zone'),
            name: `重点区域 ${(store.project?.zones.length ?? 0) + 1}`,
            points: [
              { x: cx - 5, z: cz - 5 }, { x: cx + 5, z: cz - 5 },
              { x: cx + 5, z: cz + 5 }, { x: cx - 5, z: cz + 5 },
            ],
            requiredPpm: 250,
            targetHeightM: 1.5,
            passRatio: store.settings.defaultPassRatio,
          };
          await store.upsertZone(z);
          refresh3d();
          renderSide();
          toast('已新增重点区域（默认 10m×10m 人脸级，可改 ppm 与目标高度）');
        },
      }, '+ 新增重点区域'),
    );
    return box;
  }

  function renderSide(): void {
    side.replaceChildren();
    const s = store.settings;
    const r: CoverageResult | null = store.coverage;

    const runBtn = h('button', {
      class: 'primary',
      style: 'width:100%;padding:11px;font-size:15px',
      onclick: async () => {
        runBtn.setAttribute('disabled', 'true');
        runBtn.textContent = 'Worker 计算中…';
        const result = await store.runAnalysis();
        runBtn.removeAttribute('disabled');
        runBtn.textContent = '重新运行覆盖分析';
        if (result) {
          toast(`分析完成：${result.cameraCount} 台相机，耗时 ${result.elapsedMs.toFixed(0)} ms`);
          refresh3d();
          renderSide();
        } else if (store.lastError) {
          toast(store.lastError, true);
        }
      },
    }, r ? '重新运行覆盖分析' : '运行覆盖分析');

    side.append(
      h('h2', {}, '像素密度覆盖分析'),
      h('p', { class: 'muted', style: 'line-height:1.7' },
        'Worker 线程执行视锥筛选、雅可比像素密度与高度场遮挡，不阻塞界面。色带按地面有效 ppm（径向/切向取小）分级。'),
      h('label', { class: 'field' },
        h('span', {}, `分析网格间距：${s.gridSizeM} m（越小越精细）`),
        h('input', {
          type: 'range', min: '0.25', max: '2', step: '0.25', value: s.gridSizeM,
          oninput: (e: Event) => void store.saveSettings({ gridSizeM: Number((e.target as HTMLInputElement).value) }),
        }),
      ),
      h('label', { class: 'check-line' },
        h('input', {
          type: 'checkbox',
          checked: s.nightMode,
          onchange: (e: Event) => void store.saveSettings({ nightMode: (e.target as HTMLInputElement).checked }),
        }),
        h('span', {}, '夜间红外模式（超出补光距离不计有效覆盖）'),
      ),
      runBtn,
      h('h3', {}, '密度色带含义'),
      h('div', { class: 'legend' },
        ...s.bands.map((b) =>
          h('div', { class: 'item' }, h('span', { class: 'swatch', style: `background:${b.color}` }), h('span', {}, b.label)),
        ),
        h('div', { class: 'item' }, h('span', { class: 'swatch', style: 'background:#4a4a4a' }), h('span', {}, '遮挡区')),
      ),
      h('h3', {}, `重点区域（${store.project?.zones.length ?? 0}）`),
      zoneEditor(),
    );

    if (!r) {
      side.append(h('p', { class: 'muted', style: 'margin-top:18px' }, '尚未运行分析。点击上方按钮开始。'));
      return;
    }

    // 统计卡片
    const total = r.cols * r.rows;
    const covered = r.cells.filter((c) => c.cameraId).length;
    const occluded = r.cells.filter((c) => c.occluded).length;
    const faceCells = r.cells.filter((c) => c.ppm >= 250).length;
    const cellArea = r.gridSizeM * r.gridSizeM;
    side.append(
      h('h3', {}, '分析结果'),
      h('div', { class: 'stat-cards' },
        h('div', { class: 'stat-card' }, h('div', { class: 'k' }, '计算耗时'), h('div', { class: 'v' }, `${r.elapsedMs.toFixed(0)}`), h('div', { class: 'sub' }, '毫秒')),
        h('div', { class: 'stat-card' }, h('div', { class: 'k' }, '有效覆盖面积'), h('div', { class: 'v' }, `${(covered * cellArea).toFixed(0)}`), h('div', { class: 'sub' }, '平方米')),
        h('div', { class: 'stat-card' }, h('div', { class: 'k' }, '人脸级面积'), h('div', { class: 'v' }, `${(faceCells * cellArea).toFixed(0)}`), h('div', { class: 'sub' }, '平方米')),
        h('div', { class: 'stat-card' }, h('div', { class: 'k' }, '遮挡网格'), h('div', { class: 'v' }, `${occluded}`), h('div', { class: 'sub' }, `共 ${total} 格`)),
      ),
      h('h3', {}, '重点区域合规报警'),
      ...r.zoneCompliance.map((z) =>
        h('div', {
          style: `border:1px solid ${z.compliant ? '#a7f3d0' : '#fecaca'};background:${z.compliant ? '#f0fdf4' : '#fef2f2'};border-radius:8px;padding:10px 12px;margin-bottom:8px`,
        },
          h('div', { class: 'row', style: 'justify-content:space-between' },
            h('strong', {}, z.zoneName),
            h('span', { class: `badge ${z.compliant ? 'ok' : 'fail'}` }, z.compliant ? '达标' : '不达标报警'),
          ),
          h('div', { class: 'muted', style: 'font-size:12px;margin-top:4px' },
            `要求 ≥${z.requiredPpm} ppm（${capabilityOfPpm(z.requiredPpm)}）· 达标 ${z.passed}/${z.sampled} 点 · ` +
            `${(z.passRatio * 100).toFixed(1)}% / 阈值 ${(z.threshold * 100).toFixed(0)}%`),
          !z.compliant ? h('div', { style: 'color:var(--danger);font-size:12px;margin-top:4px' },
            `⚠ ${z.failPoints.length} 个采样点不满足，三维图中红色区域即为缺口`) : null,
        ),
      ),
      h('h3', {}, '单相机覆盖统计'),
      h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, '相机'), h('th', { class: 'num' }, '可见格'), h('th', { class: 'num' }, '最大斜距 m'), h('th', { class: 'num' }, '红外外'))),
        h('tbody', {}, ...r.perCamera.map((st) => {
          const p = store.project?.placements.find((x) => x.id === st.cameraId);
          return h('tr', {},
            h('td', {}, p?.label ?? st.cameraId),
            h('td', { class: 'num' }, String(st.visibleCells)),
            h('td', { class: 'num' }, st.maxSlantM.toFixed(1)),
            h('td', { class: 'num' }, String(st.beyondIrCells)),
          );
        })),
      ),
    );
  }

  renderSide();

  const unsub = store.subscribe(() => refresh3d());
  new MutationObserver(() => {
    if (!root.isConnected) {
      unsub();
      controller?.dispose();
      handles?.dispose();
    }
  }).observe(document.body, { childList: true, subtree: true });

  root.replaceChildren(h('div', { class: 'grid-2' }, side, viewport));
}
