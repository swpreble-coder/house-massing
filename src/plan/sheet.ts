import { effectiveRidge, ridgeHeightOf } from '../geometry/house';
import { chimneyTop, slug, type ChimneySpec, type DeckSpec, type MassingSpec, type StairSpec, type WingSpec } from '../geometry/massing';
import { planSurfaceHeight, type PlanPartSpec, type PlanPoint } from '../geometry/planPart';

export type SheetOutline = 'rect' | 'edges' | 'polygon';

export interface SheetPart {
  n: number;
  name: string;
  slug: string;
  wall: PlanPoint[];
  roof: PlanPoint[];
  ridge: [PlanPoint, PlanPoint] | null;
  lengthFt: number;
  widthFt: number;
  wallHeightFt: number | null;
  topHeightFt: number | null;
  pitch: number | null;
  outline: SheetOutline;
  edgesFt: number[];
}

export interface SheetSpan {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  widthFt: number;
  depthFt: number;
}

export interface PlanSheet {
  title: string;
  front: 'maxZ' | 'minZ';
  parts: SheetPart[];
  wall: SheetSpan;
  roof: SheetSpan;
}

type Row = Omit<SheetPart, 'n' | 'slug'>;

export function formatFeetInches(feet: number): string {
  const inches = Math.round(Math.abs(feet) * 12);
  const sign = feet < 0 && inches > 0 ? '-' : '';
  return `${sign}${Math.floor(inches / 12)}'-${inches % 12}"`;
}

export function planSheet(spec: MassingSpec, title: string): PlanSheet {
  const built = [...spec.wings.map(wingRow), ...(spec.parts ?? []).map(planRow)];
  const walls = built.map((row) => row.wall).filter((ring) => ring.length > 0);
  const roofs = built.map((row) => row.roof);
  const rows = [
    ...built,
    ...spec.chimneys.map((chimney) => chimneyRow(spec, chimney)),
    ...spec.decks.map(deckRow),
    ...spec.stairs.map(stairRow),
  ];
  const used = new Set<string>();
  return {
    title,
    front: (spec.parts?.length ?? 0) > 0 ? 'maxZ' : 'minZ',
    parts: rows.map((row, index) => ({ n: index + 1, slug: uniqueSlug(row.name, used), ...row })),
    wall: spanOf(walls.length > 0 ? walls : roofs),
    roof: spanOf(roofs),
  };
}

export function isAxisRect(ring: readonly PlanPoint[]): boolean {
  return ring.length === 4 && edgeVectors(ring).every(([dx, dz]) => Math.abs(dx) < 1e-6 || Math.abs(dz) < 1e-6);
}

export function spanOf(rings: readonly (readonly PlanPoint[])[]): SheetSpan {
  const points = rings.flat();
  if (points.length === 0) return { minX: 0, maxX: 0, minZ: 0, maxZ: 0, widthFt: 0, depthFt: 0 };
  const xs = points.map((point) => point[0]);
  const zs = points.map((point) => point[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs);
  return { minX, maxX, minZ, maxZ, widthFt: maxX - minX, depthFt: maxZ - minZ };
}

function wingRow(wing: WingSpec): Row {
  const o = wing.overhang;
  const wall = wing.walls === false ? [] : rect(wing.x, wing.z, wing.width, wing.depth);
  const roof = rect(wing.x - o, wing.z - o, wing.width + 2 * o, wing.depth + 2 * o);
  const pitched = wing.roof !== 'flat' && wing.pitch > 0;
  return {
    name: wing.name,
    wall,
    roof,
    ridge: pitched ? wingRidge(wing) : null,
    ...sizeOf(wall.length > 0 ? wall : roof),
    wallHeightFt: wing.height,
    topHeightFt: ridgeHeightOf(wing),
    pitch: pitched ? wing.pitch : null,
    outline: 'rect',
    edgesFt: [],
  };
}

function wingRidge(wing: WingSpec): [PlanPoint, PlanPoint] | null {
  if (wing.roof !== 'gable' && wing.roof !== 'hip') return null;
  const axis = effectiveRidge(wing);
  const half =
    wing.roof === 'gable' ? (axis === 'z' ? wing.depth : wing.width) / 2 + wing.overhang : Math.abs(wing.width - wing.depth) / 2;
  if (!(half > 1e-9)) return null;
  const cx = wing.x + wing.width / 2;
  const cz = wing.z + wing.depth / 2;
  return axis === 'z'
    ? [
        [cx, cz - half],
        [cx, cz + half],
      ]
    : [
        [cx - half, cz],
        [cx + half, cz],
      ];
}

function planRow(part: PlanPartSpec): Row {
  const ring = part.wall.length > 0 ? part.wall : part.roof;
  const [a, b] = part.ridge;
  const ridged = part.kind === 'ridge' && Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-9;
  return {
    name: part.name,
    wall: copy(part.wall),
    roof: copy(part.roof),
    ridge: ridged ? [[a[0], a[1]], [b[0], b[1]]] : null,
    ...sizeOf(ring),
    wallHeightFt: planWallHeight(part),
    topHeightFt: planTopHeight(part),
    pitch: part.pitch > 0 ? part.pitch : null,
    ...outlineOf(ring),
  };
}

function planWallHeight(part: PlanPartSpec): number | null {
  if (part.wall.length > 0) return part.wallHeight;
  if (part.kind === 'shed') return part.lowHeight;
  if (part.kind === 'apex') return part.eaveHeight;
  const heights = cornerHeights(part);
  return heights.length > 0 ? Math.min(...heights) : null;
}

function planTopHeight(part: PlanPartSpec): number | null {
  if (part.kind === 'ridge') return part.ridgeHeight;
  if (part.kind === 'apex') return part.apexHeight;
  const heights = cornerHeights(part);
  return heights.length > 0 ? Math.max(...heights) : null;
}

function cornerHeights(part: PlanPartSpec): number[] {
  return part.roof.map(([x, z]) => planSurfaceHeight(part, x, z)).filter((height): height is number => height !== null);
}

function chimneyRow(spec: MassingSpec, chimney: ChimneySpec): Row {
  const wall = rect(chimney.x, chimney.z, chimney.width, chimney.depth);
  return {
    name: `chimney ${chimney.name}`,
    wall,
    roof: [],
    ridge: null,
    ...sizeOf(wall),
    wallHeightFt: null,
    topHeightFt: chimneyTop(spec, chimney),
    pitch: null,
    outline: 'rect',
    edgesFt: [],
  };
}

function deckRow(deck: DeckSpec): Row {
  return {
    name: `deck ${deck.name}`,
    wall: copy(deck.outline),
    roof: [],
    ridge: null,
    ...sizeOf(deck.outline),
    wallHeightFt: null,
    topHeightFt: deck.floor,
    pitch: null,
    ...outlineOf(deck.outline),
  };
}

function stairRow(flight: StairSpec): Row {
  const run = Math.hypot(flight.dx, flight.dz);
  const ux = flight.dx / run;
  const uz = flight.dz / run;
  const count = Math.ceil((flight.from - flight.to) / flight.rise - 1e-9);
  const length = count * flight.tread;
  const half = flight.width / 2;
  const at = (along: number, side: number): PlanPoint => [flight.x + ux * along - uz * side, flight.z + uz * along + ux * side];
  return {
    name: `stairs ${flight.name}`,
    wall: [at(0, -half), at(length, -half), at(length, half), at(0, half)],
    roof: [],
    ridge: null,
    lengthFt: length,
    widthFt: flight.width,
    wallHeightFt: null,
    topHeightFt: flight.from,
    pitch: null,
    outline: 'rect',
    edgesFt: [],
  };
}

function outlineOf(ring: readonly PlanPoint[]): Pick<SheetPart, 'outline' | 'edgesFt'> {
  if (isAxisRect(ring)) return { outline: 'rect', edgesFt: [] };
  if (ring.length < 3 || ring.length > 6) return { outline: 'polygon', edgesFt: [] };
  return { outline: 'edges', edgesFt: edgeVectors(ring).map(([dx, dz]) => Math.hypot(dx, dz)) };
}

function edgeVectors(ring: readonly PlanPoint[]): PlanPoint[] {
  return ring.map((point, index) => {
    const next = ring[(index + 1) % ring.length];
    return [next[0] - point[0], next[1] - point[1]];
  });
}

function sizeOf(ring: readonly PlanPoint[]): Pick<SheetPart, 'lengthFt' | 'widthFt'> {
  const span = spanOf([ring]);
  return { lengthFt: span.widthFt, widthFt: span.depthFt };
}

function rect(x: number, z: number, width: number, depth: number): PlanPoint[] {
  return [
    [x, z],
    [x + width, z],
    [x + width, z + depth],
    [x, z + depth],
  ];
}

function copy(ring: readonly PlanPoint[]): PlanPoint[] {
  return ring.map(([x, z]) => [x, z]);
}

function uniqueSlug(name: string, used: Set<string>): string {
  const base = slug(name);
  let candidate = base;
  for (let n = 2; used.has(candidate); n++) candidate = `${base}_${n}`;
  used.add(candidate);
  return candidate;
}
