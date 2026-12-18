import type { Vec3 } from '../geometry/box';
import { dot, sub } from '../geometry/box';
import {
  effectiveRidge,
  ridgeHeightOf,
  roofHeightAt,
  type HouseSpec,
} from '../geometry/house';
import { wallFootprint, type MassingSpec, type WingSpec } from '../geometry/massing';
import type { PlanPartSpec, PlanPoint } from '../geometry/planPart';

export type KeyRole = 'eave' | 'wall' | 'ridge' | 'peak';

export interface KeyPoint {
  name: string;
  part: string;
  role: KeyRole;
  at: Vec3;
  pitch?: number;
}

export interface Camera {
  eye: Vec3;
  yaw: number;
  pitch: number;
  roll: number;
  fovY: number;
}

export interface Solved {
  camera: Camera;
  meanErrorPx: number;
  maxErrorPx: number;
  errorsPx: number[];
}

export interface Pair {
  model: Vec3;
  photo: [number, number];
}

interface Basis {
  right: Vec3;
  up: Vec3;
  forward: Vec3;
}

interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

export function keyPoints(spec: MassingSpec): KeyPoint[] {
  const foot = wallFootprint(spec);
  const shiftX = (foot.minX + foot.maxX) / 2;
  const shiftZ = (foot.minZ + foot.maxZ) / 2;
  const points: KeyPoint[] = [];
  const seen = new Set<string>();
  const add = (point: KeyPoint) => {
    if (seen.has(point.name)) throw new Error(`Duplicate key point ${point.name}`);
    seen.add(point.name);
    points.push(point);
  };
  for (const wing of spec.wings) wingPoints(wing, shiftX, shiftZ, add);
  for (const part of spec.parts ?? []) partPoints(part, shiftX, shiftZ, add);
  return points;
}

export function lookupPoint(points: readonly KeyPoint[], ref: Vec3 | string): Vec3 {
  if (typeof ref === 'string') {
    const found = points.find((point) => point.name === ref);
    if (!found) throw new Error(`Unknown key point ${ref}`);
    return found.at;
  }
  if (ref.length !== 3 || ref.some((value) => !Number.isFinite(value))) {
    throw new Error('A model point needs three finite numbers');
  }
  return [ref[0], ref[1], ref[2]];
}

export function cameraBasis(camera: Camera): Basis {
  const cy = Math.cos(camera.yaw);
  const sy = Math.sin(camera.yaw);
  const cp = Math.cos(camera.pitch);
  const sp = Math.sin(camera.pitch);
  const cr = Math.cos(camera.roll);
  const sr = Math.sin(camera.roll);
  const rot = (v: Vec3): Vec3 => {
    const x1 = cr * v[0] - sr * v[1];
    const y1 = sr * v[0] + cr * v[1];
    const z1 = v[2];
    const x2 = x1;
    const y2 = cp * y1 - sp * z1;
    const z2 = sp * y1 + cp * z1;
    return [cy * x2 + sy * z2, y2, -sy * x2 + cy * z2];
  };
  return {
    right: rot([1, 0, 0]),
    up: rot([0, 1, 0]),
    forward: rot([0, 0, -1]),
  };
}

export function project(camera: Camera, point: Vec3, width: number, height: number): [number, number] | null {
  const basis = cameraBasis(camera);
  const rel = sub(point, camera.eye);
  const z = dot(rel, basis.forward);
  if (!(z > 1e-6)) return null;
  const fy = height / 2 / Math.tan((camera.fovY * Math.PI) / 360);
  const x = dot(rel, basis.right);
  const y = dot(rel, basis.up);
  return [width / 2 + (fy * x) / z, height / 2 - (fy * y) / z];
}

export function solveCamera(pairs: readonly Pair[], width: number, height: number, fovY?: number): Solved {
  if (pairs.length < 5) throw new Error('Need 5 or more point pairs');
  const seeds: Camera[] = [];
  if (pairs.length >= 6) {
    const dlt = dltSeed(pairs, height);
    if (dlt) seeds.push(lockFov(dlt, fovY));
  }
  seeds.push(...gridSeeds(pairs, fovY));
  let best: Solved | null = null;
  for (const seed of seeds) {
    const solved = refine(lockFov(seed, fovY), pairs, width, height, fovY);
    if (!best || solved.meanErrorPx < best.meanErrorPx) best = solved;
    if (best.meanErrorPx < 0.05) break;
  }
  if (!best) throw new Error('The camera did not solve');
  return best;
}

function lockFov(camera: Camera, fovY: number | undefined): Camera {
  if (fovY === undefined) return camera;
  return { ...camera, fovY };
}

export function heightAt(
  camera: Camera,
  corner: Vec3,
  photo: [number, number],
  width: number,
  height: number,
): { heightFt: number; residualPx: number } {
  const basis = cameraBasis(camera);
  const fy = height / 2 / Math.tan((camera.fovY * Math.PI) / 360);
  const x = (photo[0] - width / 2) / fy;
  const y = -(photo[1] - height / 2) / fy;
  const dir = normalize([
    basis.right[0] * x + basis.up[0] * y + basis.forward[0],
    basis.right[1] * x + basis.up[1] * y + basis.forward[1],
    basis.right[2] * x + basis.up[2] * y + basis.forward[2],
  ]);
  const denom = dir[0] * dir[0] + dir[2] * dir[2];
  const t = denom < 1e-12 ? 0 : ((corner[0] - camera.eye[0]) * dir[0] + (corner[2] - camera.eye[2]) * dir[2]) / denom;
  const heightFt = camera.eye[1] + t * dir[1];
  const projected = project(camera, [corner[0], heightFt, corner[2]], width, height);
  const residualPx = projected ? Math.hypot(projected[0] - photo[0], projected[1] - photo[1]) : Number.POSITIVE_INFINITY;
  return { heightFt, residualPx };
}

export function impliedPitch(peak: { at: Vec3 }, eave: { at: Vec3 }): number {
  const run = Math.hypot(peak.at[0] - eave.at[0], peak.at[2] - eave.at[2]);
  if (!(run > 0.05)) return Number.NaN;
  return ((peak.at[1] - eave.at[1]) / run) * 12;
}

export function demoCamera(points: readonly KeyPoint[]): Camera {
  const center = centroid(points.map((point) => point.at));
  const eye: Vec3 = [center[0] + 16, center[1] + 14, center[2] - 58];
  return lookAt(eye, center, 40);
}

function wingPoints(wing: WingSpec, shiftX: number, shiftZ: number, add: (point: KeyPoint) => void): void {
  const house = houseOf(wing);
  const dx = wing.x + wing.width / 2 - shiftX;
  const dz = wing.z + wing.depth / 2 - shiftZ;
  const place = (local: Vec3): Vec3 => [local[0] + dx, local[1], local[2] + dz];
  const pitch = house.roof === 'flat' ? undefined : house.pitch;
  const overhang = house.overhang;
  const eaves: [number, number][] = [
    [-(house.width / 2 + overhang), -(house.depth / 2 + overhang)],
    [-(house.width / 2 + overhang), house.depth / 2 + overhang],
    [house.width / 2 + overhang, house.depth / 2 + overhang],
    [house.width / 2 + overhang, -(house.depth / 2 + overhang)],
  ];
  eaves.forEach(([x, z], index) => {
    const y = roofHeightAt(house, x, z);
    if (y === null) return;
    add({ name: `${wing.name}.eave.${index}`, part: wing.name, role: 'eave', at: place([x, y, z]), pitch });
  });
  if (house.walls !== false) {
    const walls: [number, number][] = [
      [-house.width / 2, -house.depth / 2],
      [-house.width / 2, house.depth / 2],
      [house.width / 2, house.depth / 2],
      [house.width / 2, -house.depth / 2],
    ];
    walls.forEach(([x, z], index) => {
      add({
        name: `${wing.name}.wall.${index}`,
        part: wing.name,
        role: 'wall',
        at: place([x, house.height, z]),
        pitch,
      });
    });
  }
  const ends = ridgeEndsLocal(house);
  if (ends.length === 1) {
    add({ name: `${wing.name}.peak`, part: wing.name, role: 'peak', at: place(ends[0]), pitch });
  } else {
    ends.forEach((end, index) => {
      add({ name: `${wing.name}.ridge.${index}`, part: wing.name, role: 'ridge', at: place(end), pitch });
    });
  }
  for (const peak of gablePeaksLocal(house)) {
    add({ name: `${wing.name}.peak.${peak.end}`, part: wing.name, role: 'peak', at: place(peak.at), pitch });
  }
}

function partPoints(part: PlanPartSpec, shiftX: number, shiftZ: number, add: (point: KeyPoint) => void): void {
  const pitch = part.pitch;
  const move = (x: number, y: number, z: number): Vec3 => [x - shiftX, y, z - shiftZ];
  part.roof.forEach(([x, z], index) => {
    add({
      name: `${part.name}.eave.${index}`,
      part: part.name,
      role: 'eave',
      at: move(x, surfaceHeight(part, x, z), z),
      pitch,
    });
  });
  part.wall.forEach(([x, z], index) => {
    add({
      name: `${part.name}.wall.${index}`,
      part: part.name,
      role: 'wall',
      at: move(x, part.wallHeight, z),
      pitch,
    });
  });
  if (part.kind === 'apex') {
    add({
      name: `${part.name}.peak`,
      part: part.name,
      role: 'peak',
      at: move(part.apex[0], part.apexHeight, part.apex[1]),
      pitch,
    });
    return;
  }
  if (part.kind !== 'ridge') return;
  const length = Math.hypot(part.ridge[1][0] - part.ridge[0][0], part.ridge[1][1] - part.ridge[0][1]);
  if (length < 0.05) {
    const mid: PlanPoint = [(part.ridge[0][0] + part.ridge[1][0]) / 2, (part.ridge[0][1] + part.ridge[1][1]) / 2];
    add({
      name: `${part.name}.peak`,
      part: part.name,
      role: 'peak',
      at: move(mid[0], part.ridgeHeight, mid[1]),
      pitch,
    });
  } else {
    part.ridge.forEach(([x, z], index) => {
      add({
        name: `${part.name}.ridge.${index}`,
        part: part.name,
        role: 'ridge',
        at: move(x, part.ridgeHeight, z),
        pitch,
      });
    });
  }
  if (part.wall.length === 0) return;
  const frame = ridgeFrame(part);
  const wall = rectOf(part.wall);
  const vLow = frame.axis === 'z' ? wall.z0 : wall.x0;
  const vHigh = frame.axis === 'z' ? wall.z1 : wall.x1;
  const at = (v: number): Vec3 =>
    frame.axis === 'z'
      ? move(frame.uRidge, part.ridgeHeight, v)
      : move(v, part.ridgeHeight, frame.uRidge);
  if (part.gable === 'low' || part.gable === 'both') {
    add({ name: `${part.name}.peak.low`, part: part.name, role: 'peak', at: at(vLow), pitch });
  }
  if (part.gable === 'high' || part.gable === 'both') {
    add({ name: `${part.name}.peak.high`, part: part.name, role: 'peak', at: at(vHigh), pitch });
  }
}

function houseOf(wing: WingSpec): HouseSpec {
  return {
    width: wing.width,
    depth: wing.depth,
    height: wing.height,
    roof: wing.roof,
    pitch: wing.pitch,
    ridge: wing.ridge,
    overhang: wing.overhang,
    openings: wing.openings,
    ...(wing.walls === false ? { walls: false } : {}),
    ...(wing.slope ? { slope: wing.slope } : {}),
  };
}

function ridgeEndsLocal(spec: HouseSpec): Vec3[] {
  if (spec.roof === 'flat' || spec.roof === 'shed' || !(spec.pitch > 0)) return [];
  const alongZ = effectiveRidge(spec) === 'z';
  const use: HouseSpec = alongZ ? spec : { ...spec, width: spec.depth, depth: spec.width, ridge: 'z' };
  const y = ridgeHeightOf(spec);
  let z0: number;
  let z1: number;
  if (spec.roof === 'hip') {
    const half = Math.max(0, use.depth / 2 - use.width / 2);
    z0 = -half;
    z1 = half;
  } else {
    z0 = -(use.depth / 2 + use.overhang);
    z1 = use.depth / 2 + use.overhang;
  }
  const toReal = (z: number): Vec3 => (alongZ ? [0, y, z] : [z, y, 0]);
  if (Math.abs(z1 - z0) < 1e-4) return [toReal(0)];
  return [toReal(z0), toReal(z1)];
}

function gablePeaksLocal(spec: HouseSpec): { end: 'low' | 'high'; at: Vec3 }[] {
  if (spec.roof !== 'gable' || !(spec.pitch > 0) || spec.walls === false) return [];
  const ends = ridgeEndsLocal(spec);
  if (ends.length !== 2) return [];
  return [
    { end: 'low', at: ends[0] },
    { end: 'high', at: ends[1] },
  ];
}

function surfaceHeight(part: PlanPartSpec, x: number, z: number): number {
  if (part.kind === 'apex') return part.eaveHeight;
  if (part.kind === 'shed') return shedHeight(part, z);
  const frame = ridgeFrame(part);
  const u = frame.axis === 'z' ? x : z;
  const v = frame.axis === 'z' ? z : x;
  const side = Math.abs(u - frame.uRidge);
  let end = 0;
  if (!frame.gableLow && v < frame.vA) end = frame.vA - v;
  if (!frame.gableHigh && v > frame.vB) end = v - frame.vB;
  return part.ridgeHeight - Math.max(side, end) * frame.rise;
}

function shedHeight(part: PlanPartSpec, z: number): number {
  const roof = rectOf(part.roof);
  let low = part.lowHeight;
  let high = part.highHeight;
  if (part.wall.length > 0 && !(part.highHeight > part.lowHeight)) {
    const wall = rectOf(part.wall);
    const rise = part.pitch / 12;
    low = part.wallHeight - (wall.z0 - roof.z0) * rise;
    high = part.wallHeight + (roof.z1 - wall.z0) * rise;
  }
  const span = roof.z1 - roof.z0;
  if (!(Math.abs(span) > 1e-8)) return low;
  return low + ((z - roof.z0) / span) * (high - low);
}

function ridgeFrame(part: PlanPartSpec) {
  const roof = rectOf(part.roof);
  const axis: 'x' | 'z' =
    Math.abs(part.ridge[1][0] - part.ridge[0][0]) >= Math.abs(part.ridge[1][1] - part.ridge[0][1]) ? 'x' : 'z';
  const uRidge =
    axis === 'z' ? (part.ridge[0][0] + part.ridge[1][0]) / 2 : (part.ridge[0][1] + part.ridge[1][1]) / 2;
  const ridgeV = part.ridge.map((point) => (axis === 'z' ? point[1] : point[0]));
  const gableLow = part.gable === 'low' || part.gable === 'both';
  const gableHigh = part.gable === 'high' || part.gable === 'both';
  const v0 = axis === 'z' ? roof.z0 : roof.x0;
  const v1 = axis === 'z' ? roof.z1 : roof.x1;
  return {
    axis,
    uRidge,
    rise: part.pitch / 12,
    gableLow,
    gableHigh,
    vA: gableLow ? v0 : Math.min(...ridgeV),
    vB: gableHigh ? v1 : Math.max(...ridgeV),
  };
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

function lookAt(eye: Vec3, target: Vec3, fovY: number): Camera {
  const dir = normalize(sub(target, eye));
  const pitch = Math.asin(Math.max(-1, Math.min(1, dir[1])));
  const yaw = Math.atan2(-dir[0], -dir[2]);
  return { eye: [eye[0], eye[1], eye[2]], yaw, pitch, roll: 0, fovY };
}

function dltSeed(pairs: readonly Pair[], height: number): Camera | null {
  const models = pairs.map((pair) => pair.model);
  const photos = pairs.map((pair) => pair.photo);
  const c3 = centroid(models);
  let dist3 = 0;
  for (const point of models) dist3 += Math.hypot(point[0] - c3[0], point[1] - c3[1], point[2] - c3[2]);
  dist3 /= models.length;
  if (!(dist3 > 1e-6)) return null;
  const s3 = Math.sqrt(3) / dist3;
  const c2x = photos.reduce((sum, photo) => sum + photo[0], 0) / photos.length;
  const c2y = photos.reduce((sum, photo) => sum + photo[1], 0) / photos.length;
  let dist2 = 0;
  for (const photo of photos) dist2 += Math.hypot(photo[0] - c2x, photo[1] - c2y);
  dist2 /= photos.length;
  if (!(dist2 > 1e-6)) return null;
  const s2 = Math.sqrt(2) / dist2;
  const ata = Array.from({ length: 12 }, () => new Array<number>(12).fill(0));
  for (let i = 0; i < pairs.length; i++) {
    const X = (models[i][0] - c3[0]) * s3;
    const Y = (models[i][1] - c3[1]) * s3;
    const Z = (models[i][2] - c3[2]) * s3;
    const u = (photos[i][0] - c2x) * s2;
    const v = (photos[i][1] - c2y) * s2;
    addOuter(ata, [X, Y, Z, 1, 0, 0, 0, 0, -u * X, -u * Y, -u * Z, -u]);
    addOuter(ata, [0, 0, 0, 0, X, Y, Z, 1, -v * X, -v * Y, -v * Z, -v]);
  }
  const vector = smallestEigenvector(ata);
  const normalized = [vector.slice(0, 4), vector.slice(4, 8), vector.slice(8, 12)];
  const t3 = [
    [s3, 0, 0, -s3 * c3[0]],
    [0, s3, 0, -s3 * c3[1]],
    [0, 0, s3, -s3 * c3[2]],
    [0, 0, 0, 1],
  ];
  const invT2 = [
    [1 / s2, 0, c2x],
    [0, 1 / s2, c2y],
    [0, 0, 1],
  ];
  const projection = multiply3x3by3x4(invT2, multiply3x4by4x4(normalized, t3));
  const eye = cameraCenter(projection);
  if (!eye) return null;
  const target = centroid(models);
  return lookAt(eye, target, fovGuess(eye, target, pairs, height));
}

function gridSeeds(pairs: readonly Pair[], fovY?: number): Camera[] {
  const models = pairs.map((pair) => pair.model);
  const center = centroid(models);
  let radius = 0;
  for (const point of models) {
    radius = Math.max(radius, Math.hypot(point[0] - center[0], point[1] - center[1], point[2] - center[2]));
  }
  radius = Math.max(radius, 10);
  const directions: Vec3[] = [
    [1, 0.45, -1],
    [-1, 0.45, -1],
    [0.2, 0.55, -1],
    [1, 0.5, 1],
    [-1, 0.5, 1],
    [0, 1.1, -0.3],
  ];
  const seeds: Camera[] = [];
  for (const direction of directions) {
    const heading = normalize(direction);
    const eye: Vec3 = [
      center[0] + heading[0] * radius * 1.8,
      center[1] + heading[1] * radius * 1.1,
      center[2] + heading[2] * radius * 1.8,
    ];
    for (const fov of fovY === undefined ? [32, 48, 68] : [fovY]) seeds.push(lookAt(eye, center, fov));
  }
  return seeds;
}

function fovGuess(eye: Vec3, target: Vec3, pairs: readonly Pair[], height: number): number {
  const basis = cameraBasis(lookAt(eye, target, 40));
  const samples: number[] = [];
  for (const pair of pairs) {
    const rel = sub(pair.model, eye);
    const z = dot(rel, basis.forward);
    const y = dot(rel, basis.up);
    const offset = Math.abs(pair.photo[1] - height / 2);
    if (!(z > 0.5) || !(offset > 8) || !(Math.abs(y) > 0.2)) continue;
    const fov = (2 * Math.atan(((height / 2) * Math.abs(y)) / (z * offset)) * 180) / Math.PI;
    if (fov > 8 && fov < 120) samples.push(fov);
  }
  if (samples.length === 0) return 40;
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)];
}

function refine(seed: Camera, pairs: readonly Pair[], width: number, height: number, fovY?: number): Solved {
  let params = pack(seed);
  let lambda = 1e-2;
  let residual = pixelResiduals(params, pairs, width, height);
  let score = sumSquares(residual);
  for (let iteration = 0; iteration < 25; iteration++) {
    if (Math.sqrt(score / residual.length) < 1e-4) break;
    const jacobian = numericJacobian(params, residual, pairs, width, height);
    if (fovY !== undefined) for (const row of jacobian) row[6] = 0;
    const step = levenbergStep(jacobian, residual, lambda);
    if (!step) {
      lambda *= 10;
      continue;
    }
    const trial = lockFov(unpack(params.map((value, index) => value + step[index])), fovY);
    const nextResidual = pixelResiduals(pack(trial), pairs, width, height);
    const nextScore = sumSquares(nextResidual);
    if (nextScore < score) {
      params = pack(trial);
      residual = nextResidual;
      score = nextScore;
      lambda = Math.max(1e-6, lambda * 0.3);
    } else {
      lambda = Math.min(1e6, lambda * 8);
    }
  }
  return scoreOf(lockFov(unpack(params), fovY), pairs, width, height);
}

function pixelResiduals(params: number[], pairs: readonly Pair[], width: number, height: number): number[] {
  const camera = unpack(params);
  const residual: number[] = [];
  for (const pair of pairs) {
    const hit = project(camera, pair.model, width, height);
    if (!hit) {
      residual.push(4000, 4000);
      continue;
    }
    residual.push(hit[0] - pair.photo[0], hit[1] - pair.photo[1]);
  }
  return residual;
}

function numericJacobian(
  params: number[],
  residual: number[],
  pairs: readonly Pair[],
  width: number,
  height: number,
): number[][] {
  const steps = [1e-4, 1e-4, 1e-4, 1e-6, 1e-6, 1e-6, 1e-3];
  const columns = steps.map((step, index) => {
    const shifted = params.slice();
    shifted[index] += step;
    const next = pixelResiduals(shifted, pairs, width, height);
    return next.map((value, row) => (value - residual[row]) / step);
  });
  return residual.map((_, row) => columns.map((column) => column[row]));
}

function levenbergStep(jacobian: number[][], residual: number[], lambda: number): number[] | null {
  const size = 7;
  const normal = Array.from({ length: size }, () => new Array<number>(size).fill(0));
  const right = new Array<number>(size).fill(0);
  for (let row = 0; row < residual.length; row++) {
    for (let a = 0; a < size; a++) {
      right[a] -= jacobian[row][a] * residual[row];
      for (let b = 0; b < size; b++) normal[a][b] += jacobian[row][a] * jacobian[row][b];
    }
  }
  for (let index = 0; index < size; index++) normal[index][index] += lambda * (1 + Math.abs(normal[index][index]));
  return solveLinear(normal, right);
}

function scoreOf(camera: Camera, pairs: readonly Pair[], width: number, height: number): Solved {
  const errorsPx = pairs.map((pair) => {
    const hit = project(camera, pair.model, width, height);
    if (!hit) return 1e6;
    return Math.hypot(hit[0] - pair.photo[0], hit[1] - pair.photo[1]);
  });
  const meanErrorPx = errorsPx.reduce((sum, error) => sum + error, 0) / errorsPx.length;
  return { camera, meanErrorPx, maxErrorPx: Math.max(...errorsPx), errorsPx };
}

function pack(camera: Camera): number[] {
  return [camera.eye[0], camera.eye[1], camera.eye[2], camera.yaw, camera.pitch, camera.roll, camera.fovY];
}

function unpack(params: number[]): Camera {
  return {
    eye: [params[0], params[1], params[2]],
    yaw: params[3],
    pitch: Math.max(-1.45, Math.min(1.45, params[4])),
    roll: params[5],
    fovY: Math.max(8, Math.min(120, params[6])),
  };
}

function cameraCenter(projection: number[][]): Vec3 | null {
  const normal = Array.from({ length: 4 }, () => new Array<number>(4).fill(0));
  for (let row = 0; row < 3; row++) {
    for (let a = 0; a < 4; a++) {
      for (let b = 0; b < 4; b++) normal[a][b] += projection[row][a] * projection[row][b];
    }
  }
  const center = smallestEigenvector(normal);
  if (!(Math.abs(center[3]) > 1e-8)) return null;
  const eye: Vec3 = [center[0] / center[3], center[1] / center[3], center[2] / center[3]];
  if (eye.some((value) => !Number.isFinite(value) || Math.abs(value) > 1e5)) return null;
  return eye;
}

function addOuter(matrix: number[][], row: number[]): void {
  for (let i = 0; i < row.length; i++) {
    for (let j = i; j < row.length; j++) {
      const value = row[i] * row[j];
      matrix[i][j] += value;
      if (i !== j) matrix[j][i] += value;
    }
  }
}

function smallestEigenvector(matrix: number[][]): number[] {
  const size = matrix.length;
  const work = matrix.map((row) => row.slice());
  const vectors = Array.from({ length: size }, (_, index) => {
    const row = new Array<number>(size).fill(0);
    row[index] = 1;
    return row;
  });
  for (let sweep = 0; sweep < 40; sweep++) {
    let largest = 0;
    for (let p = 0; p < size; p++) {
      for (let q = p + 1; q < size; q++) {
        const value = work[p][q];
        if (Math.abs(value) < 1e-15) continue;
        largest = Math.max(largest, Math.abs(value));
        const tau = (work[q][q] - work[p][p]) / (2 * value);
        const tangent = Math.sign(tau || 1) / (Math.abs(tau) + Math.sqrt(1 + tau * tau));
        const cosine = 1 / Math.sqrt(1 + tangent * tangent);
        const sine = tangent * cosine;
        const app = work[p][p];
        const aqq = work[q][q];
        work[p][p] = cosine * cosine * app - 2 * sine * cosine * value + sine * sine * aqq;
        work[q][q] = sine * sine * app + 2 * sine * cosine * value + cosine * cosine * aqq;
        work[p][q] = 0;
        work[q][p] = 0;
        for (let k = 0; k < size; k++) {
          if (k === p || k === q) continue;
          const aik = work[k][p];
          const aiq = work[k][q];
          work[k][p] = work[p][k] = cosine * aik - sine * aiq;
          work[k][q] = work[q][k] = sine * aik + cosine * aiq;
        }
        for (let k = 0; k < size; k++) {
          const vip = vectors[k][p];
          const viq = vectors[k][q];
          vectors[k][p] = cosine * vip - sine * viq;
          vectors[k][q] = sine * vip + cosine * viq;
        }
      }
    }
    if (largest < 1e-12) break;
  }
  let best = 0;
  for (let index = 1; index < size; index++) if (work[index][index] < work[best][best]) best = index;
  return vectors.map((row) => row[best]);
}

function multiply3x4by4x4(left: number[][], right: number[][]): number[][] {
  return [0, 1, 2].map((row) =>
    [0, 1, 2, 3].map((col) => left[row][0] * right[0][col] + left[row][1] * right[1][col] + left[row][2] * right[2][col] + left[row][3] * right[3][col]),
  );
}

function multiply3x3by3x4(left: number[][], right: number[][]): number[][] {
  return [0, 1, 2].map((row) =>
    [0, 1, 2, 3].map((col) => left[row][0] * right[0][col] + left[row][1] * right[1][col] + left[row][2] * right[2][col]),
  );
}

function solveLinear(matrix: number[][], values: number[]): number[] | null {
  const size = values.length;
  const rows = matrix.map((row, index) => [...row, values[index]]);
  for (let col = 0; col < size; col++) {
    let pivot = col;
    for (let row = col + 1; row < size; row++) {
      if (Math.abs(rows[row][col]) > Math.abs(rows[pivot][col])) pivot = row;
    }
    if (!(Math.abs(rows[pivot][col]) > 1e-12)) return null;
    const hold = rows[col];
    rows[col] = rows[pivot];
    rows[pivot] = hold;
    const scale = rows[col][col];
    for (let index = col; index <= size; index++) rows[col][index] /= scale;
    for (let row = 0; row < size; row++) {
      if (row === col) continue;
      const factor = rows[row][col];
      for (let index = col; index <= size; index++) rows[row][index] -= factor * rows[col][index];
    }
  }
  return rows.map((row) => row[size]);
}

function centroid(points: readonly Vec3[]): Vec3 {
  const sum: Vec3 = [0, 0, 0];
  for (const point of points) {
    sum[0] += point[0];
    sum[1] += point[1];
    sum[2] += point[2];
  }
  const count = points.length || 1;
  return [sum[0] / count, sum[1] / count, sum[2] / count];
}

function normalize(vector: Vec3): Vec3 {
  const length = Math.hypot(vector[0], vector[1], vector[2]);
  if (!(length > 1e-12)) return [0, 0, -1];
  return [vector[0] / length, vector[1] / length, vector[2] / length];
}

function sumSquares(values: readonly number[]): number {
  let sum = 0;
  for (const value of values) sum += value * value;
  return sum;
}
