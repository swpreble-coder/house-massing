import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CM_PER_FOOT, WALLS_MATERIAL, cross, dot, faceNormal, sub, type Vec3 } from '../src/geometry/box';
import {
  DOOR_MATERIAL,
  PANEL_EMBED_FT,
  PANEL_PROTRUDE_FT,
  ROOF_MATERIAL,
  SAMPLE_HOUSE,
  WINDOW_MATERIAL,
  buildHouse,
  eaveEdgeHeight,
  houseExtents,
  maxRoofHeight,
  openingWidth,
  ridgeHeightOf,
  roofHeightAt,
  toHouseMtl,
  toHouseObj,
  type HouseSpec,
  type OpeningSpec,
} from '../src/geometry/house';
import { parseObj, type ParsedFace, type ParsedObj } from '../src/geometry/parseObj';

function bounds(vertices: Vec3[]) {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const v of vertices) {
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], v[axis]);
      max[axis] = Math.max(max[axis], v[axis]);
    }
  }
  return { min, max, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] as Vec3 };
}

function signedVolume(parsed: ParsedObj): number {
  let volume = 0;
  for (const face of parsed.faces) {
    for (let i = 1; i < face.verts.length - 1; i++) {
      const a = parsed.vertices[face.verts[0]];
      const b = parsed.vertices[face.verts[i]];
      const c = parsed.vertices[face.verts[i + 1]];
      volume += dot(a, cross(b, c));
    }
  }
  return volume / 6;
}

function faceArea(parsed: ParsedObj, face: ParsedFace): number {
  let area = 0;
  for (let i = 1; i < face.verts.length - 1; i++) {
    const a = parsed.vertices[face.verts[0]];
    const b = parsed.vertices[face.verts[i]];
    const c = parsed.vertices[face.verts[i + 1]];
    const n = cross(sub(b, a), sub(c, a));
    area += Math.hypot(n[0], n[1], n[2]);
  }
  return area / 2;
}

function faceCenter(parsed: ParsedObj, face: ParsedFace): Vec3 {
  const center: Vec3 = [0, 0, 0];
  for (const index of face.verts) {
    const v = parsed.vertices[index];
    center[0] += v[0];
    center[1] += v[1];
    center[2] += v[2];
  }
  return center.map((n) => n / face.verts.length) as Vec3;
}

function shellsOf(parsed: ParsedObj): ParsedFace[][] {
  const parent = parsed.faces.map((_, index) => index);
  const find = (index: number): number => {
    let root = index;
    while (parent[root] !== root) root = parent[root];
    let cursor = index;
    while (parent[cursor] !== root) {
      const next = parent[cursor];
      parent[cursor] = root;
      cursor = next;
    }
    return root;
  };
  const edgeToFace = new Map<string, number>();
  parsed.faces.forEach((face, faceIndex) => {
    for (let i = 0; i < face.verts.length; i++) {
      const a = face.verts[i];
      const b = face.verts[(i + 1) % face.verts.length];
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      const other = edgeToFace.get(key);
      if (other === undefined) edgeToFace.set(key, faceIndex);
      else {
        const left = find(other);
        const right = find(faceIndex);
        parent[left] = right;
      }
    }
  });
  const groups = new Map<number, ParsedFace[]>();
  parsed.faces.forEach((face, index) => {
    const root = find(index);
    const group = groups.get(root) ?? [];
    group.push(face);
    groups.set(root, group);
  });
  return [...groups.values()];
}

function expectClosed(parsed: ParsedObj, mtl: string) {
  expect(parsed.vertices.length).toBeGreaterThan(0);
  expect(parsed.faces.length).toBeGreaterThan(0);
  expect(parsed.objects).toEqual(['house']);
  expect(parsed.mtllib.length).toBeGreaterThan(0);
  for (const name of parsed.materials) {
    expect(mtl).toContain(`newmtl ${name}`);
  }

  const edges = new Map<string, number>();
  for (const face of parsed.faces) {
    expect(face.verts.length).toBeGreaterThanOrEqual(3);
    expect(face.verts.length).toBeLessThanOrEqual(4);
    expect(face.norms).toHaveLength(face.verts.length);
    expect(face.object).toBe('house');
    expect(faceArea(parsed, face)).toBeGreaterThan(0.01);
    const geometric = faceNormal(parsed.vertices, face.verts);
    expect(Math.hypot(...geometric)).toBeGreaterThan(0.99);
    expect(dot(geometric, parsed.normals[face.norms[0]])).toBeGreaterThan(0.999);
    const seen = new Set<number>();
    for (const index of face.verts) {
      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThan(parsed.vertices.length);
      expect(seen.has(index)).toBe(false);
      seen.add(index);
    }
    for (let i = 0; i < face.verts.length; i++) {
      const a = face.verts[i];
      const b = face.verts[(i + 1) % face.verts.length];
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  const bad = [...edges.entries()].filter(([, count]) => count !== 2);
  if (bad.length > 0) {
    const sample = bad.slice(0, 8).map(([key, count]) => {
      const [ia, ib] = key.split(':').map(Number);
      return `${count}x ${key} ${JSON.stringify(parsed.vertices[ia])} -> ${JSON.stringify(parsed.vertices[ib])}`;
    });
    expect(sample, 'every edge is shared by two faces').toEqual([]);
  }
  expect(signedVolume(parsed)).toBeGreaterThan(0);
}

function cm(feet: number): number {
  return feet * CM_PER_FOOT;
}

function exportHouse(spec: HouseSpec) {
  const mesh = buildHouse(spec);
  const obj = toHouseObj(mesh, 'house.mtl');
  const mtl = toHouseMtl();
  return { mesh, obj, mtl, parsed: parseObj(obj) };
}

const canonical: HouseSpec = {
  ...SAMPLE_HOUSE,
  openings: [],
};

describe('30 x 100 x 12 gable, 6/12, 1 ft overhang', () => {
  const { parsed, mtl, mesh } = exportHouse(canonical);

  it('is a closed mesh whose centimeter bounds match the roof plane', () => {
    expectClosed(parsed, mtl);
    expect(mesh.skipped).toEqual([]);
    const { min, max, size } = bounds(parsed.vertices);
    console.log(
      `measured bbox cm: X ${size[0]} (${min[0]} to ${max[0]}), Y ${size[1]} (${min[1]} to ${max[1]}), Z ${size[2]} (${min[2]} to ${max[2]})`,
    );
    console.log(`measured signed volume cm^3: ${signedVolume(parsed)}`);

    expect(size[0]).toBeCloseTo(cm(32), 3);
    expect(size[2]).toBeCloseTo(cm(102), 3);
    expect(size[1]).toBeCloseTo(cm(19.5), 3);
    expect(min[1]).toBeCloseTo(0, 4);
    expect(max[1]).toBeCloseTo(cm(19.5), 3);
    expect(min[0]).toBeCloseTo(-max[0], 4);
    expect(min[2]).toBeCloseTo(-max[2], 4);

    expect(ridgeHeightOf(canonical)).toBeCloseTo(19.5, 6);
    expect(eaveEdgeHeight(canonical)).toBeCloseTo(11.5, 6);
    const eave = parsed.vertices.filter(
      (v) => Math.abs(Math.abs(v[0]) - cm(16)) < 0.01 && Math.abs(v[1] - cm(11.5)) < 0.01,
    );
    expect(eave.length).toBeGreaterThan(0);
    const ridge = parsed.vertices.filter(
      (v) => Math.abs(v[0]) < 0.01 && Math.abs(v[1] - cm(19.5)) < 0.01,
    );
    expect(ridge.length).toBeGreaterThan(0);

    // Wall box 47250 ft^3 plus a 4 inch soffit over the 264 ft^2 overhang.
    const feetVolume = signedVolume(parsed) / CM_PER_FOOT ** 3;
    expect(feetVolume).toBeCloseTo(47338, 0);
  });
});

describe('openings', () => {
  const spec: HouseSpec = { ...SAMPLE_HOUSE };
  const { parsed, mtl, mesh } = exportHouse(spec);

  it('puts the door and windows on their walls, inside the wall rectangle', () => {
    expectClosed(parsed, mtl);
    expect(mesh.skipped).toEqual([]);
    expect(parsed.materials).toEqual([WALLS_MATERIAL, ROOF_MATERIAL, DOOR_MATERIAL, WINDOW_MATERIAL]);

    const shells = shellsOf(parsed);
    const panels = shells.filter((shell) => shell[0].material === DOOR_MATERIAL || shell[0].material === WINDOW_MATERIAL);
    expect(panels).toHaveLength(3);

    const door = spec.openings[0];
    const frontWindow = spec.openings[1];
    const sideWindow = spec.openings[2];
    expectPanel(parsed, panels, door, spec);
    expectPanel(parsed, panels, frontWindow, spec);
    expectPanel(parsed, panels, sideWindow, spec);
  });

  it('skips an opening that leaves the wall', () => {
    const built = buildHouse({
      ...canonical,
      openings: [{ kind: 'window', wall: 'front', offset: 28, sill: 3, height: 4, units: [4] }],
    });
    expect(built.skipped).toHaveLength(1);
    expect(built.faces.some((face) => face.material === WINDOW_MATERIAL)).toBe(false);
  });
});

function expectPanel(parsed: ParsedObj, shells: ParsedFace[][], opening: OpeningSpec, spec: HouseSpec) {
  const material = opening.kind === 'door' ? DOOR_MATERIAL : WINDOW_MATERIAL;
  const sill = opening.sill;
  const width = openingWidth(opening);
  const shell = shells.find((faces) => {
    if (faces[0].material !== material) return false;
    const ys = faces.flatMap((face) => face.verts.map((index) => parsed.vertices[index][1]));
    const mid = (Math.min(...ys) + Math.max(...ys)) / 2 / CM_PER_FOOT;
    return Math.abs(mid - (sill + opening.height / 2)) < 0.05;
  });
  expect(shell, opening.kind).toBeTruthy();
  if (!shell) return;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const face of shell) {
    for (const index of face.verts) {
      const v = parsed.vertices[index];
      minX = Math.min(minX, v[0]);
      maxX = Math.max(maxX, v[0]);
      minY = Math.min(minY, v[1]);
      maxY = Math.max(maxY, v[1]);
      minZ = Math.min(minZ, v[2]);
      maxZ = Math.max(maxZ, v[2]);
    }
  }

  expect(minY / CM_PER_FOOT).toBeCloseTo(sill, 4);
  expect(maxY / CM_PER_FOOT).toBeCloseTo(sill + opening.height, 4);

  const wallX = spec.width / 2;
  const wallZ = spec.depth / 2;
  if (opening.wall === 'front' || opening.wall === 'back') {
    const along0 = opening.wall === 'front' ? -spec.width / 2 + opening.offset : spec.width / 2 - opening.offset - width;
    expect(minX / CM_PER_FOOT).toBeCloseTo(along0, 4);
    expect(maxX / CM_PER_FOOT).toBeCloseTo(along0 + width, 4);
    const plane = opening.wall === 'front' ? -wallZ : wallZ;
    const outward = opening.wall === 'front' ? -1 : 1;
    expect(minZ / CM_PER_FOOT).toBeCloseTo(plane + Math.min(outward * PANEL_PROTRUDE_FT, -outward * PANEL_EMBED_FT), 4);
    expect(maxZ / CM_PER_FOOT).toBeCloseTo(plane + Math.max(outward * PANEL_PROTRUDE_FT, -outward * PANEL_EMBED_FT), 4);
  } else {
    const along0 = opening.wall === 'right' ? -spec.depth / 2 + opening.offset : spec.depth / 2 - opening.offset - width;
    expect(minZ / CM_PER_FOOT).toBeCloseTo(along0, 4);
    expect(maxZ / CM_PER_FOOT).toBeCloseTo(along0 + width, 4);
    const plane = opening.wall === 'right' ? wallX : -wallX;
    const outward = opening.wall === 'right' ? 1 : -1;
    expect(minX / CM_PER_FOOT).toBeCloseTo(plane + Math.min(outward * PANEL_PROTRUDE_FT, -outward * PANEL_EMBED_FT), 4);
    expect(maxX / CM_PER_FOOT).toBeCloseTo(plane + Math.max(outward * PANEL_PROTRUDE_FT, -outward * PANEL_EMBED_FT), 4);
  }

  const center = [0, 0, 0] as Vec3;
  const count = new Set(shell.flatMap((face) => face.verts));
  for (const index of count) {
    const v = parsed.vertices[index];
    center[0] += v[0];
    center[1] += v[1];
    center[2] += v[2];
  }
  center[0] /= count.size;
  center[1] /= count.size;
  center[2] /= count.size;
  for (const face of shell) {
    const outward = dot(faceNormal(parsed.vertices, face.verts), sub(faceCenter(parsed, face), center));
    expect(outward).toBeGreaterThan(0);
  }
}

describe('window groups', () => {
  const grouped: HouseSpec = {
    ...canonical,
    openings: [{ kind: 'window', wall: 'front', offset: 1, sill: 3, height: 4, units: [2, 3, 4] }],
  };

  it('places units side by side with one sill and one head', () => {
    const { parsed, mtl } = exportHouse(grouped);
    expectClosed(parsed, mtl);
    const faces = parsed.faces.filter((face) => face.material === WINDOW_MATERIAL);
    expect(faces).toHaveLength(18);
    const indexes = [...new Set(faces.flatMap((face) => face.verts))];
    const xs = [...new Set(indexes.map((index) => Math.round((parsed.vertices[index][0] / CM_PER_FOOT) * 1e6) / 1e6))].sort(
      (a, b) => a - b,
    );
    const ys = indexes.map((index) => parsed.vertices[index][1] / CM_PER_FOOT);
    expect(xs).toEqual([-14, -12, -9, -5]);
    expect(Math.min(...ys)).toBeCloseTo(3, 4);
    expect(Math.max(...ys)).toBeCloseTo(7, 4);
    expect(xs[xs.length - 1] - xs[0]).toBeCloseTo(openingWidth(grouped.openings[0]), 4);
  });

  it('keeps a gable vent above the eave when it sits inside the triangle', () => {
    const kept = buildHouse({
      ...canonical,
      openings: [{ kind: 'window', wall: 'front', offset: 14, sill: 14, height: 2, units: [2] }],
    });
    expect(kept.skipped).toEqual([]);
    expect(kept.faces.some((face) => face.material === WINDOW_MATERIAL)).toBe(true);

    const skipped = buildHouse({
      ...canonical,
      openings: [{ kind: 'window', wall: 'front', offset: 1, sill: 14, height: 2, units: [2] }],
    });
    expect(skipped.skipped).toHaveLength(1);
  });
});

describe('other roofs', () => {
  it('builds a hip, a shed, a flat lid, and a gable along the width', () => {
    for (const spec of [
      { ...canonical, roof: 'hip' as const },
      { ...canonical, roof: 'shed' as const },
      { ...canonical, roof: 'flat' as const },
      { ...canonical, roof: 'gable' as const, ridge: 'x' as const },
      { ...canonical, roof: 'gable' as const, overhang: 0 },
      { ...canonical, width: 40, depth: 40, roof: 'hip' as const },
    ]) {
      const { parsed, mtl } = exportHouse(spec);
      expectClosed(parsed, mtl);
      const { min, max } = bounds(parsed.vertices);
      const expected = houseExtents(spec);
      expect(min[0] / CM_PER_FOOT).toBeCloseTo(expected.min[0], 4);
      expect(max[0] / CM_PER_FOOT).toBeCloseTo(expected.max[0], 4);
      expect(min[1]).toBeCloseTo(0, 4);
      expect(max[1] / CM_PER_FOOT).toBeCloseTo(expected.max[1], 4);
      expect(min[2] / CM_PER_FOOT).toBeCloseTo(expected.min[2], 4);
      expect(max[2] / CM_PER_FOOT).toBeCloseTo(expected.max[2], 4);
    }
  });

  it('rejects an overhang that drops through the ground', () => {
    expect(() => buildHouse({ ...canonical, pitch: 48, overhang: 4 })).toThrow(/ground/);
  });
});

describe('roof surface height', () => {
  it('follows the gable plane, including the overhang', () => {
    expect(roofHeightAt(canonical, 0, 0)).toBeCloseTo(19.5, 6);
    expect(roofHeightAt(canonical, 15, 40)).toBeCloseTo(12, 6);
    expect(roofHeightAt(canonical, 16, 0)).toBeCloseTo(11.5, 6);
    expect(roofHeightAt(canonical, 16.1, 0)).toBeNull();
    expect(maxRoofHeight(canonical, -1, 1, -2, 2)).toBeCloseTo(19.5, 6);
  });

  it('raises the shed at the high eave and peaks a hip at the ridge', () => {
    const shed: HouseSpec = { ...canonical, roof: 'shed' };
    expect(roofHeightAt(shed, -15, 0)).toBeCloseTo(27, 6);
    expect(roofHeightAt(shed, -16, 0)).toBeCloseTo(27.5, 6);
    expect(roofHeightAt(shed, 15, 0)).toBeCloseTo(12, 6);

    const hip: HouseSpec = { ...canonical, width: 40, depth: 40, roof: 'hip' };
    expect(roofHeightAt(hip, 0, 0)).toBeCloseTo(22, 6);
    expect(maxRoofHeight(hip, -2, 2, 18, 21)).toBeCloseTo(12 + (20 - 18) * 0.5, 6);
  });
});

describe('roof without walls', () => {
  const shed: HouseSpec = {
    width: 30,
    depth: 12,
    height: 7,
    roof: 'shed',
    pitch: 3,
    ridge: 'x',
    overhang: 1,
    openings: [],
    walls: false,
  };

  it('closes a shed shell whose high edge follows the wall line plus the overhang', () => {
    const { parsed, mtl } = exportHouse(shed);
    expectClosed(parsed, mtl);
    expect(parsed.materials).toEqual([ROOF_MATERIAL]);
    expect(signedVolume(parsed)).toBeGreaterThan(0);
    const { min, max } = bounds(parsed.vertices);
    expect(max[1]).toBeCloseTo(cm(10.25), 3);
    expect(min[1]).toBeCloseTo(cm(7 - 1 * (3 / 12) - 1 / 3), 3);
    expect(min[1]).toBeGreaterThan(0);
  });

  it('refuses a gable, a missing overhang, or an opening', () => {
    expect(() => buildHouse({ ...shed, roof: 'gable', ridge: 'z' })).toThrow(/hip, a shed, or a flat lid/);
    expect(() => buildHouse({ ...shed, overhang: 0 })).toThrow(/overhang/);
    expect(() =>
      buildHouse({
        ...shed,
        openings: [{ kind: 'window', wall: 'front', offset: 1, sill: 3, height: 2, units: [2] }],
      }),
    ).toThrow(/openings/);
  });

  it('builds a hip shell and no wall box', () => {
    const hip: HouseSpec = { ...shed, width: 24, depth: 16, roof: 'hip', pitch: 6, ridge: 'z' };
    const { parsed, mtl } = exportHouse(hip);
    expectClosed(parsed, mtl);
    expect(parsed.materials).toEqual([ROOF_MATERIAL]);
    const { min, max } = bounds(parsed.vertices);
    expect(min[1]).toBeGreaterThan(0);
    expect(max[1] / CM_PER_FOOT).toBeCloseTo(hip.height + (Math.min(hip.width, hip.depth) / 2) * (hip.pitch / 12), 4);

    const longHip: HouseSpec = { ...shed, width: 16, depth: 24, roof: 'hip', pitch: 6, ridge: 'z' };
    const long = exportHouse(longHip);
    expectClosed(long.parsed, long.mtl);
    expect(long.parsed.materials).toEqual([ROOF_MATERIAL]);
  });
});

describe('shed slope', () => {
  const base: HouseSpec = {
    width: 20,
    depth: 12,
    height: 8,
    roof: 'shed',
    pitch: 6,
    ridge: 'z',
    overhang: 1,
    openings: [],
  };

  it('keeps the ridge default when slope is omitted, including an explicit match', () => {
    const omitted = buildHouse(base);
    const right = buildHouse({ ...base, slope: 'right' });
    expect(right.vertices).toEqual(omitted.vertices);
    expect(right.faces).toEqual(omitted.faces);

    const alongWidth = buildHouse({ ...base, ridge: 'x' });
    const back = buildHouse({ ...base, ridge: 'x', slope: 'back' });
    expect(back.vertices).toEqual(alongWidth.vertices);
    expect(back.faces).toEqual(alongWidth.faces);

    expect(roofHeightAt(base, 10, 0)).toBeCloseTo(8, 6);
    expect(roofHeightAt(base, -10, 0)).toBeCloseTo(8 + 20 * 0.5, 6);
    expect(roofHeightAt({ ...base, ridge: 'x' }, 0, 6)).toBeCloseTo(8, 6);
    expect(roofHeightAt({ ...base, ridge: 'x' }, 0, -6)).toBeCloseTo(8 + 12 * 0.5, 6);
  });

  it.each([
    ['front', 0, -6, 0, 6],
    ['back', 0, 6, 0, -6],
    ['left', -10, 0, 10, 0],
    ['right', 10, 0, -10, 0],
  ] as const)('sets the %s wall line at the eave and rises toward the opposite edge', (slope, lx, lz, hx, hz) => {
    const spec: HouseSpec = { ...base, slope, walls: false };
    const rise = (slope === 'front' || slope === 'back' ? spec.depth : spec.width) * (spec.pitch / 12);
    expect(roofHeightAt(spec, lx, lz)).toBeCloseTo(spec.height, 6);
    expect(roofHeightAt(spec, hx, hz)).toBeCloseTo(spec.height + rise, 6);
    const { parsed, mtl } = exportHouse(spec);
    expectClosed(parsed, mtl);
    expect(parsed.materials).toEqual([ROOF_MATERIAL]);
    const low = roofEdge(parsed, slope, 'low');
    const high = roofEdge(parsed, slope, 'high');
    expect(low).toBeLessThan(high);
    expect(low / CM_PER_FOOT).toBeCloseTo(spec.height - spec.overhang * (spec.pitch / 12), 3);
    expect(high / CM_PER_FOOT).toBeCloseTo(spec.height + rise + spec.overhang * (spec.pitch / 12), 3);
  });
});

function roofEdge(parsed: ParsedObj, slope: 'front' | 'back' | 'left' | 'right', end: 'low' | 'high'): number {
  const axis = slope === 'left' || slope === 'right' ? 0 : 2;
  const lowAtMin = slope === 'front' || slope === 'left';
  const values = parsed.vertices.map((vertex) => vertex[axis]);
  const target = (end === 'low') === lowAtMin ? Math.min(...values) : Math.max(...values);
  const ys = parsed.vertices.filter((vertex) => Math.abs(vertex[axis] - target) < 1e-3).map((vertex) => vertex[1]);
  return Math.max(...ys);
}

describe('sample file', () => {
  it('matches the exporter', () => {
    const mesh = buildHouse(SAMPLE_HOUSE);
    expect(toHouseObj(mesh, 'house_30x100x12_gable.mtl')).toBe(
      readFileSync('samples/house_30x100x12_gable.obj', 'utf8'),
    );
    expect(toHouseMtl()).toBe(readFileSync('samples/house_30x100x12_gable.mtl', 'utf8'));
  });
});
