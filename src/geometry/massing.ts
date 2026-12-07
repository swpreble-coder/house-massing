import { CM_PER_FOOT, WALLS_MATERIAL, cross, dot, faceNormal, fmt, sub, type Vec3 } from './box';
import {
  DOOR_MATERIAL,
  ROOF_MATERIAL,
  WINDOW_MATERIAL,
  buildHouse,
  fmtCm,
  maxRoofHeight,
  toHouseMtl,
  toHouseObj,
  type HouseSpec,
  type OpeningSpec,
  type RidgeAxis,
  type RoofType,
  type WallId,
} from './house';
import {
  GARAGE_DOOR_MATERIAL,
  buildPlanOpenings,
  buildPlanPart,
  planOpeningLimits,
  planSurfaceHeight,
  type PlanMesh,
  type PlanOpening,
  type PlanOpeningIssue,
  type PlanPartSpec,
} from './planPart';

export const CHIMNEY_MATERIAL = 'chimney';
export const DECK_MATERIAL = 'deck';
export const POST_MATERIAL = 'post';
export const RAILING_MATERIAL = 'railing';

/** Feet the chimney rises above the highest roof under its footprint. */
export const CHIMNEY_RISE_FT = 3;

export const DECK_THICKNESS_FT = 1;
export const RAILING_HEIGHT_FT = 3;
export const RAILING_THICKNESS_FT = 2 / 12;

export const POST_SIDES = 12;

/** Default stair rise, feet. 7 inches. */
export const STEP_RISE_FT = 7 / 12;

/** Default stair tread, feet. 11 inches. */
export const STEP_TREAD_FT = 11 / 12;

export type PlanPoint = [number, number];

export interface WingSpec {
  name: string;
  /** Feet from the left of the wall footprint, before the plan is centered. */
  x: number;
  /** Feet from the front of the wall footprint, before the plan is centered. */
  z: number;
  width: number;
  depth: number;
  height: number;
  roof: RoofType;
  pitch: number;
  ridge: RidgeAxis;
  overhang: number;
  openings: readonly OpeningSpec[];
  walls?: boolean;
}

export interface ChimneySpec {
  name: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  /** Feet above the highest roof surface under this footprint. */
  rise: number;
}

export type PostKind = 'square' | 'round' | 'none';
export type DeckEdge = 'front' | 'back' | 'left' | 'right';

export interface DeckSpec {
  name: string;
  /** Plan feet, before the house is centered. Three or more corners, in order. */
  outline: readonly PlanPoint[];
  /** Top of the slab, feet above the ground. */
  floor: number;
  posts: PostKind;
  /** Side of a square post, or diameter of a round column, feet. */
  post: number;
  /** Longest gap between posts, feet. */
  spacing: number;
  /** Edge indexes that get a railing. Edge 0 runs from the first corner to the second. */
  rails: readonly number[];
}

export interface StairSpec {
  name: string;
  /** Plan position where the flight leaves the upper level, before centering. */
  x: number;
  z: number;
  /** Direction the flight descends, in plan. */
  dx: number;
  dz: number;
  width: number;
  /** Top of the highest step, feet. */
  from: number;
  /** Bottom of the lowest step, feet. */
  to: number;
  /** Nominal rise, feet. The step count is ceil(drop / rise). */
  rise: number;
  /** Tread depth, feet. */
  tread: number;
  rails: boolean;
}

export interface MassingSpec {
  wings: readonly WingSpec[];
  parts?: readonly PlanPartSpec[];
  chimneys: readonly ChimneySpec[];
  decks: readonly DeckSpec[];
  stairs: readonly StairSpec[];
}

export interface MassingFace {
  verts: number[];
  material: string;
  object: string;
}

export interface MassingMesh {
  spec: MassingSpec;
  /** Feet, Y-up, wall footprint centered, ground at 0. */
  vertices: Vec3[];
  faces: MassingFace[];
  skipped: { name: string; opening: OpeningSpec }[];
  partIssues: PlanOpeningIssue[];
}

export interface Footprint {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  width: number;
  depth: number;
}

const ROOFS: readonly RoofType[] = ['gable', 'hip', 'shed', 'flat'];
const RIDGES: readonly RidgeAxis[] = ['x', 'z'];
const WALLS: readonly WallId[] = ['front', 'back', 'left', 'right'];
const POSTS: readonly PostKind[] = ['square', 'round', 'none'];

const MATERIAL_ORDER = [
  WALLS_MATERIAL,
  ROOF_MATERIAL,
  DOOR_MATERIAL,
  WINDOW_MATERIAL,
  GARAGE_DOOR_MATERIAL,
  CHIMNEY_MATERIAL,
  DECK_MATERIAL,
  POST_MATERIAL,
  RAILING_MATERIAL,
];

export function singleWing(spec: HouseSpec, name = 'main'): MassingSpec {
  return {
    wings: [
      {
        name,
        x: 0,
        z: 0,
        width: spec.width,
        depth: spec.depth,
        height: spec.height,
        roof: spec.roof,
        pitch: spec.pitch,
        ridge: spec.ridge,
        overhang: spec.overhang,
        openings: spec.openings,
      },
    ],
    chimneys: [],
    decks: [],
    stairs: [],
  };
}

export function isPlainHouse(spec: MassingSpec): boolean {
  return (
    spec.wings.length === 1 &&
    (spec.parts?.length ?? 0) === 0 &&
    spec.chimneys.length === 0 &&
    spec.decks.length === 0 &&
    spec.stairs.length === 0
  );
}

/** Four corners of a rectangular deck, starting at the front-left and going around. */
export function rectOutline(x: number, z: number, width: number, depth: number): PlanPoint[] {
  return [
    [x, z],
    [x + width, z],
    [x + width, z + depth],
    [x, z + depth],
  ];
}

export function wallFootprint(spec: MassingSpec): Footprint {
  const parts = spec.parts ?? [];
  if (spec.wings.length === 0 && parts.length === 0) throw new Error('A house needs at least one wing');
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  const include = (x: number, z: number) => {
    minX = Math.min(minX, x);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxZ = Math.max(maxZ, z);
  };
  for (const wing of spec.wings) {
    include(wing.x, wing.z);
    include(wing.x + wing.width, wing.z + wing.depth);
  }
  let sawWall = spec.wings.length > 0;
  for (const part of parts) {
    if (part.wall.length === 0) continue;
    sawWall = true;
    for (const [x, z] of part.wall) include(x, z);
  }
  if (!sawWall) {
    for (const part of parts) for (const [x, z] of part.roof) include(x, z);
  }
  return { minX, minZ, maxX, maxZ, width: maxX - minX, depth: maxZ - minZ };
}

export function meshBounds(vertices: readonly Vec3[]): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const v of vertices) {
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], v[axis]);
      max[axis] = Math.max(max[axis], v[axis]);
    }
  }
  return { min, max };
}

export function buildMassing(spec: MassingSpec): MassingMesh {
  if (spec.wings.length === 0 && (spec.parts?.length ?? 0) === 0) throw new Error('A house needs at least one wing');
  const foot = wallFootprint(spec);
  const shiftX = (foot.minX + foot.maxX) / 2;
  const shiftZ = (foot.minZ + foot.maxZ) / 2;
  const vertices: Vec3[] = [];
  const faces: MassingFace[] = [];
  const skipped: MassingMesh['skipped'] = [];
  const partIssues: PlanOpeningIssue[] = [];

  for (const wing of spec.wings) {
    const house = buildHouse(houseOf(wing));
    for (const opening of house.skipped) skipped.push({ name: wing.name, opening });
    const dx = wing.x + wing.width / 2 - shiftX;
    const dz = wing.z + wing.depth / 2 - shiftZ;
    const base = vertices.length;
    for (const v of house.vertices) vertices.push([v[0] + dx, v[1], v[2] + dz]);
    const wingObject = `wing_${slug(wing.name)}`;
    const roofObject = `roof_${slug(wing.name)}`;
    for (const face of house.faces) {
      faces.push({
        verts: face.verts.map((index) => index + base),
        material: face.material,
        object: face.material === ROOF_MATERIAL ? roofObject : wingObject,
      });
    }
  }

  const appendPlan = (built: PlanMesh) => {
    const base = vertices.length;
    for (const v of built.vertices) vertices.push(v);
    for (const face of built.faces) {
      faces.push({
        verts: face.verts.map((index) => index + base),
        material: face.material,
        object: face.object,
      });
    }
  };

  for (const part of spec.parts ?? []) {
    appendPlan(buildPlanPart(part, shiftX, shiftZ));
    for (const opening of part.openings ?? []) {
      const limits = planOpeningLimits(part, opening);
      if (limits.length > 0) partIssues.push({ part: part.name, opening, limits });
    }
    appendPlan(buildPlanOpenings(part, shiftX, shiftZ));
  }

  for (const chimney of spec.chimneys) {
    checkSize(chimney.width, chimney.depth, 'Chimney');
    if (!(chimney.rise >= 0) || !Number.isFinite(chimney.rise)) {
      throw new Error('Chimney clearance must be zero or positive');
    }
    const top = chimneyTop(spec, chimney);
    const solid = new Solid(`chimney_${slug(chimney.name)}`);
    addBox(
      solid,
      chimney.x - shiftX,
      chimney.x + chimney.width - shiftX,
      0,
      top,
      chimney.z - shiftZ,
      chimney.z + chimney.depth - shiftZ,
      CHIMNEY_MATERIAL,
    );
    appendSolid(vertices, faces, solid);
  }

  for (const deck of spec.decks) {
    appendSolid(vertices, faces, buildDeck(deck, shiftX, shiftZ));
  }

  for (const flight of spec.stairs) {
    for (const solid of buildStairs(flight, shiftX, shiftZ)) appendSolid(vertices, faces, solid);
  }

  return { spec, vertices, faces, skipped, partIssues };
}

export function toMassingObj(spec: MassingSpec, mtllib: string): string {
  if (isPlainHouse(spec)) return toHouseObj(buildHouse(houseOf(spec.wings[0])), mtllib);
  const mesh = buildMassing(spec);
  const foot = wallFootprint(spec);
  const lines = [
    '# House massing',
    `# Wall footprint: ${fmt(foot.width)} x ${fmt(foot.depth)} ft (width x depth), centered, base at 0`,
    `# Wings: ${[...spec.wings.map((wing) => wing.name), ...(spec.parts ?? []).map((part) => part.name)].join(', ')}`,
    `# Chimneys: ${spec.chimneys.length}. Decks: ${spec.decks.length}. Stairs: ${spec.stairs.length}`,
    `# OBJ unit: centimeters (1 ft = ${fmt(CM_PER_FOOT)} cm)`,
    '# Up axis: Y',
    `mtllib ${mtllib}`,
  ];

  const scaled = mesh.vertices.map((v): Vec3 => [v[0] * CM_PER_FOOT, v[1] * CM_PER_FOOT, v[2] * CM_PER_FOOT]);
  for (const v of scaled) lines.push(`v ${fmtCm(v[0])} ${fmtCm(v[1])} ${fmtCm(v[2])}`);

  const grouped = groupFaces(mesh.faces);
  for (const face of grouped) {
    const n = faceNormal(scaled, face.verts);
    lines.push(`vn ${fmtCm(n[0])} ${fmtCm(n[1])} ${fmtCm(n[2])}`);
  }

  let object = '';
  let material = '';
  grouped.forEach((face, index) => {
    if (face.object !== object) {
      object = face.object;
      material = '';
      lines.push(`o ${object}`);
    }
    if (face.material !== material) {
      material = face.material;
      lines.push(`usemtl ${material}`);
    }
    lines.push(`f ${face.verts.map((vertex) => `${vertex + 1}//${index + 1}`).join(' ')}`);
  });
  return `${lines.join('\n')}\n`;
}

export function toMassingMtl(spec: MassingSpec): string {
  if (isPlainHouse(spec)) return toHouseMtl();
  const base = [
    toHouseMtl().trimEnd(),
    '',
    materialBlock(CHIMNEY_MATERIAL, [0.24, 0.1, 0.08], [0.62, 0.32, 0.24]),
    '',
    materialBlock(DECK_MATERIAL, [0.22, 0.14, 0.08], [0.72, 0.52, 0.32]),
    '',
    materialBlock(POST_MATERIAL, [0.16, 0.11, 0.07], [0.48, 0.34, 0.22]),
    '',
    materialBlock(RAILING_MATERIAL, [0.14, 0.15, 0.15], [0.55, 0.58, 0.56]),
    '',
  ].join('\n');
  const garage = (spec.parts ?? []).some((part) => (part.openings ?? []).some((opening) => opening.type === 'garage_door'));
  if (!garage) return base;
  return `${base}${materialBlock(GARAGE_DOOR_MATERIAL, [0.28, 0.27, 0.25], [0.78, 0.74, 0.66])}\n\n`;
}

export function parseMassing(value: unknown): MassingSpec {
  const root = record(value, 'massing');
  return {
    wings: root.wings === undefined ? [] : arrayOf(root.wings, 'wings').map((item, index) => parseWing(item, index)),
    parts: root.parts === undefined ? [] : arrayOf(root.parts, 'parts').map((item, index) => parsePlanPart(item, index)),
    chimneys: arrayOf(root.chimneys, 'chimneys').map((item, index) => parseChimney(item, index)),
    decks: arrayOf(root.decks, 'decks').map((item, index) => parseDeck(item, index)),
    stairs: arrayOf(root.stairs, 'stairs').map((item, index) => parseStair(item, index)),
  };
}

function parsePlanPart(value: unknown, index: number): PlanPartSpec {
  const raw = record(value, `parts[${index}]`);
  const kind = raw.kind;
  if (kind !== 'ridge' && kind !== 'shed' && kind !== 'apex') {
    throw new Error(`parts[${index}].kind is not a plan roof`);
  }
  let gableEnd: 'none' | 'low' | 'high' | 'both' = 'none';
  if (raw.gable !== undefined) {
    if (raw.gable !== 'none' && raw.gable !== 'low' && raw.gable !== 'high' && raw.gable !== 'both') {
      throw new Error(`parts[${index}].gable is not an end`);
    }
    gableEnd = raw.gable;
  }
  const polygon = (input: unknown, label: string): PlanPoint[] =>
    arrayOf(input, label).map((point, pointIndex) => {
      const pair = arrayOf(point, `${label}[${pointIndex}]`);
      if (pair.length !== 2) throw new Error(`${label}[${pointIndex}] needs an x and a y`);
      return [finite(pair[0], `${label}[${pointIndex}].x`), finite(pair[1], `${label}[${pointIndex}].y`)] as PlanPoint;
    });
  const ridge = raw.ridge === undefined ? [[0, 0] as PlanPoint, [0, 0] as PlanPoint] : polygon(raw.ridge, `parts[${index}].ridge`);
  if (ridge.length !== 2) throw new Error(`parts[${index}].ridge needs two endpoints`);
  const apex: PlanPoint = raw.apex === undefined ? [0, 0] : polygon([raw.apex], `parts[${index}].apex`)[0];
  return {
    name: parseName(raw.name, `parts[${index}]`),
    wall: raw.wall === undefined ? [] : polygon(raw.wall, `parts[${index}].wall`),
    roof: polygon(raw.roof, `parts[${index}].roof`),
    wallHeight: raw.wallHeight === undefined || raw.wallHeight === null ? 0 : finite(raw.wallHeight, `parts[${index}].wallHeight`),
    kind,
    pitch: finite(raw.pitch, `parts[${index}].pitch`),
    ridge: [ridge[0], ridge[1]],
    ridgeHeight: raw.ridgeHeight === undefined || raw.ridgeHeight === null ? 0 : finite(raw.ridgeHeight, `parts[${index}].ridgeHeight`),
    gable: gableEnd,
    lowHeight: raw.lowHeight === undefined || raw.lowHeight === null ? 0 : finite(raw.lowHeight, `parts[${index}].lowHeight`),
    highHeight: raw.highHeight === undefined || raw.highHeight === null ? 0 : finite(raw.highHeight, `parts[${index}].highHeight`),
    apex,
    apexHeight: raw.apexHeight === undefined || raw.apexHeight === null ? 0 : finite(raw.apexHeight, `parts[${index}].apexHeight`),
    eaveHeight: raw.eaveHeight === undefined || raw.eaveHeight === null ? 0 : finite(raw.eaveHeight, `parts[${index}].eaveHeight`),
    ...(raw.openings === undefined
      ? {}
      : { openings: arrayOf(raw.openings, `parts[${index}].openings`).map((item, openingIndex) => parsePlanOpening(item, index, openingIndex)) }),
  };
}

function parsePlanOpening(value: unknown, partIndex: number, index: number): PlanOpening {
  const raw = record(value, `parts[${partIndex}].openings[${index}]`);
  const type = raw.type;
  if (type !== 'window' && type !== 'door' && type !== 'garage_door') {
    throw new Error(`parts[${partIndex}].openings[${index}].type is not an opening`);
  }
  const wall = raw.wall;
  if (wall !== 'front' && wall !== 'rear' && wall !== 'left' && wall !== 'right') {
    throw new Error(`parts[${partIndex}].openings[${index}].wall is not a wall`);
  }
  const where = `parts[${partIndex}].openings[${index}]`;
  return {
    type,
    wall,
    offset: finite(raw.offset, `${where}.offset`),
    sill: finite(raw.sill, `${where}.sill`),
    width: finite(raw.width, `${where}.width`),
    height: finite(raw.height, `${where}.height`),
  };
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
  };
}

export function chimneyTop(spec: MassingSpec, chimney: ChimneySpec): number {
  let peak = 0;
  for (const wing of spec.wings) {
    const cx = wing.x + wing.width / 2;
    const cz = wing.z + wing.depth / 2;
    const height = maxRoofHeight(
      houseOf(wing),
      chimney.x - cx,
      chimney.x + chimney.width - cx,
      chimney.z - cz,
      chimney.z + chimney.depth - cz,
    );
    if (height !== null) peak = Math.max(peak, height);
  }
  const x0 = chimney.x;
  const x1 = chimney.x + chimney.width;
  const z0 = chimney.z;
  const z1 = chimney.z + chimney.depth;
  for (const part of spec.parts ?? []) {
    for (let i = 0; i <= 4; i++) {
      for (let j = 0; j <= 4; j++) {
        const height = planSurfaceHeight(part, x0 + ((x1 - x0) * i) / 4, z0 + ((z1 - z0) * j) / 4);
        if (height !== null) peak = Math.max(peak, height);
      }
    }
  }
  return peak + chimney.rise;
}

function buildDeck(deck: DeckSpec, shiftX: number, shiftZ: number): Solid {
  const outline = checkOutline(deck.outline);
  if (!(deck.floor > 0) || !Number.isFinite(deck.floor)) throw new Error('Deck floor must be positive');
  if (deck.floor < DECK_THICKNESS_FT) {
    throw new Error('Deck floor is lower than the 1 ft slab');
  }
  if (deck.posts !== 'none') {
    if (!(deck.post > 0) || !Number.isFinite(deck.post)) throw new Error('Post size must be positive');
    if (!(deck.spacing > 0) || !Number.isFinite(deck.spacing)) throw new Error('Post spacing must be positive');
  }
  for (const edge of deck.rails) {
    if (!Number.isInteger(edge) || edge < 0 || edge >= outline.length) {
      throw new Error('Deck railing edge is not on the outline');
    }
  }

  const name = slug(deck.name);
  const placed = outline.map(([x, z]): PlanPoint => [x - shiftX, z - shiftZ]);
  const underside = deck.floor - DECK_THICKNESS_FT;
  const solid = new Solid(`deck_${name}`);
  addPrism(solid, placed, underside, deck.floor, DECK_MATERIAL);

  if (deck.posts !== 'none' && underside > 1e-8) {
    solid.setObject(`posts_${name}`);
    for (const [px, pz] of postPoints(placed, deck.spacing)) {
      if (deck.posts === 'round') {
        addCylinder(solid, px, pz, deck.post / 2, 0, underside, POST_MATERIAL);
      } else {
        const half = deck.post / 2;
        addBox(solid, px - half, px + half, 0, underside, pz - half, pz + half, POST_MATERIAL);
      }
    }
  }

  if (deck.rails.length > 0) {
    solid.setObject(`railing_${name}`);
    const y1 = deck.floor + RAILING_HEIGHT_FT;
    for (const edge of deck.rails) {
      const a = placed[edge];
      const b = placed[(edge + 1) % placed.length];
      addEdgeRail(solid, a, b, deck.floor, y1, RAILING_THICKNESS_FT, RAILING_MATERIAL);
    }
  }
  return solid;
}

function buildStairs(flight: StairSpec, shiftX: number, shiftZ: number): Solid[] {
  if (!(flight.width > 0) || !Number.isFinite(flight.width)) throw new Error('Stair width must be positive');
  if (!(flight.from > flight.to) || !Number.isFinite(flight.from) || !Number.isFinite(flight.to)) {
    throw new Error('A flight of stairs has to step down');
  }
  if (!(flight.to >= 0)) throw new Error('Stairs cannot step through the ground');
  if (!(flight.rise > 0) || !Number.isFinite(flight.rise)) throw new Error('Stair rise must be positive');
  if (!(flight.tread > 0) || !Number.isFinite(flight.tread)) throw new Error('Stair tread must be positive');
  const run = Math.hypot(flight.dx, flight.dz);
  if (!(run > 0)) throw new Error('Stairs need a direction');

  const count = Math.ceil((flight.from - flight.to) / flight.rise - 1e-9);
  const rise = (flight.from - flight.to) / count;
  const ux = flight.dx / run;
  const uz = flight.dz / run;
  const px = -uz;
  const pz = ux;
  const x = flight.x - shiftX;
  const z = flight.z - shiftZ;
  const name = slug(flight.name);
  const at = (along: number, side: number, y: number): Vec3 => [
    x + ux * along + px * side,
    y,
    z + uz * along + pz * side,
  ];
  const half = flight.width / 2;
  const solids: Solid[] = [];
  for (let step = 0; step < count; step++) {
    const along0 = step * flight.tread;
    const along1 = (step + 1) * flight.tread;
    const y1 = flight.from - step * rise;
    const y0 = flight.from - (step + 1) * rise;
    const solid = new Solid(`stair_${name}`);
    addLocalBox(solid, at, along0, along1, -half, half, y0, y1, [ux, 0, uz], [px, 0, pz], DECK_MATERIAL);
    solids.push(solid);
  }

  if (flight.rails) {
    const solid = new Solid(`railing_${name}`);
    const length = count * flight.tread;
    const yAt = (along: number) => flight.from + ((flight.to - flight.from) * along) / length;
    const along: Vec3 = [ux, 0, uz];
    const across: Vec3 = [px, 0, pz];
    for (const side of [half, -half]) {
      addSlopeRail(solid, at, yAt, side, length, RAILING_HEIGHT_FT, RAILING_THICKNESS_FT, along, across);
    }
    solids.push(solid);
  }
  return solids;
}

function postPoints(outline: readonly PlanPoint[], spacing: number): PlanPoint[] {
  const points = new Map<string, PlanPoint>();
  const add = (x: number, z: number) => {
    points.set(`${round(x)},${round(z)}`, [x, z]);
  };
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const segments = Math.max(1, Math.ceil(length / spacing - 1e-9));
    for (let step = 0; step < segments; step++) {
      const t = step / segments;
      add(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
    }
  }
  return [...points.values()];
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

function checkOutline(outline: readonly PlanPoint[]): PlanPoint[] {
  if (outline.length < 3) throw new Error('A deck outline needs at least three corners');
  const points = outline.map(([x, z]): PlanPoint => {
    if (!Number.isFinite(x) || !Number.isFinite(z)) throw new Error('Deck outline corners must be numbers');
    return [x, z];
  });
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-6) throw new Error('Deck outline has a zero-length edge');
  }
  if (Math.abs(signedArea(points)) < 1e-6) throw new Error('Deck outline has no area');
  triangulate(points);
  return points;
}

/** Ear clip. Throws when the outline crosses itself. */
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
    const side = (p: PlanPoint, q: PlanPoint, r: PlanPoint) =>
      (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    const ab = side(a, b, point);
    const bc = side(b, c, point);
    const ca = side(c, a, point);
    const neg = ab < -1e-8 || bc < -1e-8 || ca < -1e-8;
    const pos = ab > 1e-8 || bc > 1e-8 || ca > 1e-8;
    return !(neg && pos);
  };
  let guard = outline.length * outline.length;
  while (indices.length > 3) {
    if (--guard < 0) throw new Error('Deck outline crosses itself');
    let clipped = false;
    for (let i = 0; i < indices.length; i++) {
      const i0 = indices[(i + indices.length - 1) % indices.length];
      const i1 = indices[i];
      const i2 = indices[(i + 1) % indices.length];
      if (!convex(i0, i1, i2)) continue;
      const blocked = indices.some(
        (index) => index !== i0 && index !== i1 && index !== i2 && contains(i0, i1, i2, outline[index]),
      );
      if (blocked) continue;
      triangles.push([i0, i1, i2]);
      indices.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) throw new Error('Deck outline crosses itself');
  }
  triangles.push([indices[0], indices[1], indices[2]]);
  return triangles;
}

function addPrism(solid: Solid, outline: readonly PlanPoint[], y0: number, y1: number, material: string): void {
  const area = signedArea(outline);
  for (const [i0, i1, i2] of triangulate(outline)) {
    const a = outline[i0];
    const b = outline[i1];
    const c = outline[i2];
    solid.face(
      [
        [a[0], y1, a[1]],
        [b[0], y1, b[1]],
        [c[0], y1, c[1]],
      ],
      material,
      [0, 1, 0],
    );
    solid.face(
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
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const outward: Vec3 = area >= 0 ? [dz, 0, -dx] : [-dz, 0, dx];
    solid.face(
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

function addEdgeRail(
  solid: Solid,
  a: PlanPoint,
  b: PlanPoint,
  y0: number,
  y1: number,
  thickness: number,
  material: string,
): void {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const length = Math.hypot(dx, dz);
  const ux = dx / length;
  const uz = dz / length;
  const px = -dz / length;
  const pz = dx / length;
  addLocalBox(
    solid,
    (along, side, y) => [a[0] + ux * along + px * side, y, a[1] + uz * along + pz * side],
    0,
    length,
    -thickness / 2,
    thickness / 2,
    y0,
    y1,
    [ux, 0, uz],
    [px, 0, pz],
    material,
  );
}

function addSlopeRail(
  solid: Solid,
  at: (along: number, side: number, y: number) => Vec3,
  yAt: (along: number) => number,
  side: number,
  length: number,
  height: number,
  thickness: number,
  along: Vec3,
  across: Vec3,
): void {
  const y0 = yAt(0);
  const y1 = yAt(length);
  const s0 = side - thickness / 2;
  const s1 = side + thickness / 2;
  const corner = (distance: number, s: number, y: number) => at(distance, s, y);
  solid.face(
    [corner(0, s0, y0), corner(length, s0, y1), corner(length, s1, y1), corner(0, s1, y0)],
    RAILING_MATERIAL,
    [0, -1, 0],
  );
  solid.face(
    [corner(0, s0, y0 + height), corner(0, s1, y0 + height), corner(length, s1, y1 + height), corner(length, s0, y1 + height)],
    RAILING_MATERIAL,
    [0, 1, 0],
  );
  solid.face(
    [corner(0, s0, y0), corner(0, s0, y0 + height), corner(length, s0, y1 + height), corner(length, s0, y1)],
    RAILING_MATERIAL,
    [-across[0], 0, -across[2]],
  );
  solid.face(
    [corner(0, s1, y0), corner(length, s1, y1), corner(length, s1, y1 + height), corner(0, s1, y0 + height)],
    RAILING_MATERIAL,
    across,
  );
  solid.face(
    [corner(0, s0, y0), corner(0, s1, y0), corner(0, s1, y0 + height), corner(0, s0, y0 + height)],
    RAILING_MATERIAL,
    [-along[0], 0, -along[2]],
  );
  solid.face(
    [corner(length, s0, y1), corner(length, s0, y1 + height), corner(length, s1, y1 + height), corner(length, s1, y1)],
    RAILING_MATERIAL,
    along,
  );
}

function addLocalBox(
  solid: Solid,
  at: (along: number, side: number, y: number) => Vec3,
  along0: number,
  along1: number,
  side0: number,
  side1: number,
  y0: number,
  y1: number,
  along: Vec3,
  side: Vec3,
  material: string,
): void {
  solid.face(
    [at(along0, side0, y0), at(along1, side0, y0), at(along1, side1, y0), at(along0, side1, y0)],
    material,
    [0, -1, 0],
  );
  solid.face(
    [at(along0, side0, y1), at(along0, side1, y1), at(along1, side1, y1), at(along1, side0, y1)],
    material,
    [0, 1, 0],
  );
  solid.face(
    [at(along0, side0, y0), at(along0, side0, y1), at(along0, side1, y1), at(along0, side1, y0)],
    material,
    [-along[0], 0, -along[2]],
  );
  solid.face(
    [at(along1, side0, y0), at(along1, side1, y0), at(along1, side1, y1), at(along1, side0, y1)],
    material,
    along,
  );
  solid.face(
    [at(along0, side0, y0), at(along1, side0, y0), at(along1, side0, y1), at(along0, side0, y1)],
    material,
    [-side[0], 0, -side[2]],
  );
  solid.face(
    [at(along0, side1, y0), at(along0, side1, y1), at(along1, side1, y1), at(along1, side1, y0)],
    material,
    side,
  );
}

class Solid {
  vertices: Vec3[] = [];
  faces: MassingFace[] = [];
  private index = new Map<string, number>();
  private object: string;

  constructor(object: string) {
    this.object = object;
  }

  setObject(object: string) {
    this.object = object;
  }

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
    const ordered = dot(n, hint) > 0 ? cleaned : [...cleaned].reverse();
    this.faces.push({
      verts: ordered.map((p) => this.point(p[0], p[1], p[2])),
      material,
      object: this.object,
    });
  }
}

function addBox(
  solid: Solid,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
  material: string,
): void {
  solid.face(
    [
      [x0, y0, z0],
      [x1, y0, z0],
      [x1, y0, z1],
      [x0, y0, z1],
    ],
    material,
    [0, -1, 0],
  );
  solid.face(
    [
      [x0, y1, z0],
      [x0, y1, z1],
      [x1, y1, z1],
      [x1, y1, z0],
    ],
    material,
    [0, 1, 0],
  );
  solid.face(
    [
      [x0, y0, z0],
      [x0, y0, z1],
      [x0, y1, z1],
      [x0, y1, z0],
    ],
    material,
    [-1, 0, 0],
  );
  solid.face(
    [
      [x1, y0, z0],
      [x1, y1, z0],
      [x1, y1, z1],
      [x1, y0, z1],
    ],
    material,
    [1, 0, 0],
  );
  solid.face(
    [
      [x0, y0, z0],
      [x0, y1, z0],
      [x1, y1, z0],
      [x1, y0, z0],
    ],
    material,
    [0, 0, -1],
  );
  solid.face(
    [
      [x0, y0, z1],
      [x1, y0, z1],
      [x1, y1, z1],
      [x0, y1, z1],
    ],
    material,
    [0, 0, 1],
  );
}

function addCylinder(
  solid: Solid,
  cx: number,
  cz: number,
  radius: number,
  y0: number,
  y1: number,
  material: string,
): void {
  const ring: [number, number][] = [];
  for (let i = 0; i < POST_SIDES; i++) {
    const angle = (i / POST_SIDES) * Math.PI * 2;
    ring.push([cx + radius * Math.cos(angle), cz + radius * Math.sin(angle)]);
  }
  for (let i = 0; i < POST_SIDES; i++) {
    const j = (i + 1) % POST_SIDES;
    const [x0, z0] = ring[i];
    const [x1, z1] = ring[j];
    solid.face(
      [
        [x0, y0, z0],
        [x0, y1, z0],
        [x1, y1, z1],
        [x1, y0, z1],
      ],
      material,
      [x0 + x1 - 2 * cx, 0, z0 + z1 - 2 * cz],
    );
  }
  for (let i = 0; i < POST_SIDES; i++) {
    const j = (i + 1) % POST_SIDES;
    solid.face(
      [
        [cx, y1, cz],
        [ring[i][0], y1, ring[i][1]],
        [ring[j][0], y1, ring[j][1]],
      ],
      material,
      [0, 1, 0],
    );
    solid.face(
      [
        [cx, y0, cz],
        [ring[j][0], y0, ring[j][1]],
        [ring[i][0], y0, ring[i][1]],
      ],
      material,
      [0, -1, 0],
    );
  }
}

function appendSolid(vertices: Vec3[], faces: MassingFace[], solid: Solid): void {
  const base = vertices.length;
  vertices.push(...solid.vertices);
  for (const face of solid.faces) {
    faces.push({ ...face, verts: face.verts.map((index) => index + base) });
  }
}

function groupFaces(faces: readonly MassingFace[]): MassingFace[] {
  const objects: string[] = [];
  for (const face of faces) {
    if (!objects.includes(face.object)) objects.push(face.object);
  }
  const grouped: MassingFace[] = [];
  for (const object of objects) {
    const own = faces.filter((face) => face.object === object);
    const used = [...new Set(own.map((face) => face.material))];
    const materials = [
      ...MATERIAL_ORDER.filter((name) => used.includes(name)),
      ...used.filter((name) => !MATERIAL_ORDER.includes(name)),
    ];
    for (const material of materials) {
      for (const face of own) {
        if (face.material === material) grouped.push(face);
      }
    }
  }
  return grouped;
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

export function slug(name: string): string {
  const clean = name.trim().replace(/\s+/g, '_').replace(/[^A-Za-z0-9_-]/g, '');
  return clean || 'part';
}

function checkSize(width: number, depth: number, label: string) {
  if (!(width > 0) || !(depth > 0) || !Number.isFinite(width) || !Number.isFinite(depth)) {
    throw new Error(`${label} width and depth must be positive`);
  }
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

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  return value as Record<string, unknown>;
}

function arrayOf(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${label} must be a list`);
  return value;
}

function parseWing(value: unknown, index: number): WingSpec {
  const raw = record(value, `wings[${index}]`);
  const roof = raw.roof;
  const ridge = raw.ridge;
  if (!ROOFS.includes(roof as RoofType)) throw new Error(`wings[${index}].roof is not a roof type`);
  if (!RIDGES.includes(ridge as RidgeAxis)) throw new Error(`wings[${index}].ridge is not x or z`);
  if ('walls' in raw && typeof raw.walls !== 'boolean') {
    throw new Error(`wings[${index}].walls must be true or false`);
  }
  return {
    name: parseName(raw.name, `wings[${index}]`),
    x: finite(raw.x, `wings[${index}].x`),
    z: finite(raw.z, `wings[${index}].z`),
    width: finite(raw.width, `wings[${index}].width`),
    depth: finite(raw.depth, `wings[${index}].depth`),
    height: finite(raw.height, `wings[${index}].height`),
    roof: roof as RoofType,
    pitch: finite(raw.pitch, `wings[${index}].pitch`),
    ridge: ridge as RidgeAxis,
    overhang: finite(raw.overhang, `wings[${index}].overhang`),
    openings: arrayOf(raw.openings, `wings[${index}].openings`).map((item, openingIndex) =>
      parseOpening(item, index, openingIndex),
    ),
    ...(raw.walls === false ? { walls: false } : {}),
  };
}

function parseOpening(value: unknown, wingIndex: number, index: number): OpeningSpec {
  const raw = record(value, `wings[${wingIndex}].openings[${index}]`);
  const kind = raw.kind;
  const wall = raw.wall;
  if (kind !== 'window' && kind !== 'door') {
    throw new Error(`wings[${wingIndex}].openings[${index}].kind is not a window or a door`);
  }
  if (!WALLS.includes(wall as WallId)) {
    throw new Error(`wings[${wingIndex}].openings[${index}].wall is not a wall`);
  }
  const units = arrayOf(raw.units, `wings[${wingIndex}].openings[${index}].units`).map((unit, unitIndex) =>
    finite(unit, `opening ${index} unit ${unitIndex + 1}`),
  );
  if (units.length === 0) throw new Error(`opening ${index} needs at least one unit`);
  return {
    kind,
    wall: wall as WallId,
    offset: finite(raw.offset, `opening ${index} offset`),
    sill: finite(raw.sill, `opening ${index} sill`),
    height: finite(raw.height, `opening ${index} height`),
    units,
  };
}

function parseChimney(value: unknown, index: number): ChimneySpec {
  const raw = record(value, `chimneys[${index}]`);
  return {
    name: parseName(raw.name, `chimneys[${index}]`),
    x: finite(raw.x, `chimneys[${index}].x`),
    z: finite(raw.z, `chimneys[${index}].z`),
    width: finite(raw.width, `chimneys[${index}].width`),
    depth: finite(raw.depth, `chimneys[${index}].depth`),
    rise: finite(raw.rise, `chimneys[${index}].rise`),
  };
}

function parseDeck(value: unknown, index: number): DeckSpec {
  const raw = record(value, `decks[${index}]`);
  const posts = raw.posts;
  if (!POSTS.includes(posts as PostKind)) throw new Error(`decks[${index}].posts is not square, round, or none`);
  const outline = arrayOf(raw.outline, `decks[${index}].outline`).map((point, pointIndex) => {
    const pair = arrayOf(point, `decks[${index}].outline[${pointIndex}]`);
    if (pair.length !== 2) throw new Error(`decks[${index}].outline[${pointIndex}] needs an x and a z`);
    return [
      finite(pair[0], `decks[${index}].outline[${pointIndex}].x`),
      finite(pair[1], `decks[${index}].outline[${pointIndex}].z`),
    ] as PlanPoint;
  });
  const rails = arrayOf(raw.rails, `decks[${index}].rails`).map((edge) => {
    if (typeof edge !== 'number' || !Number.isInteger(edge)) {
      throw new Error(`decks[${index}] railing edge must be an outline index`);
    }
    return edge;
  });
  return {
    name: parseName(raw.name, `decks[${index}]`),
    outline,
    floor: finite(raw.floor, `decks[${index}].floor`),
    posts: posts as PostKind,
    post: finite(raw.post, `decks[${index}].post`),
    spacing: finite(raw.spacing, `decks[${index}].spacing`),
    rails,
  };
}

function parseStair(value: unknown, index: number): StairSpec {
  const raw = record(value, `stairs[${index}]`);
  return {
    name: parseName(raw.name, `stairs[${index}]`),
    x: finite(raw.x, `stairs[${index}].x`),
    z: finite(raw.z, `stairs[${index}].z`),
    dx: finite(raw.dx, `stairs[${index}].dx`),
    dz: finite(raw.dz, `stairs[${index}].dz`),
    width: finite(raw.width, `stairs[${index}].width`),
    from: finite(raw.from, `stairs[${index}].from`),
    to: finite(raw.to, `stairs[${index}].to`),
    rise: finite(raw.rise, `stairs[${index}].rise`),
    tread: finite(raw.tread, `stairs[${index}].tread`),
    rails: raw.rails === true,
  };
}

function parseName(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${label}.name must be a name`);
  return value;
}

function finite(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${label} must be a number`);
  return value;
}
