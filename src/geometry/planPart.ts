// Plan-part rules: docs/shape-rules.md

import { WALLS_MATERIAL, cross, dot, sub, type Vec3 } from './box';
import { DOOR_MATERIAL, ROOF_MATERIAL, ROOF_THICKNESS_FT, WINDOW_MATERIAL } from './house';

export type PlanPoint = [number, number];
export type GableEnd = 'none' | 'low' | 'high' | 'both';
export type PlanKind = 'ridge' | 'shed' | 'apex';
export type PlanWallSide = 'front' | 'rear' | 'left' | 'right';
export type PlanOpeningType = 'window' | 'door' | 'garage_door';

export const GARAGE_DOOR_MATERIAL = 'garage_door';

export const PLAN_PANEL_DEPTH_FT = 2 / 12;

export const PLAN_PANEL_PROUD_FT = 1 / 12;

export interface PlanOpening {
  type: PlanOpeningType;
  wall: PlanWallSide;
  offset: number;
  sill: number;
  width: number;
  height: number;
}

export type OpeningLimit = 'size' | 'no wall' | 'left edge' | 'right edge' | 'below grade' | 'above the eave';

export interface PlanOpeningIssue {
  part: string;
  opening: PlanOpening;
  limits: OpeningLimit[];
}

/** Spec X is plan X. Spec Y is plan Z. The file's Y axis stays up. */
export interface PlanPartSpec {
  name: string;
  wall: readonly PlanPoint[];
  roof: readonly PlanPoint[];
  wallHeight: number;
  kind: PlanKind;
  pitch: number;
  ridge: readonly [PlanPoint, PlanPoint];
  ridgeHeight: number;
  gable: GableEnd;
  /** Shed heights at the rear and front roof edges. */
  lowHeight: number;
  highHeight: number;
  apex: PlanPoint;
  apexHeight: number;
  /** Level eave height of an apex roof. */
  eaveHeight: number;
  openings?: PlanOpening[];
}

export interface PlanFace {
  verts: number[];
  material: string;
  object: string;
}

export interface PlanMesh {
  vertices: Vec3[];
  faces: PlanFace[];
}

const T = ROOF_THICKNESS_FT;

class Mesh {
  vertices: Vec3[] = [];
  faces: PlanFace[] = [];
  private index = new Map<string, number>();
  private object: string;

  constructor(object: string) {
    this.object = object;
  }

  setObject(object: string) {
    this.object = object;
  }

  private point(p: Vec3): number {
    const key = `${round(p[0])},${round(p[1])},${round(p[2])}`;
    const found = this.index.get(key);
    if (found !== undefined) return found;
    const id = this.vertices.length;
    this.vertices.push([round(p[0]), round(p[1]), round(p[2])]);
    this.index.set(key, id);
    return id;
  }

  face(points: Vec3[], material: string, hint: Vec3): void {
    const cleaned = unique(points);
    if (cleaned.length < 3) return;
    const n = cross(sub(cleaned[1], cleaned[0]), sub(cleaned[2], cleaned[0]));
    const len = Math.hypot(n[0], n[1], n[2]);
    if (len < 1e-8) return;
    const ordered = dot(n, hint) > 0 ? cleaned : [...cleaned].reverse();
    this.faces.push({
      verts: ordered.map((p) => this.point(p)),
      material,
      object: this.object,
    });
  }
}

interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

type Axis = 'x' | 'z';

export function planSurfaceHeight(part: PlanPartSpec, x: number, z: number): number | null {
  if (part.roof.length === 0) return null;
  const roof = rectOf(part.roof);
  if (x < roof.x0 - 1e-6 || x > roof.x1 + 1e-6 || z < roof.z0 - 1e-6 || z > roof.z1 + 1e-6) return null;
  if (part.kind === 'apex') return part.eaveHeight;
  if (part.kind === 'shed') {
    const shed = shedHeights(part);
    const span = roof.z1 - roof.z0;
    if (!(Math.abs(span) > 1e-8)) return shed.lowHeight;
    return shed.lowHeight + ((z - roof.z0) / span) * (shed.highHeight - shed.lowHeight);
  }
  const axis: Axis = Math.abs(part.ridge[1][0] - part.ridge[0][0]) >= Math.abs(part.ridge[1][1] - part.ridge[0][1]) ? 'x' : 'z';
  const v0 = axis === 'z' ? roof.z0 : roof.x0;
  const v1 = axis === 'z' ? roof.z1 : roof.x1;
  const u = axis === 'z' ? x : z;
  const v = axis === 'z' ? z : x;
  const uRidge = axis === 'z' ? (part.ridge[0][0] + part.ridge[1][0]) / 2 : (part.ridge[0][1] + part.ridge[1][1]) / 2;
  const ridgeV = part.ridge.map((point) => (axis === 'z' ? point[1] : point[0]));
  const gableLow = part.gable === 'low' || part.gable === 'both';
  const gableHigh = part.gable === 'high' || part.gable === 'both';
  const vA = gableLow ? v0 : Math.min(...ridgeV);
  const vB = gableHigh ? v1 : Math.max(...ridgeV);
  const rise = part.pitch / 12;
  const side = Math.abs(u - uRidge);
  let end = 0;
  if (!gableLow && v < vA) end = vA - v;
  if (!gableHigh && v > vB) end = v - vB;
  return part.ridgeHeight - Math.max(side, end) * rise;
}

export function buildPlanPart(part: PlanPartSpec, shiftX: number, shiftZ: number): PlanMesh {
  const mesh = new Mesh(`wing_${slug(part.name)}`);
  const shifted = shiftPart(shedHeights(part), shiftX, shiftZ);
  if (shifted.kind === 'apex') addApex(mesh, shifted);
  else if (shifted.kind === 'shed') addShed(mesh, shifted);
  else addRidge(mesh, shifted);
  return { vertices: mesh.vertices, faces: mesh.faces };
}

function shedHeights(part: PlanPartSpec): PlanPartSpec {
  if (part.kind !== 'shed' || part.wall.length === 0 || part.highHeight > part.lowHeight) return part;
  const roof = rectOf(part.roof);
  const wall = rectOf(part.wall);
  const rise = part.pitch / 12;
  return {
    ...part,
    lowHeight: part.wallHeight - (wall.z0 - roof.z0) * rise,
    highHeight: part.wallHeight + (roof.z1 - wall.z0) * rise,
  };
}

function shiftPart(part: PlanPartSpec, shiftX: number, shiftZ: number): PlanPartSpec {
  const move = ([x, z]: PlanPoint): PlanPoint => [x - shiftX, z - shiftZ];
  return {
    ...part,
    wall: part.wall.map(move),
    roof: part.roof.map(move),
    ridge: [move(part.ridge[0]), move(part.ridge[1])],
    apex: move(part.apex),
  };
}

function addRidge(mesh: Mesh, part: PlanPartSpec): void {
  const roof = rectOf(part.roof);
  const wall = part.wall.length > 0 ? rectOf(part.wall) : roof;
  const axis: Axis = Math.abs(part.ridge[1][0] - part.ridge[0][0]) >= Math.abs(part.ridge[1][1] - part.ridge[0][1]) ? 'x' : 'z';
  const u0 = axis === 'z' ? roof.x0 : roof.z0;
  const u1 = axis === 'z' ? roof.x1 : roof.z1;
  const v0 = axis === 'z' ? roof.z0 : roof.x0;
  const v1 = axis === 'z' ? roof.z1 : roof.x1;
  const uRidge = axis === 'z' ? (part.ridge[0][0] + part.ridge[1][0]) / 2 : (part.ridge[0][1] + part.ridge[1][1]) / 2;
  const ridgeV = part.ridge.map((p) => (axis === 'z' ? p[1] : p[0]));
  const gableLow = part.gable === 'low' || part.gable === 'both';
  const gableHigh = part.gable === 'high' || part.gable === 'both';
  const vA = gableLow ? v0 : Math.min(...ridgeV);
  const vB = gableHigh ? v1 : Math.max(...ridgeV);
  const rise = part.pitch / 12;
  const h = (u: number, v: number) => {
    const side = Math.abs(u - uRidge);
    let end = 0;
    if (!gableLow && v < vA) end = vA - v;
    if (!gableHigh && v > vB) end = v - vB;
    return part.ridgeHeight - Math.max(side, end) * rise;
  };
  const at = (u: number, v: number, drop = 0): Vec3 => {
    const y = h(u, v) - drop;
    return axis === 'z' ? [u, y, v] : [v, y, u];
  };
  const hintU = (sign: number): Vec3 => (axis === 'z' ? [sign, 0, 0] : [0, 0, sign]);
  const hintV = (sign: number): Vec3 => (axis === 'z' ? [0, 0, sign] : [sign, 0, 0]);

  mesh.setObject(`roof_${slug(part.name)}`);
  mesh.face([at(u0, v0), at(u0, v1), at(uRidge, vB), at(uRidge, vA)], ROOF_MATERIAL, [0, 1, 0]);
  mesh.face([at(u1, v0), at(uRidge, vA), at(uRidge, vB), at(u1, v1)], ROOF_MATERIAL, [0, 1, 0]);
  if (!gableLow) mesh.face([at(u0, v0), at(u1, v0), at(uRidge, vA)], ROOF_MATERIAL, [0, 1, 0]);
  if (!gableHigh) mesh.face([at(u0, v1), at(uRidge, vB), at(u1, v1)], ROOF_MATERIAL, [0, 1, 0]);

  const fascia = (ua: number, va: number, ub: number, vb: number, hint: Vec3) => {
    mesh.face([at(ua, va), at(ub, vb), at(ub, vb, T), at(ua, va, T)], ROOF_MATERIAL, hint);
  };
  fascia(u0, v0, u0, v1, hintU(-1));
  fascia(u1, v0, u1, v1, hintU(1));
  if (gableLow) {
    fascia(u0, v0, uRidge, vA, hintV(-1));
    fascia(uRidge, vA, u1, v0, hintV(-1));
  } else {
    fascia(u0, v0, u1, v0, hintV(-1));
  }
  if (gableHigh) {
    fascia(u1, v1, uRidge, vB, hintV(1));
    fascia(uRidge, vB, u0, v1, hintV(1));
  } else {
    fascia(u0, v1, u1, v1, hintV(1));
  }

  mesh.face([at(u0, v0, T), at(uRidge, vA, T), at(uRidge, vB, T), at(u0, v1, T)], ROOF_MATERIAL, [0, -1, 0]);
  mesh.face([at(u1, v0, T), at(u1, v1, T), at(uRidge, vB, T), at(uRidge, vA, T)], ROOF_MATERIAL, [0, -1, 0]);
  if (!gableLow) mesh.face([at(u0, v0, T), at(uRidge, vA, T), at(u1, v0, T)], ROOF_MATERIAL, [0, -1, 0]);
  if (!gableHigh) mesh.face([at(u0, v1, T), at(u1, v1, T), at(uRidge, vB, T)], ROOF_MATERIAL, [0, -1, 0]);

  if (part.wall.length === 0) return;
  mesh.setObject(`wing_${slug(part.name)}`);
  addLevelBox(mesh, wall.x0, wall.x1, wall.z0, wall.z1, part.wallHeight);
  if (gableLow) addGableWedge(mesh, axis, 'low', wall, uRidge, part.ridgeHeight, part.wallHeight);
  if (gableHigh) addGableWedge(mesh, axis, 'high', wall, uRidge, part.ridgeHeight, part.wallHeight);
}

function addLevelBox(mesh: Mesh, x0: number, x1: number, z0: number, z1: number, height: number): void {
  mesh.face(
    [
      [x0, 0, z0],
      [x1, 0, z0],
      [x1, 0, z1],
      [x0, 0, z1],
    ],
    WALLS_MATERIAL,
    [0, -1, 0],
  );
  mesh.face(
    [
      [x0, height, z0],
      [x0, height, z1],
      [x1, height, z1],
      [x1, height, z0],
    ],
    WALLS_MATERIAL,
    [0, 1, 0],
  );
  mesh.face(
    [
      [x0, 0, z0],
      [x0, height, z0],
      [x0, height, z1],
      [x0, 0, z1],
    ],
    WALLS_MATERIAL,
    [-1, 0, 0],
  );
  mesh.face(
    [
      [x1, 0, z0],
      [x1, 0, z1],
      [x1, height, z1],
      [x1, height, z0],
    ],
    WALLS_MATERIAL,
    [1, 0, 0],
  );
  mesh.face(
    [
      [x0, 0, z0],
      [x1, 0, z0],
      [x1, height, z0],
      [x0, height, z0],
    ],
    WALLS_MATERIAL,
    [0, 0, -1],
  );
  mesh.face(
    [
      [x0, 0, z1],
      [x0, height, z1],
      [x1, height, z1],
      [x1, 0, z1],
    ],
    WALLS_MATERIAL,
    [0, 0, 1],
  );
}

function addGableWedge(mesh: Mesh, axis: Axis, end: 'low' | 'high', wall: Rect, uRidge: number, ridgeH: number, wallH: number): void {
  if (ridgeH <= wallH + 1e-6) return;
  const inward = (end === 'low' ? 1 : -1) * T;
  const shift = (p: Vec3): Vec3 => (axis === 'z' ? [p[0], p[1], p[2] + inward] : [p[0] + inward, p[1], p[2]]);
  const outer = (u: number, y: number): Vec3 => (axis === 'z' ? [u, y, end === 'low' ? wall.z0 : wall.z1] : [end === 'low' ? wall.x0 : wall.x1, y, u]);
  const u0 = axis === 'z' ? wall.x0 : wall.z0;
  const u1 = axis === 'z' ? wall.x1 : wall.z1;
  const lift = (p: Vec3): Vec3 => [p[0], p[1] + 0.001, p[2]];
  const a = lift(outer(u0, wallH));
  const b = lift(outer(u1, wallH));
  const peak = lift(outer(uRidge, ridgeH));
  const hint: Vec3 = axis === 'z' ? [0, 0, end === 'low' ? -1 : 1] : [end === 'low' ? -1 : 1, 0, 0];
  mesh.face([a, b, peak], WALLS_MATERIAL, hint);
  mesh.face([shift(a), shift(peak), shift(b)], WALLS_MATERIAL, [-hint[0], -hint[1], -hint[2]]);
  mesh.face([a, shift(a), shift(b), b], WALLS_MATERIAL, [0, -1, 0]);
  mesh.face([a, peak, shift(peak), shift(a)], WALLS_MATERIAL, [a[0] - peak[0], 0, a[2] - peak[2]]);
  mesh.face([b, shift(b), shift(peak), peak], WALLS_MATERIAL, [peak[0] - b[0], 0, peak[2] - b[2]]);
}

function addShed(mesh: Mesh, part: PlanPartSpec): void {
  const roof = rectOf(part.roof);
  const wall = part.wall.length > 0 ? rectOf(part.wall) : null;
  const yAt = (z: number, drop = 0) => shedRoofY(part, z) - drop;
  const s = (x: number, z: number, drop = 0): Vec3 => [x, yAt(z, drop), z];
  mesh.setObject(`roof_${slug(part.name)}`);
  mesh.face([s(roof.x0, roof.z0), s(roof.x1, roof.z0), s(roof.x1, roof.z1), s(roof.x0, roof.z1)], ROOF_MATERIAL, [0, 1, 0]);
  const fascia = (a: Vec3, b: Vec3, c: Vec3, d: Vec3, hint: Vec3) => {
    mesh.face([a, b, c, d], ROOF_MATERIAL, hint);
  };
  fascia(s(roof.x0, roof.z0), s(roof.x0, roof.z1), s(roof.x0, roof.z1, T), s(roof.x0, roof.z0, T), [-1, 0, 0]);
  fascia(s(roof.x1, roof.z0), s(roof.x1, roof.z0, T), s(roof.x1, roof.z1, T), s(roof.x1, roof.z1), [1, 0, 0]);
  fascia(s(roof.x0, roof.z0), s(roof.x0, roof.z0, T), s(roof.x1, roof.z0, T), s(roof.x1, roof.z0), [0, 0, -1]);
  fascia(s(roof.x0, roof.z1), s(roof.x1, roof.z1), s(roof.x1, roof.z1, T), s(roof.x0, roof.z1, T), [0, 0, 1]);
  if (!wall) {
    mesh.face(
      [s(roof.x0, roof.z0, T), s(roof.x0, roof.z1, T), s(roof.x1, roof.z1, T), s(roof.x1, roof.z0, T)],
      ROOF_MATERIAL,
      [0, -1, 0],
    );
    return;
  }
  mesh.face(
    [s(roof.x0, roof.z0, T), s(roof.x0, roof.z1, T), s(roof.x1, roof.z1, T), s(roof.x1, roof.z0, T)],
    ROOF_MATERIAL,
    [0, -1, 0],
  );
  if (!wall) return;
  mesh.setObject(`wing_${slug(part.name)}`);
  const g = (x: number, z: number): Vec3 => [x, 0, z];
  const t = (x: number, z: number): Vec3 => [x, shedWallTop(part, z), z];
  mesh.face([g(wall.x0, wall.z0), g(wall.x1, wall.z0), g(wall.x1, wall.z1), g(wall.x0, wall.z1)], WALLS_MATERIAL, [0, -1, 0]);
  mesh.face([t(wall.x0, wall.z0), t(wall.x0, wall.z1), t(wall.x1, wall.z1), t(wall.x1, wall.z0)], WALLS_MATERIAL, [0, 1, 0]);
  mesh.face([g(wall.x0, wall.z0), t(wall.x0, wall.z0), t(wall.x0, wall.z1), g(wall.x0, wall.z1)], WALLS_MATERIAL, [-1, 0, 0]);
  mesh.face([g(wall.x1, wall.z0), g(wall.x1, wall.z1), t(wall.x1, wall.z1), t(wall.x1, wall.z0)], WALLS_MATERIAL, [1, 0, 0]);
  mesh.face([g(wall.x0, wall.z0), g(wall.x1, wall.z0), t(wall.x1, wall.z0), t(wall.x0, wall.z0)], WALLS_MATERIAL, [0, 0, -1]);
  mesh.face([g(wall.x0, wall.z1), t(wall.x0, wall.z1), t(wall.x1, wall.z1), g(wall.x1, wall.z1)], WALLS_MATERIAL, [0, 0, 1]);
}

function addApex(mesh: Mesh, part: PlanPartSpec): void {
  const roof = part.roof.map(([x, z]): Vec3 => [x, part.eaveHeight, z]);
  const apex: Vec3 = [part.apex[0], part.apexHeight, part.apex[1]];
  const roofS = roof.map((p): Vec3 => [p[0], p[1] - T, p[2]]);
  const apexS: Vec3 = [apex[0], apex[1] - T, apex[2]];
  mesh.setObject(`roof_${slug(part.name)}`);
  for (let i = 0; i < roof.length; i++) {
    const a = roof[i];
    const b = roof[(i + 1) % roof.length];
    const as = roofS[i];
    const bs = roofS[(i + 1) % roof.length];
    mesh.face([a, b, apex], ROOF_MATERIAL, [0, 1, 0]);
    mesh.face([as, apexS, bs], ROOF_MATERIAL, [0, -1, 0]);
    const ccw = signedArea(part.roof) > 0;
    const outward: Vec3 = ccw ? [b[2] - a[2], 0, a[0] - b[0]] : [a[2] - b[2], 0, b[0] - a[0]];
    mesh.face([a, as, bs, b], ROOF_MATERIAL, outward);
  }
  if (part.wall.length === 0) return;
  mesh.setObject(`wing_${slug(part.name)}`);
  addPrism(mesh, part.wall, 0, part.wallHeight, WALLS_MATERIAL);
}

function addPrism(mesh: Mesh, outline: readonly PlanPoint[], y0: number, y1: number, material: string): void {
  const area = signedArea(outline);
  for (const [i0, i1, i2] of triangulate(outline)) {
    const a = outline[i0];
    const b = outline[i1];
    const c = outline[i2];
    mesh.face(
      [
        [a[0], y1, a[1]],
        [b[0], y1, b[1]],
        [c[0], y1, c[1]],
      ],
      material,
      [0, 1, 0],
    );
    mesh.face(
      [
        [a[0], y0, a[1]],
        [c[0], y0, c[1]],
        [b[0], y0, b[1]],
      ],
      material,
      [0, -1, 0],
    );
  }
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];
    const outward: Vec3 = area >= 0 ? [b[1] - a[1], 0, a[0] - b[0]] : [a[1] - b[1], 0, b[0] - a[0]];
    mesh.face(
      [
        [a[0], y0, a[1]],
        [b[0], y0, b[1]],
        [b[0], y1, b[1]],
        [a[0], y1, a[1]],
      ],
      material,
      outward,
    );
  }
}

function rectOf(poly: readonly PlanPoint[]): Rect {
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (const [x, z] of poly) {
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    z0 = Math.min(z0, z);
    z1 = Math.max(z1, z);
  }
  return { x0, x1, z0, z1 };
}

function signedArea(outline: readonly PlanPoint[]): number {
  let area = 0;
  for (let i = 0; i < outline.length; i++) {
    const [x0, z0] = outline[i];
    const [x1, z1] = outline[(i + 1) % outline.length];
    area += x0 * z1 - x1 * z0;
  }
  return area / 2;
}

function triangulate(outline: readonly PlanPoint[]): number[][] {
  const ccw = signedArea(outline) > 0;
  const indices = outline.map((_, index) => index);
  const triangles: number[][] = [];
  const convex = (i0: number, i1: number, i2: number) => {
    const a = outline[i0];
    const b = outline[i1];
    const c = outline[i2];
    const turn = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    return ccw ? turn > 1e-8 : turn < -1e-8;
  };
  const contains = (i0: number, i1: number, i2: number, point: PlanPoint) => {
    const a = outline[i0];
    const b = outline[i1];
    const c = outline[i2];
    const side = (p: PlanPoint, q: PlanPoint, r: PlanPoint) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    const ab = side(a, b, point);
    const bc = side(b, c, point);
    const ca = side(c, a, point);
    return !((ab < -1e-8 || bc < -1e-8 || ca < -1e-8) && (ab > 1e-8 || bc > 1e-8 || ca > 1e-8));
  };
  let guard = outline.length * outline.length;
  while (indices.length > 3) {
    if (--guard < 0) throw new Error('Plan outline crosses itself');
    let clipped = false;
    for (let i = 0; i < indices.length; i++) {
      const i0 = indices[(i + indices.length - 1) % indices.length];
      const i1 = indices[i];
      const i2 = indices[(i + 1) % indices.length];
      if (!convex(i0, i1, i2)) continue;
      const blocked = indices.some((index) => index !== i0 && index !== i1 && index !== i2 && contains(i0, i1, i2, outline[index]));
      if (blocked) continue;
      triangles.push([i0, i1, i2]);
      indices.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) throw new Error('Plan outline crosses itself');
  }
  triangles.push([indices[0], indices[1], indices[2]]);
  return triangles;
}

function unique(points: Vec3[]): Vec3[] {
  const out: Vec3[] = [];
  for (const point of points) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(point[0] - last[0], point[1] - last[1], point[2] - last[2]) > 1e-8) out.push(point);
  }
  if (out.length >= 2) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1], first[2] - last[2]) <= 1e-8) out.pop();
  }
  return out;
}

function round(n: number): number {
  return Math.round(n * 1e8) / 1e8;
}

function slug(name: string): string {
  const clean = name.trim().replace(/\s+/g, '_').replace(/[^A-Za-z0-9_-]/g, '');
  return clean || 'part';
}

interface WallFrame {
  originX: number;
  originZ: number;
  alongX: number;
  alongZ: number;
  outX: number;
  outZ: number;
  length: number;
}

export function planOpeningLimits(part: PlanPartSpec, opening: PlanOpening): OpeningLimit[] {
  const limits: OpeningLimit[] = [];
  if (part.wall.length > 0) {
    const frame = wallFrame(rectOf(part.wall), opening.wall);
    if (opening.offset < -1e-6) limits.push('left edge');
    if (opening.offset + opening.width > frame.length + 1e-6) limits.push('right edge');
  }
  if (opening.sill < -1e-6) limits.push('below grade');
  const cap = openingCap(part, opening);
  if (cap !== null && opening.sill + opening.height > cap + 1e-6) limits.push('above the eave');
  if (part.wall.length === 0) limits.push('no wall');
  if (!(opening.width > 0) || !(opening.height > 0)) limits.push('size');
  return limits;
}

export function buildPlanOpenings(part: PlanPartSpec, shiftX: number, shiftZ: number): PlanMesh {
  const mesh = new Mesh('opening');
  const counts = new Map<string, number>();
  for (const opening of part.openings ?? []) {
    const key = `${opening.type}:${opening.wall}`;
    const n = (counts.get(key) ?? 0) + 1;
    counts.set(key, n);
    if (planOpeningLimits(part, opening).length > 0) continue;
    addOpeningBox(mesh, part, opening, `${opening.type}_${slug(part.name)}_${opening.wall}_${n}`, shiftX, shiftZ);
  }
  return { vertices: mesh.vertices, faces: mesh.faces };
}

function wallFrame(rect: Rect, wall: PlanWallSide): WallFrame {
  const { x0, x1, z0, z1 } = rect;
  if (wall === 'front') return { originX: x0, originZ: z1, alongX: 1, alongZ: 0, outX: 0, outZ: 1, length: x1 - x0 };
  if (wall === 'rear') return { originX: x1, originZ: z0, alongX: -1, alongZ: 0, outX: 0, outZ: -1, length: x1 - x0 };
  if (wall === 'left') return { originX: x1, originZ: z1, alongX: 0, alongZ: -1, outX: 1, outZ: 0, length: z1 - z0 };
  return { originX: x0, originZ: z0, alongX: 0, alongZ: 1, outX: -1, outZ: 0, length: z1 - z0 };
}

function openingCap(part: PlanPartSpec, opening: PlanOpening): number | null {
  if (part.kind !== 'shed') return part.wallHeight;
  if (part.wall.length === 0) return null;
  const frame = wallFrame(rectOf(part.wall), opening.wall);
  const zAt = (u: number) => frame.originZ + frame.alongZ * u;
  const zA = zAt(opening.offset);
  const zB = zAt(opening.offset + opening.width);
  return Math.min(shedWallTop(part, zA), shedWallTop(part, zB));
}

function shedRoofY(part: PlanPartSpec, z: number): number {
  const roof = rectOf(part.roof);
  const span = roof.z1 - roof.z0;
  return part.lowHeight + ((z - roof.z0) / span) * (part.highHeight - part.lowHeight);
}

function shedWallTop(part: PlanPartSpec, z: number): number {
  return shedRoofY(shedHeights(part), z) - T - 0.02;
}

function addOpeningBox(mesh: Mesh, part: PlanPartSpec, opening: PlanOpening, name: string, shiftX: number, shiftZ: number): void {
  const frame = wallFrame(rectOf(part.wall), opening.wall);
  const u0 = opening.offset;
  const u1 = opening.offset + opening.width;
  const y0 = opening.sill;
  const y1 = opening.sill + opening.height;
  const n0 = -(PLAN_PANEL_DEPTH_FT - PLAN_PANEL_PROUD_FT);
  const n1 = PLAN_PANEL_PROUD_FT;
  const at = (u: number, y: number, n: number): Vec3 => [
    frame.originX + frame.alongX * u + frame.outX * n - shiftX,
    y,
    frame.originZ + frame.alongZ * u + frame.outZ * n - shiftZ,
  ];
  const hint = (n: number, y: number, u: number): Vec3 => [
    frame.outX * n + frame.alongX * u,
    y,
    frame.outZ * n + frame.alongZ * u,
  ];
  const material = opening.type === 'window' ? WINDOW_MATERIAL : opening.type === 'door' ? DOOR_MATERIAL : GARAGE_DOOR_MATERIAL;
  mesh.setObject(name);
  mesh.face([at(u0, y0, n0), at(u1, y0, n0), at(u1, y0, n1), at(u0, y0, n1)], material, hint(0, -1, 0));
  mesh.face([at(u0, y1, n0), at(u0, y1, n1), at(u1, y1, n1), at(u1, y1, n0)], material, hint(0, 1, 0));
  mesh.face([at(u0, y0, n0), at(u0, y1, n0), at(u1, y1, n0), at(u1, y0, n0)], material, hint(-1, 0, 0));
  mesh.face([at(u0, y0, n1), at(u1, y0, n1), at(u1, y1, n1), at(u0, y1, n1)], material, hint(1, 0, 0));
  mesh.face([at(u0, y0, n0), at(u0, y0, n1), at(u0, y1, n1), at(u0, y1, n0)], material, hint(0, 0, -1));
  mesh.face([at(u1, y0, n0), at(u1, y1, n0), at(u1, y1, n1), at(u1, y0, n1)], material, hint(0, 0, 1));
}
