import { formatNumber } from '../geometry/box';
import { effectiveRidge, ridgeHeightOf, type HouseSpec } from '../geometry/house';
import {
  chimneyTop,
  type ChimneySpec,
  type DeckSpec,
  type MassingSpec,
  type PlanPoint,
  type StairSpec,
  type WingSpec,
} from '../geometry/massing';
import { planSurfaceHeight, type PlanPartSpec } from '../geometry/planPart';

export type SheetKind = 'wing' | 'part' | 'chimney' | 'deck' | 'stair';
export type OutlineKind = 'rect' | 'edges' | 'polygon';

export interface SheetPart {
  n: number;
  name: string;
  slug: string;
  kind: SheetKind;
  wall: PlanPoint[];
  roof: PlanPoint[];
  ridge: [PlanPoint, PlanPoint] | null;
  /** Left-to-right span, spec X. */
  lengthFt: number;
  /** Front-to-back span, spec Z. */
  widthFt: number;
  wallHeightFt: number | null;
  topHeightFt: number | null;
  /** Rise per 12. Null when the roof does not use a pitch. */
  pitch: number | null;
  outline: OutlineKind;
  edgesFt: number[];
}

export interface SheetSpan {
  /** Left-to-right span. */
  widthFt: number;
  /** Front-to-back span. */
  depthFt: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface PlanSheet {
  title: string;
  /** maxZ: traced plan, front is the larger Z. minZ: a typed wing, front is the smaller Z. */
  front: 'maxZ' | 'minZ';
  parts: SheetPart[];
  wall: SheetSpan;
  roof: SheetSpan;
}

export function formatFeetInches(feet: number): string {
  const sign = feet < 0 ? '-' : '';
  const total = Math.round(Math.abs(feet) * 12);
  const whole = Math.floor(total / 12);
  const inches = total % 12;
  return `${sign}${whole}'-${inches}"`;
}

export function pitchLabel(pitch: number): string {
  return `${formatNumber(pitch)}/12`;
}

export function planSheet(spec: MassingSpec, title: string): PlanSheet {
  const used = new Set<string>();
  const parts: SheetPart[] = [];
  const add = (part: Omit<SheetPart, 'n' | 'slug'> & { name: string }) => {
    parts.push({ ...part, n: parts.length + 1, slug: uniqueSlug(part.name, used) });
  };
  for (const wing of spec.wings) add(wingPart(wing));
  for (const part of spec.parts ?? []) add(planPart(part));
  for (const chimney of spec.chimneys) add(chimneyPart(spec, chimney));
  for (const deck of spec.decks) add(deckPart(deck));
  for (const flight of spec.stairs) add(stairPart(flight));

  const built = parts.filter((part) => part.kind === 'wing' || part.kind === 'part');
  const roofRings = built.map((part) => part.roof);
  const wallRings = built.filter((part) => part.wall.length > 0).map((part) => part.wall);
  return {
    title,
    front: (spec.parts?.length ?? 0) > 0 ? 'maxZ' : 'minZ',
    parts,
    wall: spanOf(wallRings.length > 0 ? wallRings : roofRings),
    roof: spanOf(roofRings),
  };
}

function wingPart(wing: WingSpec): Omit<SheetPart, 'n' | 'slug'> {
  const wall = wing.walls === false ? [] : rect(wing.x, wing.z, wing.width, wing.depth);
  const roof = rect(wing.x - wing.overhang, wing.z - wing.overhang, wing.width + wing.overhang * 2, wing.depth + wing.overhang * 2);
  const sized = spanOf([wall.length > 0 ? wall : roof]);
  const shape = classify(wall.length > 0 ? wall : roof);
  return {
    name: wing.name,
    kind: 'wing',
    wall,
    roof,
    ridge: wingRidge(wing),
    lengthFt: sized.widthFt,
    widthFt: sized.depthFt,
    wallHeightFt: wing.height,
    topHeightFt: ridgeHeightOf(wingHouse(wing)),
    pitch: wing.roof === 'flat' || !(wing.pitch > 0) ? null : wing.pitch,
    outline: shape.outline,
    edgesFt: shape.edgesFt,
  };
}

function planPart(part: PlanPartSpec): Omit<SheetPart, 'n' | 'slug'> {
  const ring = part.wall.length > 0 ? part.wall : part.roof;
  const sized = spanOf([ring]);
  const shape = classify([...ring]);
  return {
    name: part.name,
    kind: 'part',
    wall: [...part.wall],
    roof: [...part.roof],
    ridge: partRidge(part),
    lengthFt: sized.widthFt,
    widthFt: sized.depthFt,
    wallHeightFt: partWallHeight(part),
    topHeightFt: partTop(part),
    pitch: part.pitch > 0 ? part.pitch : null,
    outline: shape.outline,
    edgesFt: shape.edgesFt,
  };
}

function chimneyPart(spec: MassingSpec, chimney: ChimneySpec): Omit<SheetPart, 'n' | 'slug'> {
  const wall = rect(chimney.x, chimney.z, chimney.width, chimney.depth);
  const sized = spanOf([wall]);
  return {
    name: `chimney ${chimney.name}`,
    kind: 'chimney',
    wall,
    roof: [],
    ridge: null,
    lengthFt: sized.widthFt,
    widthFt: sized.depthFt,
    wallHeightFt: null,
    topHeightFt: chimneyTop(spec, chimney),
    pitch: null,
    outline: 'rect',
    edgesFt: [],
  };
}

function deckPart(deck: DeckSpec): Omit<SheetPart, 'n' | 'slug'> {
  const wall = deck.outline.map((point): PlanPoint => [point[0], point[1]]);
  const sized = spanOf([wall]);
  const shape = classify(wall);
  return {
    name: `deck ${deck.name}`,
    kind: 'deck',
    wall,
    roof: [],
    ridge: null,
    lengthFt: sized.widthFt,
    widthFt: sized.depthFt,
    wallHeightFt: null,
    topHeightFt: deck.floor,
    pitch: null,
    outline: shape.outline,
    edgesFt: shape.edgesFt,
  };
}

function stairPart(flight: StairSpec): Omit<SheetPart, 'n' | 'slug'> {
  const count = Math.ceil((flight.from - flight.to) / flight.rise - 1e-9);
  const run = Math.hypot(flight.dx, flight.dz);
  const length = flight.tread * count;
  const ux = run > 0 ? flight.dx / run : 1;
  const uz = run > 0 ? flight.dz / run : 0;
  const px = -uz;
  const pz = ux;
  const half = flight.width / 2;
  const at = (along: number, side: number): PlanPoint => [
    flight.x + ux * along + px * side,
    flight.z + uz * along + pz * side,
  ];
  const wall = [at(0, -half), at(0, half), at(length, half), at(length, -half)];
  const shape = classify(wall);
  return {
    name: `stairs ${flight.name}`,
    kind: 'stair',
    wall,
    roof: [],
    ridge: null,
    lengthFt: length,
    widthFt: flight.width,
    wallHeightFt: flight.to,
    topHeightFt: flight.from,
    pitch: null,
    outline: shape.outline,
    edgesFt: shape.edgesFt,
  };
}

function wingHouse(wing: WingSpec): HouseSpec {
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

function wingRidge(wing: WingSpec): [PlanPoint, PlanPoint] | null {
  if (wing.roof === 'flat' || wing.roof === 'shed' || !(wing.pitch > 0)) return null;
  const axis = effectiveRidge(wing);
  const o = wing.overhang;
  if (wing.roof === 'gable') {
    if (axis === 'z') {
      const x = wing.x + wing.width / 2;
      return [
        [x, wing.z - o],
        [x, wing.z + wing.depth + o],
      ];
    }
    const z = wing.z + wing.depth / 2;
    return [
      [wing.x - o, z],
      [wing.x + wing.width + o, z],
    ];
  }
  const span = Math.abs(wing.width - wing.depth);
  if (!(span > 1e-6)) return null;
  if (axis === 'z') {
    const x = wing.x + wing.width / 2;
    const inset = wing.width / 2;
    return [
      [x, wing.z + inset],
      [x, wing.z + wing.depth - inset],
    ];
  }
  const z = wing.z + wing.depth / 2;
  const inset = wing.depth / 2;
  return [
    [wing.x + inset, z],
    [wing.x + wing.width - inset, z],
  ];
}

function partRidge(part: PlanPartSpec): [PlanPoint, PlanPoint] | null {
  if (part.kind !== 'ridge') return null;
  const [a, b] = part.ridge;
  if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6) return null;
  return [
    [a[0], a[1]],
    [b[0], b[1]],
  ];
}

function partWallHeight(part: PlanPartSpec): number | null {
  if (part.wall.length > 0) return part.wallHeight;
  if (part.kind === 'shed') return part.lowHeight;
  if (part.kind === 'apex') return part.eaveHeight;
  let eave = Infinity;
  for (const [x, z] of part.roof) {
    const height = planSurfaceHeight(part, x, z);
    if (height !== null) eave = Math.min(eave, height);
  }
  return eave === Infinity ? null : eave;
}

function partTop(part: PlanPartSpec): number | null {
  if (part.kind === 'ridge') return part.ridgeHeight;
  if (part.kind === 'apex') return part.apexHeight;
  let top = -Infinity;
  for (const [x, z] of part.roof) {
    const height = planSurfaceHeight(part, x, z);
    if (height !== null) top = Math.max(top, height);
  }
  if (top > -Infinity) return top;
  return part.highHeight > 0 ? part.highHeight : null;
}

function rect(x: number, z: number, width: number, depth: number): PlanPoint[] {
  return [
    [x, z],
    [x + width, z],
    [x + width, z + depth],
    [x, z + depth],
  ];
}

export function spanOf(rings: readonly (readonly PlanPoint[])[]): SheetSpan {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const ring of rings) {
    for (const [x, z] of ring) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
  }
  if (minX === Infinity) return { widthFt: 0, depthFt: 0, minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  return { widthFt: maxX - minX, depthFt: maxZ - minZ, minX, maxX, minZ, maxZ };
}

export function isAxisRect(ring: readonly PlanPoint[]): boolean {
  if (ring.length !== 4) return false;
  return ring.every((point, index) => {
    const next = ring[(index + 1) % ring.length];
    return Math.abs(next[0] - point[0]) < 1e-6 || Math.abs(next[1] - point[1]) < 1e-6;
  });
}

function classify(ring: PlanPoint[]): { outline: OutlineKind; edgesFt: number[] } {
  if (ring.length < 3) return { outline: 'rect', edgesFt: [] };
  if (isAxisRect(ring)) return { outline: 'rect', edgesFt: [] };
  const edges = ring.map((point, index) => {
    const next = ring[(index + 1) % ring.length];
    return Math.hypot(next[0] - point[0], next[1] - point[1]);
  });
  if (ring.length <= 6) return { outline: 'edges', edgesFt: edges };
  return { outline: 'polygon', edgesFt: [] };
}

function uniqueSlug(name: string, used: Set<string>): string {
  const base = name.trim().replace(/\s+/g, '_').replace(/[^A-Za-z0-9_-]/g, '') || 'part';
  let slug = base;
  let n = 2;
  while (used.has(slug)) {
    slug = `${base}-${n}`;
    n += 1;
  }
  used.add(slug);
  return slug;
}
