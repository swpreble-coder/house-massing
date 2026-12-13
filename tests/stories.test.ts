import { describe, expect, it } from 'vitest';
import { CM_PER_FOOT, dot, type Vec3 } from '../src/geometry/box';
import { buildMassing, meshBounds, toMassingMtl, toMassingObj, type MassingSpec, type WingSpec } from '../src/geometry/massing';
import { parseObj } from '../src/geometry/parseObj';
import { formatDimension } from '../src/orbit/labels';
import {
  bandWallFace,
  faceHint,
  storyBands,
  storyCount,
  wallStories,
  type StoryBand,
} from '../src/orbit/stories';

function band(story: number, color: StoryBand['color'], y0: number, y1: number): StoryBand {
  return { story, color, y0, y1 };
}

function ys(points: readonly Vec3[]): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const point of points) {
    min = Math.min(min, point[1]);
    max = Math.max(max, point[1]);
  }
  return { min, max };
}

describe('story bands', () => {
  it('paints a single-story wall all green', () => {
    expect(storyCount(9)).toBe(1);
    expect(storyCount(12)).toBe(1);
    expect(storyCount(14)).toBe(1);
    expect(storyBands(9)).toEqual([band(1, 'green', 0, 9)]);
    expect(storyBands(12)).toEqual([band(1, 'green', 0, 12)]);
    expect(storyBands(14)).toEqual([band(1, 'green', 0, 14)]);
  });

  it('splits a two-story wall into equal green and yellow bands', () => {
    expect(storyCount(14.01)).toBe(2);
    expect(storyCount(20)).toBe(2);
    expect(storyCount(24)).toBe(2);
    expect(storyBands(20)).toEqual([band(1, 'green', 0, 10), band(2, 'yellow', 10, 20)]);
    expect(storyBands(24)).toEqual([band(1, 'green', 0, 12), band(2, 'yellow', 12, 24)]);
  });

  it('splits a three-story wall into equal green, yellow, and orange bands', () => {
    expect(storyCount(24.01)).toBe(3);
    expect(storyCount(28)).toBe(3);
    const third = 28 / 3;
    expect(storyBands(28)).toEqual([
      band(1, 'green', 0, third),
      band(2, 'yellow', third, third * 2),
      band(3, 'orange', third * 2, 28),
    ]);
  });

  it('starts an elevated wing on the story its base implies', () => {
    expect(storyBands(10, 10)).toEqual([band(2, 'yellow', 0, 10)]);
    expect(storyBands(12, 16)).toEqual([band(3, 'orange', 0, 12)]);
    expect(storyBands(20, 30)).toEqual([band(3, 'orange', 0, 10), band(4, 'orange', 10, 20)]);
  });

  it('reads a wing story offset without changing the mesh height', () => {
    const spec = demoHouse();
    spec.wings[1].storyOffset = 1;
    const table = wallStories(spec);
    expect(table.get('wing_Main')).toEqual({ height: 20 });
    expect(table.get('wing_Garage')).toEqual({ height: 10, storyOffset: 1 });
    expect(table.get('wing_Section')).toEqual({ height: 28 });
    expect(storyBands(10, 0, table.get('wing_Garage')?.storyOffset)).toEqual([band(2, 'yellow', 0, 10)]);
  });

  it('lets an explicit story offset override the base', () => {
    expect(storyBands(20, 0, 1)).toEqual([band(2, 'yellow', 0, 10), band(3, 'orange', 10, 20)]);
    expect(storyBands(10, 12, 0)).toEqual([band(1, 'green', 0, 10)]);
    expect(storyBands(12, 0, 2)).toEqual([band(3, 'orange', 0, 12)]);
  });

  it('cuts a wall into equal horizontal pieces and keeps the gable with the top story', () => {
    const wall: Vec3[] = [
      [-8, 0, 0],
      [8, 0, 0],
      [8, 20, 0],
      [-8, 20, 0],
    ];
    const split = bandWallFace(wall, 20, 0);
    expect(split.pieces.map((piece) => piece.color)).toEqual(['green', 'yellow']);
    expect(ys(split.pieces[0].points)).toEqual({ min: 0, max: 10 });
    expect(ys(split.pieces[1].points)).toEqual({ min: 10, max: 20 });
    expect(split.cuts).toHaveLength(1);
    const hint = faceHint(wall);
    for (const piece of split.pieces) {
      expect(dot(faceHint(piece.points), hint)).toBeGreaterThan(0.99);
    }

    const gable: Vec3[] = [
      [-8, 0, 1],
      [8, 0, 1],
      [0, 30, 1],
    ];
    const peaked = bandWallFace(gable, 20, 0);
    expect(peaked.pieces.map((piece) => piece.color)).toEqual(['green', 'yellow']);
    expect(ys(peaked.pieces[1].points).max).toBe(30);

    const tower: Vec3[] = [
      [0, 0, 0],
      [4, 0, 0],
      [4, 28, 0],
      [0, 28, 0],
    ];
    const three = bandWallFace(tower, 28, 0);
    expect(three.pieces.map((piece) => piece.color)).toEqual(['green', 'yellow', 'orange']);
    expect(three.cuts).toHaveLength(2);
    expect(ys(three.pieces[0].points).max).toBeCloseTo(28 / 3);
    expect(ys(three.pieces[2].points).min).toBeCloseTo((28 / 3) * 2);

    const upper: Vec3[] = [
      [0, 10, 0],
      [6, 10, 0],
      [6, 20, 0],
      [0, 20, 0],
    ];
    const raised = bandWallFace(upper, 10, 10);
    expect(raised.pieces).toHaveLength(1);
    expect(raised.pieces[0].color).toBe('yellow');
    expect(raised.cuts).toHaveLength(0);
  });
});

describe('dimension text', () => {
  it('uses feet, and inches only when the length needs them', () => {
    expect(formatDimension(36)).toBe("36'");
    expect(formatDimension(28)).toBe("28'");
    expect(formatDimension(20)).toBe("20'");
    expect(formatDimension(10.5)).toBe('10\'-6"');
    expect(formatDimension(6 + 8 / 12)).toBe('6\'-8"');
  });
});

function wing(over: Partial<WingSpec> & Pick<WingSpec, 'name' | 'width' | 'depth' | 'height'>): WingSpec {
  return {
    x: 0,
    z: 0,
    roof: 'gable',
    pitch: 6,
    ridge: 'z',
    overhang: 1,
    openings: [],
    ...over,
  };
}

/** The Orbit demo house: 2-story main, 1-story garage, 3-story section. */
function demoHouse(): MassingSpec {
  return {
    wings: [
      wing({ name: 'Main', x: 0, z: 0, width: 36, depth: 28, height: 20 }),
      wing({ name: 'Garage', x: 40, z: 2, width: 22, depth: 24, height: 10 }),
      wing({ name: 'Section', x: 66, z: 0, width: 14, depth: 14, height: 28 }),
    ],
    chimneys: [],
    decks: [],
    stairs: [],
  };
}

describe('OBJ export stays free of orbit overlays', () => {
  it('keeps the demo house in centimeters, Y-up, base at 0, with no label geometry', () => {
    const spec = demoHouse();
    const mesh = buildMassing(spec);
    const obj = toMassingObj(spec, 'house.mtl');
    const mtl = toMassingMtl(spec);
    const parsed = parseObj(obj);

    expect(parsed.vertices).toHaveLength(mesh.vertices.length);
    expect(parsed.faces).toHaveLength(mesh.faces.length);
    expect(parsed.vertices).toHaveLength(66);
    expect(parsed.faces).toHaveLength(63);
    for (let index = 0; index < mesh.vertices.length; index++) {
      for (let axis = 0; axis < 3; axis++) {
        expect(parsed.vertices[index][axis]).toBeCloseTo(mesh.vertices[index][axis] * CM_PER_FOOT, 5);
      }
    }

    const bounds = meshBounds(parsed.vertices);
    expect(bounds.min[1]).toBe(0);
    expect(bounds.min[0]).toBeCloseTo(-41 * CM_PER_FOOT, 4);
    expect(bounds.max[0]).toBeCloseTo(41 * CM_PER_FOOT, 4);
    expect(bounds.min[2]).toBeCloseTo(-15 * CM_PER_FOOT, 4);
    expect(bounds.max[2]).toBeCloseTo(15 * CM_PER_FOOT, 4);
    expect(bounds.max[1]).toBeCloseTo(31.5 * CM_PER_FOOT, 4);
    expect(bounds.max[0] - bounds.min[0]).toBeCloseTo(82 * CM_PER_FOOT, 4);
    expect(bounds.max[2] - bounds.min[2]).toBeCloseTo(30 * CM_PER_FOOT, 4);

    expect(obj).not.toMatch(/\d+'/);
    expect(obj).not.toMatch(/story/i);
    expect(mtl).not.toMatch(/story/i);
    expect(parsed.materials.every((name) => name === 'walls' || name === 'roof')).toBe(true);
  });
});
