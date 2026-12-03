import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CM_PER_FOOT,
  DEFAULT_BOX,
  STANDARD_OVERHANG_FT,
  buildBox,
  cross,
  dot,
  faceNormal,
  sub,
  toMtl,
  toObj,
  type Vec3,
} from '../src/geometry/box';
import { parseObj, type ParsedFace, type ParsedObj } from '../src/geometry/parseObj';
import { renderPreview } from '../src/render/previewPng';

function bounds(vertices: Vec3[]) {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const v of vertices) {
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], v[axis]);
      max[axis] = Math.max(max[axis], v[axis]);
    }
  }
  const size: Vec3 = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  return { min, max, size };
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

function faceCenter(parsed: ParsedObj, face: ParsedFace): Vec3 {
  const center: Vec3 = [0, 0, 0];
  for (const index of face.verts) {
    const v = parsed.vertices[index];
    center[0] += v[0];
    center[1] += v[1];
    center[2] += v[2];
  }
  return [center[0] / face.verts.length, center[1] / face.verts.length, center[2] / face.verts.length];
}

function expectClosedBox(parsed: ParsedObj, mtl: string) {
  expect(parsed.vertices).toHaveLength(8);
  expect(parsed.faces).toHaveLength(6);
  expect(parsed.objects).toContain('house');
  expect(parsed.materials).toEqual(['walls']);
  expect(parsed.mtllib.length).toBeGreaterThan(0);
  expect(mtl).toMatch(/^newmtl walls$/m);
  for (const name of parsed.materials) {
    expect(mtl).toContain(`newmtl ${name}`);
  }

  const seen = new Set<string>();
  const edges = new Map<string, number>();
  for (const face of parsed.faces) {
    expect(face.verts).toHaveLength(4);
    expect(face.norms).toHaveLength(4);
    expect(face.object).toBe('house');
    expect(face.material).toBe('walls');
    for (const index of face.verts) {
      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThan(parsed.vertices.length);
    }
    for (const index of face.norms) {
      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThan(parsed.normals.length);
    }

    const key = [...face.verts].sort((a, b) => a - b).join(',');
    expect(seen.has(key)).toBe(false);
    seen.add(key);

    const geometric = faceNormal(parsed.vertices, face.verts);
    expect(Math.hypot(...geometric)).toBeGreaterThan(0.99);
    const stored = parsed.normals[face.norms[0]];
    expect(dot(geometric, stored)).toBeGreaterThan(0.999);

    for (let i = 0; i < face.verts.length; i++) {
      const a = face.verts[i];
      const b = face.verts[(i + 1) % face.verts.length];
      const edge = a < b ? `${a}:${b}` : `${b}:${a}`;
      edges.set(edge, (edges.get(edge) ?? 0) + 1);
    }
  }
  for (const count of edges.values()) expect(count).toBe(2);

  const { min, max } = bounds(parsed.vertices);
  const interior: Vec3 = [
    (min[0] + max[0]) / 2,
    (min[1] + max[1]) / 2,
    (min[2] + max[2]) / 2,
  ];
  for (const face of parsed.faces) {
    const outward = dot(faceNormal(parsed.vertices, face.verts), sub(faceCenter(parsed, face), interior));
    expect(outward).toBeGreaterThan(0);
  }
  expect(signedVolume(parsed)).toBeGreaterThan(0);
}

describe('30 x 100 x 12 ft box', () => {
  const objPath = 'samples/box_30x100x12.obj';
  const mtlPath = 'samples/box_30x100x12.mtl';

  it('writes the sample from the same exporter', () => {
    const mesh = buildBox(DEFAULT_BOX.width, DEFAULT_BOX.depth, DEFAULT_BOX.height);
    expect(toObj(mesh, 'box_30x100x12.mtl')).toBe(readFileSync(objPath, 'utf8'));
    expect(toMtl()).toBe(readFileSync(mtlPath, 'utf8'));
  });

  it('parses 8 verts, 6 outward faces, and the centimeter bounding box', () => {
    const obj = readFileSync(objPath, 'utf8');
    const mtl = readFileSync(mtlPath, 'utf8');
    const parsed = parseObj(obj);
    expectClosedBox(parsed, mtl);
    expect(parsed.mtllib).toEqual(['box_30x100x12.mtl']);

    const { min, max, size } = bounds(parsed.vertices);
    console.log(
      `measured bbox cm: X ${size[0]} (${min[0]} to ${max[0]}), Y ${size[1]} (${min[1]} to ${max[1]}), Z ${size[2]} (${min[2]} to ${max[2]})`,
    );
    console.log(`measured signed volume cm^3: ${signedVolume(parsed)}`);

    // 30 ft × 12 ft × 100 ft → X, Y, Z in centimeters.
    expect(size[0]).toBeCloseTo(914.4, 4);
    expect(size[1]).toBeCloseTo(365.76, 4);
    expect(size[2]).toBeCloseTo(3048, 4);
    expect(min[1]).toBeCloseTo(0, 6);
    expect(max[1]).toBeCloseTo(365.76, 4);
    expect(min[0]).toBeCloseTo(-max[0], 6);
    expect(min[2]).toBeCloseTo(-max[2], 6);
    expect(min[0]).toBeCloseTo(-457.2, 4);
    expect(max[0]).toBeCloseTo(457.2, 4);
    expect(min[2]).toBeCloseTo(-1524, 4);
    expect(max[2]).toBeCloseTo(1524, 4);

    const expectedVolume = 914.4 * 365.76 * 3048;
    expect(signedVolume(parsed)).toBeCloseTo(expectedVolume, 2);
  });

  it('renders a preview from the parsed sample', () => {
    const parsed = parseObj(readFileSync(objPath, 'utf8'));
    const image = renderPreview(parsed);
    expect([...image.png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(image.drawnPixels).toBeGreaterThan(8000);
  });
});

describe('scale', () => {
  it('uses 30.48 cm per foot and the active 1 ft overhang', () => {
    expect(CM_PER_FOOT).toBe(30.48);
    expect(STANDARD_OVERHANG_FT).toBe(1);
    const parsed = parseObj(toObj(buildBox(10, 20, 8), 'house.mtl'));
    const { min, size } = bounds(parsed.vertices);
    expect(size[0]).toBeCloseTo(304.8, 4);
    expect(size[1]).toBeCloseTo(243.84, 4);
    expect(size[2]).toBeCloseTo(609.6, 4);
    expect(min[1]).toBeCloseTo(0, 6);
    expect(min[0]).toBeCloseTo(-maxHalf(size[0]), 4);
    expect(min[2]).toBeCloseTo(-maxHalf(size[2]), 4);
  });

  it('rejects a face index past the vertex list', () => {
    expect(() => parseObj('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 9\n')).toThrow(/out of range/);
  });

  it('rejects a non-positive dimension', () => {
    expect(() => buildBox(0, 10, 10)).toThrow(/positive/);
  });
});

function maxHalf(size: number): number {
  return size / 2;
}
