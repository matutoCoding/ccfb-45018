// 生成示例园区的 R12 ASCII DXF 文件（HEADER/ENTITIES 两段，AutoCAD/浩辰/CAD 迷你看图均可打开）
// 实体约定：
//   LWPOLYLINE/LINE 绘制建筑、围墙、树木平面轮廓；
//   图层 BUILDING / WALL / TREE / GATE 区分类型，高度通过 DXF 组码 38（ Elevation ）写入；
//   CIRCLE 表示树木冠幅。
// 运行：node scripts/gen-sample-dxf.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const outPath = resolve(__dirname, '../public/sample-campus.dxf');

/** @type {{layer:string, elevation:number, points:[number,number][], closed:boolean}[]} */
const polylines = [];
/** @type {{layer:string, elevation:number, x:number, z:number, r:number}[]} */
const circles = [];

function rect(layer, elevation, cx, cz, w, d) {
  polylines.push({
    layer,
    elevation,
    closed: true,
    points: [
      [cx - w / 2, cz - d / 2],
      [cx + w / 2, cz - d / 2],
      [cx + w / 2, cz + d / 2],
      [cx - w / 2, cz + d / 2],
    ],
  });
}

// 三栋建筑
rect('BUILDING', 24, -30, -20, 24, 16);
rect('BUILDING', 12, 25, -25, 30, 20);
rect('BUILDING', 15, 28, 22, 18, 14);
// 围墙
rect('WALL', 2.5, 0, -44, 120, 0.4);
rect('WALL', 2.5, -59.8, 0, 0.4, 88);
rect('WALL', 2.5, 59.8, 0, 0.4, 88);
polylines.push({
  layer: 'WALL',
  elevation: 2.5,
  closed: true,
  points: [
    [-60, 44], [-5, 44], [-5, 43.6], [-60, 43.6],
  ],
});
polylines.push({
  layer: 'WALL',
  elevation: 2.5,
  closed: true,
  points: [
    [5, 44], [60, 44], [60, 43.6], [5, 43.6],
  ],
});
// 门岗
rect('GATE', 3.5, -7.5, 40, 4, 4);
// 树木：CIRCLE
for (const [x, z, r] of [
  [-48, -30, 2], [-48, 5, 2.2], [-20, 18, 1.8],
  [10, 12, 2], [48, 10, 2.2], [48, -40, 2], [-10, -38, 1.8],
]) {
  circles.push({ layer: 'TREE', elevation: 0, x, z, r });
}

const LAYER_COLORS = { BUILDING: 1, WALL: 3, TREE: 94, GATE: 6 };

function code(code, value) {
  return `${code}\n${value}\n`;
}

let dxf = '';
// HEADER
dxf += code(0, 'SECTION') + code(2, 'HEADER');
dxf += code(9, '$ACADVER') + code(1, 'AC1009');
dxf += code(9, '$INSUNITS') + code(70, 6); // 米
dxf += code(0, 'ENDSEC');
// TABLES（图层）
dxf += code(0, 'SECTION') + code(2, 'TABLES');
dxf += code(0, 'TABLE') + code(2, 'LAYER') + code(70, Object.keys(LAYER_COLORS).length);
for (const [name, color] of Object.entries(LAYER_COLORS)) {
  dxf += code(0, 'LAYER') + code(2, name) + code(70, 0) + code(62, color) + code(6, 'CONTINUOUS');
}
dxf += code(0, 'ENDTAB') + code(0, 'ENDSEC');
// ENTITIES
dxf += code(0, 'SECTION') + code(2, 'ENTITIES');
for (const pl of polylines) {
  dxf += code(0, 'LWPOLYLINE');
  dxf += code(8, pl.layer);
  dxf += code(38, pl.elevation);
  dxf += code(90, pl.points.length);
  dxf += code(70, pl.closed ? 1 : 0);
  for (const [x, z] of pl.points) {
    dxf += code(10, x) + code(20, z);
  }
}
for (const c of circles) {
  dxf += code(0, 'CIRCLE');
  dxf += code(8, c.layer);
  dxf += code(38, c.elevation);
  dxf += code(10, c.x) + code(20, c.z) + code(40, c.r);
}
dxf += code(0, 'ENDSEC') + code(0, 'EOF');

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, dxf, 'ascii');
console.log(`DXF written: ${outPath} (${(dxf.length / 1024).toFixed(1)} KB)`);
