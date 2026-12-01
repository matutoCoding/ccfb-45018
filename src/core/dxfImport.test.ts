import { describe, expect, it } from 'vitest';
import { parseDxf } from './dxfImport';

// 最小可解析 DXF：一个建筑矩形（带 elevation）+ 一个树圆
const MINIMAL_DXF = `0
SECTION
2
ENTITIES
0
LWPOLYLINE
8
BUILDING
38
18
90
4
70
1
10
0
20
0
10
10
20
0
10
10
20
8
10
0
20
8
0
CIRCLE
8
TREE
10
20
20
20
40
2
0
ENDSEC
0
EOF
`;

describe('DXF 导入', () => {
  it('按图层映射类型并读取 elevation 高度', () => {
    const r = parseDxf(MINIMAL_DXF);
    expect(r.warnings).toEqual([]);
    expect(r.footprints).toHaveLength(2);
    const building = r.footprints.find((f) => f.kind === 'building')!;
    expect(building.heightM).toBe(18);
    expect(building.points).toHaveLength(4);
    const tree = r.footprints.find((f) => f.kind === 'tree')!;
    expect(tree.points).toHaveLength(16);
    expect(tree.opacity).toBe(0.9);
  });

  it('包围盒带 5m 外扩', () => {
    const r = parseDxf(MINIMAL_DXF);
    expect(r.bounds.minX).toBe(-5);
    expect(r.bounds.maxX).toBe(27);
  });

  it('空 DXF 返回警告而不抛异常', () => {
    const r = parseDxf('0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n');
    expect(r.footprints).toHaveLength(0);
    expect(r.warnings.length).toBeGreaterThan(0);
  });

  it('WALL 图层映射为围墙并取缺省高度', () => {
    const dxf = `0
SECTION
2
ENTITIES
0
LWPOLYLINE
8
WALL
90
4
70
1
10
0
20
0
10
5
20
0
10
5
20
1
10
0
20
1
0
ENDSEC
0
EOF
`;
    const r = parseDxf(dxf);
    expect(r.footprints[0].kind).toBe('wall');
    expect(r.footprints[0].heightM).toBe(2.5);
  });
});
