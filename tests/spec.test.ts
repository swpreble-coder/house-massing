import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CM_PER_FOOT } from '../src/geometry/box';
import { SAMPLE_HOUSE, toHouseMtl, toHouseObj, buildHouse } from '../src/geometry/house';
import {
  buildMassing,
  meshBounds,
  parseMassing,
  toMassingMtl,
  toMassingObj,
  type MassingSpec,
} from '../src/geometry/massing';
import { parseObj } from '../src/geometry/parseObj';
import {
  decodeBase64Url,
  decodeSpecHash,
  encodeBase64Url,
  encodeSpec,
  houseSpecToJson,
  parseHouseSpec,
  readSpecHash,
  specPageUrl,
  specPageUrlFromLocation,
  specToMassing,
} from '../src/spec';

const TWO_WINGS = {
  version: 1,
  wings: [
    {
      name: 'Main',
      x: 0,
      z: 0,
      width: 36,
      depth: 28,
      height: 10,
      roof: 'gable',
      pitch: 6,
      ridge: 'z',
      overhang: 1,
      openings: [
        { kind: 'door', wall: 'front', offset: 16, sill: 0, height: 7, units: [3] },
        { kind: 'window', wall: 'front', offset: 4, sill: 3, height: 4, units: [5] },
      ],
      estimated: ['height'],
    },
    {
      name: 'Garage',
      x: 36,
      z: 2,
      width: 22,
      depth: 24,
      height: 9,
      roof: 'gable',
      pitch: 6,
      ridge: 'x',
      overhang: 1,
      openings: [{ kind: 'door', wall: 'front', offset: 2, sill: 0, height: 7, units: [16] }],
      estimated: ['pitch'],
    },
  ],
};

function sample(path: string): unknown {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  raw.version = 1;
  return raw;
}

describe('parseHouseSpec', () => {
  it('fills defaults for a wing that only has its three sizes', () => {
    const file = parseHouseSpec({ version: 1, wings: [{ width: 36, depth: 28, height: 10 }] });
    expect(file.version).toBe(1);
    expect(file.wings[0]).toMatchObject({
      name: 'main',
      x: 0,
      z: 0,
      width: 36,
      depth: 28,
      height: 10,
      roof: 'gable',
      pitch: 6,
      ridge: 'z',
      overhang: 1,
      openings: [],
      estimated: [],
    });
    expect(file.wings[0].walls).toBeUndefined();
    expect(file.parts).toEqual([]);
    expect(file.chimneys).toEqual([]);
    expect(file.decks).toEqual([]);
    expect(file.stairs).toEqual([]);
  });

  it('defaults a chimney, a deck, and a flight when the optional fields are left out', () => {
    const file = parseHouseSpec({
      version: 1,
      wings: [{ width: 20, depth: 20, height: 10 }],
      chimneys: [{ width: 3, depth: 4 }],
      decks: [{ outline: [[0, 0], [12, 0], [12, 10], [0, 10]], floor: 4 }],
      stairs: [{ width: 4, from: 4, to: 0 }],
    });
    expect(file.chimneys[0]).toMatchObject({ name: '1', x: 0, z: 0, rise: 3, estimated: [] });
    expect(file.decks[0]).toMatchObject({ name: '1', posts: 'square', post: 1, spacing: 8, rails: [], estimated: [] });
    expect(file.stairs[0]).toMatchObject({ name: '1', x: 0, z: 0, dx: 0, dz: 1, rails: false, estimated: [] });
    expect(file.stairs[0].rise).toBeCloseTo(7 / 12, 8);
    expect(file.stairs[0].tread).toBeCloseTo(11 / 12, 8);
  });

  it('keeps estimated field names and drops an empty list from the JSON', () => {
    const file = parseHouseSpec({
      version: 1,
      wings: [{ width: 10, depth: 12, height: 8, estimated: ['height', 'height', 'pitch'] }],
    });
    expect(file.wings[0].estimated).toEqual(['height', 'pitch']);
    const json = JSON.parse(houseSpecToJson(file)) as { wings: { estimated?: string[] }[] };
    expect(json.wings[0].estimated).toEqual(['height', 'pitch']);
    const bare = parseHouseSpec({ version: 1, wings: [{ width: 10, depth: 12, height: 8 }] });
    expect(JSON.parse(houseSpecToJson(bare)).wings[0].estimated).toBeUndefined();
  });

  it('reads the checked-in samples as version 1 without changing the massing', () => {
    for (const path of ['samples/house_85x57_multiwing.json', 'samples/house_95x79.json']) {
      const raw = sample(path);
      const massing = specToMassing(parseHouseSpec(raw));
      expect(massing).toEqual(parseMassing(raw));
      expect(toMassingObj(massing, 'house.mtl')).toBe(toMassingObj(parseMassing(raw), 'house.mtl'));
      expect(toMassingMtl(massing)).toBe(toMassingMtl(parseMassing(raw)));
    }
  });

  it('rejects invalid JSON, the wrong version, an unknown field, and an out-of-range size', () => {
    expect(() => parseHouseSpec('{"version":')).toThrow('That text is not valid JSON.');
    expect(() => parseHouseSpec([])).toThrow('The spec must be an object.');
    expect(() => parseHouseSpec({ version: 2, wings: [{ width: 10, depth: 10, height: 8 }] })).toThrow(
      'This spec is version 2. This app reads version 1.',
    );
    expect(() => parseHouseSpec({ version: '1', wings: [{ width: 10, depth: 10, height: 8 }] })).toThrow(
      'The spec version must be the number 1.',
    );
    expect(() => parseHouseSpec({ version: 1 })).toThrow('A house needs at least one wing or plan part.');
    expect(() => parseHouseSpec({ version: 1, wings: [{ width: 10, depth: 10, height: 8, heigth: 9 }] })).toThrow(
      'Wing 1 has an unknown field "heigth".',
    );
    expect(() => parseHouseSpec({ version: 1, wings: [{ width: -4, depth: 10, height: 8 }] })).toThrow(
      'Wing "main" width must be greater than 0 and at most 500 feet.',
    );
    expect(() => parseHouseSpec({ version: 1, wings: [{ width: 10, depth: 10, height: 8, pitch: 40 }] })).toThrow(
      'Wing "main" pitch must be from 0 to 36.',
    );
    expect(() => parseHouseSpec({ version: 1, wings: [{ width: '36', depth: 10, height: 8 }] })).toThrow(
      'Wing "main" width must be a finite number.',
    );
    expect(() =>
      parseHouseSpec({ version: 1, wings: [{ width: 10, depth: 10, height: 8, estimated: ['porch'] }] }),
    ).toThrow('Wing "main" estimated lists "porch", which is not a field on this part.');
    expect(() => parseHouseSpec({ version: 1, wings: [{ width: 10, depth: 10, height: 8 }], chimneys: [{ width: 3 }] })).toThrow(
      'Chimney "1" needs a width and a depth in feet.',
    );
  });
});

describe('porch roofs', () => {
  it('accepts a hip with no walls and a shed slope, and omits slope when it is left out', () => {
    const hip = parseHouseSpec({
      version: 1,
      wings: [{ name: 'porch', width: 16, depth: 8, height: 9, roof: 'hip', walls: false }],
    });
    expect(hip.wings[0]).toMatchObject({ name: 'porch', roof: 'hip', walls: false, pitch: 6, ridge: 'z' });
    expect(hip.wings[0].slope).toBeUndefined();

    for (const slope of ['front', 'back', 'left', 'right'] as const) {
      const shed = parseHouseSpec({
        version: 1,
        wings: [{ name: 'porch', width: 12, depth: 10, height: 8, roof: 'shed', walls: false, slope }],
      });
      expect(shed.wings[0].slope).toBe(slope);
      expect(shed.wings[0].walls).toBe(false);
      const json = JSON.parse(houseSpecToJson(shed)) as { wings: { slope?: string; walls?: boolean }[] };
      expect(json.wings[0].slope).toBe(slope);
      expect(json.wings[0].walls).toBe(false);
    }

    const legacy = parseHouseSpec({
      version: 1,
      wings: [{ width: 12, depth: 10, height: 8, roof: 'shed', ridge: 'x' }],
    });
    expect(legacy.wings[0].slope).toBeUndefined();
    expect(legacy.wings[0].walls).toBeUndefined();
    expect(JSON.parse(houseSpecToJson(legacy)).wings[0].slope).toBeUndefined();
    expect(parseHouseSpec(houseSpecToJson(legacy)).wings[0]).toEqual(legacy.wings[0]);
  });

  it('rejects a bad slope and a slope on a roof that is not a shed', () => {
    expect(() =>
      parseHouseSpec({ version: 1, wings: [{ width: 10, depth: 10, height: 8, roof: 'shed', slope: 'down' }] }),
    ).toThrow('Wing "main" slope must be front, back, left, or right.');
    expect(() =>
      parseHouseSpec({ version: 1, wings: [{ width: 10, depth: 10, height: 8, roof: 'hip', slope: 'front' }] }),
    ).toThrow('Wing "main" slope is only for a shed roof.');
    expect(() =>
      parseHouseSpec({ version: 1, wings: [{ width: 10, depth: 10, height: 8, roof: 'gable', walls: 'no' }] }),
    ).toThrow('Wing "main" walls must be true or false.');
  });
});

describe('spec hash', () => {
  it('round-trips base64url without padding for every remainder', () => {
    const texts = ['a', 'ab', 'abc', 'abcd', '{"name":"Café"}', 'Main — 36′'];
    for (const text of texts) {
      const encoded = encodeBase64Url(text);
      expect(encoded).not.toMatch(/[+/=]/u);
      expect(decodeBase64Url(encoded)).toBe(text);
    }
    expect(encodeBase64Url('a')).toBe('YQ');
    expect(encodeBase64Url('ab')).toBe('YWI');
    expect(encodeBase64Url('abc')).toBe('YWJj');
  });

  it('reads #spec= and ignores a hash that is not a spec', () => {
    expect(readSpecHash('')).toBeNull();
    expect(readSpecHash('#')).toBeNull();
    expect(readSpecHash('#house')).toBeNull();
    expect(readSpecHash('#spec=')).toBe('');
    expect(readSpecHash('#spec=YQ')).toBe('YQ');
    expect(readSpecHash('#other=1&spec=YWI')).toBe('YWI');
    expect(() => decodeSpecHash('#spec=')).toThrow('This link has an empty house spec.');
    expect(() => decodeSpecHash('#spec=@@@@')).toThrow('This link is not a valid house spec.');
    expect(() => decodeSpecHash('#spec=a')).toThrow('This link is not a valid house spec.');
    expect(() => decodeSpecHash('#ready')).toThrow('This link has no house spec.');
  });

  it('round-trips a house through the hash and builds a Pages URL under /house-massing/', () => {
    const file = parseHouseSpec(TWO_WINGS);
    const encoded = encodeSpec(file);
    expect(decodeSpecHash(`#spec=${encoded}`)).toEqual(file);
    expect(parseHouseSpec(houseSpecToJson(file, 2))).toEqual(file);
    const url = specPageUrl('https://swpreble-coder.github.io', '/house-massing/', encoded);
    expect(url).toBe(`https://swpreble-coder.github.io/house-massing/#spec=${encoded}`);
    expect(readSpecHash(new URL(url).hash)).toBe(encoded);
    expect(specPageUrlFromLocation('http://127.0.0.1:4173/house-massing/index.html?house=95', encoded)).toBe(
      `http://127.0.0.1:4173/house-massing/#spec=${encoded}`,
    );
  });
});

describe('OBJ export parity', () => {
  it('matches the confirmed gable sample when the optional roof fields are left at their defaults', () => {
    const file = parseHouseSpec({
      version: 1,
      wings: [
        {
          width: SAMPLE_HOUSE.width,
          depth: SAMPLE_HOUSE.depth,
          height: SAMPLE_HOUSE.height,
          openings: SAMPLE_HOUSE.openings,
        },
      ],
    });
    const massing = specToMassing(file);
    expect(toMassingObj(massing, 'house_30x100x12_gable.mtl')).toBe(
      readFileSync('samples/house_30x100x12_gable.obj', 'utf8'),
    );
    expect(toMassingMtl(massing)).toBe(readFileSync('samples/house_30x100x12_gable.mtl', 'utf8'));
    expect(toMassingObj(massing, 'house.mtl')).toBe(toHouseObj(buildHouse(SAMPLE_HOUSE), 'house.mtl'));
    expect(toMassingMtl(massing)).toBe(toHouseMtl());
  });

  it('exports the two-wing example with the same OBJ as the massing model, in centimeters', () => {
    const file = parseHouseSpec(TWO_WINGS);
    const fromSpec = specToMassing(file);
    const direct: MassingSpec = {
      wings: fromSpec.wings.map((wing) => ({ ...wing, openings: wing.openings.map((opening) => ({ ...opening })) })),
      chimneys: [],
      decks: [],
      stairs: [],
    };
    const obj = toMassingObj(fromSpec, 'house.mtl');
    expect(obj).toBe(toMassingObj(direct, 'house.mtl'));
    expect(toMassingMtl(fromSpec)).toBe(toMassingMtl(direct));

    const parsed = parseObj(obj);
    const bounds = meshBounds(parsed.vertices);
    const mesh = buildMassing(fromSpec);
    const feet = meshBounds(mesh.vertices);
    expect(bounds.min[1]).toBeCloseTo(0, 4);
    expect(bounds.min[0]).toBeCloseTo(feet.min[0] * CM_PER_FOOT, 3);
    expect(bounds.max[0]).toBeCloseTo(feet.max[0] * CM_PER_FOOT, 3);
    expect(bounds.max[1]).toBeCloseTo(feet.max[1] * CM_PER_FOOT, 3);
    expect(bounds.min[2]).toBeCloseTo(feet.min[2] * CM_PER_FOOT, 3);
    expect(bounds.max[2]).toBeCloseTo(feet.max[2] * CM_PER_FOOT, 3);
    expect(parsed.objects).toEqual(['wing_Main', 'roof_Main', 'wing_Garage', 'roof_Garage']);
  });
});
