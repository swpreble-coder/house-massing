// Orbit story colors: docs/shape-rules.md
// These bands are a view overlay. They are not written into the OBJ.

import { cross, faceNormal, sub, type Vec3 } from '../geometry/box';
import type { MassingSpec } from '../geometry/massing';

/** A wall this tall, or shorter, is one story. */
export const ONE_STORY_MAX_FT = 14;

/** A wall taller than one story, up to this height, is two stories. */
export const TWO_STORY_MAX_FT = 24;

/** Ignore a base this close to the ground. It is still the ground floor. */
const GROUND_FT = 1e-3;

export type StoryColor = 'green' | 'yellow' | 'orange';

/** Architectural shades. Lambert shading keeps the form readable. */
export const STORY_COLOR_HEX: Record<StoryColor, number> = {
  green: 0x6faf62,
  yellow: 0xf0cc5c,
  orange: 0xe3893a,
};

export interface StoryBand {
  /** 1 is the ground floor. 3 and above share orange. */
  story: number;
  color: StoryColor;
  /** Feet above the wall base, not above the ground. */
  y0: number;
  y1: number;
}

export function storyColor(story: number): StoryColor {
  if (story <= 1) return 'green';
  if (story === 2) return 'yellow';
  return 'orange';
}

export function storyCount(heightFt: number): 1 | 2 | 3 {
  if (!(heightFt > ONE_STORY_MAX_FT)) return 1;
  if (heightFt <= TWO_STORY_MAX_FT) return 2;
  return 3;
}

/**
 * First story number for a wall.
 * `storyOffset` counts stories above the ground floor: 0 is green, 1 is yellow.
 * It wins over `baseY`. A base above the ground, and at most 14 ft, starts on yellow.
 * A higher base starts on orange.
 */
export function startingStory(baseY = 0, storyOffset?: number): number {
  if (storyOffset !== undefined && Number.isFinite(storyOffset)) {
    return Math.max(1, Math.floor(storyOffset) + 1);
  }
  if (!(baseY > GROUND_FT)) return 1;
  if (baseY <= ONE_STORY_MAX_FT) return 2;
  return 3;
}

/** Equal horizontal bands of a wall. The top band also covers a gable above the eave. */
export function storyBands(heightFt: number, baseY = 0, storyOffset?: number): StoryBand[] {
  if (!(heightFt > 0) || !Number.isFinite(heightFt)) return [];
  const count = storyCount(heightFt);
  const start = startingStory(baseY, storyOffset);
  const band = heightFt / count;
  const bands: StoryBand[] = [];
  for (let index = 0; index < count; index++) {
    const story = start + index;
    bands.push({
      story,
      color: storyColor(story),
      y0: index * band,
      y1: (index + 1) * band,
    });
  }
  return bands;
}

export interface BandPiece {
  story: number;
  color: StoryColor;
  points: Vec3[];
}

export interface BandedFace {
  pieces: BandPiece[];
  /** Horizontal cuts between bands, in feet. */
  cuts: [Vec3, Vec3][];
}

const EPS = 1e-6;

/** Slice one wall polygon into story bands. Y is up. `baseY` is the wall's lowest point. */
export function bandWallFace(
  points: readonly Vec3[],
  heightFt: number,
  baseY = 0,
  storyOffset?: number,
): BandedFace {
  const clean = dedupe(points);
  const bands = storyBands(heightFt, baseY, storyOffset);
  if (clean.length < 3 || bands.length === 0) return { pieces: [], cuts: [] };

  const pieces: BandPiece[] = [];
  const cuts: [Vec3, Vec3][] = [];
  let rest: Vec3[][] = [clean];
  for (let index = 0; index < bands.length; index++) {
    const band = bands[index];
    const mine: Vec3[][] = [];
    if (index === bands.length - 1) {
      mine.push(...rest);
    } else {
      const next: Vec3[][] = [];
      const cutY = baseY + band.y1;
      for (const poly of rest) {
        const split = splitAtY(poly, cutY);
        if (usable(split.below)) mine.push(split.below);
        if (usable(split.above)) next.push(split.above);
        for (let hit = 0; hit + 1 < split.hits.length; hit += 2) {
          const a = split.hits[hit];
          const b = split.hits[hit + 1];
          if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) > 1e-4) cuts.push([a, b]);
        }
      }
      rest = next;
    }
    for (const poly of mine) {
      if (!usable(poly)) continue;
      pieces.push({ story: band.story, color: band.color, points: poly });
    }
    if (index === bands.length - 1) rest = [];
  }
  return { pieces, cuts };
}

function usable(points: readonly Vec3[]): boolean {
  return points.length >= 3 && polygonArea(points) > 1e-6;
}

function polygonArea(points: readonly Vec3[]): number {
  let normal: Vec3 = [0, 0, 0];
  for (let index = 1; index < points.length - 1; index++) {
    const wide = cross(sub(points[index], points[0]), sub(points[index + 1], points[0]));
    normal = [normal[0] + wide[0], normal[1] + wide[1], normal[2] + wide[2]];
  }
  return Math.hypot(normal[0], normal[1], normal[2]) * 0.5;
}

interface Split {
  below: Vec3[];
  above: Vec3[];
  hits: Vec3[];
}

function splitAtY(poly: readonly Vec3[], cut: number): Split {
  if (poly.every((point) => Math.abs(point[1] - cut) <= EPS)) {
    return { below: dedupe(poly), above: [], hits: [] };
  }
  const below: Vec3[] = [];
  const above: Vec3[] = [];
  const hits: Vec3[] = [];
  for (let index = 0; index < poly.length; index++) {
    const a = poly[index];
    const b = poly[(index + 1) % poly.length];
    const sa = side(a[1], cut);
    const sb = side(b[1], cut);
    if (sa <= 0) below.push(a);
    if (sa >= 0) above.push(a);
    if (sa === 0 || sb === 0 || sa === sb) continue;
    const t = (cut - a[1]) / (b[1] - a[1]);
    const point: Vec3 = [a[0] + (b[0] - a[0]) * t, cut, a[2] + (b[2] - a[2]) * t];
    below.push(point);
    above.push(point);
    hits.push(point);
  }
  return { below: dedupe(below), above: dedupe(above), hits };
}

function side(y: number, cut: number): -1 | 0 | 1 {
  if (y < cut - EPS) return -1;
  if (y > cut + EPS) return 1;
  return 0;
}

function dedupe(points: readonly Vec3[]): Vec3[] {
  const out: Vec3[] = [];
  for (const point of points) {
    const last = out[out.length - 1];
    if (last && Math.hypot(point[0] - last[0], point[1] - last[1], point[2] - last[2]) <= 1e-5) continue;
    out.push(point);
  }
  if (out.length > 1) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1], first[2] - last[2]) <= 1e-5) out.pop();
  }
  return out;
}

/** Same slug as the wall object name in `massing.ts`. */
export function wingObjectName(name: string): string {
  const clean = name.trim().replace(/\s+/g, '_').replace(/[^A-Za-z0-9_-]/g, '');
  return `wing_${clean || 'part'}`;
}

export interface WallStory {
  height: number;
  storyOffset?: number;
}

/** Wall height, and an optional story offset, keyed by the wall object name. */
export function wallStories(spec: MassingSpec): Map<string, WallStory> {
  const table = new Map<string, WallStory>();
  for (const wing of spec.wings) {
    if (wing.walls === false || !(wing.height > 0)) continue;
    table.set(wingObjectName(wing.name), {
      height: wing.height,
      ...(wing.storyOffset !== undefined ? { storyOffset: wing.storyOffset } : {}),
    });
  }
  for (const part of spec.parts ?? []) {
    if (part.wall.length === 0 || !(part.wallHeight > 0)) continue;
    table.set(wingObjectName(part.name), { height: part.wallHeight });
  }
  return table;
}

/** Outward normal of a wall face, used to keep split pieces facing the same way. */
export function faceHint(points: readonly Vec3[]): Vec3 {
  if (points.length < 3) return [0, 0, 0];
  return faceNormal(points, points.map((_, index) => index));
}
