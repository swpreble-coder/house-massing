import { describe, expect, it } from 'vitest';
import { CM_PER_FOOT } from '../src/geometry/box';
import { buildMassing, parseMassing, toMassingMtl, toMassingObj, type MassingSpec } from '../src/geometry/massing';
import { PLAN_PANEL_PROUD_FT, buildPlanPart, type PlanOpening, type PlanPartSpec } from '../src/geometry/planPart';
import { parseObj, type ParsedObj } from '../src/geometry/parseObj';

function edges(mesh: ReturnType<typeof buildPlanPart>): number[] {
  const counts = new Map<string, number>();
  for (const face of mesh.faces) {
    for (let i = 0; i < face.verts.length; i++) {
      const a = face.verts[i];
      const b = face.verts[(i + 1) % face.verts.length];
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return [...counts.values()].filter((count) => count !== 2);
}

function part(over: Partial<PlanPartSpec> = {}): PlanPartSpec {
  return {
    name: 'box',
    wall: [
      [1, 1],
      [21, 1],
      [21, 15],
      [1, 15],
    ],
    roof: [
      [0, 0],
      [22, 0],
      [22, 16],
      [0, 16],
    ],
    wallHeight: 12,
    kind: 'ridge',
    pitch: 10,
    ridge: [
      [11, 6],
      [11, 10],
    ],
    ridgeHeight: 20.333,
    gable: 'none',
    lowHeight: 0,
    highHeight: 0,
    apex: [11, 8],
    apexHeight: 0,
    eaveHeight: 0,
    ...over,
  };
}

describe('plan parts', () => {
  it('closes a hip and keeps the ridge at its height', () => {
    const mesh = buildPlanPart(part(), 0, 0);
    expect(edges(mesh)).toEqual([]);
    const peak = Math.max(...mesh.vertices.map((v) => v[1]));
    expect(peak).toBeCloseTo(20.333, 3);
  });

  it('closes a gable at the high end and a hip at the low end', () => {
    const mesh = buildPlanPart(
      part({
        gable: 'high',
        ridge: [
          [11, 16],
          [11, 6],
        ],
      }),
      0,
      0,
    );
    expect(edges(mesh)).toEqual([]);
    const peak = mesh.vertices.filter((v) => Math.abs(v[0] - 11) < 1e-6 && v[1] > 20);
    expect(peak.length).toBeGreaterThan(0);
  });

  it('closes a rear-low shed and a roof-only porch', () => {
    const shed = buildPlanPart(
      part({
        kind: 'shed',
        wallHeight: 10,
        pitch: 10,
        gable: 'none',
      }),
      0,
      0,
    );
    expect(edges(shed)).toEqual([]);
    const porch = buildPlanPart(
      part({
        kind: 'shed',
        wall: [],
        lowHeight: 7.83,
        highHeight: 9.5,
        pitch: 2,
      }),
      0,
      0,
    );
    expect(edges(porch)).toEqual([]);
    expect(porch.faces.every((face) => face.material === 'roof')).toBe(true);
  });

  it('closes an apex roof on a polygon', () => {
    const mesh = buildPlanPart(
      part({
        kind: 'apex',
        wall: [
          [0, 0],
          [10, 0],
          [12, 4],
          [8, 8],
          [2, 6],
        ],
        roof: [
          [-1, -1],
          [11, -1],
          [13, 4],
          [8, 9],
          [1, 6],
        ],
        wallHeight: 10,
        eaveHeight: 10,
        apex: [6, 4],
        apexHeight: 13.8,
        pitch: 10,
      }),
      0,
      0,
    );
    expect(edges(mesh)).toEqual([]);
    const peak = Math.max(...mesh.vertices.map((v) => v[1]));
    expect(peak).toBeCloseTo(13.8, 3);
  });
});

function house(openings: PlanOpening[], wall: PlanPartSpec['wall'] = part().wall): MassingSpec {
  return {
    wings: [],
    parts: [
      part({
        name: 'box',
        wall,
        wallHeight: 12,
        openings,
      }),
    ],
    chimneys: [],
    decks: [],
    stairs: [],
  };
}

function centered(): MassingSpec {
  return house(
    [
      { type: 'window', wall: 'front', offset: 2, sill: 3, width: 4, height: 5 },
      { type: 'door', wall: 'rear', offset: 1, sill: 0, width: 3, height: 7 },
    ],
    [
      [-10, -5],
      [10, -5],
      [10, 5],
      [-10, 5],
    ],
  );
}

function span(parsed: ParsedObj, objectName: string, axis: 0 | 1 | 2): [number, number] {
  const values = parsed.faces
    .filter((face) => face.object === objectName)
    .flatMap((face) => face.verts.map((index) => parsed.vertices[index][axis]));
  expect(values.length).toBeGreaterThan(0);
  return [Math.min(...values), Math.max(...values)];
}

function badIndices(parsed: ParsedObj): number {
  let bad = 0;
  for (const face of parsed.faces) {
    if (face.verts.length < 3) bad += 1;
    for (const index of face.verts) if (index < 0 || index >= parsed.vertices.length) bad += 1;
    for (const index of face.norms) if (index < 0 || index >= parsed.normals.length) bad += 1;
  }
  return bad;
}

describe('plan openings', () => {
  const parsed = parseObj(toMassingObj(centered(), 'house.mtl'));
  const proud = PLAN_PANEL_PROUD_FT;

  it('puts a front window and a rear door on those faces, in centimeters', () => {
    expect(badIndices(parsed)).toBe(0);
    expect(parsed.objects).toContain('window_box_front_1');
    expect(parsed.objects).toContain('door_box_rear_1');
    const windowX = span(parsed, 'window_box_front_1', 0);
    const windowY = span(parsed, 'window_box_front_1', 1);
    const windowZ = span(parsed, 'window_box_front_1', 2);
    expect(windowX[0] / CM_PER_FOOT).toBeCloseTo(-8, 4);
    expect(windowX[1] / CM_PER_FOOT).toBeCloseTo(-4, 4);
    expect(windowY[0] / CM_PER_FOOT).toBeCloseTo(3, 4);
    expect(windowY[1] / CM_PER_FOOT).toBeCloseTo(8, 4);
    expect(windowZ[0] / CM_PER_FOOT).toBeCloseTo(5 - proud, 4);
    expect(windowZ[1] / CM_PER_FOOT).toBeCloseTo(5 + proud, 4);
    const doorX = span(parsed, 'door_box_rear_1', 0);
    const doorY = span(parsed, 'door_box_rear_1', 1);
    const doorZ = span(parsed, 'door_box_rear_1', 2);
    expect(doorX[0] / CM_PER_FOOT).toBeCloseTo(6, 4);
    expect(doorX[1] / CM_PER_FOOT).toBeCloseTo(9, 4);
    expect(doorY[0] / CM_PER_FOOT).toBeCloseTo(0, 4);
    expect(doorY[1] / CM_PER_FOOT).toBeCloseTo(7, 4);
    expect(doorZ[0] / CM_PER_FOOT).toBeCloseTo(-5 - proud, 4);
    expect(doorZ[1] / CM_PER_FOOT).toBeCloseTo(-5 + proud, 4);
    const windowFaces = parsed.faces.filter((face) => face.object === 'window_box_front_1');
    expect(windowFaces.every((face) => face.material === 'window')).toBe(true);
    expect(parsed.faces.filter((face) => face.object === 'door_box_rear_1').every((face) => face.material === 'door')).toBe(true);
  });

  it('leaves out an opening that misses the wall and keeps the next number', () => {
    const spec = house([
      { type: 'window', wall: 'front', offset: -1, sill: 1, width: 2, height: 2 },
      { type: 'window', wall: 'front', offset: 18, sill: 1, width: 4, height: 2 },
      { type: 'door', wall: 'front', offset: 1, sill: -0.2, width: 2, height: 2 },
      { type: 'window', wall: 'rear', offset: 19, sill: 11, width: 4, height: 3 },
      { type: 'window', wall: 'front', offset: 2, sill: 3, width: 4, height: 5 },
    ]);
    const mesh = buildMassing(spec);
    const obj = parseObj(toMassingObj(spec, 'house.mtl'));
    expect(obj.objects).not.toContain('window_box_front_1');
    expect(obj.objects).not.toContain('window_box_front_2');
    expect(obj.objects).toContain('window_box_front_3');
    expect(obj.objects).not.toContain('door_box_front_1');
    expect(obj.objects).not.toContain('window_box_rear_1');
    expect(mesh.partIssues.map((issue) => issue.limits)).toEqual([
      ['left edge'],
      ['right edge'],
      ['below grade'],
      ['right edge', 'above the eave'],
    ]);
    expect(badIndices(obj)).toBe(0);
  });

  it('reports a part with no wall', () => {
    const spec = house([{ type: 'window', wall: 'front', offset: 1, sill: 1, width: 2, height: 2 }], []);
    const mesh = buildMassing(spec);
    const obj = parseObj(toMassingObj(spec, 'house.mtl'));
    expect(mesh.partIssues.map((issue) => issue.limits)).toEqual([['no wall']]);
    expect(mesh.skipped).toEqual([]);
    expect(obj.objects.some((name) => name.startsWith('window_'))).toBe(false);
  });

  it('names every limit one opening crosses', () => {
    const spec = house([{ type: 'window', wall: 'front', offset: -1, sill: -1, width: 40, height: 20 }]);
    const mesh = buildMassing(spec);
    expect(mesh.skipped).toEqual([]);
    expect(mesh.partIssues.map((issue) => issue.limits)).toEqual([
      ['left edge', 'right edge', 'below grade', 'above the eave'],
    ]);
    expect(parseObj(toMassingObj(spec, 'house.mtl')).objects.some((name) => name.startsWith('window_'))).toBe(false);
  });

  it('names a zero width and a missing wall together', () => {
    const sized = house([{ type: 'door', wall: 'front', offset: 1, sill: 0, width: 0, height: 7 }]);
    expect(buildMassing(sized).partIssues.map((issue) => issue.limits)).toEqual([['size']]);
    const bare = house([{ type: 'window', wall: 'front', offset: 1, sill: -1, width: 0, height: 2 }], []);
    expect(buildMassing(bare).partIssues.map((issue) => issue.limits)).toEqual([['below grade', 'no wall', 'size']]);
    expect(parseObj(toMassingObj(bare, 'house.mtl')).objects.some((name) => name.startsWith('window_'))).toBe(false);
  });

  it('rejects a shed opening under the low eave and keeps one under the high eave', () => {
    const wall: PlanPartSpec['wall'] = [
      [-10, -5],
      [10, -5],
      [10, 5],
      [-10, 5],
    ];
    const specFor = (side: 'front' | 'rear'): MassingSpec => ({
      wings: [],
      parts: [
        part({
          name: 'shed',
          kind: 'shed',
          wall,
          roof: wall,
          wallHeight: 12,
          lowHeight: 12,
          highHeight: 17,
          pitch: 6,
          openings: [{ type: 'window', wall: side, offset: 2, sill: 3, width: 4, height: 9 }],
        }),
      ],
      chimneys: [],
      decks: [],
      stairs: [],
    });
    const low = buildMassing(specFor('rear'));
    expect(low.partIssues.map((issue) => issue.limits)).toEqual([['above the eave']]);
    expect(parseObj(toMassingObj(specFor('rear'), 'house.mtl')).objects).not.toContain('window_shed_rear_1');
    const high = buildMassing(specFor('front'));
    expect(high.partIssues).toEqual([]);
    const parsed = parseObj(toMassingObj(specFor('front'), 'house.mtl'));
    expect(parsed.objects).toContain('window_shed_front_1');
    const ys = parsed.faces
      .filter((face) => face.object === 'window_shed_front_1')
      .flatMap((face) => face.verts.map((index) => parsed.vertices[index][1]));
    expect(Math.min(...ys)).toBeCloseTo(3 * CM_PER_FOOT, 2);
    expect(Math.max(...ys)).toBeCloseTo(12 * CM_PER_FOOT, 2);
  });

  it('writes garage_door only when a plan opening uses it', () => {
    const spec = house([{ type: 'garage_door', wall: 'front', offset: 1, sill: 0, width: 9, height: 8 }]);
    const mtl = toMassingMtl(spec);
    expect(mtl).toContain('newmtl garage_door');
    expect(mtl).toContain('Kd 0.78 0.74 0.66');
    expect(toMassingMtl(house([]))).not.toContain('garage_door');
    const parsed = parseObj(toMassingObj(spec, 'house.mtl'));
    expect(parsed.objects).toContain('garage_door_box_front_1');
    expect(parsed.faces.filter((face) => face.object === 'garage_door_box_front_1').every((face) => face.material === 'garage_door')).toBe(true);
  });

  it('rejects an opening type the file does not name', () => {
    expect(() =>
      parseMassing({
        wings: [],
        chimneys: [],
        decks: [],
        stairs: [],
        parts: [
          {
            name: 'box',
            roof: [
              [0, 0],
              [1, 0],
              [1, 1],
            ],
            kind: 'ridge',
            pitch: 6,
            openings: [{ type: 'skylight', wall: 'front', offset: 0, sill: 0, width: 1, height: 1 }],
          },
        ],
      }),
    ).toThrow(/parts\[0\].openings\[0\].type/);
  });
});
