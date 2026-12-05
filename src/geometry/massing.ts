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

export type PostKind = 'square' | 'round';
export type DeckEdge = 'front' | 'back' | 'left' | 'right';

export interface DeckSpec {
  name: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  /** Top of the slab, feet above the ground. */
  floor: number;
  posts: PostKind;
  /** Side of a square post, or diameter of a round column, feet. */
  post: number;
  /** Longest gap between posts, feet. */
  spacing: number;
  rails: readonly DeckEdge[];
}

export interface MassingSpec {
  wings: readonly WingSpec[];
  chimneys: readonly ChimneySpec[];
  decks: readonly DeckSpec[];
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
}

export interface Footprint {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  width: number;
  depth: number;
}

const EDGES: readonly DeckEdge[] = ['front', 'back', 'left', 'right'];
const ROOFS: readonly RoofType[] = ['gable', 'hip', 'shed', 'flat'];
const RIDGES: readonly RidgeAxis[] = ['x', 'z'];
const WALLS: readonly WallId[] = ['front', 'back', 'left', 'right'];
const POSTS: readonly PostKind[] = ['square', 'round'];

const MATERIAL_ORDER = [
  WALLS_MATERIAL,
  ROOF_MATERIAL,
  DOOR_MATERIAL,
  WINDOW_MATERIAL,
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
  };
}

export function isPlainHouse(spec: MassingSpec): boolean {
  return spec.wings.length === 1 && spec.chimneys.length === 0 && spec.decks.length === 0;
}

export function wallFootprint(spec: MassingSpec): Footprint {
  if (spec.wings.length === 0) throw new Error('A house needs at least one wing');
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const wing of spec.wings) {
    minX = Math.min(minX, wing.x);
    minZ = Math.min(minZ, wing.z);
    maxX = Math.max(maxX, wing.x + wing.width);
    maxZ = Math.max(maxZ, wing.z + wing.depth);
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
  if (spec.wings.length === 0) throw new Error('A house needs at least one wing');
  const foot = wallFootprint(spec);
  const shiftX = (foot.minX + foot.maxX) / 2;
  const shiftZ = (foot.minZ + foot.maxZ) / 2;
  const vertices: Vec3[] = [];
  const faces: MassingFace[] = [];
  const skipped: MassingMesh['skipped'] = [];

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

  for (const chimney of spec.chimneys) {
    checkSize(chimney.width, chimney.depth, 'Chimney');
    if (!(chimney.rise >= 0) || !Number.isFinite(chimney.rise)) {
      throw new Error('Chimney clearance must be zero or positive');
    }
    const top = chimneyTop(spec.wings, chimney);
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

  return { spec, vertices, faces, skipped };
}

export function toMassingObj(spec: MassingSpec, mtllib: string): string {
  if (isPlainHouse(spec)) return toHouseObj(buildHouse(houseOf(spec.wings[0])), mtllib);
  const mesh = buildMassing(spec);
  const foot = wallFootprint(spec);
  const lines = [
    '# House massing',
    `# Wall footprint: ${fmt(foot.width)} x ${fmt(foot.depth)} ft (width x depth), centered, base at 0`,
    `# Wings: ${spec.wings.map((wing) => wing.name).join(', ')}`,
    `# Chimneys: ${spec.chimneys.length}. Decks: ${spec.decks.length}`,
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
  return [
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
}

export function parseMassing(value: unknown): MassingSpec {
  const root = record(value, 'massing');
  return {
    wings: arrayOf(root.wings, 'wings').map((item, index) => parseWing(item, index)),
    chimneys: arrayOf(root.chimneys, 'chimneys').map((item, index) => parseChimney(item, index)),
    decks: arrayOf(root.decks, 'decks').map((item, index) => parseDeck(item, index)),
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
  };
}

function chimneyTop(wings: readonly WingSpec[], chimney: ChimneySpec): number {
  let peak = 0;
  for (const wing of wings) {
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
  return peak + chimney.rise;
}

function buildDeck(deck: DeckSpec, shiftX: number, shiftZ: number): Solid {
  checkSize(deck.width, deck.depth, 'Deck');
  if (!(deck.floor > 0) || !Number.isFinite(deck.floor)) throw new Error('Deck floor must be positive');
  if (deck.floor < DECK_THICKNESS_FT) {
    throw new Error('Deck floor is lower than the 1 ft slab');
  }
  if (!(deck.post > 0) || !Number.isFinite(deck.post)) throw new Error('Post size must be positive');
  if (!(deck.spacing > 0) || !Number.isFinite(deck.spacing)) throw new Error('Post spacing must be positive');

  const name = slug(deck.name);
  const x0 = deck.x - shiftX;
  const z0 = deck.z - shiftZ;
  const x1 = x0 + deck.width;
  const z1 = z0 + deck.depth;
  const underside = deck.floor - DECK_THICKNESS_FT;
  const solid = new Solid(`deck_${name}`);
  addBox(solid, x0, x1, underside, deck.floor, z0, z1, DECK_MATERIAL);

  if (underside > 1e-8) {
    solid.setObject(`posts_${name}`);
    for (const [px, pz] of postPoints(deck.width, deck.depth, deck.spacing)) {
      const cx = x0 + px;
      const cz = z0 + pz;
      if (deck.posts === 'round') {
        addCylinder(solid, cx, cz, deck.post / 2, 0, underside, POST_MATERIAL);
      } else {
        const half = deck.post / 2;
        addBox(solid, cx - half, cx + half, 0, underside, cz - half, cz + half, POST_MATERIAL);
      }
    }
  }

  if (deck.rails.length > 0) {
    solid.setObject(`railing_${name}`);
    const y1 = deck.floor + RAILING_HEIGHT_FT;
    const t = RAILING_THICKNESS_FT;
    for (const edge of deck.rails) {
      if (edge === 'front') addBox(solid, x0, x1, deck.floor, y1, z0 - t / 2, z0 + t / 2, RAILING_MATERIAL);
      if (edge === 'back') addBox(solid, x0, x1, deck.floor, y1, z1 - t / 2, z1 + t / 2, RAILING_MATERIAL);
      if (edge === 'left') addBox(solid, x0 - t / 2, x0 + t / 2, deck.floor, y1, z0, z1, RAILING_MATERIAL);
      if (edge === 'right') addBox(solid, x1 - t / 2, x1 + t / 2, deck.floor, y1, z0, z1, RAILING_MATERIAL);
    }
  }
  return solid;
}

function postPoints(width: number, depth: number, spacing: number): [number, number][] {
  const xs = stations(width, spacing);
  const zs = stations(depth, spacing);
  const points = new Map<string, [number, number]>();
  const add = (x: number, z: number) => {
    points.set(`${round(x)},${round(z)}`, [x, z]);
  };
  for (const x of xs) {
    add(x, 0);
    add(x, depth);
  }
  for (const z of zs) {
    add(0, z);
    add(width, z);
  }
  return [...points.values()];
}

function stations(length: number, spacing: number): number[] {
  const segments = Math.max(1, Math.ceil(length / spacing - 1e-9));
  const step = length / segments;
  const out: number[] = [];
  for (let i = 0; i <= segments; i++) out.push(i * step);
  return out;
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

function slug(name: string): string {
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
  const unitsRaw = raw.units;
  if (!Array.isArray(unitsRaw) || unitsRaw.length === 0) {
    throw new Error(`wings[${wingIndex}].openings[${index}].units must list a width for each unit`);
  }
  return {
    kind,
    wall: wall as WallId,
    offset: finite(raw.offset, `opening ${index} offset`),
    sill: finite(raw.sill, `opening ${index} sill`),
    height: finite(raw.height, `opening ${index} height`),
    units: unitsRaw.map((item, unitIndex) => finite(item, `opening ${index} unit ${unitIndex}`)),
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
  if (!POSTS.includes(posts as PostKind)) throw new Error(`decks[${index}].posts is not square or round`);
  const rails = arrayOf(raw.rails, `decks[${index}].rails`).map((edge) => {
    if (!EDGES.includes(edge as DeckEdge)) throw new Error(`decks[${index}] has a railing edge that is not a side`);
    return edge as DeckEdge;
  });
  return {
    name: parseName(raw.name, `decks[${index}]`),
    x: finite(raw.x, `decks[${index}].x`),
    z: finite(raw.z, `decks[${index}].z`),
    width: finite(raw.width, `decks[${index}].width`),
    depth: finite(raw.depth, `decks[${index}].depth`),
    floor: finite(raw.floor, `decks[${index}].floor`),
    posts: posts as PostKind,
    post: finite(raw.post, `decks[${index}].post`),
    spacing: finite(raw.spacing, `decks[${index}].spacing`),
    rails,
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
