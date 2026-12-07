import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CM_PER_FOOT, WALLS_MATERIAL } from '../src/geometry/box';
import { ROOF_MATERIAL, SAMPLE_HOUSE } from '../src/geometry/house';
import { meshBounds, parseMassing, singleWing, toMassingObj, wallFootprint, type MassingSpec, type WingSpec } from '../src/geometry/massing';
import { parseObj } from '../src/geometry/parseObj';
import type { PlanPoint } from '../src/geometry/planPart';
import { formatFeetInches, planSheet, type SheetPart } from '../src/plan/sheet';
import { planSvg } from '../src/plan/svg';

function load(path: string): MassingSpec {
  return parseMassing(JSON.parse(readFileSync(path, 'utf8')));
}

function span(points: readonly PlanPoint[]): { length: number; width: number } {
  const xs = points.map((point) => point[0]);
  const zs = points.map((point) => point[1]);
  return { length: Math.max(...xs) - Math.min(...xs), width: Math.max(...zs) - Math.min(...zs) };
}

function materialSize(spec: MassingSpec, material: string): { width: number; depth: number } {
  const parsed = parseObj(toMassingObj(spec, 'house.mtl'));
  const verts = parsed.faces.filter((face) => face.material === material).flatMap((face) => face.verts.map((index) => parsed.vertices[index]));
  const bounds = meshBounds(verts);
  return { width: (bounds.max[0] - bounds.min[0]) / CM_PER_FOOT, depth: (bounds.max[2] - bounds.min[2]) / CM_PER_FOOT };
}

function objectTop(spec: MassingSpec, object: string): number {
  const parsed = parseObj(toMassingObj(spec, 'house.mtl'));
  return Math.max(...parsed.faces.filter((face) => face.object === object).flatMap((face) => face.verts.map((index) => parsed.vertices[index][1] / CM_PER_FOOT)));
}

function part(parts: readonly SheetPart[], name: string): SheetPart {
  const found = parts.find((item) => item.name === name);
  if (!found) throw new Error(`no part ${name}`);
  return found;
}

function wing(over: Partial<WingSpec> = {}): WingSpec {
  return { name: 'main', x: 0, z: 0, width: 30, depth: 40, height: 12, roof: 'gable', pitch: 6, ridge: 'z', overhang: 1, openings: [], ...over };
}

function only(wings: WingSpec[], extra: Partial<MassingSpec> = {}): MassingSpec {
  return { wings, chimneys: [], decks: [], stairs: [], ...extra };
}

describe('formatFeetInches', () => {
  it('writes feet and the nearest inch', () => {
    expect(formatFeetInches(32.5)).toBe(`32'-6"`);
    expect(formatFeetInches(20)).toBe(`20'-0"`);
    expect(formatFeetInches(11.99)).toBe(`12'-0"`);
    expect(formatFeetInches(77.29)).toBe(`77'-3"`);
  });
});

describe('95 x 79 plan sheet', () => {
  const spec = load('samples/house_95x79.json');
  const sheet = planSheet(spec, 'house 95x79');
  const raw = JSON.parse(readFileSync('samples/house_95x79.json', 'utf8')) as {
    parts: { name: string; wall: PlanPoint[]; roof: PlanPoint[]; wallHeight?: number; pitch: number; lowHeight?: number; highHeight?: number }[];
  };
  const source = (name: string) => {
    const found = raw.parts.find((item) => item.name === name);
    if (!found) throw new Error(`no source ${name}`);
    return found;
  };

  it('puts the front at maximum Z and numbers every part, then each chimney', () => {
    expect(sheet.title).toBe('house 95x79');
    expect(sheet.front).toBe('maxZ');
    expect(sheet.parts.map((item) => item.n)).toEqual(sheet.parts.map((_, index) => index + 1));
    expect(sheet.parts.map((item) => item.name)).toEqual([
      ...raw.parts.map((item) => item.name),
      ...spec.chimneys.map((chimney) => `chimney ${chimney.name}`),
    ]);
    expect(new Set(sheet.parts.map((item) => item.slug)).size).toBe(sheet.parts.length);
  });

  it('labels main_2story from its wall polygon and its spec heights', () => {
    const main = part(sheet.parts, 'main_2story');
    const wall = span(source('main_2story').wall);
    expect(main.lengthFt).toBeCloseTo(wall.length, 9);
    expect(main.widthFt).toBeCloseTo(wall.width, 9);
    expect(main.wallHeightFt).toBe(20);
    expect(main.topHeightFt).toBe(37.5);
    expect(main.pitch).toBe(11);
    expect(main.outline).toBe('rect');
    expect(main.slug).toBe('main_2story');
    expect(main.ridge).not.toBeNull();
  });

  it('calls the bay a polygon', () => {
    const bay = part(sheet.parts, 'left_bay_polygon');
    const wall = span(source('left_bay_polygon').wall);
    expect(bay.outline).toBe('polygon');
    expect(bay.edgesFt).toEqual([]);
    expect(bay.lengthFt).toBeCloseTo(wall.length, 9);
    expect(bay.widthFt).toBeCloseTo(wall.width, 9);
    expect(bay.topHeightFt).toBe(18);
    expect(bay.wallHeightFt).toBe(11.8);
    expect(bay.ridge).toBeNull();
  });

  it('tops the rear skirt shed where its pitch meets the high roof edge', () => {
    const skirt = part(sheet.parts, 'rear_skirt_first_floor');
    const item = source('rear_skirt_first_floor');
    const wallRear = Math.min(...item.wall.map((point) => point[1]));
    const roofFront = Math.max(...item.roof.map((point) => point[1]));
    expect(skirt.wallHeightFt).toBe(item.wallHeight);
    expect(skirt.topHeightFt).toBeCloseTo((item.wallHeight ?? 0) + (roofFront - wallRear) * (item.pitch / 12), 9);
    expect(skirt.ridge).toBeNull();
  });

  it('gives the roof-only porch its low and high edges and measures its roof', () => {
    const porch = part(sheet.parts, 'rear_porch_metal');
    const item = source('rear_porch_metal');
    const roof = span(item.roof);
    expect(porch.wall).toEqual([]);
    expect(porch.wallHeightFt).toBe(item.lowHeight);
    expect(porch.topHeightFt).toBeCloseTo(item.highHeight ?? 0, 9);
    expect(porch.lengthFt).toBeCloseTo(roof.length, 9);
    expect(porch.widthFt).toBeCloseTo(roof.width, 9);
  });

  it('tops each chimney at the crown in the OBJ', () => {
    for (const chimney of spec.chimneys) {
      const row = part(sheet.parts, `chimney ${chimney.name}`);
      expect(row.topHeightFt).toBeCloseTo(objectTop(spec, `chimney_${chimney.name}`), 6);
      expect(row.lengthFt).toBe(chimney.width);
      expect(row.widthFt).toBe(chimney.depth);
      expect(row.wallHeightFt).toBeNull();
      expect(row.pitch).toBeNull();
    }
  });

  it('matches the wall footprint and the OBJ roof edge', () => {
    const foot = wallFootprint(spec);
    expect(sheet.wall.widthFt).toBeCloseTo(foot.width, 9);
    expect(sheet.wall.depthFt).toBeCloseTo(foot.depth, 9);
    const roof = materialSize(spec, ROOF_MATERIAL);
    expect(Math.abs(sheet.roof.widthFt - roof.width) * 12).toBeLessThan(0.5);
    expect(Math.abs(sheet.roof.depthFt - roof.depth) * 12).toBeLessThan(0.5);
    expect(roof.width).toBeCloseTo(95, 2);
    expect(roof.depth).toBeCloseTo(79.29, 2);
  });

  it('shows those dimensions on the plan image', () => {
    const drawn = planSvg(sheet);
    const main = part(sheet.parts, 'main_2story');
    const bay = part(sheet.parts, 'left_bay_polygon');
    expect(drawn.width).toBe(3000);
    expect(drawn.svg).toContain(`id="part-${main.slug}"`);
    expect(group(drawn.svg, `part-${main.slug}`)).toContain(formatFeetInches(main.lengthFt));
    expect(group(drawn.svg, `part-${main.slug}`)).toContain(formatFeetInches(main.widthFt));
    expect(group(drawn.svg, `part-${main.slug}`)).toContain(formatFeetInches(20));
    expect(group(drawn.svg, `part-${main.slug}`)).toContain(formatFeetInches(37.5));
    expect(group(drawn.svg, `part-${main.slug}`)).toContain('11/12');
    const bayText = `${group(drawn.svg, `part-${bay.slug}`)}\n${group(drawn.svg, 'legend')}`;
    expect(bayText).toContain('left_bay_polygon');
    expect(bayText).toContain('polygon');
    expect(bayText).toContain(formatFeetInches(bay.lengthFt));
    expect(bayText).toContain(formatFeetInches(bay.widthFt));
    const roof = materialSize(spec, ROOF_MATERIAL);
    expect(textById(drawn.svg, 'overall-roof-width')).toContain(formatFeetInches(roof.width));
    expect(textById(drawn.svg, 'overall-roof-depth')).toContain(formatFeetInches(roof.depth));
    expect(textById(drawn.svg, 'overall-wall-width')).toContain(formatFeetInches(sheet.wall.widthFt));
    expect(textById(drawn.svg, 'overall-wall-depth')).toContain(formatFeetInches(sheet.wall.depthFt));
    expect(drawn.svg).toContain('>Front<');
  });
});

function group(svg: string, id: string): string {
  const start = svg.indexOf(`<g id="${id}">`);
  const end = svg.indexOf('</g>', start);
  return start < 0 || end < 0 ? '' : svg.slice(start, end);
}

function textById(svg: string, id: string): string {
  const match = svg.match(new RegExp(`<text id="${id}"[^>]*>([^<]*)</text>`));
  return match?.[1] ?? '';
}

describe('one-wing plan sheet', () => {
  const sheet = planSheet(singleWing(SAMPLE_HOUSE), 'House');

  it('reads the sample gable house', () => {
    expect(sheet.front).toBe('minZ');
    expect(sheet.parts).toHaveLength(1);
    const main = sheet.parts[0];
    expect(main.n).toBe(1);
    expect(main.lengthFt).toBe(30);
    expect(main.widthFt).toBe(100);
    expect(main.wallHeightFt).toBe(12);
    expect(main.topHeightFt).toBe(12 + (30 / 2) * (6 / 12));
    expect(main.pitch).toBe(6);
    expect(main.outline).toBe('rect');
    expect(sheet.roof.widthFt).toBe(32);
    expect(sheet.roof.depthFt).toBe(102);
    expect(sheet.wall.widthFt).toBe(30);
    expect(sheet.wall.depthFt).toBe(100);
  });

  it('runs the gable ridge the full roof length down the middle', () => {
    expect(sheet.parts[0].ridge).toEqual([
      [15, -1],
      [15, 101],
    ]);
  });
});

describe('wing roofs', () => {
  it('centers a hip ridge on the longer side and drops it on a square', () => {
    const long = planSheet(only([wing({ roof: 'hip', width: 60, depth: 40, ridge: 'z' })]), 'House').parts[0];
    expect(long.ridge).toEqual([
      [20, 20],
      [40, 20],
    ]);
    expect(planSheet(only([wing({ roof: 'hip', width: 30, depth: 30 })]), 'House').parts[0].ridge).toBeNull();
  });

  it('leaves the ridge and the pitch off a flat lid and a zero pitch', () => {
    for (const over of [{ roof: 'flat' as const }, { pitch: 0 }]) {
      const row = planSheet(only([wing(over)]), 'House').parts[0];
      expect(row.ridge).toBeNull();
      expect(row.pitch).toBeNull();
      expect(row.topHeightFt).toBe(12);
    }
  });

  it('draws a roof with no walls and measures that roof', () => {
    const sheet = planSheet(only([wing({ roof: 'shed', walls: false, overhang: 1 })]), 'House');
    const row = sheet.parts[0];
    expect(row.wall).toEqual([]);
    expect(row.lengthFt).toBe(32);
    expect(row.widthFt).toBe(42);
    expect(sheet.wall.widthFt).toBe(32);
  });
});

describe('decks and stairs', () => {
  const outline: PlanPoint[] = [
    [0, 0],
    [12, 0],
    [16, 6],
    [8, 10],
    [0, 8],
  ];
  const spec = only([wing({ overhang: 0, roof: 'flat' })], {
    decks: [{ name: 'pad', outline, floor: 8, posts: 'none', post: 1, spacing: 8, rails: [] }],
    stairs: [{ name: 'down', x: 0, z: 0, dx: 0, dz: 3, width: 4, from: 8, to: 0, rise: 7 / 12, tread: 11 / 12, rails: false }],
  });
  const sheet = planSheet(spec, 'House');

  it('lists a five-corner deck by its edges and tops it at the floor', () => {
    const deck = part(sheet.parts, 'deck pad');
    expect(deck.outline).toBe('edges');
    expect(deck.edgesFt).toEqual(outline.map((point, index) => {
      const next = outline[(index + 1) % outline.length];
      return Math.hypot(next[0] - point[0], next[1] - point[1]);
    }));
    expect(deck.lengthFt).toBe(16);
    expect(deck.widthFt).toBe(10);
    expect(deck.topHeightFt).toBe(8);
    expect(deck.wallHeightFt).toBeNull();
  });

  it('measures stairs by tread count times tread, and keeps them out of the wall size', () => {
    const stair = part(sheet.parts, 'stairs down');
    const treads = Math.ceil(8 / (7 / 12));
    expect(stair.lengthFt).toBeCloseTo(treads * (11 / 12), 9);
    expect(stair.widthFt).toBe(4);
    expect(stair.topHeightFt).toBe(8);
    expect(span(stair.wall).width).toBeCloseTo(treads * (11 / 12), 9);
    expect(sheet.parts.map((item) => item.name)).toEqual(['main', 'deck pad', 'stairs down']);
    expect(sheet.wall.widthFt).toBe(30);
    expect(sheet.wall.depthFt).toBe(40);
  });

  it('keeps the 85 ft house decks out of the wall size and the roof edge', () => {
    const house = load('samples/house_85x57_multiwing.json');
    const houseSheet = planSheet(house, 'House');
    const foot = wallFootprint(house);
    const walls = materialSize(house, WALLS_MATERIAL);
    const roof = materialSize(house, ROOF_MATERIAL);
    expect(houseSheet.wall.widthFt).toBeCloseTo(foot.width, 9);
    expect(houseSheet.wall.depthFt).toBeCloseTo(foot.depth, 9);
    expect(houseSheet.wall.depthFt).toBeCloseTo(walls.depth, 4);
    expect(houseSheet.roof.widthFt).toBeCloseTo(roof.width, 4);
    expect(houseSheet.roof.depthFt).toBeCloseTo(roof.depth, 4);
    expect(houseSheet.parts.map((item) => item.name)).toEqual([
      ...house.wings.map((item) => item.name),
      ...house.chimneys.map((item) => `chimney ${item.name}`),
      ...house.decks.map((item) => `deck ${item.name}`),
      ...house.stairs.map((item) => `stairs ${item.name}`),
    ]);
  });
});
