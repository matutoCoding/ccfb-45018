import { h } from '../dom';
import { store } from '../../store';
import { toast } from '../../app';
import { uid } from '../../db/idb';
import type { CameraModel } from '../../types';

function blankModel(): CameraModel {
  return {
    id: uid('model'),
    name: '新摄像机',
    kind: 'bullet',
    sensorWidthMm: 6.4,
    sensorHeightMm: 3.6,
    resolutionW: 1920,
    resolutionH: 1080,
    focalMinMm: 4,
    focalMaxMm: 4,
    irDistanceM: 30,
    unitPrice: 800,
    mountPrice: 120,
  };
}

function numField(label: string, value: number, step: number, onInput: (v: number) => void) {
  return h(
    'label',
    { class: 'field' },
    h('span', {}, label),
    h('input', {
      type: 'number',
      step: String(step),
      value,
      oninput: (e: Event) => onInput(Number((e.target as HTMLInputElement).value)),
    }),
  );
}

export function renderLibraryPage(root: HTMLElement): void {
  let editingId: string | null = store.cameraModels[0]?.id ?? null;

  const editor = h('div', { class: 'panel' });

  function renderEditor(): void {
    const model = store.cameraModels.find((m) => m.id === editingId) ?? null;
    editor.replaceChildren();
    if (!model) {
      editor.append(h('h2', {}, '摄像机库'), h('p', { class: 'muted' }, '暂无型号，点击"新增摄像机"开始录入。'));
      return;
    }
    const patch = (p: Partial<CameraModel>) => {
      Object.assign(model, p);
      // 枪机焦距锁定
      if (model.kind === 'bullet') model.focalMaxMm = model.focalMinMm;
      void store.saveModel({ ...model });
    };
    editor.append(
      h('h2', {}, '型号参数'),
      h('label', { class: 'field' },
        h('span', {}, '名称'),
        h('input', { value: model.name, oninput: (e: Event) => patch({ name: (e.target as HTMLInputElement).value }) }),
      ),
      h('label', { class: 'field' },
        h('span', {}, '厂商/备注'),
        h('input', { value: model.note ?? '', oninput: (e: Event) => patch({ note: (e.target as HTMLInputElement).value }) }),
      ),
      h('label', { class: 'field' },
        h('span', {}, '机型'),
        h(
          'select',
          {
            onchange: (e: Event) => {
              const kind = (e.target as HTMLSelectElement).value as CameraModel['kind'];
              patch({ kind, focalMaxMm: kind === 'ptz' ? Math.max(model.focalMinMm * 4, 20) : model.focalMinMm });
              renderEditor();
            },
          },
          h('option', { value: 'bullet', selected: model.kind === 'bullet' }, '枪机（定焦/固定方向）'),
          h('option', { value: 'ptz', selected: model.kind === 'ptz' }, '球机（PTZ 变焦）'),
        ),
      ),
      h('div', { class: 'row' },
        numField('传感器宽 mm', model.sensorWidthMm, 0.1, (v) => patch({ sensorWidthMm: v })),
        numField('传感器高 mm', model.sensorHeightMm, 0.1, (v) => patch({ sensorHeightMm: v })),
      ),
      h('div', { class: 'row' },
        numField('水平分辨率 px', model.resolutionW, 16, (v) => patch({ resolutionW: v })),
        numField('垂直分辨率 px', model.resolutionH, 16, (v) => patch({ resolutionH: v })),
      ),
      h('div', { class: 'row' },
        numField(model.kind === 'ptz' ? '最短焦距 mm（广角端）' : '焦距 mm', model.focalMinMm, 0.1, (v) =>
          patch({ focalMinMm: v, focalMaxMm: model.kind === 'bullet' ? v : Math.max(v, model.focalMaxMm) }),
        ),
        model.kind === 'ptz'
          ? numField('最长焦距 mm（长焦端）', model.focalMaxMm, 1, (v) => patch({ focalMaxMm: Math.max(v, model.focalMinMm) }))
          : (null as unknown as HTMLElement),
      ),
      numField('红外补光距离 m（0=无夜视）', model.irDistanceM, 1, (v) => patch({ irDistanceM: v })),
      h('div', { class: 'row' },
        numField('设备单价 元', model.unitPrice, 10, (v) => patch({ unitPrice: v })),
        numField('支架/辅材 元', model.mountPrice, 10, (v) => patch({ mountPrice: v })),
      ),
      h('h3', {}, '实时光学指标'),
      opticalReadout(model),
      h('div', { class: 'row', style: 'margin-top:14px' },
        h('button', {
          class: 'danger',
          onclick: async () => {
            const used = store.project?.placements.some((p) => p.modelId === model.id);
            if (used && !confirm(`型号「${model.name}」已被布点引用，删除后相关点位将失效，确认删除？`)) return;
            await store.deleteModel(model.id);
            editingId = store.cameraModels[0]?.id ?? null;
            renderEditor();
            toast('型号已删除');
          },
        }, '删除该型号'),
      ),
    );
  }

  function opticalReadout(m: CameraModel) {
    const f = m.kind === 'ptz' ? m.focalMinMm : m.focalMinMm;
    const hfov = (2 * Math.atan(m.sensorWidthMm / (2 * f)) * 180) / Math.PI;
    const vfov = (2 * Math.atan(m.sensorHeightMm / (2 * f)) * 180) / Math.PI;
    const fx = (f / m.sensorWidthMm) * m.resolutionW;
    return h('div', { class: 'stat-cards' },
      h('div', { class: 'stat-card' }, h('div', { class: 'k' }, '水平视场角'), h('div', { class: 'v' }, `${hfov.toFixed(1)}°`)),
      h('div', { class: 'stat-card' }, h('div', { class: 'k' }, '垂直视场角'), h('div', { class: 'v' }, `${vfov.toFixed(1)}°`)),
      h('div', { class: 'stat-card' }, h('div', { class: 'k' }, '像素焦距 fx'), h('div', { class: 'v' }, fx.toFixed(0)), h('div', { class: 'sub' }, 'px')),
    );
  }

  const tableWrap = h('div', { class: 'panel' });
  function renderTable(): void {
    tableWrap.replaceChildren(
      h('div', { class: 'row', style: 'margin-bottom:12px' },
        h('h2', { style: 'margin:0;flex:1' }, `摄像机库（${store.cameraModels.length}）`),
        h('button', {
          class: 'primary',
          onclick: async () => {
            const m = blankModel();
            await store.saveModel(m);
            editingId = m.id;
            renderTable();
            renderEditor();
          },
        }, '+ 新增摄像机'),
      ),
      h('table', {},
        h('thead', {}, h('tr', {},
          h('th', {}, '名称'), h('th', {}, '机型'), h('th', { class: 'num' }, '分辨率'),
          h('th', { class: 'num' }, '焦距 mm'), h('th', { class: 'num' }, '红外 m'),
          h('th', { class: 'num' }, '单价'),
        )),
        h('tbody', {},
          ...store.cameraModels.map((m) =>
            h('tr', {
              class: m.id === editingId ? 'clickable selected' : 'clickable',
              onclick: () => {
                editingId = m.id;
                renderTable();
                renderEditor();
              },
            },
              h('td', {}, m.name),
              h('td', {}, h('span', { class: `badge ${m.kind}` }, m.kind === 'ptz' ? '球机' : '枪机')),
              h('td', { class: 'num' }, `${m.resolutionW}×${m.resolutionH}`),
              h('td', { class: 'num' }, m.kind === 'ptz' ? `${m.focalMinMm}~${m.focalMaxMm}` : `${m.focalMinMm}`),
              h('td', { class: 'num' }, String(m.irDistanceM)),
              h('td', { class: 'num' }, `¥${m.unitPrice}`),
            ),
          ),
        ),
      ),
    );
  }

  renderTable();
  renderEditor();
  root.replaceChildren(h('div', { class: 'grid-2' }, editor, tableWrap));
}
