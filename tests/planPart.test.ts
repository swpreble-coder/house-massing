import { describe, expect, it } from 'vitest';
import { buildPlanPart, type PlanPartSpec } from '../src/geometry/planPart';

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
