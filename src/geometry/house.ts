// House rules: docs/shape-rules.md

import {
  CM_PER_FOOT,
  HOUSE_OBJECT,
  STANDARD_OVERHANG_FT,
  WALLS_MATERIAL,
  cross,
  dot,
  fmt,
  sub,
  type Vec3,
} from './box';

export const ROOF_MATERIAL = 'roof';
export const WINDOW_MATERIAL = 'window';
export const DOOR_MATERIAL = 'door';

/** Vertical roof thickness, feet. Proposed: 4 inches. */
export const ROOF_THICKNESS_FT = 1 / 3;

/** How far an opening panel sinks into the wall, feet. Proposed: 1 inch. */
export const PANEL_EMBED_FT = 1 / 12;

/** How far an opening panel stands proud of the wall, feet. Proposed: 3 inches. */
export const PANEL_PROTRUDE_FT = 3 / 12;

export type RoofType = 'gable' | 'hip' | 'shed' | 'flat';
export type RidgeAxis = 'x' | 'z';
export type WallId = 'front' | 'back' | 'left' | 'right';
/** Low eave of a shed. Omitted keeps the ridge default. */
export type ShedSlope = 'front' | 'back' | 'left' | 'right';

export interface OpeningSpec {
  kind: 'window' | 'door';
  wall: WallId;
  /** Feet from the left corner, standing outside the wall. The whole group starts here. */
  offset: number;
  /** Feet above the ground. Shared by every unit in the group. */
  sill: number;
  height: number;
  /** Width of each unit, left to right. One entry is a single window or door. */
  units: readonly number[];
}

export function openingWidth(opening: Pick<OpeningSpec, 'units'>): number {
  let sum = 0;
  for (const unit of opening.units) sum += unit;
  return sum;
}

export interface HouseSpec {
  width: number;
  depth: number;
  /** Eave height at the wall line, feet. */
  height: number;
  roof: RoofType;
  /** Rise per 12 of horizontal run. Ignored when the roof is flat. */
  pitch: number;
  /** Ridge runs along this axis. A hip uses the longer side. */
  ridge: RidgeAxis;
  overhang: number;
  openings: readonly OpeningSpec[];
  walls?: boolean;
  /**
   * Low eave of a shed. Omitted: high on −X when the ridge runs along depth,
   * and high on −Z when the ridge runs along width.
   */
  slope?: ShedSlope;
}

export interface HouseFace {
  verts: number[];
  material: string;
}

export interface HouseMesh {
  spec: HouseSpec;
  /** Feet, Y-up, plan centered, ground at 0. */
  vertices: Vec3[];
  faces: HouseFace[];
  /** Openings left out because they do not sit inside a wall. */
  skipped: OpeningSpec[];
}

export const SAMPLE_HOUSE: HouseSpec = {
  width: 30,
  depth: 100,
  height: 12,
  roof: 'gable',
  pitch: 6,
  ridge: 'z',
  overhang: STANDARD_OVERHANG_FT,
  openings: [
    { kind: 'door', wall: 'front', offset: 2, sill: 0, height: 7, units: [3] },
    { kind: 'window', wall: 'front', offset: 8, sill: 3, height: 4, units: [4] },
    { kind: 'window', wall: 'right', offset: 20, sill: 4, height: 3, units: [5] },
  ],
};

interface WallFrame {
  /** Left corner at ground level, standing outside. */
  origin: Vec3;
  along: Vec3;
  outward: Vec3;
  length: number;
}

const WALLS: Record<WallId, (width: number, depth: number) => WallFrame> = {
  front: (width, depth) => ({
    origin: [-width / 2, 0, -depth / 2],
    along: [1, 0, 0],
    outward: [0, 0, -1],
    length: width,
  }),
  back: (width, depth) => ({
    origin: [width / 2, 0, depth / 2],
    along: [-1, 0, 0],
    outward: [0, 0, 1],
    length: width,
  }),
  right: (width, depth) => ({
    origin: [width / 2, 0, -depth / 2],
    along: [0, 0, 1],
    outward: [1, 0, 0],
    length: depth,
  }),
  left: (width, depth) => ({
    origin: [-width / 2, 0, depth / 2],
    along: [0, 0, -1],
    outward: [-1, 0, 0],
    length: depth,
  }),
};

/** Rise / run. 6/12 is 0.5. */
export function risePerRun(pitch: number): number {
  return pitch / 12;
}

/**
 * Horizontal run used to turn a ridge height into a pitch.
 * Gable: half the span across the ridge. Hip: half the shorter side.
 * Shed: the full span across the ridge.
 */
export function ridgeRun(spec: Pick<HouseSpec, 'roof' | 'ridge' | 'width' | 'depth' | 'slope'>): number {
  if (spec.roof === 'flat') return 0;
  if (spec.roof === 'hip') return Math.min(spec.width, spec.depth) / 2;
  const across =
    spec.roof === 'shed' && (spec.slope === 'front' || spec.slope === 'back')
      ? spec.depth
      : spec.roof === 'shed' && (spec.slope === 'left' || spec.slope === 'right')
        ? spec.width
        : spec.ridge === 'z'
          ? spec.width
          : spec.depth;
  return spec.roof === 'shed' ? across : across / 2;
}

/** Pitch (rise per 12) implied by a traced ridge height. Null when it cannot slope up. */
export function pitchFromRidge(
  spec: Pick<HouseSpec, 'roof' | 'ridge' | 'width' | 'depth' | 'height' | 'slope'>,
  ridgeHeight: number,
): number | null {
  const run = ridgeRun(spec);
  if (!(run > 0) || !(ridgeHeight >= spec.height)) return null;
  return ((ridgeHeight - spec.height) / run) * 12;
}

/** Which way the ridge actually runs. A hip follows the longer side. */
export function effectiveRidge(spec: Pick<HouseSpec, 'roof' | 'ridge' | 'width' | 'depth'>): RidgeAxis {
  if (spec.roof !== 'hip' || spec.width === spec.depth) return spec.ridge;
  return spec.depth >= spec.width ? 'z' : 'x';
}

export function ridgeHeightOf(spec: HouseSpec): number {
  const p = slope(spec);
  if (spec.roof === 'flat' || p === 0) return spec.height;
  return spec.height + ridgeRun(spec) * p;
}

/** Height of the outer eave edge on the low side. */
export function eaveEdgeHeight(spec: HouseSpec): number {
  if (spec.roof === 'flat') return spec.height;
  return spec.height - spec.overhang * slope(spec);
}

/**
 * Roof surface height, in feet, at a point in the wing's own plan.
 * The origin is the wing center. Null when the point is outside the roof, including the overhang.
 */
export function roofHeightAt(spec: HouseSpec, x: number, z: number): number | null {
  if (spec.roof === 'shed' && spec.slope) return shedHeightAt(spec, x, z);
  if (effectiveRidge(spec) === 'x') return roofHeightAlongZ(swapSpec(spec), z, x);
  return roofHeightAlongZ(spec, x, z);
}

/** Highest roof surface over a local axis-aligned rectangle. Null when the rectangle misses the roof. */
export function maxRoofHeight(
  spec: HouseSpec,
  x0: number,
  x1: number,
  z0: number,
  z1: number,
): number | null {
  if (spec.roof === 'shed' && spec.slope) return shedMaxHeight(spec, x0, x1, z0, z1);
  if (effectiveRidge(spec) === 'x') return maxRoofAlongZ(swapSpec(spec), z0, z1, x0, x1);
  return maxRoofAlongZ(spec, x0, x1, z0, z1);
}

/** Axis-aligned bounds of the roof surface and walls, in feet. */
export function houseExtents(spec: HouseSpec): { min: Vec3; max: Vec3 } {
  const o = spec.overhang;
  let yMax = ridgeHeightOf(spec);
  if (spec.roof === 'shed') yMax += spec.overhang * slope(spec);
  return {
    min: [-(spec.width / 2 + o), 0, -(spec.depth / 2 + o)],
    max: [spec.width / 2 + o, yMax, spec.depth / 2 + o],
  };
}

export function openingFits(spec: HouseSpec, opening: OpeningSpec): boolean {
  const width = openingWidth(opening);
  const length = WALLS[opening.wall](spec.width, spec.depth).length;
  const head = opening.sill + opening.height;
  if (opening.units.length === 0 || opening.units.some((unit) => !(unit > 0))) return false;
  if (!(opening.height > 0) || opening.offset < -1e-6 || opening.sill < -1e-6) return false;
  if (opening.offset + width > length + 1e-6) return false;
  if (head <= spec.height + 1e-6) return true;
  const limit = gableHeadLimit(spec, opening);
  return limit !== null && head <= limit + 1e-6;
}

/** Highest head that still sits inside the gable triangle. Null when this wall has no gable. */
function gableHeadLimit(spec: HouseSpec, opening: OpeningSpec): number | null {
  const p = slope(spec);
  if (spec.roof !== 'gable' || !(p > 0)) return null;
  const ridge = effectiveRidge(spec);
  const gableEnd = ridge === 'z'
    ? opening.wall === 'front' || opening.wall === 'back'
    : opening.wall === 'left' || opening.wall === 'right';
  if (!gableEnd) return null;
  const span = ridge === 'z' ? spec.width : spec.depth;
  const half = span / 2;
  const start = opening.offset;
  const end = start + openingWidth(opening);
  const far = Math.max(Math.abs(start - half), Math.abs(end - half));
  if (far > half + 1e-6) return null;
  const thickness = spec.overhang > 0 ? ROOF_THICKNESS_FT : 0;
  return spec.height - thickness + (half - far) * p;
}

class Builder {
  vertices: Vec3[] = [];
  faces: HouseFace[] = [];
  private index = new Map<string, number>();

  point(x: number, y: number, z: number): number {
    const key = `${round(x)},${round(y)},${round(z)}`;
    const found = this.index.get(key);
    if (found !== undefined) return found;
    const id = this.vertices.length;
    this.vertices.push([round(x), round(y), round(z)]);
    this.index.set(key, id);
    return id;
  }

  face(points: Vec3[], material: string, hint: Vec3): void {
    const cleaned = uniqueCorners(points);
    if (cleaned.length < 3) return;
    const n = cross(sub(cleaned[1], cleaned[0]), sub(cleaned[2], cleaned[0]));
    const len = Math.hypot(n[0], n[1], n[2]);
    if (len < 1e-8) return;
    const alignment = dot(n, hint);
    if (Math.abs(alignment) <= 1e-8 * len) {
      throw new Error('roof face is perpendicular to its outward direction');
    }
    const ordered = alignment > 0 ? cleaned : [...cleaned].reverse();
    this.faces.push({
      verts: ordered.map((p) => this.point(p[0], p[1], p[2])),
      material,
    });
  }
}

function slope(spec: Pick<HouseSpec, 'roof' | 'pitch'>): number {
  if (spec.roof === 'flat') return 0;
  return risePerRun(spec.pitch);
}

function roofHeightAlongZ(spec: HouseSpec, x: number, z: number): number | null {
  const { width: w, depth: d, height: h, overhang: o } = spec;
  if (x < -w / 2 - o - 1e-8 || x > w / 2 + o + 1e-8) return null;
  if (z < -d / 2 - o - 1e-8 || z > d / 2 + o + 1e-8) return null;
  const p = slope(spec);
  if (spec.roof === 'flat' || p === 0) return h;
  if (spec.roof === 'shed') return h + (w / 2 - x) * p;
  if (spec.roof === 'gable') return h + (w / 2 - Math.abs(x)) * p;
  const inset = Math.min(w / 2 - Math.abs(x), d / 2 - Math.abs(z));
  return h + inset * p;
}

function intervalDistance(origin: number, a: number, b: number): number {
  if (origin < a) return a - origin;
  if (origin > b) return origin - b;
  return 0;
}

/** Distance from the low wall line, positive toward the high edge. */
function shedRun(spec: HouseSpec, x: number, z: number): number {
  const { width: w, depth: d } = spec;
  if (spec.slope === 'left') return x + w / 2;
  if (spec.slope === 'front') return z + d / 2;
  if (spec.slope === 'back') return d / 2 - z;
  return w / 2 - x;
}

function shedHeightAt(spec: HouseSpec, x: number, z: number): number | null {
  const { width: w, depth: d, height: h, overhang: o } = spec;
  if (x < -w / 2 - o - 1e-8 || x > w / 2 + o + 1e-8) return null;
  if (z < -d / 2 - o - 1e-8 || z > d / 2 + o + 1e-8) return null;
  const p = slope(spec);
  if (p === 0) return h;
  return h + shedRun(spec, x, z) * p;
}

function shedMaxHeight(spec: HouseSpec, x0: number, x1: number, z0: number, z1: number): number | null {
  const { width: w, depth: d, height: h, overhang: o } = spec;
  const rx0 = Math.max(Math.min(x0, x1), -w / 2 - o);
  const rx1 = Math.min(Math.max(x0, x1), w / 2 + o);
  const rz0 = Math.max(Math.min(z0, z1), -d / 2 - o);
  const rz1 = Math.min(Math.max(z0, z1), d / 2 + o);
  if (rx1 < rx0 - 1e-8 || rz1 < rz0 - 1e-8) return null;
  const p = slope(spec);
  if (p === 0) return h;
  const run =
    spec.slope === 'left'
      ? rx1 + w / 2
      : spec.slope === 'front'
        ? rz1 + d / 2
        : spec.slope === 'back'
          ? d / 2 - rz0
          : w / 2 - rx0;
  return h + run * p;
}

function maxRoofAlongZ(spec: HouseSpec, x0: number, x1: number, z0: number, z1: number): number | null {
  const { width: w, depth: d, height: h, overhang: o } = spec;
  const rx0 = Math.max(Math.min(x0, x1), -w / 2 - o);
  const rx1 = Math.min(Math.max(x0, x1), w / 2 + o);
  const rz0 = Math.max(Math.min(z0, z1), -d / 2 - o);
  const rz1 = Math.min(Math.max(z0, z1), d / 2 + o);
  if (rx1 < rx0 - 1e-8 || rz1 < rz0 - 1e-8) return null;
  const p = slope(spec);
  if (spec.roof === 'flat' || p === 0) return h;
  if (spec.roof === 'shed') return h + (w / 2 - rx0) * p;
  if (spec.roof === 'gable') return h + (w / 2 - intervalDistance(0, rx0, rx1)) * p;
  const inset = Math.min(w / 2 - intervalDistance(0, rx0, rx1), d / 2 - intervalDistance(0, rz0, rz1));
  return h + inset * p;
}

function round(n: number): number {
  return Math.round(n * 1e8) / 1e8;
}

function uniqueCorners(points: Vec3[]): Vec3[] {
  const out: Vec3[] = [];
  for (const point of points) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(point[0] - last[0], point[1] - last[1], point[2] - last[2]) > 1e-8) {
      out.push(point);
    }
  }
  if (out.length >= 2) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1], first[2] - last[2]) <= 1e-8) out.pop();
  }
  return out;
}

export function buildHouse(spec: HouseSpec): HouseMesh {
  if (!(spec.width > 0) || !(spec.depth > 0) || !(spec.height > 0)) {
    throw new Error('Width, depth, and wall height must be positive');
  }
  if (!(spec.overhang >= 0) || !Number.isFinite(spec.overhang)) {
    throw new Error('Overhang must be zero or positive');
  }
  if (spec.roof !== 'flat' && (!(spec.pitch >= 0) || !Number.isFinite(spec.pitch))) {
    throw new Error('Pitch must be zero or positive');
  }
  const p = slope(spec);
  const lowEave = spec.height - spec.overhang * p;
  if (spec.overhang > 0 && lowEave - ROOF_THICKNESS_FT <= 0) {
    throw new Error('The roof overhang drops through the ground. Lower the pitch or the overhang.');
  }
  if (spec.overhang > 0 && spec.height - ROOF_THICKNESS_FT <= 0) {
    throw new Error('Wall height is shorter than the roof thickness');
  }
  if (spec.walls === false) {
    if (!(spec.overhang > 0)) throw new Error('A roof without walls needs an overhang');
    if (spec.openings.length > 0) throw new Error('A roof without walls has no openings');
    const sloped = spec.roof !== 'flat' && spec.pitch > 0;
    if (sloped && spec.roof !== 'shed' && spec.roof !== 'hip') {
      throw new Error('A roof without walls is a hip, a shed, or a flat lid');
    }
  }

  const ridge = effectiveRidge(spec);
  const shell =
    spec.roof === 'shed' && spec.slope
      ? orientShed(spec)
      : ridge === 'z'
        ? buildRidgeAlongZ(spec)
        : swapAxes(buildRidgeAlongZ(swapSpec(spec)));
  const skipped: OpeningSpec[] = [];
  for (const opening of spec.openings) {
    if (!openingFits(spec, opening)) {
      skipped.push(opening);
      continue;
    }
    addOpening(shell, spec, opening);
  }
  return { spec, vertices: shell.vertices, faces: shell.faces, skipped };
}

function swapSpec(spec: HouseSpec): HouseSpec {
  return { ...spec, width: spec.depth, depth: spec.width, ridge: 'z' };
}

function swapAxes(mesh: Builder): Builder {
  const out = new Builder();
  for (const face of mesh.faces) {
    // Swapping X and Z mirrors the solid, so the winding is reversed.
    const verts = face.verts
      .map((index) => {
        const v = mesh.vertices[index];
        return out.point(v[2], v[1], v[0]);
      })
      .reverse();
    out.faces.push({ verts, material: face.material });
  }
  return out;
}

function mirrorAxis(mesh: Builder, axis: 0 | 2): Builder {
  const out = new Builder();
  for (const face of mesh.faces) {
    const verts = face.verts
      .map((index) => {
        const v = mesh.vertices[index];
        return out.point(axis === 0 ? -v[0] : v[0], v[1], axis === 2 ? -v[2] : v[2]);
      })
      .reverse();
    out.faces.push({ verts, material: face.material });
  }
  return out;
}

/**
 * The canonical shed is high at −X and low at +X.
 * `right` is that shed. `left` mirrors it. `back` is the ridge-along-width shed.
 * `front` mirrors that.
 */
function orientShed(spec: HouseSpec): Builder {
  if (spec.slope === 'left') return mirrorAxis(buildRidgeAlongZ(spec), 0);
  if (spec.slope === 'right') return buildRidgeAlongZ(spec);
  const towardBack = swapAxes(buildRidgeAlongZ(swapSpec(spec)));
  return spec.slope === 'front' ? mirrorAxis(towardBack, 2) : towardBack;
}

/**
 * Ridge along Z, slope across X.
 * Gable and hip peak in the middle. A shed is high at −X and low at +X.
 */
function buildRidgeAlongZ(spec: HouseSpec): Builder {
  const mesh = new Builder();
  const { width: w, depth: d, height: h, overhang: o } = spec;
  const p = slope(spec);
  const t = o > 0 ? ROOF_THICKNESS_FT : 0;
  const xw0 = -w / 2;
  const xw1 = w / 2;
  const zw0 = -d / 2;
  const zw1 = d / 2;

  const roofY = (x: number): number => {
    if (spec.roof === 'flat' || p === 0) return h;
    if (spec.roof === 'shed') return h + (xw1 - x) * p;
    return h + (w / 2 - Math.abs(x)) * p;
  };
  const soffitY = (x: number): number => roofY(x) - t;
  const bare = spec.walls === false;

  if (!bare) {
    mesh.face(
      [
        [xw0, 0, zw0],
        [xw1, 0, zw0],
        [xw1, 0, zw1],
        [xw0, 0, zw1],
      ],
      WALLS_MATERIAL,
      [0, -1, 0],
    );

    if (spec.roof === 'shed') {
      addShedWalls(mesh, spec, soffitY);
    } else if (spec.roof === 'gable' && p > 0) {
      addGableWalls(mesh, xw0, xw1, zw0, zw1, h, t, roofY(0));
    } else {
      const top = h - t;
      addLevelWall(mesh, xw0, xw1, zw0, zw1, top);
    }
  }

  if (spec.roof === 'hip' && p > 0) addHipRoof(mesh, spec, roofY, soffitY, bare);
  else if (spec.roof === 'gable' && p > 0) addGableRoof(mesh, spec, roofY, soffitY);
  else addShedOrFlatRoof(mesh, spec, roofY, soffitY);

  if (bare && !(spec.roof === 'hip' && p > 0)) {
    mesh.face(
      [
        [xw0, soffitY(xw0), zw0],
        [xw1, soffitY(xw1), zw0],
        [xw1, soffitY(xw1), zw1],
        [xw0, soffitY(xw0), zw1],
      ],
      ROOF_MATERIAL,
      [0, -1, 0],
    );
  }

  return mesh;
}

function addLevelWall(
  mesh: Builder,
  xw0: number,
  xw1: number,
  zw0: number,
  zw1: number,
  top: number,
): void {
  mesh.face(
    [
      [xw0, 0, zw0],
      [xw0, 0, zw1],
      [xw0, top, zw1],
      [xw0, top, zw0],
    ],
    WALLS_MATERIAL,
    [-1, 0, 0],
  );
  mesh.face(
    [
      [xw1, 0, zw0],
      [xw1, top, zw0],
      [xw1, top, zw1],
      [xw1, 0, zw1],
    ],
    WALLS_MATERIAL,
    [1, 0, 0],
  );
  mesh.face(
    [
      [xw0, 0, zw0],
      [xw0, top, zw0],
      [xw1, top, zw0],
      [xw1, 0, zw0],
    ],
    WALLS_MATERIAL,
    [0, 0, -1],
  );
  mesh.face(
    [
      [xw0, 0, zw1],
      [xw1, 0, zw1],
      [xw1, top, zw1],
      [xw0, top, zw1],
    ],
    WALLS_MATERIAL,
    [0, 0, 1],
  );
}

function addGableWalls(
  mesh: Builder,
  xw0: number,
  xw1: number,
  zw0: number,
  zw1: number,
  h: number,
  t: number,
  ridgeY: number,
): void {
  const top = h - t;
  const peak = ridgeY - t;
  mesh.face(
    [
      [xw0, 0, zw0],
      [xw0, 0, zw1],
      [xw0, top, zw1],
      [xw0, top, zw0],
    ],
    WALLS_MATERIAL,
    [-1, 0, 0],
  );
  mesh.face(
    [
      [xw1, 0, zw0],
      [xw1, top, zw0],
      [xw1, top, zw1],
      [xw1, 0, zw1],
    ],
    WALLS_MATERIAL,
    [1, 0, 0],
  );
  mesh.face(
    [
      [xw0, 0, zw0],
      [xw0, top, zw0],
      [xw1, top, zw0],
      [xw1, 0, zw0],
    ],
    WALLS_MATERIAL,
    [0, 0, -1],
  );
  mesh.face(
    [
      [xw1, top, zw0],
      [xw0, top, zw0],
      [0, peak, zw0],
    ],
    WALLS_MATERIAL,
    [0, 0, -1],
  );
  mesh.face(
    [
      [xw0, 0, zw1],
      [xw1, 0, zw1],
      [xw1, top, zw1],
      [xw0, top, zw1],
    ],
    WALLS_MATERIAL,
    [0, 0, 1],
  );
  mesh.face(
    [
      [xw0, top, zw1],
      [xw1, top, zw1],
      [0, peak, zw1],
    ],
    WALLS_MATERIAL,
    [0, 0, 1],
  );
}

function addShedWalls(
  mesh: Builder,
  spec: HouseSpec,
  soffitY: (x: number) => number,
): void {
  const { width: w, depth: d } = spec;
  const xw0 = -w / 2;
  const xw1 = w / 2;
  const zw0 = -d / 2;
  const zw1 = d / 2;
  const y0 = soffitY(xw0);
  const y1 = soffitY(xw1);
  mesh.face(
    [
      [xw0, 0, zw0],
      [xw0, 0, zw1],
      [xw0, y0, zw1],
      [xw0, y0, zw0],
    ],
    WALLS_MATERIAL,
    [-1, 0, 0],
  );
  mesh.face(
    [
      [xw1, 0, zw0],
      [xw1, y1, zw0],
      [xw1, y1, zw1],
      [xw1, 0, zw1],
    ],
    WALLS_MATERIAL,
    [1, 0, 0],
  );
  mesh.face(
    [
      [xw0, 0, zw0],
      [xw0, y0, zw0],
      [xw1, y1, zw0],
      [xw1, 0, zw0],
    ],
    WALLS_MATERIAL,
    [0, 0, -1],
  );
  mesh.face(
    [
      [xw0, 0, zw1],
      [xw1, 0, zw1],
      [xw1, y1, zw1],
      [xw0, y0, zw1],
    ],
    WALLS_MATERIAL,
    [0, 0, 1],
  );
}

function addGableRoof(
  mesh: Builder,
  spec: HouseSpec,
  roofY: (x: number) => number,
  soffitY: (x: number) => number,
): void {
  const { width: w, depth: d, overhang: o } = spec;
  const xw0 = -w / 2;
  const xw1 = w / 2;
  const zw0 = -d / 2;
  const zw1 = d / 2;
  const xe0 = xw0 - o;
  const xe1 = xw1 + o;
  const ze0 = zw0 - o;
  const ze1 = zw1 + o;
  const ridgeY = roofY(0);

  mesh.face(
    [
      [xe0, roofY(xe0), ze0],
      [xe0, roofY(xe0), ze1],
      [0, ridgeY, ze1],
      [0, ridgeY, ze0],
    ],
    ROOF_MATERIAL,
    [0, 1, 0],
  );
  mesh.face(
    [
      [xe1, roofY(xe1), ze1],
      [xe1, roofY(xe1), ze0],
      [0, ridgeY, ze0],
      [0, ridgeY, ze1],
    ],
    ROOF_MATERIAL,
    [0, 1, 0],
  );

  if (!(o > 0)) return;

  addSideFascia(mesh, xe0, ze0, ze1, roofY(xe0), soffitY(xe0), [-1, 0, 0]);
  addSideFascia(mesh, xe1, ze0, ze1, roofY(xe1), soffitY(xe1), [1, 0, 0]);
  addPeakedFascia(mesh, ze0, xe0, xe1, roofY, soffitY, [0, 0, -1]);
  addPeakedFascia(mesh, ze1, xe0, xe1, roofY, soffitY, [0, 0, 1]);

  // Soffit under the overhang only. The attic stays inside the solid.
  addEaveSoffit(mesh, xe0, xw0, ze0, ze1, zw0, zw1, soffitY);
  addEaveSoffit(mesh, xe1, xw1, ze0, ze1, zw0, zw1, soffitY);
  addGableSoffit(mesh, ze0, zw0, xe0, xe1, xw0, xw1, soffitY, [0, 0, -1]);
  addGableSoffit(mesh, ze1, zw1, xe0, xe1, xw0, xw1, soffitY, [0, 0, 1]);
}

function addSideFascia(
  mesh: Builder,
  x: number,
  ze0: number,
  ze1: number,
  roof: number,
  soffit: number,
  hint: Vec3,
): void {
  const outward = hint[0];
  mesh.face(
    outward < 0
      ? [
          [x, soffit, ze0],
          [x, soffit, ze1],
          [x, roof, ze1],
          [x, roof, ze0],
        ]
      : [
          [x, soffit, ze0],
          [x, roof, ze0],
          [x, roof, ze1],
          [x, soffit, ze1],
        ],
    ROOF_MATERIAL,
    hint,
  );
}

function addPeakedFascia(
  mesh: Builder,
  z: number,
  xe0: number,
  xe1: number,
  roofY: (x: number) => number,
  soffitY: (x: number) => number,
  hint: Vec3,
): void {
  const front = hint[2] < 0;
  const add = (x0: number, x1: number) => {
    const quad: Vec3[] = front
      ? [
          [x0, soffitY(x0), z],
          [x0, roofY(x0), z],
          [x1, roofY(x1), z],
          [x1, soffitY(x1), z],
        ]
      : [
          [x0, soffitY(x0), z],
          [x1, soffitY(x1), z],
          [x1, roofY(x1), z],
          [x0, roofY(x0), z],
        ];
    mesh.face(quad, ROOF_MATERIAL, hint);
  };
  add(xe0, 0);
  add(0, xe1);
}

/** Trapezoid from the outer eave back to the wall top, mitered at the corners. */
function addEaveSoffit(
  mesh: Builder,
  xe: number,
  xw: number,
  ze0: number,
  ze1: number,
  zw0: number,
  zw1: number,
  soffitY: (x: number) => number,
): void {
  mesh.face(
    [
      [xe, soffitY(xe), ze0],
      [xw, soffitY(xw), zw0],
      [xw, soffitY(xw), zw1],
      [xe, soffitY(xe), ze1],
    ],
    ROOF_MATERIAL,
    [0, -1, 0],
  );
}

function addGableSoffit(
  mesh: Builder,
  ze: number,
  zw: number,
  xe0: number,
  xe1: number,
  xw0: number,
  xw1: number,
  soffitY: (x: number) => number,
  hint: Vec3,
): void {
  const add = (xOuter: number, xWall: number) => {
    mesh.face(
      [
        [xOuter, soffitY(xOuter), ze],
        [0, soffitY(0), ze],
        [0, soffitY(0), zw],
        [xWall, soffitY(xWall), zw],
      ],
      ROOF_MATERIAL,
      [0, -1, 0],
    );
  };
  // Keep the shared ridge edge identical from both halves.
  if (hint[2] < 0) {
    add(xe0, xw0);
    mesh.face(
      [
        [xe1, soffitY(xe1), ze],
        [xw1, soffitY(xw1), zw],
        [0, soffitY(0), zw],
        [0, soffitY(0), ze],
      ],
      ROOF_MATERIAL,
      [0, -1, 0],
    );
  } else {
    mesh.face(
      [
        [xe0, soffitY(xe0), ze],
        [xw0, soffitY(xw0), zw],
        [0, soffitY(0), zw],
        [0, soffitY(0), ze],
      ],
      ROOF_MATERIAL,
      [0, -1, 0],
    );
    mesh.face(
      [
        [xe1, soffitY(xe1), ze],
        [0, soffitY(0), ze],
        [0, soffitY(0), zw],
        [xw1, soffitY(xw1), zw],
      ],
      ROOF_MATERIAL,
      [0, -1, 0],
    );
  }
}

function addHipRoof(
  mesh: Builder,
  spec: HouseSpec,
  roofY: (x: number) => number,
  soffitY: (x: number) => number,
  bare: boolean,
): void {
  const { width: w, depth: d, overhang: o } = spec;
  const xw0 = -w / 2;
  const xw1 = w / 2;
  const zw0 = -d / 2;
  const zw1 = d / 2;
  const xe0 = xw0 - o;
  const xe1 = xw1 + o;
  const ze0 = zw0 - o;
  const ze1 = zw1 + o;
  const ridgeHalf = Math.max(0, d / 2 - w / 2);
  const zR0 = -ridgeHalf;
  const zR1 = ridgeHalf;
  const ridgeY = roofY(0);

  mesh.face(
    [
      [xe0, roofY(xe0), ze0],
      [xe0, roofY(xe0), ze1],
      [0, ridgeY, zR1],
      [0, ridgeY, zR0],
    ],
    ROOF_MATERIAL,
    [0, 1, 0],
  );
  mesh.face(
    [
      [xe1, roofY(xe1), ze1],
      [xe1, roofY(xe1), ze0],
      [0, ridgeY, zR0],
      [0, ridgeY, zR1],
    ],
    ROOF_MATERIAL,
    [0, 1, 0],
  );
  mesh.face(
    [
      [xe0, roofY(xe0), ze0],
      [0, ridgeY, zR0],
      [xe1, roofY(xe1), ze0],
    ],
    ROOF_MATERIAL,
    [0, 1, 0],
  );
  mesh.face(
    [
      [xe1, roofY(xe1), ze1],
      [0, ridgeY, zR1],
      [xe0, roofY(xe0), ze1],
    ],
    ROOF_MATERIAL,
    [0, 1, 0],
  );

  if (!(o > 0)) return;

  addSideFascia(mesh, xe0, ze0, ze1, roofY(xe0), soffitY(xe0), [-1, 0, 0]);
  addSideFascia(mesh, xe1, ze0, ze1, roofY(xe1), soffitY(xe1), [1, 0, 0]);
  addLevelFascia(mesh, ze0, xe0, xe1, roofY(xe0), soffitY(xe0), [0, 0, -1]);
  addLevelFascia(mesh, ze1, xe0, xe1, roofY(xe0), soffitY(xe0), [0, 0, 1]);
  if (bare) {
    // Soffit is each hip plane dropped 4 inches across the whole roof.
    const yE = soffitY(xe0);
    const yR = soffitY(0);
    mesh.face(
      [
        [xe0, yE, ze0],
        [xe0, yE, ze1],
        [0, yR, zR1],
        [0, yR, zR0],
      ],
      ROOF_MATERIAL,
      [0, -1, 0],
    );
    mesh.face(
      [
        [xe1, yE, ze1],
        [xe1, yE, ze0],
        [0, yR, zR0],
        [0, yR, zR1],
      ],
      ROOF_MATERIAL,
      [0, -1, 0],
    );
    mesh.face(
      [
        [xe0, yE, ze0],
        [0, yR, zR0],
        [xe1, yE, ze0],
      ],
      ROOF_MATERIAL,
      [0, -1, 0],
    );
    mesh.face(
      [
        [xe1, yE, ze1],
        [0, yR, zR1],
        [xe0, yE, ze1],
      ],
      ROOF_MATERIAL,
      [0, -1, 0],
    );
    return;
  }
  addEaveSoffit(mesh, xe0, xw0, ze0, ze1, zw0, zw1, soffitY);
  addEaveSoffit(mesh, xe1, xw1, ze0, ze1, zw0, zw1, soffitY);
  // Hip ends are level at the wall and at the outer eave, so one trapezoid each.
  mesh.face(
    [
      [xe0, soffitY(xe0), ze0],
      [xw0, soffitY(xw0), zw0],
      [xw1, soffitY(xw1), zw0],
      [xe1, soffitY(xe1), ze0],
    ],
    ROOF_MATERIAL,
    [0, -1, 0],
  );
  mesh.face(
    [
      [xe1, soffitY(xe1), ze1],
      [xw1, soffitY(xw1), zw1],
      [xw0, soffitY(xw0), zw1],
      [xe0, soffitY(xe0), ze1],
    ],
    ROOF_MATERIAL,
    [0, -1, 0],
  );
}

function addLevelFascia(
  mesh: Builder,
  z: number,
  xe0: number,
  xe1: number,
  roof: number,
  soffit: number,
  hint: Vec3,
): void {
  mesh.face(
    hint[2] < 0
      ? [
          [xe0, soffit, z],
          [xe0, roof, z],
          [xe1, roof, z],
          [xe1, soffit, z],
        ]
      : [
          [xe0, soffit, z],
          [xe1, soffit, z],
          [xe1, roof, z],
          [xe0, roof, z],
        ],
    ROOF_MATERIAL,
    hint,
  );
}

function addShedOrFlatRoof(
  mesh: Builder,
  spec: HouseSpec,
  roofY: (x: number) => number,
  soffitY: (x: number) => number,
): void {
  const { width: w, depth: d, overhang: o } = spec;
  const xw0 = -w / 2;
  const xw1 = w / 2;
  const zw0 = -d / 2;
  const zw1 = d / 2;
  const xe0 = xw0 - o;
  const xe1 = xw1 + o;
  const ze0 = zw0 - o;
  const ze1 = zw1 + o;

  mesh.face(
    [
      [xe0, roofY(xe0), ze0],
      [xe1, roofY(xe1), ze0],
      [xe1, roofY(xe1), ze1],
      [xe0, roofY(xe0), ze1],
    ],
    ROOF_MATERIAL,
    [0, 1, 0],
  );

  if (!(o > 0)) return;

  addSideFascia(mesh, xe0, ze0, ze1, roofY(xe0), soffitY(xe0), [-1, 0, 0]);
  addSideFascia(mesh, xe1, ze0, ze1, roofY(xe1), soffitY(xe1), [1, 0, 0]);
  mesh.face(
    [
      [xe0, soffitY(xe0), ze0],
      [xe0, roofY(xe0), ze0],
      [xe1, roofY(xe1), ze0],
      [xe1, soffitY(xe1), ze0],
    ],
    ROOF_MATERIAL,
    [0, 0, -1],
  );
  mesh.face(
    [
      [xe0, soffitY(xe0), ze1],
      [xe1, soffitY(xe1), ze1],
      [xe1, roofY(xe1), ze1],
      [xe0, roofY(xe0), ze1],
    ],
    ROOF_MATERIAL,
    [0, 0, 1],
  );
  addEaveSoffit(mesh, xe0, xw0, ze0, ze1, zw0, zw1, soffitY);
  addEaveSoffit(mesh, xe1, xw1, ze0, ze1, zw0, zw1, soffitY);
  mesh.face(
    [
      [xe0, soffitY(xe0), ze0],
      [xw0, soffitY(xw0), zw0],
      [xw1, soffitY(xw1), zw0],
      [xe1, soffitY(xe1), ze0],
    ],
    ROOF_MATERIAL,
    [0, -1, 0],
  );
  mesh.face(
    [
      [xe1, soffitY(xe1), ze1],
      [xw1, soffitY(xw1), zw1],
      [xw0, soffitY(xw0), zw1],
      [xe0, soffitY(xe0), ze1],
    ],
    ROOF_MATERIAL,
    [0, -1, 0],
  );
}

function addOpening(mesh: Builder, spec: HouseSpec, opening: OpeningSpec): void {
  const wall = WALLS[opening.wall](spec.width, spec.depth);
  let cursor = opening.offset;
  for (const width of opening.units) {
    const unit = new Builder();
    addOpeningUnit(unit, wall, opening, cursor, cursor + width);
    const base = mesh.vertices.length;
    mesh.vertices.push(...unit.vertices);
    for (const face of unit.faces) {
      mesh.faces.push({
        verts: face.verts.map((index) => index + base),
        material: face.material,
      });
    }
    cursor += width;
  }
}

function addOpeningUnit(
  mesh: Builder,
  wall: WallFrame,
  opening: OpeningSpec,
  u0: number,
  u1: number,
): void {
  const y0 = opening.sill;
  const y1 = opening.sill + opening.height;
  const n0 = -PANEL_EMBED_FT;
  const n1 = PANEL_PROTRUDE_FT;
  const at = (u: number, y: number, n: number): Vec3 => [
    wall.origin[0] + wall.along[0] * u + wall.outward[0] * n,
    y,
    wall.origin[2] + wall.along[2] * u + wall.outward[2] * n,
  ];
  const material = opening.kind === 'door' ? DOOR_MATERIAL : WINDOW_MATERIAL;
  const hint = (n: number, y: number, u: number): Vec3 => [
    wall.outward[0] * n + wall.along[0] * u,
    y,
    wall.outward[2] * n + wall.along[2] * u,
  ];
  // Local box: u across the wall, y up, n outward.
  mesh.face([at(u0, y0, n0), at(u1, y0, n0), at(u1, y0, n1), at(u0, y0, n1)], material, hint(0, -1, 0));
  mesh.face([at(u0, y1, n0), at(u0, y1, n1), at(u1, y1, n1), at(u1, y1, n0)], material, hint(0, 1, 0));
  mesh.face([at(u0, y0, n0), at(u0, y1, n0), at(u1, y1, n0), at(u1, y0, n0)], material, hint(-1, 0, 0));
  mesh.face([at(u0, y0, n1), at(u1, y0, n1), at(u1, y1, n1), at(u0, y1, n1)], material, hint(1, 0, 0));
  mesh.face([at(u0, y0, n0), at(u0, y0, n1), at(u0, y1, n1), at(u0, y1, n0)], material, hint(0, 0, -1));
  mesh.face([at(u1, y0, n0), at(u1, y1, n0), at(u1, y1, n1), at(u1, y0, n1)], material, hint(0, 0, 1));
}

function materialBlock(name: string, ka: Vec3, kd: Vec3): string {
  return [
    `newmtl ${name}`,
    `Ka ${ka.map(fmt).join(' ')}`,
    `Kd ${kd.map(fmt).join(' ')}`,
    'Ks 0 0 0',
    'd 1',
    'illum 1',
  ].join('\n');
}

export function toHouseMtl(): string {
  return [
    '# House colors. One OBJ object; the material distinguishes the roof and the openings.',
    materialBlock(WALLS_MATERIAL, [0.2, 0.19, 0.17], [0.86, 0.83, 0.76]),
    '',
    materialBlock(ROOF_MATERIAL, [0.16, 0.15, 0.14], [0.4, 0.36, 0.33]),
    '',
    materialBlock(WINDOW_MATERIAL, [0.18, 0.26, 0.32], [0.45, 0.66, 0.78]),
    '',
    materialBlock(DOOR_MATERIAL, [0.16, 0.09, 0.06], [0.42, 0.24, 0.16]),
    '',
  ].join('\n');
}

const MATERIAL_ORDER = [WALLS_MATERIAL, ROOF_MATERIAL, DOOR_MATERIAL, WINDOW_MATERIAL];

export function toHouseObj(mesh: HouseMesh, mtllib: string): string {
  const { spec } = mesh;
  const ridge = effectiveRidge(spec);
  const lines = [
    '# House massing',
    `# Walls: ${fmt(spec.width)} x ${fmt(spec.depth)} x ${fmt(spec.height)} ft (width x depth x eave height)`,
    `# Roof: ${spec.roof} ${spec.roof === 'flat' ? 'flat' : `${fmt(spec.pitch)}/12`}, ridge along ${ridge === 'z' ? 'depth' : 'width'}, overhang ${fmt(spec.overhang)} ft${spec.roof === 'shed' && spec.slope ? `, low edge ${spec.slope}` : ''}`,
    `# Ridge height: ${fmt(ridgeHeightOf(spec))} ft. Eave edge: ${fmt(eaveEdgeHeight(spec))} ft`,
    `# Openings: ${mesh.faces.filter((face) => face.material === DOOR_MATERIAL).length / 6} door, ${mesh.faces.filter((face) => face.material === WINDOW_MATERIAL).length / 6} window`,
    `# OBJ unit: centimeters (1 ft = ${fmt(CM_PER_FOOT)} cm)`,
    '# Up axis: Y',
    `mtllib ${mtllib}`,
    `o ${HOUSE_OBJECT}`,
  ];

  const scaled = mesh.vertices.map((v): Vec3 => [v[0] * CM_PER_FOOT, v[1] * CM_PER_FOOT, v[2] * CM_PER_FOOT]);
  for (const v of scaled) lines.push(`v ${fmtCm(v[0])} ${fmtCm(v[1])} ${fmtCm(v[2])}`);

  const used = new Set(mesh.faces.map((face) => face.material));
  const ordered = [
    ...MATERIAL_ORDER.filter((name) => used.has(name)),
    ...[...used].filter((name) => !MATERIAL_ORDER.includes(name)),
  ];
  const grouped = ordered.flatMap((material) => mesh.faces.filter((face) => face.material === material));
  for (const face of grouped) {
    const n = unitNormal(scaled, face.verts);
    lines.push(`vn ${fmtCm(n[0])} ${fmtCm(n[1])} ${fmtCm(n[2])}`);
  }

  let material = '';
  grouped.forEach((face, index) => {
    if (face.material !== material) {
      material = face.material;
      lines.push(`usemtl ${material}`);
    }
    lines.push(`f ${face.verts.map((vertex) => `${vertex + 1}//${index + 1}`).join(' ')}`);
  });
  return `${lines.join('\n')}\n`;
}

/** Centimeters, rounded to 0.0001 cm so 1/3 ft does not print as 355.6000001. */
export function fmtCm(n: number): string {
  if (!Number.isFinite(n)) throw new Error('non-finite coordinate');
  const rounded = Math.round(n * 1e4) / 1e4;
  if (rounded === 0) return '0';
  return String(rounded);
}

function unitNormal(vertices: Vec3[], face: number[]): Vec3 {
  const n = cross(sub(vertices[face[1]], vertices[face[0]]), sub(vertices[face[2]], vertices[face[0]]));
  const len = Math.hypot(n[0], n[1], n[2]);
  if (len < 1e-12) return [0, 0, 0];
  return [n[0] / len, n[1] / len, n[2] / len];
}
