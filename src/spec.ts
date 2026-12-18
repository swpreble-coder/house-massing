// Spec rules: docs/spec-format.md

import { STANDARD_OVERHANG_FT } from './geometry/box';
import type { OpeningSpec, RidgeAxis, RoofType, WallId } from './geometry/house';
import {
  CHIMNEY_RISE_FT,
  STEP_RISE_FT,
  STEP_TREAD_FT,
  parseMassing,
  type ChimneySpec,
  type DeckSpec,
  type MassingSpec,
  type PlanPoint,
  type PostKind,
  type StairSpec,
  type WingSpec,
} from './geometry/massing';
import type { GableEnd, PlanKind, PlanPartSpec } from './geometry/planPart';

export const SPEC_VERSION = 1;

const MAX_NAME = 80;
const MAX_PLAN_FT = 2000;
const MAX_SPAN_FT = 500;
const MAX_HEIGHT_FT = 200;
const MAX_PITCH = 36;
const MAX_OVERHANG_FT = 30;
const MAX_OPENING_FT = 80;
const MAX_UNITS = 12;
const MAX_OPENINGS = 40;
const MAX_CHIMNEY_FT = 40;
const MAX_RISE_FT = 50;
const MAX_POST_FT = 10;
const MAX_SPACING_FT = 80;
const MAX_STAIR_WIDTH_FT = 40;
const MAX_STEP_FT = 5;
const MAX_PARTS = 40;
const MAX_CORNERS = 64;

const ROOFS: readonly RoofType[] = ['gable', 'hip', 'shed', 'flat'];
const RIDGES: readonly RidgeAxis[] = ['x', 'z'];
const WALLS: readonly WallId[] = ['front', 'back', 'left', 'right'];
const POSTS: readonly PostKind[] = ['square', 'round', 'none'];
const PLAN_KINDS: readonly PlanKind[] = ['ridge', 'shed', 'apex'];
const GABLE_ENDS: readonly GableEnd[] = ['none', 'low', 'high', 'both'];

const WING_FIELDS = ['name', 'x', 'z', 'width', 'depth', 'height', 'roof', 'pitch', 'ridge', 'overhang', 'openings', 'walls', 'slope'] as const;
const SLOPES = ['front', 'back', 'left', 'right'] as const;
const OPENING_FIELDS = ['kind', 'wall', 'offset', 'sill', 'height', 'units'] as const;
const CHIMNEY_FIELDS = ['name', 'x', 'z', 'width', 'depth', 'rise'] as const;
const DECK_FIELDS = ['name', 'outline', 'floor', 'posts', 'post', 'spacing', 'rails'] as const;
const STAIR_FIELDS = ['name', 'x', 'z', 'dx', 'dz', 'width', 'from', 'to', 'rise', 'tread', 'rails'] as const;
const PART_FIELDS = [
  'name',
  'wall',
  'roof',
  'wallHeight',
  'kind',
  'pitch',
  'ridge',
  'ridgeHeight',
  'gable',
  'lowHeight',
  'highHeight',
  'apex',
  'apexHeight',
  'eaveHeight',
] as const;

export interface SpecWing extends WingSpec {
  estimated: string[];
  /** Kept text. Not built into the mesh. */
  note?: string;
}

export interface SpecPlanPart extends PlanPartSpec {
  estimated: string[];
  note?: string;
}

export interface SpecChimney extends ChimneySpec {
  estimated: string[];
  note?: string;
}

export interface SpecDeck extends DeckSpec {
  estimated: string[];
  note?: string;
}

export interface SpecStair extends StairSpec {
  estimated: string[];
  note?: string;
}

/** Version 1 house file. Lists are always present after parsing. */
export interface HouseSpecFile {
  version: 1;
  wings: SpecWing[];
  parts: SpecPlanPart[];
  chimneys: SpecChimney[];
  decks: SpecDeck[];
  stairs: SpecStair[];
}

export function parseHouseSpec(input: unknown): HouseSpecFile {
  let value = input;
  if (typeof input === 'string') {
    try {
      value = JSON.parse(input);
    } catch {
      throw new Error('That text is not valid JSON.');
    }
  }
  const root = expectRecord(value, 'The spec');
  rejectUnknown(root, ['version', 'wings', 'parts', 'chimneys', 'decks', 'stairs'], 'The spec');
  if (root.version !== undefined && root.version !== SPEC_VERSION) {
    throw new Error(
      typeof root.version === 'number'
        ? `This spec is version ${root.version}. This app reads version 1.`
        : 'The spec version must be the number 1.',
    );
  }

  const wingInputs = optionalList(root.wings, 'wings', MAX_PARTS);
  const partInputs = optionalList(root.parts, 'parts', MAX_PARTS);
  const chimneyInputs = optionalList(root.chimneys, 'chimneys', MAX_PARTS);
  const deckInputs = optionalList(root.decks, 'decks', MAX_PARTS);
  const stairInputs = optionalList(root.stairs, 'stairs', MAX_PARTS);
  if (wingInputs.length === 0 && partInputs.length === 0) {
    throw new Error('A house needs at least one wing or plan part.');
  }

  const wings = wingInputs.map((item, index) => normalizeWing(item, index));
  const parts = partInputs.map((item, index) => normalizePart(item, index));
  const chimneys = chimneyInputs.map((item, index) => normalizeChimney(item, index));
  const decks = deckInputs.map((item, index) => normalizeDeck(item, index));
  const stairs = stairInputs.map((item, index) => normalizeStair(item, index));

  const massing = parseMassing({
    wings: wings.map((item) => item.wing),
    parts: parts.map((item) => item.part),
    chimneys: chimneys.map((item) => item.chimney),
    decks: decks.map((item) => item.deck),
    stairs: stairs.map((item) => item.stair),
  });

  massing.parts?.forEach((part, index) => checkPlanPart(part, index));

  return {
    version: 1,
    wings: massing.wings.map((wing, index) => attachMeta(wing, wings[index])),
    parts: (massing.parts ?? []).map((part, index) => attachMeta(part, parts[index])),
    chimneys: massing.chimneys.map((chimney, index) => attachMeta(chimney, chimneys[index])),
    decks: massing.decks.map((deck, index) => attachMeta(deck, decks[index])),
    stairs: massing.stairs.map((stair, index) => attachMeta(stair, stairs[index])),
  };
}

function attachMeta<T extends object>(value: T, meta: { estimated: string[]; note?: string }): T & { estimated: string[]; note?: string } {
  return { ...value, estimated: meta.estimated, ...(meta.note !== undefined ? { note: meta.note } : {}) };
}

export function specToMassing(file: HouseSpecFile): MassingSpec {
  const strip = <T extends { estimated: string[]; note?: string }>(item: T): Omit<T, 'estimated' | 'note'> => {
    const { estimated, note, ...rest } = item;
    void estimated;
    void note;
    return rest;
  };
  return {
    wings: file.wings.map(strip),
    parts: file.parts.map(strip),
    chimneys: file.chimneys.map(strip),
    decks: file.decks.map(strip),
    stairs: file.stairs.map(strip),
  };
}

export function houseSpecFromMassing(spec: MassingSpec): HouseSpecFile {
  const cloned = structuredClone(spec);
  return {
    version: 1,
    wings: cloned.wings.map((wing) => ({ ...wing, estimated: [] })),
    parts: (cloned.parts ?? []).map((part) => ({ ...part, estimated: [] })),
    chimneys: cloned.chimneys.map((chimney) => ({ ...chimney, estimated: [] })),
    decks: cloned.decks.map((deck) => ({ ...deck, estimated: [] })),
    stairs: cloned.stairs.map((stair) => ({ ...stair, estimated: [] })),
  };
}

/** JSON for a file or a clipboard. Empty lists and empty estimated fields are left out. */
export function houseSpecToJson(file: HouseSpecFile, space?: number): string {
  return JSON.stringify(plainSpec(file), null, space);
}

export function encodeBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

export function decodeBase64Url(value: string): string {
  if (value === '') throw new Error('This link has an empty house spec.');
  if (!/^[A-Za-z0-9_-]+$/u.test(value) || value.length % 4 === 1) {
    throw new Error('This link is not a valid house spec.');
  }
  const pad = value.length % 4 === 0 ? '' : '='.repeat(4 - (value.length % 4));
  const base64 = value.replaceAll('-', '+').replaceAll('_', '/') + pad;
  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    throw new Error('This link is not a valid house spec.');
  }
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('This link is not a valid house spec.');
  }
}

/** The `#spec=` value, or null when the hash is not a spec link. */
export function readSpecHash(hash: string): string | null {
  const body = hash.startsWith('#') ? hash.slice(1) : hash;
  if (body === '') return null;
  const params = new URLSearchParams(body);
  if (!params.has('spec')) return null;
  return params.get('spec') ?? '';
}

export function encodeSpec(file: HouseSpecFile): string {
  return encodeBase64Url(houseSpecToJson(file));
}

export function decodeSpecHash(hash: string): HouseSpecFile {
  const encoded = readSpecHash(hash);
  if (encoded === null) throw new Error('This link has no house spec.');
  return parseHouseSpec(decodeBase64Url(encoded));
}

/** Absolute page URL for a spec. `base` is the app base path, such as `/house-massing/`. */
export function specPageUrl(origin: string, base: string, encoded: string): string {
  const root = origin.endsWith('/') ? origin : `${origin}/`;
  const url = new URL(base, root);
  url.hash = `spec=${encoded}`;
  return url.href;
}

export function specPageUrlFromLocation(href: string, encoded: string): string {
  const url = new URL(href);
  url.searchParams.delete('house');
  if (url.pathname.endsWith('/index.html')) url.pathname = url.pathname.slice(0, -'index.html'.length);
  url.hash = `spec=${encoded}`;
  return url.href;
}

function plainSpec(file: HouseSpecFile): Record<string, unknown> {
  const body: Record<string, unknown> = {
    version: 1,
    wings: file.wings.map(plainWing),
  };
  if (file.parts.length > 0) body.parts = file.parts.map(plainPart);
  if (file.chimneys.length > 0) body.chimneys = file.chimneys.map(plainChimney);
  if (file.decks.length > 0) body.decks = file.decks.map(plainDeck);
  if (file.stairs.length > 0) body.stairs = file.stairs.map(plainStair);
  return body;
}

function withMeta(body: Record<string, unknown>, estimated: readonly string[], note?: string): Record<string, unknown> {
  return {
    ...body,
    ...(note !== undefined ? { note } : {}),
    ...(estimated.length > 0 ? { estimated: [...estimated] } : {}),
  };
}

function plainWing(wing: SpecWing): Record<string, unknown> {
  return withMeta(
    {
      name: wing.name,
      x: wing.x,
      z: wing.z,
      width: wing.width,
      depth: wing.depth,
      height: wing.height,
      roof: wing.roof,
      pitch: wing.pitch,
      ridge: wing.ridge,
      overhang: wing.overhang,
      openings: wing.openings.map((opening) => ({
        kind: opening.kind,
        wall: opening.wall,
        offset: opening.offset,
        sill: opening.sill,
        height: opening.height,
        units: [...opening.units],
      })),
      ...(wing.walls === false ? { walls: false } : {}),
      ...(wing.slope ? { slope: wing.slope } : {}),
    },
    wing.estimated,
    wing.note,
  );
}

function plainPart(part: SpecPlanPart): Record<string, unknown> {
  const { estimated, note, ...rest } = part;
  return withMeta({ ...rest }, estimated, note);
}

function plainChimney(chimney: SpecChimney): Record<string, unknown> {
  const { estimated, note, ...rest } = chimney;
  return withMeta({ ...rest }, estimated, note);
}

function plainDeck(deck: SpecDeck): Record<string, unknown> {
  const { estimated, note, ...rest } = deck;
  return withMeta(
    { ...rest, outline: deck.outline.map((point) => [point[0], point[1]]), rails: [...deck.rails] },
    estimated,
    note,
  );
}

function plainStair(stair: SpecStair): Record<string, unknown> {
  const { estimated, note, ...rest } = stair;
  return withMeta({ ...rest }, estimated, note);
}

function normalizeWing(value: unknown, index: number): { wing: WingSpec; estimated: string[]; note?: string } {
  const raw = expectRecord(value, `Wing ${index + 1}`);
  rejectUnknown(raw, [...WING_FIELDS, 'estimated', 'note'], `Wing ${index + 1}`);
  const name = raw.name === undefined ? (index === 0 ? 'main' : `wing${index + 1}`) : expectName(raw.name, `Wing ${index + 1}`);
  const label = `Wing "${name}"`;
  if (raw.width === undefined || raw.depth === undefined || raw.height === undefined) {
    throw new Error(`${label} needs a width, a depth, and a wall height in feet.`);
  }
  const roof = raw.roof === undefined ? 'gable' : expectChoice(raw.roof, ROOFS, `${label} roof must be gable, hip, shed, or flat.`);
  const ridge = raw.ridge === undefined ? 'z' : expectChoice(raw.ridge, RIDGES, `${label} ridge must be x or z.`);
  const pitch = raw.pitch === undefined ? (roof === 'flat' ? 0 : 6) : expectNumber(raw.pitch, `${label} pitch`);
  const overhang = raw.overhang === undefined ? STANDARD_OVERHANG_FT : expectNumber(raw.overhang, `${label} overhang`);
  const width = expectNumber(raw.width, `${label} width`);
  const depth = expectNumber(raw.depth, `${label} depth`);
  const height = expectNumber(raw.height, `${label} height`);
  const x = raw.x === undefined ? 0 : expectNumber(raw.x, `${label} plan X`);
  const z = raw.z === undefined ? 0 : expectNumber(raw.z, `${label} plan Z`);
  checkPositive(width, `${label} width`, MAX_SPAN_FT);
  checkPositive(depth, `${label} depth`, MAX_SPAN_FT);
  checkPositive(height, `${label} wall height`, MAX_HEIGHT_FT);
  checkPlan(x, `${label} plan X`);
  checkPlan(z, `${label} plan Z`);
  checkPitch(pitch, label);
  checkNonNegative(overhang, `${label} overhang`, MAX_OVERHANG_FT);
  if (raw.walls !== undefined && typeof raw.walls !== 'boolean') {
    throw new Error(`${label} walls must be true or false.`);
  }
  let slope: (typeof SLOPES)[number] | undefined;
  if (raw.slope !== undefined) {
    slope = expectChoice(raw.slope, SLOPES, `${label} slope must be front, back, left, or right.`);
    if (roof !== 'shed') throw new Error(`${label} slope is only for a shed roof.`);
  }
  const openings = raw.openings === undefined ? [] : normalizeOpenings(raw.openings, label);
  return {
    wing: {
      name,
      x,
      z,
      width,
      depth,
      height,
      roof,
      pitch,
      ridge,
      overhang,
      openings,
      ...(raw.walls === false ? { walls: false } : {}),
      ...(slope ? { slope } : {}),
    },
    estimated: parseEstimated(raw.estimated, WING_FIELDS, label),
    note: optionalNote(raw.note, label),
  };
}

function normalizeOpenings(value: unknown, label: string): OpeningSpec[] {
  const list = expectList(value, `${label} openings`, MAX_OPENINGS);
  return list.map((item, index) => {
    const raw = expectRecord(item, `${label} opening ${index + 1}`);
    rejectUnknown(raw, OPENING_FIELDS, `${label} opening ${index + 1}`);
    const which = `${label} opening ${index + 1}`;
    if (raw.kind !== 'window' && raw.kind !== 'door') throw new Error(`${which} must be a window or a door.`);
    const wall = expectChoice(raw.wall, WALLS, `${which} wall must be front, back, left, or right.`);
    const offset = expectNumber(raw.offset, `${which} offset`);
    const sill = expectNumber(raw.sill, `${which} sill`);
    const height = expectNumber(raw.height, `${which} height`);
    checkNonNegative(offset, `${which} offset`, MAX_SPAN_FT);
    checkNonNegative(sill, `${which} sill`, MAX_HEIGHT_FT);
    checkPositive(height, `${which} height`, MAX_OPENING_FT);
    const units = expectList(raw.units, `${which} units`, MAX_UNITS).map((unit, unitIndex) => {
      const width = expectNumber(unit, `${which} unit ${unitIndex + 1}`);
      checkPositive(width, `${which} unit ${unitIndex + 1}`, MAX_OPENING_FT);
      return width;
    });
    if (units.length === 0) throw new Error(`${which} needs at least one unit width.`);
    return { kind: raw.kind, wall, offset, sill, height, units };
  });
}

function normalizeChimney(value: unknown, index: number): { chimney: ChimneySpec; estimated: string[]; note?: string } {
  const raw = expectRecord(value, `Chimney ${index + 1}`);
  rejectUnknown(raw, [...CHIMNEY_FIELDS, 'estimated', 'note'], `Chimney ${index + 1}`);
  const name = raw.name === undefined ? String(index + 1) : expectName(raw.name, `Chimney ${index + 1}`);
  const label = `Chimney "${name}"`;
  if (raw.width === undefined || raw.depth === undefined) {
    throw new Error(`${label} needs a width and a depth in feet.`);
  }
  const width = expectNumber(raw.width, `${label} width`);
  const depth = expectNumber(raw.depth, `${label} depth`);
  const x = raw.x === undefined ? 0 : expectNumber(raw.x, `${label} plan X`);
  const z = raw.z === undefined ? 0 : expectNumber(raw.z, `${label} plan Z`);
  const rise = raw.rise === undefined ? CHIMNEY_RISE_FT : expectNumber(raw.rise, `${label} rise`);
  checkPositive(width, `${label} width`, MAX_CHIMNEY_FT);
  checkPositive(depth, `${label} depth`, MAX_CHIMNEY_FT);
  checkPlan(x, `${label} plan X`);
  checkPlan(z, `${label} plan Z`);
  checkNonNegative(rise, `${label} rise`, MAX_RISE_FT);
  return {
    chimney: { name, x, z, width, depth, rise },
    estimated: parseEstimated(raw.estimated, CHIMNEY_FIELDS, label),
    note: optionalNote(raw.note, label),
  };
}

function normalizeDeck(value: unknown, index: number): { deck: DeckSpec; estimated: string[]; note?: string } {
  const raw = expectRecord(value, `Deck ${index + 1}`);
  rejectUnknown(raw, [...DECK_FIELDS, 'estimated', 'note'], `Deck ${index + 1}`);
  const name = raw.name === undefined ? String(index + 1) : expectName(raw.name, `Deck ${index + 1}`);
  const label = `Deck "${name}"`;
  if (raw.outline === undefined || raw.floor === undefined) {
    throw new Error(`${label} needs an outline and a floor height in feet.`);
  }
  const posts = raw.posts === undefined ? 'square' : expectChoice(raw.posts, POSTS, `${label} posts must be square, round, or none.`);
  const post = raw.post === undefined ? 1 : expectNumber(raw.post, `${label} post size`);
  const spacing = raw.spacing === undefined ? 8 : expectNumber(raw.spacing, `${label} post spacing`);
  const floor = expectNumber(raw.floor, `${label} floor`);
  checkPositive(floor, `${label} floor`, MAX_HEIGHT_FT);
  checkPositive(post, `${label} post size`, MAX_POST_FT);
  checkPositive(spacing, `${label} post spacing`, MAX_SPACING_FT);
  const outline = expectList(raw.outline, `${label} outline`, MAX_CORNERS).map((point, pointIndex) => {
    const pair = expectList(point, `${label} corner ${pointIndex + 1}`, 2);
    if (pair.length !== 2) throw new Error(`${label} corner ${pointIndex + 1} needs an x and a z.`);
    const x = expectNumber(pair[0], `${label} corner ${pointIndex + 1} x`);
    const z = expectNumber(pair[1], `${label} corner ${pointIndex + 1} z`);
    checkPlan(x, `${label} corner ${pointIndex + 1} x`);
    checkPlan(z, `${label} corner ${pointIndex + 1} z`);
    return [x, z] as PlanPoint;
  });
  if (outline.length < 3) throw new Error(`${label} outline needs at least three corners.`);
  const rails = raw.rails === undefined ? [] : expectList(raw.rails, `${label} rails`, MAX_CORNERS).map((edge) => {
    if (typeof edge !== 'number' || !Number.isInteger(edge)) {
      throw new Error(`${label} railing must be an outline corner index.`);
    }
    if (edge < 0 || edge >= outline.length) throw new Error(`${label} railing ${edge} is not an edge of the outline.`);
    return edge;
  });
  return {
    deck: { name, outline, floor, posts, post, spacing, rails },
    estimated: parseEstimated(raw.estimated, DECK_FIELDS, label),
    note: optionalNote(raw.note, label),
  };
}

function normalizeStair(value: unknown, index: number): { stair: StairSpec; estimated: string[]; note?: string } {
  const raw = expectRecord(value, `Stairs ${index + 1}`);
  rejectUnknown(raw, [...STAIR_FIELDS, 'estimated', 'note'], `Stairs ${index + 1}`);
  const name = raw.name === undefined ? String(index + 1) : expectName(raw.name, `Stairs ${index + 1}`);
  const label = `Stairs "${name}"`;
  if (raw.width === undefined || raw.from === undefined || raw.to === undefined) {
    throw new Error(`${label} need a width, a top, and a bottom in feet.`);
  }
  const x = raw.x === undefined ? 0 : expectNumber(raw.x, `${label} plan X`);
  const z = raw.z === undefined ? 0 : expectNumber(raw.z, `${label} plan Z`);
  const dx = raw.dx === undefined ? 0 : expectNumber(raw.dx, `${label} direction X`);
  const dz = raw.dz === undefined ? 1 : expectNumber(raw.dz, `${label} direction Z`);
  const width = expectNumber(raw.width, `${label} width`);
  const from = expectNumber(raw.from, `${label} top`);
  const to = expectNumber(raw.to, `${label} bottom`);
  const rise = raw.rise === undefined ? STEP_RISE_FT : expectNumber(raw.rise, `${label} rise`);
  const tread = raw.tread === undefined ? STEP_TREAD_FT : expectNumber(raw.tread, `${label} tread`);
  if (raw.rails !== undefined && typeof raw.rails !== 'boolean') throw new Error(`${label} rails must be true or false.`);
  checkPlan(x, `${label} plan X`);
  checkPlan(z, `${label} plan Z`);
  checkPlan(dx, `${label} direction X`);
  checkPlan(dz, `${label} direction Z`);
  if (dx === 0 && dz === 0) throw new Error(`${label} need a direction.`);
  checkPositive(width, `${label} width`, MAX_STAIR_WIDTH_FT);
  checkNonNegative(to, `${label} bottom`, MAX_HEIGHT_FT);
  checkPositive(from, `${label} top`, MAX_HEIGHT_FT);
  if (!(from > to)) throw new Error(`${label} have to step down from a higher level.`);
  checkPositive(rise, `${label} rise`, MAX_STEP_FT);
  checkPositive(tread, `${label} tread`, MAX_STEP_FT);
  return {
    stair: { name, x, z, dx, dz, width, from, to, rise, tread, rails: raw.rails === true },
    estimated: parseEstimated(raw.estimated, STAIR_FIELDS, label),
    note: optionalNote(raw.note, label),
  };
}

function normalizePart(value: unknown, index: number): { part: Record<string, unknown>; estimated: string[]; note?: string } {
  const raw = expectRecord(value, `Plan part ${index + 1}`);
  rejectUnknown(raw, [...PART_FIELDS, 'estimated', 'note'], `Plan part ${index + 1}`);
  const name = raw.name === undefined ? `part${index + 1}` : expectName(raw.name, `Plan part ${index + 1}`);
  const label = `Plan part "${name}"`;
  if (raw.roof === undefined || raw.kind === undefined || raw.pitch === undefined) {
    throw new Error(`${label} needs a roof outline, a kind, and a pitch.`);
  }
  expectChoice(raw.kind, PLAN_KINDS, `${label} kind must be ridge, shed, or apex.`);
  if (raw.gable !== undefined) expectChoice(raw.gable, GABLE_ENDS, `${label} gable must be none, low, high, or both.`);
  const pitch = expectNumber(raw.pitch, `${label} pitch`);
  checkPitch(pitch, label);
  const part: Record<string, unknown> = { ...raw, name };
  delete part.estimated;
  delete part.note;
  return { part, estimated: parseEstimated(raw.estimated, PART_FIELDS, label), note: optionalNote(raw.note, label) };
}

function optionalNote(value: unknown, label: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new Error(`${label} note must be text.`);
  return value;
}

function checkPlanPart(part: PlanPartSpec, index: number) {
  const label = `Plan part "${part.name || index + 1}"`;
  checkPitch(part.pitch, label);
  for (const [key, value] of [
    ['wall height', part.wallHeight],
    ['ridge height', part.ridgeHeight],
    ['low height', part.lowHeight],
    ['high height', part.highHeight],
    ['apex height', part.apexHeight],
    ['eave height', part.eaveHeight],
  ] as const) {
    checkNonNegative(value, `${label} ${key}`, MAX_HEIGHT_FT);
  }
  if (part.roof.length < 3) throw new Error(`${label} roof outline needs at least three corners.`);
  if (part.roof.length > MAX_CORNERS || part.wall.length > MAX_CORNERS) {
    throw new Error(`${label} has too many corners.`);
  }
  const points = [...part.wall, ...part.roof, ...part.ridge, part.apex];
  points.forEach((point, pointIndex) => {
    checkPlan(point[0], `${label} point ${pointIndex + 1} x`);
    checkPlan(point[1], `${label} point ${pointIndex + 1} z`);
  });
}

function parseEstimated(value: unknown, allowed: readonly string[], label: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`${label} estimated must be a list of field names.`);
  const names: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') throw new Error(`${label} estimated must be a list of field names.`);
    if (!allowed.includes(item)) {
      throw new Error(`${label} estimated lists "${item}", which is not a field on this part.`);
    }
    if (!names.includes(item)) names.push(item);
  }
  return names;
}

function optionalList(value: unknown, label: string, max: number): unknown[] {
  if (value === undefined) return [];
  return expectList(value, label, max);
}

function expectList(value: unknown, label: string, max: number): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${label} must be a list.`);
  if (value.length > max) throw new Error(`${label} has too many entries.`);
  return value;
}

function expectRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object.`);
  return value as Record<string, unknown>;
}

function rejectUnknown(raw: Record<string, unknown>, allowed: readonly string[], label: string) {
  for (const key of Object.keys(raw)) {
    if (!allowed.includes(key)) throw new Error(`${label} has an unknown field "${key}".`);
  }
}

function expectName(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${label} needs a name.`);
  if ([...value].length > MAX_NAME) throw new Error(`${label} name must be ${MAX_NAME} characters or fewer.`);
  return value;
}

function expectNumber(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${label} must be a finite number.`);
  return value;
}

function expectChoice<T extends string>(value: unknown, allowed: readonly T[], message: string): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) throw new Error(message);
  return value as T;
}

function checkPositive(value: number, label: string, max: number) {
  if (!(value > 0) || value > max) throw new Error(`${label} must be greater than 0 and at most ${max} feet.`);
}

function checkNonNegative(value: number, label: string, max: number) {
  if (value < 0 || value > max) throw new Error(`${label} must be 0 or more and at most ${max} feet.`);
}

function checkPlan(value: number, label: string) {
  if (value < -MAX_PLAN_FT || value > MAX_PLAN_FT) {
    throw new Error(`${label} must be between -${MAX_PLAN_FT} and ${MAX_PLAN_FT} feet.`);
  }
}

function checkPitch(value: number, label: string) {
  if (value < 0 || value > MAX_PITCH) throw new Error(`${label} pitch must be from 0 to ${MAX_PITCH}.`);
}
