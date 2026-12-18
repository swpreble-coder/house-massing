import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CM_PER_FOOT, WALLS_MATERIAL, dot, faceNormal, sub, type Vec3 } from '../src/geometry/box';
import {
  ROOF_MATERIAL,
  SAMPLE_HOUSE,
  buildHouse,
  maxRoofHeight,
  ridgeHeightOf,
  toHouseMtl,
  toHouseObj,
} from '../src/geometry/house';
import {
  CHIMNEY_MATERIAL,
  CHIMNEY_RISE_FT,
  DECK_MATERIAL,
  DECK_THICKNESS_FT,
  POST_MATERIAL,
  POST_SIDES,
  RAILING_HEIGHT_FT,
  RAILING_MATERIAL,
  RAILING_THICKNESS_FT,
  STEP_RISE_FT,
  STEP_TREAD_FT,
  buildMassing,
  isPlainHouse,
  meshBounds,
  parseMassing,
  rectOutline,
  singleWing,
  toMassingMtl,
  toMassingObj,
  wallFootprint,
  type DeckSpec,
  type MassingSpec,
  type StairSpec,
  type WingSpec,
} from '../src/geometry/massing';
import { planSurfaceHeight } from '../src/geometry/planPart';
import { parseObj, type ParsedFace, type ParsedObj } from '../src/geometry/parseObj';

function wing(over: Partial<WingSpec> = {}): WingSpec {
  return {
    name: 'main',
    x: 0,
    z: 0,
    width: 30,
    depth: 40,
    height: 12,
    roof: 'gable',
    pitch: 6,
    ridge: 'z',
    overhang: 1,
    openings: [],
    ...over,
  };
}

function badIndices(parsed: ParsedObj): number {
  let bad = 0;
  for (const face of parsed.faces) {
    const seen = new Set<number>();
    for (const index of face.verts) {
      if (index < 0 || index >= parsed.vertices.length || seen.has(index)) bad += 1;
      seen.add(index);
    }
    for (const index of face.norms) {
      if (index < 0 || index >= parsed.normals.length) bad += 1;
    }
    if (face.norms.length !== face.verts.length) bad += 1;
  }
  return bad;
}

function unresolvedMaterials(parsed: ParsedObj, mtl: string): string[] {
  return parsed.materials.filter((name) => !mtl.includes(`newmtl ${name}`));
}

function edgeCounts(faces: ParsedFace[]): Map<string, number> {
  const edges = new Map<string, number>();
  for (const face of faces) {
    for (let i = 0; i < face.verts.length; i++) {
      const a = face.verts[i];
      const b = face.verts[(i + 1) % face.verts.length];
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  return edges;
}

function expectClosedFaces(parsed: ParsedObj, faces: ParsedFace[]) {
  const bad = [...edgeCounts(faces).values()].filter((count) => count !== 2);
  expect(bad).toEqual([]);
  for (const face of faces) {
    const normal = faceNormal(parsed.vertices, face.verts);
    expect(Math.hypot(...normal)).toBeGreaterThan(0.99);
    expect(parsed.normals[face.norms[0]]).toBeDefined();
  }
}

describe('one wing', () => {
  it('exports the same bytes as the confirmed gable sample', () => {
    const spec = singleWing(SAMPLE_HOUSE);
    expect(isPlainHouse(spec)).toBe(true);
    expect(toMassingObj(spec, 'house_30x100x12_gable.mtl')).toBe(
      readFileSync('samples/house_30x100x12_gable.obj', 'utf8'),
    );
    expect(toMassingMtl(spec)).toBe(readFileSync('samples/house_30x100x12_gable.mtl', 'utf8'));
    expect(toMassingObj(spec, 'house.mtl')).toBe(toHouseObj(buildHouse(SAMPLE_HOUSE), 'house.mtl'));
    expect(toMassingMtl(spec)).toBe(toHouseMtl());
  });

  it('keeps that file when the only wing is shifted, because the footprint is centered', () => {
    const spec = singleWing(SAMPLE_HOUSE);
    const shifted: MassingSpec = {
      ...spec,
      wings: [{ ...spec.wings[0], x: 12, z: -4 }],
    };
    expect(toMassingObj(shifted, 'house.mtl')).toBe(toHouseObj(buildHouse(SAMPLE_HOUSE), 'house.mtl'));
  });
});

describe('wings', () => {
  it('centers the wall footprint and keeps overlapping solids', () => {
    const spec: MassingSpec = {
      wings: [
        wing({ name: 'left', x: 0, z: 0, width: 20, depth: 20, overhang: 0, roof: 'flat' }),
        wing({ name: 'right', x: 10, z: 0, width: 20, depth: 20, overhang: 0, roof: 'flat' }),
      ],
      chimneys: [],
      decks: [],
      stairs: [],
    };
    const mesh = buildMassing(spec);
    const left = buildHouse({ ...SAMPLE_HOUSE, width: 20, depth: 20, overhang: 0, roof: 'flat', openings: [] });
    const right = buildHouse({ ...SAMPLE_HOUSE, width: 20, depth: 20, overhang: 0, roof: 'flat', openings: [] });
    expect(mesh.vertices).toHaveLength(left.vertices.length + right.vertices.length);

    const foot = wallFootprint(spec);
    expect(foot.width).toBe(30);
    expect(foot.depth).toBe(20);
    const { min, max } = meshBounds(mesh.vertices);
    expect(min[0]).toBeCloseTo(-foot.width / 2, 6);
    expect(max[0]).toBeCloseTo(foot.width / 2, 6);
    expect(min[2]).toBeCloseTo(-foot.depth / 2, 6);
    expect(max[2]).toBeCloseTo(foot.depth / 2, 6);
    expect(min[1]).toBe(0);

    const parsed = parseObj(toMassingObj(spec, 'house.mtl'));
    expect(parsed.objects).toEqual(['wing_left', 'roof_left', 'wing_right', 'roof_right']);
    expect(badIndices(parsed)).toBe(0);
  });

  it('moves a door with its wing', () => {
    const door = { kind: 'door' as const, wall: 'front' as const, offset: 2, sill: 0, units: [3], height: 7 };
    const spec: MassingSpec = {
      wings: [
        wing({ name: 'left', x: 0, z: 0, width: 20, depth: 20, overhang: 0, roof: 'flat', openings: [door] }),
        wing({ name: 'right', x: 20, z: 0, width: 20, depth: 20, overhang: 0, roof: 'flat' }),
      ],
      chimneys: [],
      decks: [],
      stairs: [],
    };
    const parsed = parseObj(toMassingObj(spec, 'house.mtl'));
    const doorVerts = parsed.faces
      .filter((face) => face.object === 'wing_left' && face.material === 'door')
      .flatMap((face) => face.verts);
    const xs = doorVerts.map((index) => parsed.vertices[index][0] / CM_PER_FOOT);
    expect(Math.min(...xs)).toBeCloseTo(-18, 4);
    expect(Math.max(...xs)).toBeCloseTo(-15, 4);
  });
});

describe('chimney', () => {
  it('stands on the ground and clears the ridge by the editable rise', () => {
    const spec: MassingSpec = {
      wings: [wing({ width: 30, depth: 100, height: 12, pitch: 6, ridge: 'z' })],
      chimneys: [{ name: '1', x: 14, z: 49, width: 2, depth: 2, rise: CHIMNEY_RISE_FT }],
      decks: [],
      stairs: [],
    };
    const parsed = parseObj(toMassingObj(spec, 'house.mtl'));
    const verts = parsed.faces
      .filter((face) => face.material === CHIMNEY_MATERIAL)
      .flatMap((face) => face.verts.map((index) => parsed.vertices[index]));
    const ys = verts.map((v) => v[1] / CM_PER_FOOT);
    const xs = verts.map((v) => v[0] / CM_PER_FOOT);
    expect(Math.min(...ys)).toBeCloseTo(0, 4);
    expect(Math.max(...ys)).toBeCloseTo(19.5 + CHIMNEY_RISE_FT, 4);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(2, 4);
    expectClosedFaces(
      parsed,
      parsed.faces.filter((face) => face.object === 'chimney_1'),
    );
  });
});

describe('decks', () => {
  const deck: DeckSpec = {
    name: 'upper',
    outline: rectOutline(0, 0, 16, 8),
    floor: 11,
    posts: 'round',
    post: 1,
    spacing: 8,
    rails: [1, 2, 3],
  };

  function withDeck(over: Partial<DeckSpec> = {}): MassingSpec {
    return {
      wings: [wing({ overhang: 0, roof: 'flat' })],
      chimneys: [],
      decks: [{ ...deck, ...over }],
      stairs: [],
    };
  }

  it('builds a 1 ft slab, round columns to the ground, and a 3 ft railing', () => {
    const spec = withDeck();
    const parsed = parseObj(toMassingObj(spec, 'house.mtl'));
    const mtl = toMassingMtl(spec);
    expect(unresolvedMaterials(parsed, mtl)).toEqual([]);
    expect(badIndices(parsed)).toBe(0);

    const slab = parsed.faces.filter((face) => face.object === 'deck_upper');
    const posts = parsed.faces.filter((face) => face.object === 'posts_upper');
    const rails = parsed.faces.filter((face) => face.object === 'railing_upper');
    const slabY = slab.flatMap((face) => face.verts.map((index) => parsed.vertices[index][1] / CM_PER_FOOT));
    expect(Math.max(...slabY)).toBeCloseTo(deck.floor, 4);
    expect(Math.min(...slabY)).toBeCloseTo(deck.floor - DECK_THICKNESS_FT, 4);

    const postCount = 6;
    expect(posts).toHaveLength(postCount * POST_SIDES * 3);
    const postY = posts.flatMap((face) => face.verts.map((index) => parsed.vertices[index][1] / CM_PER_FOOT));
    expect(Math.min(...postY)).toBeCloseTo(0, 4);
    expect(Math.max(...postY)).toBeCloseTo(deck.floor - DECK_THICKNESS_FT, 4);

    const railY = rails.flatMap((face) => face.verts.map((index) => parsed.vertices[index][1] / CM_PER_FOOT));
    expect(Math.min(...railY)).toBeCloseTo(deck.floor, 4);
    expect(Math.max(...railY)).toBeCloseTo(deck.floor + RAILING_HEIGHT_FT, 4);
    const slabZ = slab.flatMap((face) => face.verts.map((index) => parsed.vertices[index][2] / CM_PER_FOOT));
    const railZ = rails.flatMap((face) => face.verts.map((index) => parsed.vertices[index][2] / CM_PER_FOOT));
    expect(Math.max(...railZ) - Math.max(...slabZ)).toBeCloseTo(RAILING_THICKNESS_FT / 2, 4);

    expectClosedFaces(parsed, slab);
    expectClosedFaces(parsed, posts);
    expectClosedFaces(parsed, rails);
    expect(parsed.materials).toContain(DECK_MATERIAL);
    expect(parsed.materials).toContain(POST_MATERIAL);
    expect(parsed.materials).toContain(RAILING_MATERIAL);
  });

  it('uses square posts when asked', () => {
    const parsed = parseObj(toMassingObj(withDeck({ posts: 'square', rails: [] }), 'house.mtl'));
    const posts = parsed.faces.filter((face) => face.material === POST_MATERIAL);
    expect(posts).toHaveLength(6 * 6);
    expect(parsed.objects).not.toContain('railing_upper');
  });

  it('rejects a slab that would pass through the ground', () => {
    expect(() => buildMassing(withDeck({ floor: 0.5 }))).toThrow(/slab/);
  });
});

describe('polygon decks', () => {
  it('keeps every corner and spaces posts along the edges', () => {
    const outline: [number, number][] = [
      [0, 0],
      [12, 0],
      [16, 6],
      [8, 10],
      [0, 8],
    ];
    const spec: MassingSpec = {
      wings: [wing({ overhang: 0, roof: 'flat' })],
      chimneys: [],
      decks: [
        {
          name: 'pad',
          outline,
          floor: 8,
          posts: 'square',
          post: 1,
          spacing: 8,
          rails: [0],
        },
      ],
      stairs: [],
    };
    const parsed = parseObj(toMassingObj(spec, 'house.mtl'));
    const mtl = toMassingMtl(spec);
    expect(unresolvedMaterials(parsed, mtl)).toEqual([]);
    expect(badIndices(parsed)).toBe(0);
    const slab = parsed.faces.filter((face) => face.object === 'deck_pad');
    const posts = parsed.faces.filter((face) => face.object === 'posts_pad');
    expectClosedFaces(parsed, slab);
    expectClosedFaces(parsed, posts);
    const slabY = slab.flatMap((face) => face.verts.map((index) => parsed.vertices[index][1] / CM_PER_FOOT));
    expect(Math.max(...slabY)).toBeCloseTo(8, 4);
    expect(Math.min(...slabY)).toBeCloseTo(7, 4);

    const foot = wallFootprint(spec);
    const shiftX = (foot.minX + foot.maxX) / 2;
    const shiftZ = (foot.minZ + foot.maxZ) / 2;
    const postVerts = posts.flatMap((face) => face.verts.map((index) => parsed.vertices[index]));
    for (const [x, z] of outline) {
      const near = postVerts.some(
        (vertex) => Math.hypot(vertex[0] / CM_PER_FOOT - (x - shiftX), vertex[2] / CM_PER_FOOT - (z - shiftZ)) < 0.8,
      );
      expect(near, `${x},${z}`).toBe(true);
    }
    // 12 ft, 7.2 ft, 8.9 ft, 8.2 ft, and 8 ft edges at 8 ft spacing: 5 corners and 3 extra posts.
    expect(posts).toHaveLength(8 * 6);
  });
});

describe('stairs', () => {
  function flight(over: Partial<StairSpec> = {}): StairSpec {
    return {
      name: 'down',
      x: 0,
      z: 0,
      dx: 1,
      dz: 0,
      width: 4,
      from: 11,
      to: 5.5,
      rise: STEP_RISE_FT,
      tread: STEP_TREAD_FT,
      rails: false,
      ...over,
    };
  }

  function houseWith(stair: StairSpec): MassingSpec {
    return {
      wings: [wing({ overhang: 0, roof: 'flat' })],
      chimneys: [],
      decks: [],
      stairs: [stair],
    };
  }

  it('meets the upper level and the landing, one step per rise', () => {
    const stair = flight();
    const count = Math.ceil((stair.from - stair.to) / stair.rise);
    const parsed = parseObj(toMassingObj(houseWith(stair), 'house.mtl'));
    const faces = parsed.faces.filter((face) => face.object === 'stair_down');
    expect(faces).toHaveLength(count * 6);
    expectClosedFaces(parsed, faces);
    const ys = faces.flatMap((face) => face.verts.map((index) => parsed.vertices[index][1] / CM_PER_FOOT));
    const xs = faces.flatMap((face) => face.verts.map((index) => parsed.vertices[index][0] / CM_PER_FOOT));
    expect(Math.max(...ys)).toBeCloseTo(stair.from, 4);
    expect(Math.min(...ys)).toBeCloseTo(stair.to, 4);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(count * stair.tread, 4);
    expect(parsed.objects).not.toContain('railing_down');
  });

  it('turns at a landing and finishes on the ground', () => {
    const upper = flight({ name: 'upper', from: 11, to: 5.5, dx: 1, dz: 0 });
    const lower = flight({ name: 'lower', from: 5.5, to: 0, dx: 0, dz: 1, rails: true });
    const spec: MassingSpec = { ...houseWith(upper), stairs: [upper, lower] };
    const parsed = parseObj(toMassingObj(spec, 'house.mtl'));
    const count = Math.ceil((lower.from - lower.to) / lower.rise);
    const faces = parsed.faces.filter((face) => face.object === 'stair_lower');
    expect(faces).toHaveLength(count * 6);
    const ys = faces.flatMap((face) => face.verts.map((index) => parsed.vertices[index][1] / CM_PER_FOOT));
    const zs = faces.flatMap((face) => face.verts.map((index) => parsed.vertices[index][2] / CM_PER_FOOT));
    expect(Math.max(...ys)).toBeCloseTo(5.5, 4);
    expect(Math.min(...ys)).toBeCloseTo(0, 4);
    expect(Math.max(...zs) - Math.min(...zs)).toBeCloseTo(count * lower.tread, 4);
    const rails = parsed.faces.filter((face) => face.object === 'railing_lower');
    expectClosedFaces(parsed, rails);
    const railY = rails.flatMap((face) => face.verts.map((index) => parsed.vertices[index][1] / CM_PER_FOOT));
    expect(Math.max(...railY)).toBeCloseTo(5.5 + RAILING_HEIGHT_FT, 4);
    expect(Math.min(...railY)).toBeCloseTo(0, 4);
  });
});

describe("Scott's 85 x 57 house", () => {
  const spec = parseMassing(JSON.parse(readFileSync('samples/house_85x57_multiwing.json', 'utf8')));
  const obj = toMassingObj(spec, 'house_85x57_multiwing.mtl');
  const mtl = toMassingMtl(spec);
  const parsed = parseObj(obj);

  it('fits the wings in the measured footprint and centers that box', () => {
    for (const part of spec.wings) {
      expect(part.x).toBeGreaterThanOrEqual(0);
      expect(part.z).toBeGreaterThanOrEqual(0);
      expect(part.x + part.width).toBeLessThanOrEqual(85);
      expect(part.z + part.depth).toBeLessThanOrEqual(57);
    }
    const foot = wallFootprint(spec);
    expect(foot.width).toBe(85);
    expect(foot.depth).toBe(57);

    const wallVerts = parsed.faces
      .filter((face) => face.material === WALLS_MATERIAL)
      .flatMap((face) => face.verts.map((index) => parsed.vertices[index]));
    const bounds = meshBounds(wallVerts);
    expect(bounds.max[0] - bounds.min[0]).toBeCloseTo(85 * CM_PER_FOOT, 3);
    expect(bounds.max[2] - bounds.min[2]).toBeCloseTo(57 * CM_PER_FOOT, 3);
    expect(bounds.min[0]).toBeCloseTo(-bounds.max[0], 3);
    expect(bounds.min[2]).toBeCloseTo(-bounds.max[2], 3);
    expect(bounds.min[1]).toBeCloseTo(0, 4);
    expect(bounds.min[0]).toBeCloseTo(-42.5 * CM_PER_FOOT, 3);
    expect(bounds.max[2]).toBeCloseTo(28.5 * CM_PER_FOOT, 3);

    const full = meshBounds(parsed.vertices);
    console.log(
      `wall bbox cm: X ${bounds.min[0]}..${bounds.max[0]} Y ${bounds.min[1]}..${bounds.max[1]} Z ${bounds.min[2]}..${bounds.max[2]}`,
    );
    console.log(
      `full bbox cm: X ${full.min[0]}..${full.max[0]} (${(full.max[0] - full.min[0]) / CM_PER_FOOT} ft) Y ${full.min[1]}..${full.max[1]} (${(full.max[1] - full.min[1]) / CM_PER_FOOT} ft) Z ${full.min[2]}..${full.max[2]} (${(full.max[2] - full.min[2]) / CM_PER_FOOT} ft)`,
    );
    console.log(`vertices ${parsed.vertices.length} faces ${parsed.faces.length} objects ${parsed.objects.join(', ')}`);
  });

  it('parses with no bad indices and a material for every face', () => {
    expect(badIndices(parsed)).toBe(0);
    expect(unresolvedMaterials(parsed, mtl)).toEqual([]);
    expect(parsed.vertices.length).toBeGreaterThan(0);
    expect(parsed.faces.length).toBeGreaterThan(0);
    expect(parsed.objects).toEqual([
      'wing_left',
      'roof_left',
      'wing_main',
      'roof_main',
      'wing_cross',
      'roof_cross',
      'wing_bump',
      'roof_bump',
      'chimney_1',
      'deck_upper',
      'posts_upper',
      'railing_upper',
      'deck_landing',
      'posts_landing',
      'railing_landing',
      'deck_porch_lower',
      'railing_porch_lower',
      'deck_porch_upper',
      'posts_porch_upper',
      'railing_porch_upper',
      'stair_deck_left',
      'railing_deck_left',
      'stair_to_pool',
      'railing_to_pool',
      'stair_porch',
      'railing_porch',
    ]);
    for (const name of ['left', 'main', 'cross', 'bump']) {
      expectClosedFaces(
        parsed,
        parsed.faces.filter((face) => face.object === `wing_${name}` || face.object === `roof_${name}`),
      );
    }
    for (const name of parsed.objects.filter((object) => !object.startsWith('wing_') && !object.startsWith('roof_'))) {
      expectClosedFaces(
        parsed,
        parsed.faces.filter((face) => face.object === name),
      );
    }

    const main = spec.wings.find((part) => part.name === 'main');
    const cross = spec.wings.find((part) => part.name === 'cross');
    expect(main && cross).toBeTruthy();
    if (main && cross) {
      expect(cross.z + cross.depth - (main.z + main.depth)).toBeCloseTo(8, 5);
    }
    for (const part of spec.wings) {
      expect(part.openings.every((opening) => opening.wall === 'back')).toBe(true);
    }
    expect(buildMassing(spec).skipped).toEqual([]);

    const chimney = spec.chimneys[0];
    let peak = 0;
    for (const part of spec.wings) {
      const height = maxRoofHeight(
        {
          width: part.width,
          depth: part.depth,
          height: part.height,
          roof: part.roof,
          pitch: part.pitch,
          ridge: part.ridge,
          overhang: part.overhang,
          openings: [],
        },
        chimney.x - (part.x + part.width / 2),
        chimney.x + chimney.width - (part.x + part.width / 2),
        chimney.z - (part.z + part.depth / 2),
        chimney.z + chimney.depth - (part.z + part.depth / 2),
      );
      if (height !== null) peak = Math.max(peak, height);
    }
    const chimneyY = parsed.faces
      .filter((face) => face.object === 'chimney_1')
      .flatMap((face) => face.verts.map((index) => parsed.vertices[index][1] / CM_PER_FOOT));
    expect(Math.max(...chimneyY)).toBeCloseTo(peak + chimney.rise, 4);
    expect(Math.min(...chimneyY)).toBeCloseTo(0, 4);
  });

  it('matches the committed sample', () => {
    expect(obj).toBe(readFileSync('samples/house_85x57_multiwing.obj', 'utf8'));
    expect(mtl).toBe(readFileSync('samples/house_85x57_multiwing.mtl', 'utf8'));
  });
});

describe('95 x 79 walls and roofs', () => {
  const spec = parseMassing(JSON.parse(readFileSync('samples/house_95x79.json', 'utf8')));
  const obj = toMassingObj(spec, 'house_95x79.mtl');
  const mtl = toMassingMtl(spec);
  const parsed = parseObj(obj);

  it('fits the traced roof and the wall inset on the ground', () => {
    expect(spec.wings).toEqual([]);
    expect(spec.chimneys.map((chimney) => chimney.name)).toEqual(['main', 'small']);
    expect(spec.decks).toEqual([]);
    expect(spec.stairs).toEqual([]);

    const foot = wallFootprint(spec);
    expect(foot.width).toBeCloseTo(93, 2);
    expect(foot.depth).toBeCloseTo(77.29, 2);

    expect(badIndices(parsed)).toBe(0);
    expect(unresolvedMaterials(parsed, mtl)).toEqual([]);
    expect([...parsed.materials].sort()).toEqual([CHIMNEY_MATERIAL, ROOF_MATERIAL, WALLS_MATERIAL]);
    expect(parsed.objects).toContain('roof_rear_porch_metal');
    expect(parsed.objects).not.toContain('wing_rear_porch_metal');

    const wallVerts = parsed.faces
      .filter((face) => face.material === WALLS_MATERIAL)
      .flatMap((face) => face.verts.map((index) => parsed.vertices[index]));
    const walls = meshBounds(wallVerts);
    expect((walls.max[0] - walls.min[0]) / CM_PER_FOOT).toBeCloseTo(93, 2);
    expect((walls.max[2] - walls.min[2]) / CM_PER_FOOT).toBeCloseTo(77.29, 2);
    expect(walls.min[1]).toBeCloseTo(0, 4);
    expect(walls.min[0]).toBeCloseTo(-walls.max[0], 2);
    expect(walls.min[2]).toBeCloseTo(-walls.max[2], 2);

    const all = meshBounds(parsed.vertices);
    expect(all.min[1]).toBeCloseTo(0, 3);
    expect(all.max[0] / CM_PER_FOOT).toBeCloseTo(47.5, 1);
    expect(all.min[0] / CM_PER_FOOT).toBeCloseTo(-47.5, 1);
    expect(all.max[2] / CM_PER_FOOT).toBeCloseTo(39.6, 1);
    expect(all.min[2] / CM_PER_FOOT).toBeCloseTo(-39.6, 1);
    expect(all.max[1] / CM_PER_FOOT).toBeCloseTo(41.5, 1);

    const roofVerts = parsed.faces
      .filter((face) => face.material === ROOF_MATERIAL)
      .flatMap((face) => face.verts.map((index) => parsed.vertices[index]));
    const roof = meshBounds(roofVerts);
    expect((roof.max[0] - roof.min[0]) / CM_PER_FOOT).toBeCloseTo(95, 2);
    expect((roof.max[2] - roof.min[2]) / CM_PER_FOOT).toBeCloseTo(79.29, 2);
    expect(roof.min[1]).toBeGreaterThan(0);

    const bay = spec.parts?.find((item) => item.name === 'left_bay_polygon');
    const main = spec.parts?.find((item) => item.name === 'main_2story');
    const small = spec.parts?.find((item) => item.name === 'left_small_hip');
    const gap = spec.parts?.find((item) => item.name === 'left_small_1story_hip');
    const dormer = spec.parts?.find((item) => item.name === 'dormer_left');
    expect(bay && main && small && gap && dormer).toBeTruthy();
    if (bay && main && small && gap && dormer) {
      const bayX = bay.roof.reduce((sum, point) => sum + point[0], 0) / bay.roof.length;
      const mainX = main.roof.reduce((sum, point) => sum + point[0], 0) / main.roof.length;
      expect(bayX).toBeGreaterThan(mainX);
      expect(Math.max(...bay.roof.map((point) => point[1]))).toBeLessThan(Math.max(...main.roof.map((point) => point[1])));
      expect(main.wallHeight).toBe(20);
      expect(main.pitch).toBe(11);
      expect(main.ridgeHeight).toBe(37.5);
      expect(Math.min(...main.roof.map((point) => point[1]))).toBeCloseTo(21.6, 2);
      const rear = planSurfaceHeight(main, 40.5, 21.6);
      expect(rear).toBeCloseTo(37.5 - (45.14 - 21.6) * (11 / 12), 2);
      expect(rear ?? 0).toBeGreaterThan(15.5);
      expect(rear ?? 0).toBeLessThan(16.5);
      expect(Math.min(...main.wall.map((point) => point[1]))).toBeGreaterThan(21.6);
      expect(Math.min(...dormer.roof.map((point) => point[1]))).toBeCloseTo(21.6, 2);
      expect(Math.min(...dormer.wall.map((point) => point[1]))).toBeCloseTo(22.6, 2);
      expect(dormer.ridgeHeight).toBe(24);
      const dormerWidth = Math.max(...dormer.roof.map((point) => point[0])) - Math.min(...dormer.roof.map((point) => point[0]));
      expect(dormerWidth).toBeCloseTo(8.4, 2);
      expect(gap.pitch).toBe(10);
      expect(planSurfaceHeight(gap, 72.5, 29.35)).toBeCloseTo(10, 2);
      expect(Math.max(...gap.roof.map((point) => point[0]))).toBeLessThanOrEqual(Math.min(...bay.roof.map((point) => point[0])) + 0.2);
      expect(Math.max(...gap.roof.map((point) => point[1]))).toBeLessThan(Math.min(...small.roof.map((point) => point[1])));
      const raw = JSON.parse(readFileSync('samples/house_95x79.json', 'utf8')) as { parts: { name: string; note?: string }[] };
      expect(raw.parts.find((item) => item.name === 'left_small_1story_hip')?.note ?? '').toMatch(/estimate/i);
    }

    for (const [name, crown] of [['chimney_main', 41.5], ['chimney_small', 34.5]] as const) {
      const ys = parsed.faces
        .filter((face) => face.object === name)
        .flatMap((face) => face.verts.map((index) => parsed.vertices[index][1] / CM_PER_FOOT));
      expect(ys.length).toBeGreaterThan(0);
      expect(Math.min(...ys)).toBeCloseTo(0, 3);
      expect(Math.max(...ys)).toBeCloseTo(crown, 2);
    }
  });

  it('matches the committed sample', () => {
    expect(obj).toBe(readFileSync('samples/house_95x79.obj', 'utf8'));
    expect(mtl).toBe(readFileSync('samples/house_95x79.mtl', 'utf8'));
  });
});

describe('nested gable', () => {
  const height = 24;
  const pitch = 10;
  const overhang = 1;

  function pair(side: 'right' | 'left'): MassingSpec {
    const large = wing({
      name: 'large',
      x: 15,
      z: 10,
      width: 24,
      depth: 22,
      height,
      pitch,
      ridge: 'z',
      overhang,
    });
    const extension = wing({
      name: 'extension',
      x: side === 'right' ? 25 : 15,
      z: 6,
      width: 14,
      depth: 18,
      height,
      pitch,
      ridge: 'z',
      overhang,
    });
    return { wings: [large, extension], chimneys: [], decks: [], stairs: [] };
  }

  /** Upward roof face on the shared side. +1 is the right slope, −1 the left. */
  function outerSlope(mesh: ReturnType<typeof buildMassing>, objectName: string, side: 1 | -1) {
    const faces = mesh.faces.filter((face) => {
      if (face.object !== objectName || face.material !== ROOF_MATERIAL) return false;
      const normal = faceNormal(mesh.vertices, face.verts);
      return normal[1] > 0.2 && normal[0] * side > 0.2;
    });
    const points: Vec3[] = [];
    for (const face of faces) {
      for (const index of face.verts) {
        const point = mesh.vertices[index];
        if (!points.some((kept) => Math.hypot(...sub(kept, point)) < 1e-6)) points.push(point);
      }
    }
    return { faces, points, normal: faceNormal(mesh.vertices, faces[0].verts) };
  }

  function eaveEdge(points: Vec3[], side: 1 | -1) {
    const x = side > 0 ? Math.max(...points.map((point) => point[0])) : Math.min(...points.map((point) => point[0]));
    const edge = points.filter((point) => Math.abs(point[0] - x) < 1e-6);
    return { x, y: edge[0][1], edge };
  }

  function ridgeOf(points: Vec3[]) {
    const y = Math.max(...points.map((point) => point[1]));
    const at = points.filter((point) => Math.abs(point[1] - y) < 1e-6);
    return { x: at[0][0], y, at };
  }

  it.each(['right', 'left'] as const)('keeps the %s outer slopes on one plane', (side) => {
    const spec = pair(side);
    const [large, extension] = spec.wings;
    const sign = side === 'right' ? 1 : -1;
    if (side === 'right') expect(large.x + large.width).toBe(extension.x + extension.width);
    else expect(large.x).toBe(extension.x);

    const mesh = buildMassing(spec);
    const largeSlope = outerSlope(mesh, 'roof_large', sign);
    const smallSlope = outerSlope(mesh, 'roof_extension', sign);
    expect(largeSlope.faces.length).toBeGreaterThan(0);
    expect(smallSlope.faces.length).toBeGreaterThan(0);
    expect(dot(largeSlope.normal, smallSlope.normal)).toBeCloseTo(1, 6);
    expect(largeSlope.normal[0] / largeSlope.normal[1]).toBeCloseTo(sign * (pitch / 12), 6);
    expect(smallSlope.normal[0] / smallSlope.normal[1]).toBeCloseTo(sign * (pitch / 12), 6);

    const origin = largeSlope.points[0];
    for (const point of [...largeSlope.points, ...smallSlope.points]) {
      expect(Math.abs(dot(largeSlope.normal, sub(point, origin)))).toBeLessThan(1e-6);
    }

    const largeEave = eaveEdge(largeSlope.points, sign);
    const smallEave = eaveEdge(smallSlope.points, sign);
    expect(largeEave.edge.length).toBeGreaterThan(1);
    expect(smallEave.edge.length).toBeGreaterThan(1);
    for (const point of [...largeEave.edge, ...smallEave.edge]) {
      expect(point[0]).toBeCloseTo(largeEave.x, 6);
      expect(point[1]).toBeCloseTo(largeEave.y, 6);
    }
    expect(smallEave.x).toBeCloseTo(largeEave.x, 6);
    expect(smallEave.y).toBeCloseTo(height - overhang * (pitch / 12), 6);

    const foot = wallFootprint(spec);
    const shiftX = (foot.minX + foot.maxX) / 2;
    const sharedWall = (side === 'right' ? large.x + large.width : large.x) - shiftX;
    expect(largeEave.x).toBeCloseTo(sharedWall + sign * overhang, 6);

    const eave = height;
    const smallRidge = eave + (extension.width / 2) * (pitch / 12);
    expect(
      ridgeHeightOf({
        width: extension.width,
        depth: extension.depth,
        height,
        roof: 'gable',
        pitch,
        ridge: 'z',
        overhang,
        openings: [],
      }),
    ).toBeCloseTo(smallRidge, 8);
    const measured = ridgeOf(smallSlope.points);
    expect(measured.y).toBeCloseTo(smallRidge, 6);
    expect(measured.at.every((point) => Math.abs(point[0] - measured.x) < 1e-6)).toBe(true);
    const largeRidge = ridgeOf(largeSlope.points);
    expect(measured.y).toBeLessThan(largeRidge.y);
    expect(sign * measured.x).toBeGreaterThan(sign * largeRidge.x);
  });
});

describe('porch roofs', () => {
  it('exports a wall-less hip and a forward shed in centimeters, with the base on the ground', () => {
    const spec: MassingSpec = {
      wings: [
        wing({ name: 'main', x: 0, z: 8, width: 28, depth: 20, height: 12, roof: 'gable', pitch: 6, ridge: 'z' }),
        wing({
          name: 'hip porch',
          x: 0,
          z: 0,
          width: 28,
          depth: 8,
          height: 9,
          roof: 'hip',
          pitch: 5,
          ridge: 'x',
          walls: false,
        }),
        wing({
          name: 'shed porch',
          x: 28,
          z: 8,
          width: 10,
          depth: 20,
          height: 8,
          roof: 'shed',
          pitch: 4,
          ridge: 'z',
          walls: false,
          slope: 'front',
        }),
      ],
      chimneys: [],
      decks: [],
      stairs: [],
    };
    const obj = toMassingObj(spec, 'house.mtl');
    const parsed = parseObj(obj);
    expect(parsed.objects).toEqual(['wing_main', 'roof_main', 'roof_hip_porch', 'roof_shed_porch']);
    expect(parsed.objects).not.toContain('wing_hip_porch');
    expect(parsed.objects).not.toContain('wing_shed_porch');
    const bounds = meshBounds(parsed.vertices);
    expect(bounds.min[1]).toBeCloseTo(0, 4);
    expect(bounds.max[0] - bounds.min[0]).toBeGreaterThan(28 * CM_PER_FOOT);

    const shed = objectVertices(parsed, 'roof_shed_porch');
    const minZ = Math.min(...shed.map((vertex) => vertex[2]));
    const maxZ = Math.max(...shed.map((vertex) => vertex[2]));
    const frontY = Math.max(...shed.filter((vertex) => Math.abs(vertex[2] - minZ) < 0.05).map((vertex) => vertex[1]));
    const backY = Math.max(...shed.filter((vertex) => Math.abs(vertex[2] - maxZ) < 0.05).map((vertex) => vertex[1]));
    const pitch = 4 / 12;
    expect(frontY).toBeLessThan(backY);
    expect(frontY / CM_PER_FOOT).toBeCloseTo(8 - pitch, 3);
    expect(backY / CM_PER_FOOT).toBeCloseTo(8 + 20 * pitch + pitch, 3);

    const hipFaces = parsed.faces.filter((face) => face.object === 'roof_hip_porch');
    expect(hipFaces.length).toBeGreaterThan(0);
    expect(hipFaces.every((face) => face.material === ROOF_MATERIAL)).toBe(true);
    const hipYs = hipFaces.flatMap((face) => face.verts.map((index) => parsed.vertices[index][1]));
    expect(Math.min(...hipYs)).toBeGreaterThan(0);
    expect(Math.max(...hipYs) / CM_PER_FOOT).toBeCloseTo(9 + (8 / 2) * (5 / 12), 3);
  });
});

function objectVertices(parsed: ParsedObj, object: string): Vec3[] {
  const used = new Set<number>();
  for (const face of parsed.faces) {
    if (face.object !== object) continue;
    for (const index of face.verts) used.add(index);
  }
  return [...used].map((index) => parsed.vertices[index]);
}
