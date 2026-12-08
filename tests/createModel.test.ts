import { describe, expect, it } from 'vitest';
import { CM_PER_FOOT } from '../src/geometry/box';
import { buildMassing, meshBounds, toMassingObj } from '../src/geometry/massing';
import { parseObj } from '../src/geometry/parseObj';
import { createModel, refreshModel, type PartDraft, type ScaledPhoto } from '../src/measure/createModel';
import type { LineShape, RectShape } from '../src/measure/scale';

const line = (x0: number, y0: number, x1: number, y1: number): LineShape => ({
  kind: 'line',
  a: { x: x0, y: y0 },
  b: { x: x1, y: y1 },
});

const rect = (x0: number, y0: number, x1: number, y1: number): RectShape => ({
  kind: 'rect',
  a: { x: x0, y: y0 },
  b: { x: x1, y: y1 },
});

/** 0.1 ft per pixel. A 300 px line is 30 ft. */
const SCALE = 0.1;

function photo(traces: ScaledPhoto['traces'], scale = SCALE): ScaledPhoto {
  return { scale, traces };
}

function boundsOf(parts: readonly PartDraft[]) {
  const spec = refreshModel(parts);
  const mesh = buildMassing(spec);
  const obj = toMassingObj(spec, 'house.mtl');
  const parsed = parseObj(obj);
  const box = meshBounds(mesh.vertices);
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const [x, y, z] of parsed.vertices) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
    maxZ = Math.max(maxZ, z);
  }
  for (const face of parsed.faces) {
    expect(face.verts.length).toBeGreaterThanOrEqual(3);
    for (const index of face.verts) {
      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThan(parsed.vertices.length);
    }
  }
  expect(parsed.vertices.length).toBe(mesh.vertices.length);
  expect(parsed.faces.length).toBe(mesh.faces.length);
  expect(parsed.vertices.length).toBeGreaterThan(0);
  expect(parsed.faces.length).toBeGreaterThan(0);
  return {
    mesh: box,
    obj: { minX, minY, minZ, maxX, maxY, maxZ },
    vertices: parsed.vertices.length,
    faces: parsed.faces.length,
  };
}

describe('createModel', () => {
  it('converts a scaled line to feet', () => {
    const [part] = createModel([
      photo([
        { shape: line(0, 0, 300, 0), role: 'width', part: 'Main', wall: null },
        { shape: line(0, 0, 400, 0), role: 'depth', part: 'Main', wall: null },
        { shape: line(0, 0, 0, 120), role: 'wall-height', part: 'Main', wall: null },
      ]),
    ]);
    expect(part.name).toBe('Main');
    expect(part.width).toBe(30);
    expect(part.depth).toBe(40);
    expect(part.height).toBe(12);
    expect(part.defaults).not.toContain('width');
    expect(part.defaults).toContain('pitch');
    expect(part.pitch).toBe(6);
    expect(part.overhang).toBe(1);
    expect(part.roof).toBe('gable');
    expect(part.ridge).toBe('z');
  });

  it('averages repeated measurements, including eave with wall height', () => {
    const [part] = createModel([
      photo([
        { shape: line(0, 0, 300, 0), role: 'width', part: 'Main', wall: null },
        { shape: line(0, 0, 0, 100), role: 'wall-height', part: 'Main', wall: null },
        { shape: line(0, 0, 0, 140), role: 'eave', part: 'Main', wall: null },
      ]),
      photo([{ shape: line(0, 0, 160, 0), role: 'width', part: 'main', wall: null }], 0.2),
    ]);
    expect(part.width).toBe(31);
    expect(part.height).toBe(12);
    expect(part.name).toBe('Main');
  });

  it('derives pitch from ridge height, eave height, and span', () => {
    const [part] = createModel([
      photo([
        { shape: line(0, 0, 300, 0), role: 'width', part: 'Main', wall: null },
        { shape: line(0, 0, 0, 120), role: 'eave', part: 'Main', wall: null },
        { shape: line(0, 0, 195, 0), role: 'ridge', part: 'Main', wall: null },
      ]),
    ]);
    expect(part.height).toBe(12);
    expect(part.pitch).toBe(6);
    expect(part.defaults).not.toContain('pitch');
    expect(part.defaults).toContain('roof');
    expect(part.defaults).toContain('ridge');
  });

  it('keeps the default pitch when the ridge is not above the eave', () => {
    const [part] = createModel([
      photo([
        { shape: line(0, 0, 300, 0), role: 'width', part: '', wall: null },
        { shape: line(0, 0, 0, 120), role: 'wall-height', part: 'Main', wall: null },
        { shape: line(0, 0, 100, 0), role: 'ridge', part: 'Main', wall: null },
      ]),
    ]);
    expect(part.pitch).toBe(6);
    expect(part.defaults).toContain('pitch');
  });

  it('fills defaults for fields that were not traced', () => {
    const [part] = createModel([
      photo([{ shape: line(0, 0, 200, 0), role: 'width', part: 'Main', wall: null }]),
    ]);
    expect(part.width).toBe(20);
    expect(part.depth).toBe(100);
    expect(part.height).toBe(12);
    expect(part.x).toBe(0);
    expect(part.z).toBe(0);
    expect(part.overhang).toBe(1);
    expect(part.defaults).toEqual(['depth', 'height', 'x', 'z', 'pitch', 'overhang', 'roof', 'ridge']);
    expect(createModel([])).toEqual([]);
    expect(createModel([{ scale: 0, traces: [{ shape: line(0, 0, 10, 0), role: 'width', part: 'Main', wall: null }] }])).toEqual([]);
  });

  it('places a second part to the right and keeps its own window', () => {
    const parts = createModel([
      photo([
        { shape: line(40, 80, 340, 80), role: 'width', part: 'Main', wall: null },
        { shape: line(40, 80, 40, 200), role: 'wall-height', part: 'Main', wall: null },
        { shape: rect(80, 130, 110, 200), role: 'door', part: 'Main', wall: 'front' },
        { shape: line(0, 0, 220, 0), role: 'width', part: 'Garage', wall: null },
        { shape: rect(0, 0, 40, 50), role: 'window', part: 'Garage', wall: 'front' },
      ]),
    ]);
    expect(parts.map((part) => part.name)).toEqual(['Main', 'Garage']);
    expect(parts[0].width).toBe(30);
    expect(parts[0].x).toBe(0);
    expect(parts[0].defaults).toContain('x');
    expect(parts[1].width).toBe(22);
    expect(parts[1].x).toBe(30);
    expect(parts[1].z).toBe(0);
    expect(parts[1].depth).toBe(100);
    expect(parts[0].openings).toEqual([
      {
        opening: { kind: 'door', wall: 'front', offset: 4, sill: 0, height: 7, units: [3] },
        offsetMeasured: true,
        sillMeasured: true,
      },
    ]);
    expect(parts[1].openings[0].opening.kind).toBe('window');
    expect(parts[1].openings[0].opening.units).toEqual([4]);
    expect(parts[1].openings[0].opening.height).toBe(5);
    expect(parts[1].openings[0].offsetMeasured).toBe(false);
    expect(parts[1].openings[0].opening.offset).toBe(0);
    expect(parts[1].openings[0].opening.sill).toBe(0);
  });
});

describe('refreshModel', () => {
  it('applies an edited wall height and writes an OBJ in centimeters', () => {
    const [part] = createModel([
      photo([
        { shape: line(0, 0, 300, 0), role: 'width', part: 'Main', wall: null },
        { shape: line(0, 0, 400, 0), role: 'depth', part: 'Main', wall: null },
        { shape: line(0, 0, 0, 120), role: 'wall-height', part: 'Main', wall: null },
        { shape: line(0, 0, 195, 0), role: 'ridge', part: 'Main', wall: null },
      ]),
    ]);
    expect(part.pitch).toBe(6);

    const built = boundsOf([part]);
    expect(built.obj.minY).toBeCloseTo(0, 6);
    expect(built.mesh.min[1]).toBeCloseTo(0, 6);
    expect(built.obj.maxY - built.obj.minY).toBeCloseTo(19.5 * CM_PER_FOOT, 4);
    expect(built.obj.maxX - built.obj.minX).toBeCloseTo(32 * CM_PER_FOOT, 4);
    expect(built.obj.maxZ - built.obj.minZ).toBeCloseTo(42 * CM_PER_FOOT, 4);
    expect(built.obj.minX).toBeCloseTo(-built.obj.maxX, 4);
    expect(built.obj.minZ).toBeCloseTo(-built.obj.maxZ, 4);

    const edited: PartDraft = { ...part, height: 15, defaults: part.defaults.filter((field) => field !== 'height') };
    const next = boundsOf([edited]);
    expect(next.obj.minY).toBeCloseTo(0, 6);
    expect(next.obj.maxY - next.obj.minY).toBeCloseTo(22.5 * CM_PER_FOOT, 4);
    expect(next.obj.maxX - next.obj.minX).toBeCloseTo(32 * CM_PER_FOOT, 4);
    expect(next.obj.maxZ - next.obj.minZ).toBeCloseTo(42 * CM_PER_FOOT, 4);
    expect(next.vertices).toBe(built.vertices);
    expect(next.faces).toBe(built.faces);
  });
});
