// How traces become parts: docs/create-model.md

import { DEFAULT_BOX, STANDARD_OVERHANG_FT } from '../geometry/box';
import { pitchFromRidge, type OpeningSpec, type RidgeAxis, type RoofType, type WallId } from '../geometry/house';
import type { MassingSpec, WingSpec } from '../geometry/massing';
import { measureRect, primaryFeet, spansInFeet, type MeasureRole, type TraceShape } from './scale';

export const DEFAULT_PART = 'Main';

export const PART_FIELDS = [
  'width',
  'depth',
  'height',
  'x',
  'z',
  'pitch',
  'overhang',
  'roof',
  'ridge',
] as const;

export type PartField = (typeof PART_FIELDS)[number];

const DEFAULT_ROOF: RoofType = 'gable';
const DEFAULT_RIDGE: RidgeAxis = 'z';
const DEFAULT_PITCH = 6;

export interface PhotoTrace {
  shape: TraceShape;
  role: MeasureRole;
  /** Blank becomes Main. Matching ignores case. */
  part: string;
  wall: WallId | null;
}

export interface ScaledPhoto {
  /** Feet per pixel for this photo. */
  scale: number;
  traces: readonly PhotoTrace[];
}

export interface DraftOpening {
  opening: OpeningSpec;
  offsetMeasured: boolean;
  /** A door sill is 0 by rule, so it counts as measured. */
  sillMeasured: boolean;
}

/** One wing, in feet, ready for the part list. */
export interface PartDraft {
  name: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  roof: RoofType;
  pitch: number;
  ridge: RidgeAxis;
  overhang: number;
  openings: DraftOpening[];
  /** Fields that did not come from a trace. */
  defaults: PartField[];
}

interface Bucket {
  name: string;
  widths: number[];
  depths: number[];
  heights: number[];
  ridges: number[];
  openings: DraftOpening[];
}

function partLabel(label: string): string {
  const trimmed = label.trim();
  return trimmed === '' ? DEFAULT_PART : trimmed;
}

function mean(values: readonly number[]): number {
  let sum = 0;
  for (const value of values) sum += value;
  return sum / values.length;
}

function lengthOf(shape: TraceShape, scale: number): number | null {
  const spans = spansInFeet(shape, scale);
  const length = primaryFeet(spans);
  return length > 0 ? length : null;
}

function originFor(traces: readonly PhotoTrace[], wall: WallId, scale: number) {
  const horizontalRole = wall === 'left' || wall === 'right' ? 'depth' : 'width';
  let horizontal: TraceShape | null = null;
  let vertical: TraceShape | null = null;
  for (const trace of traces) {
    if (trace.role === horizontalRole && lengthOf(trace.shape, scale) !== null) horizontal = trace.shape;
    if ((trace.role === 'wall-height' || trace.role === 'eave') && lengthOf(trace.shape, scale) !== null) {
      vertical = trace.shape;
    }
  }
  if (!horizontal || !vertical) return null;
  return {
    leftX: Math.min(horizontal.a.x, horizontal.b.x),
    groundY: Math.max(vertical.a.y, vertical.b.y),
  };
}

function openingFrom(photo: ScaledPhoto, trace: PhotoTrace): DraftOpening | null {
  const wall = trace.wall ?? 'front';
  const door = trace.role === 'door';
  let width = 0;
  let height = 0;
  let offset: number | null = null;
  let sill: number | null = null;
  if (trace.shape.kind === 'rect') {
    const siblings = photo.traces.filter((item) => partLabel(item.part).toLowerCase() === partLabel(trace.part).toLowerCase());
    const placed = measureRect(trace.shape, photo.scale, originFor(siblings, wall, photo.scale));
    width = placed.width;
    height = placed.height;
    offset = placed.offset;
    sill = placed.sill;
  } else {
    const length = lengthOf(trace.shape, photo.scale);
    if (length === null) return null;
    width = length;
    height = length;
  }
  if (!(width > 0) || !(height > 0)) return null;
  return {
    opening: {
      kind: door ? 'door' : 'window',
      wall,
      offset: offset ?? 0,
      sill: door ? 0 : (sill ?? 0),
      height,
      units: [width],
    },
    offsetMeasured: offset !== null,
    sillMeasured: door || sill !== null,
  };
}

function bucketFor(buckets: Map<string, Bucket>, order: string[], label: string): Bucket {
  const name = partLabel(label);
  const key = name.toLowerCase();
  const existing = buckets.get(key);
  if (existing) return existing;
  const created: Bucket = { name, widths: [], depths: [], heights: [], ridges: [], openings: [] };
  buckets.set(key, created);
  order.push(key);
  return created;
}

/**
 * Group scaled traces by part label.
 * Wall height and eave height are one measurement and are averaged together.
 * Repeated traces of the same field are averaged. Windows and doors stay separate.
 * Pitch uses a gable whose ridge runs along the depth. See docs/create-model.md.
 */
export function createModel(photos: readonly ScaledPhoto[]): PartDraft[] {
  const buckets = new Map<string, Bucket>();
  const order: string[] = [];

  for (const photo of photos) {
    if (!(photo.scale > 0)) continue;
    for (const trace of photo.traces) {
      const bucket = bucketFor(buckets, order, trace.part);
      if (trace.role === 'window' || trace.role === 'door') {
        const opening = openingFrom(photo, trace);
        if (opening) bucket.openings.push(opening);
        continue;
      }
      const length = lengthOf(trace.shape, photo.scale);
      if (length === null) continue;
      if (trace.role === 'width') bucket.widths.push(length);
      else if (trace.role === 'depth') bucket.depths.push(length);
      else if (trace.role === 'wall-height' || trace.role === 'eave') bucket.heights.push(length);
      else if (trace.role === 'ridge') bucket.ridges.push(length);
    }
  }

  order.sort((a, b) => {
    if (a === 'main') return -1;
    if (b === 'main') return 1;
    return 0;
  });

  let cursor = 0;
  const parts: PartDraft[] = [];
  for (const key of order) {
    const bucket = buckets.get(key);
    if (!bucket) continue;
    const measured: PartField[] = [];
    const width = bucket.widths.length > 0 ? mean(bucket.widths) : DEFAULT_BOX.width;
    const depth = bucket.depths.length > 0 ? mean(bucket.depths) : DEFAULT_BOX.depth;
    const height = bucket.heights.length > 0 ? mean(bucket.heights) : DEFAULT_BOX.height;
    if (bucket.widths.length > 0) measured.push('width');
    if (bucket.depths.length > 0) measured.push('depth');
    if (bucket.heights.length > 0) measured.push('height');

    let pitch = DEFAULT_PITCH;
    if (bucket.ridges.length > 0) {
      const derived = pitchFromRidge(
        { roof: DEFAULT_ROOF, ridge: DEFAULT_RIDGE, width, depth, height },
        mean(bucket.ridges),
      );
      if (derived !== null) {
        pitch = derived;
        measured.push('pitch');
      }
    }

    parts.push({
      name: bucket.name,
      x: cursor,
      z: 0,
      width,
      depth,
      height,
      roof: DEFAULT_ROOF,
      pitch,
      ridge: DEFAULT_RIDGE,
      overhang: STANDARD_OVERHANG_FT,
      openings: bucket.openings,
      defaults: PART_FIELDS.filter((field) => !measured.includes(field)),
    });
    cursor += width;
  }
  return parts;
}

export function blankPart(name: string, x = 0, z = 0): PartDraft {
  return {
    name,
    x,
    z,
    width: DEFAULT_BOX.width,
    depth: DEFAULT_BOX.depth,
    height: DEFAULT_BOX.height,
    roof: DEFAULT_ROOF,
    pitch: DEFAULT_PITCH,
    ridge: DEFAULT_RIDGE,
    overhang: STANDARD_OVERHANG_FT,
    openings: [],
    defaults: [...PART_FIELDS],
  };
}

function toWing(part: PartDraft): WingSpec {
  return {
    name: part.name,
    x: part.x,
    z: part.z,
    width: part.width,
    depth: part.depth,
    height: part.height,
    roof: part.roof,
    pitch: part.pitch,
    ridge: part.ridge,
    overhang: part.overhang,
    openings: part.openings.map((row) => row.opening),
  };
}

/** Refresh Model builds this spec from the edited part fields. */
export function refreshModel(parts: readonly PartDraft[]): MassingSpec {
  return {
    wings: parts.map(toWing),
    chimneys: [],
    decks: [],
    stairs: [],
  };
}
