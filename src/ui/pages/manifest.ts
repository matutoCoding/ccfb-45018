import { h } from '../dom';
import { store } from '../../store';
import { buildBudget, formatYuan, type BudgetSummary } from '../../core/budget';

function download(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename }) as HTMLAnchorElement;
  a.click();
  URL.revokeObjectURL(url);
}

function exportCsv(budget: BudgetSummary): void {
  const rows: string[][] = [
    ['=== 设备清单 ==='],
    ['型号', '机型', '数量', '设备单价(元)', '支架单价(元)', '行小计(元)'],
    ...budget.devices.map((d) => [d.modelName, d.kind, String(d.quantity), String(d.unitPrice), String(d.mountPrice), String(d.lineTotal)]),
    [],
    ['=== 点位清单 ==='],
    ['点位', '型号', '坐标(x,y,z)', '方位角°', '俯角°', '焦距mm', '红外m', '可见网格', '最大斜距m'],
    ...budget.placements.map((p) => [
      p.label, p.modelName, p.position, String(p.azimuthDeg), String(p.tiltDeg),
      String(p.focalMm), String(p.irDistanceM), String(p.visibleCells), p.maxSlantM.toFixed(1),
    ]),
    [],
    ['设备主材(元)', String(budget.deviceTotal)],
    ['支架辅材(元)', String(budget.mountTotal)],
    ['施工/线缆/交换机(元)', String(budget.installationTotal)],
    ['预算合计(元)', String(budget.grandTotal)],
  ];
  const csv = '﻿' + rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
  download(`监控清单-${Date.now()}.csv`, csv, 'text/csv;charset=utf-8');
}

export function renderManifestPage(root: HTMLElement): void {
  if (!store.project) return;
  const budget = buildBudget(store.project.placements, store.cameraModels, store.coverage);

  const deviceTable = h('div', { class: 'panel', style: 'margin-bottom:16px' },
    h('div', { class: 'row', style: 'margin-bottom:10px' },
      h('h2', { style: 'margin:0;flex:1' }, '设备清单'),
      h('button', { class: 'primary', onclick: () => exportCsv(budget) }, '导出 CSV 清单'),
    ),
    h('table', {},
      h('thead', {}, h('tr', {},
        h('th', {}, '型号'), h('th', {}, '机型'), h('th', { class: 'num' }, '数量'),
        h('th', { class: 'num' }, '设备单价'), h('th', { class: 'num' }, '支架辅材'), h('th', { class: 'num' }, '行小计'),
      )),
      h('tbody', {},
        ...budget.devices.map((d) =>
          h('tr', {},
            h('td', {}, d.modelName),
            h('td', {}, h('span', { class: `badge ${d.kind === '球机' ? 'ptz' : 'bullet'}` }, d.kind)),
            h('td', { class: 'num' }, String(d.quantity)),
            h('td', { class: 'num' }, formatYuan(d.unitPrice)),
            h('td', { class: 'num' }, formatYuan(d.mountPrice)),
            h('td', { class: 'num' }, formatYuan(d.lineTotal)),
          ),
        ),
      ),
    ),
  );

  const summary = h('div', { class: 'stat-cards' },
    h('div', { class: 'stat-card' }, h('div', { class: 'k' }, '摄像机总数'), h('div', { class: 'v' }, String(budget.cameraCount))),
    h('div', { class: 'stat-card' }, h('div', { class: 'k' }, '设备主材'), h('div', { class: 'v' }, formatYuan(budget.deviceTotal))),
    h('div', { class: 'stat-card' }, h('div', { class: 'k' }, '支架辅材'), h('div', { class: 'v' }, formatYuan(budget.mountTotal))),
    h('div', { class: 'stat-card' }, h('div', { class: 'k' }, '施工/线缆 35%'), h('div', { class: 'v' }, formatYuan(budget.installationTotal))),
    h('div', { class: 'stat-card' }, h('div', { class: 'k' }, '预算合计'), h('div', { class: 'v', style: 'color:var(--brand)' }, formatYuan(budget.grandTotal))),
  );

  const placementTable = h('div', { class: 'panel' },
    h('h2', {}, `点位清单（${budget.placements.length}）`),
    h('table', {},
      h('thead', {}, h('tr', {},
        h('th', {}, '点位名称'), h('th', {}, '型号'), h('th', {}, '坐标 (x, y, z) m'),
        h('th', { class: 'num' }, '方位°'), h('th', { class: 'num' }, '俯角°'),
        h('th', { class: 'num' }, '焦距 mm'), h('th', { class: 'num' }, '红外 m'),
        h('th', { class: 'num' }, '可见网格'), h('th', { class: 'num' }, '最大斜距 m'),
      )),
      h('tbody', {},
        ...budget.placements.map((p) =>
          h('tr', {},
            h('td', {}, p.label),
            h('td', {}, p.modelName),
            h('td', {}, p.position),
            h('td', { class: 'num' }, p.azimuthDeg.toFixed(0)),
            h('td', { class: 'num' }, p.tiltDeg.toFixed(0)),
            h('td', { class: 'num' }, p.focalMm.toFixed(1)),
            h('td', { class: 'num' }, String(p.irDistanceM)),
            h('td', { class: 'num' }, String(p.visibleCells)),
            h('td', { class: 'num' }, p.maxSlantM.toFixed(1)),
          ),
        ),
      ),
    ),
    h('p', { class: 'muted', style: 'margin-top:12px' },
      '注：可见网格与最大斜距来自最近一次覆盖分析；施工费按设备主材 35% 估算（含线缆、交换机、立杆与人工），可在 src/core/budget.ts 调整比例。'),
  );

  root.replaceChildren(h('div', {}, summary, deviceTable, placementTable));
}
