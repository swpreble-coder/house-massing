import { CM_PER_FOOT, STANDARD_OVERHANG_FT, formatNumber } from './geometry/box';
import {
  eaveEdgeHeight,
  effectiveRidge,
  houseExtents,
  openingFits,
  pitchFromRidge,
  ridgeHeightOf,
  SAMPLE_HOUSE,
  type HouseSpec,
  type OpeningSpec,
  type RidgeAxis,
  type RoofType,
  type ShedSlope,
  type WallId,
} from './geometry/house';
import {
  CHIMNEY_RISE_FT,
  DECK_THICKNESS_FT,
  RAILING_HEIGHT_FT,
  STEP_RISE_FT,
  STEP_TREAD_FT,
  buildMassing,
  isPlainHouse,
  meshBounds,
  parseMassing,
  rectOutline,
  toMassingMtl,
  toMassingObj,
  wallFootprint,
  type DeckEdge,
  type MassingSpec,
  type PlanPoint,
  type PostKind,
} from './geometry/massing';
import type { PlanPartSpec } from './geometry/planPart';
import {
  decodeSpecHash,
  encodeSpec,
  houseSpecFromMassing,
  houseSpecToJson,
  parseHouseSpec,
  readSpecHash,
  specPageUrlFromLocation,
  specToMassing,
  type HouseSpecFile,
  type SpecChimney,
  type SpecDeck,
  type SpecPlanPart,
  type SpecStair,
  type SpecWing,
} from './spec';
import { formatFeet, type BoxDimensions } from './measure/scale';
import { planSheet } from './plan/sheet';
import { planSvg } from './plan/svg';
import { mountCheck } from './checkView';
import { mountPhotos, type TraceUpdate, type TracedOpening } from './photos';
import { mountPreview } from './preview';

function required<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing #${id}`);
  return node as T;
}

const widthInput = required<HTMLInputElement>('width');
const depthInput = required<HTMLInputElement>('depth');
const heightInput = required<HTMLInputElement>('height');
const roofSelect = required<HTMLSelectElement>('roof');
const pitchInput = required<HTMLInputElement>('pitch');
const ridgeSelect = required<HTMLSelectElement>('ridge');
const slopeSelect = required<HTMLSelectElement>('slope');
const overhangInput = required<HTMLInputElement>('overhang');
const wallsInput = required<HTMLInputElement>('walls');
const planXInput = required<HTMLInputElement>('plan-x');
const planZInput = required<HTMLInputElement>('plan-z');
const nameInput = required<HTMLInputElement>('part-name');
const riseInput = required<HTMLInputElement>('rise');
const floorInput = required<HTMLInputElement>('floor');
const postKindSelect = required<HTMLSelectElement>('post-kind');
const postSizeInput = required<HTMLInputElement>('post-size');
const spacingInput = required<HTMLInputElement>('spacing');
const roofReadout = required<HTMLParagraphElement>('roof-readout');
const openingList = required<HTMLDivElement>('opening-list');
const partList = required<HTMLDivElement>('part-list');
const exportNote = required<HTMLParagraphElement>('export-note');
const formError = required<HTMLParagraphElement>('form-error');
const exportButton = required<HTMLButtonElement>('export');
const exportPlanButton = required<HTMLButtonElement>('export-plan');
const removeButton = required<HTMLButtonElement>('remove-part');
const viewCaption = required<HTMLParagraphElement>('view-caption');
const form = required<HTMLFormElement>('dims');
const railInputs = Object.fromEntries(
  [...document.querySelectorAll<HTMLInputElement>('#rail-field .rail')].map((input) => [input.value, input]),
) as Record<DeckEdge, HTMLInputElement>;
const outlineList = required<HTMLDivElement>('outline-list');
const stairFromInput = required<HTMLInputElement>('stair-from');
const stairToInput = required<HTMLInputElement>('stair-to');
const stairRiseInput = required<HTMLInputElement>('stair-rise');
const stairTreadInput = required<HTMLInputElement>('stair-tread');
const headingSelect = required<HTMLSelectElement>('heading');
const stairRailInput = required<HTMLInputElement>('stair-rail');
const partFields = required<HTMLDivElement>('part-fields');
const specStatus = required<HTMLParagraphElement>('spec-status');
const specError = required<HTMLParagraphElement>('spec-error');
const refreshHint = required<HTMLParagraphElement>('refresh-hint');
const partNote = required<HTMLParagraphElement>('part-note');
const importDialog = required<HTMLDialogElement>('import-dialog');
const shareDialog = required<HTMLDialogElement>('share-dialog');
const importText = required<HTMLTextAreaElement>('import-text');
const importError = required<HTMLParagraphElement>('import-error');
const shareUrlInput = required<HTMLInputElement>('share-url');
const shareNote = required<HTMLParagraphElement>('share-note');

const CARDINAL_EDGE: Record<DeckEdge, number> = { front: 0, right: 1, back: 2, left: 3 };

const preview = mountPreview(required<HTMLDivElement>('viewport'));
const photoCheck = mountCheck(preview);
let lockedSpec: ReturnType<typeof parseMassing> | null = null;
const inputs = { width: widthInput, depth: depthInput, height: heightInput };
const traced: BoxDimensions = {};
let tracedRidge: number | undefined;
let seq = 0;

interface OpeningRow extends Omit<OpeningSpec, 'units'> {
  id: string;
  traceId?: string;
  pinned: boolean;
  units: number[];
}

interface WingModel {
  id: string;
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
  openings: OpeningRow[];
  walls?: boolean;
  slope?: ShedSlope;
  estimated: string[];
  note?: string;
}

interface ChimneyModel {
  id: string;
  name: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  rise: number;
  estimated: string[];
  note?: string;
}

interface DeckModel {
  id: string;
  name: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  /** When true, the width and depth fields own the outline. */
  rect: boolean;
  outline: PlanPoint[];
  floor: number;
  posts: PostKind;
  post: number;
  spacing: number;
  rails: number[];
  estimated: string[];
  note?: string;
}

interface StairModel {
  id: string;
  name: string;
  x: number;
  z: number;
  dx: number;
  dz: number;
  width: number;
  from: number;
  to: number;
  rise: number;
  tread: number;
  rails: boolean;
  estimated: string[];
  note?: string;
}

interface PlanPartModel extends PlanPartSpec {
  id: string;
  estimated: string[];
  note?: string;
}

type PartKind = 'wing' | 'part' | 'chimney' | 'deck' | 'stair';

const wings: WingModel[] = [
  {
    id: nextId(),
    name: 'main',
    x: 0,
    z: 0,
    width: SAMPLE_HOUSE.width,
    depth: SAMPLE_HOUSE.depth,
    height: SAMPLE_HOUSE.height,
    roof: SAMPLE_HOUSE.roof,
    pitch: SAMPLE_HOUSE.pitch,
    ridge: SAMPLE_HOUSE.ridge,
    overhang: SAMPLE_HOUSE.overhang,
    openings: SAMPLE_HOUSE.openings.map((opening) => ({
      ...opening,
      units: [...opening.units],
      id: nextId(),
      pinned: false,
    })),
    estimated: [],
  },
];
const chimneys: ChimneyModel[] = [];
const decks: DeckModel[] = [];
const stairs: StairModel[] = [];
const planParts: PlanPartModel[] = [];
let applied: MassingSpec | null = null;
let partOpen = true;
let extrasOpen = false;
let selection: { kind: PartKind; id: string } = { kind: 'wing', id: wings[0].id };
let rows: OpeningRow[] = wings[0].openings;

function nextId(): string {
  seq += 1;
  return `o${seq}`;
}

function readPositive(input: HTMLInputElement): number | null {
  const value = Number(input.value);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
}

function readNonNegative(input: HTMLInputElement): number | null {
  const value = Number(input.value);
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}

function readFinite(input: HTMLInputElement): number | null {
  const value = Number(input.value);
  if (!Number.isFinite(value)) return null;
  return value;
}

function partName(fallback: string): string {
  return nameInput.value.trim() || fallback;
}

function selectedWing(): WingModel | undefined {
  return wings.find((wing) => wing.id === selection.id) ?? wings[0];
}

function asHouse(wing: WingModel): HouseSpec {
  return {
    width: wing.width,
    depth: wing.depth,
    height: wing.height,
    roof: wing.roof,
    pitch: wing.pitch,
    ridge: wing.ridge,
    overhang: wing.overhang,
    openings: wing.openings.map((row) => ({
      kind: row.kind,
      wall: row.wall,
      offset: row.offset,
      sill: row.sill,
      units: row.units,
      height: row.height,
    })),
    ...(wing.walls === false ? { walls: false } : {}),
    ...(wing.slope ? { slope: wing.slope } : {}),
  };
}

function fileFromModels(): HouseSpecFile {
  return {
    version: 1,
    wings: wings.map((wing) => ({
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
      openings: wing.openings.map((row) => ({
        kind: row.kind,
        wall: row.wall,
        offset: row.offset,
        sill: row.sill,
        height: row.height,
        units: [...row.units],
      })),
      ...(wing.walls === false ? { walls: false } : {}),
      ...(wing.slope ? { slope: wing.slope } : {}),
      estimated: [...wing.estimated],
      ...(wing.note !== undefined ? { note: wing.note } : {}),
    })),
    parts: planParts.map((part) => ({
      name: part.name,
      wall: part.wall.map((point) => [point[0], point[1]] as PlanPoint),
      roof: part.roof.map((point) => [point[0], point[1]] as PlanPoint),
      wallHeight: part.wallHeight,
      kind: part.kind,
      pitch: part.pitch,
      ridge: [
        [part.ridge[0][0], part.ridge[0][1]],
        [part.ridge[1][0], part.ridge[1][1]],
      ],
      ridgeHeight: part.ridgeHeight,
      gable: part.gable,
      lowHeight: part.lowHeight,
      highHeight: part.highHeight,
      apex: [part.apex[0], part.apex[1]],
      apexHeight: part.apexHeight,
      eaveHeight: part.eaveHeight,
      estimated: [...part.estimated],
      ...(part.note !== undefined ? { note: part.note } : {}),
    })),
    chimneys: chimneys.map((chimney) => ({
      name: chimney.name,
      x: chimney.x,
      z: chimney.z,
      width: chimney.width,
      depth: chimney.depth,
      rise: chimney.rise,
      estimated: [...chimney.estimated],
      ...(chimney.note !== undefined ? { note: chimney.note } : {}),
    })),
    decks: decks.map((deck) => ({
      name: deck.name,
      outline: deck.outline.map((point) => [point[0], point[1]] as PlanPoint),
      floor: deck.floor,
      posts: deck.posts,
      post: deck.post,
      spacing: deck.spacing,
      rails: [...deck.rails],
      estimated: [...deck.estimated],
      ...(deck.note !== undefined ? { note: deck.note } : {}),
    })),
    stairs: stairs.map((flight) => ({
      name: flight.name,
      x: flight.x,
      z: flight.z,
      dx: flight.dx,
      dz: flight.dz,
      width: flight.width,
      from: flight.from,
      to: flight.to,
      rise: flight.rise,
      tread: flight.tread,
      rails: flight.rails,
      estimated: [...flight.estimated],
      ...(flight.note !== undefined ? { note: flight.note } : {}),
    })),
  };
}

function massingFromModels(): MassingSpec {
  return specToMassing(fileFromModels());
}

function pullForm(): string | null {
  if (selection.kind === 'part') return null;
  const x = readFinite(planXInput);
  const z = readFinite(planZInput);
  if (x === null || z === null) return 'Enter a plan position.';
  if (selection.kind === 'stair') return pullStair(x, z);
  const width = readPositive(widthInput);
  const depth = readPositive(depthInput);
  if (width === null || depth === null) return 'Enter a width and depth greater than zero.';
  if (selection.kind === 'wing') return pullWing(x, z, width, depth);
  if (selection.kind === 'chimney') return pullChimney(x, z, width, depth);
  return pullDeck(x, z, width, depth);
}

function pullWing(x: number, z: number, width: number, depth: number): string | null {
  const height = readPositive(heightInput);
  const overhang = readNonNegative(overhangInput);
  const pitch = readNonNegative(pitchInput);
  if (height === null || overhang === null || pitch === null) {
    return 'Enter a width, depth, and wall height greater than zero.';
  }
  const wing = selectedWing();
  if (!wing) return 'Choose a wing.';
  const roof = roofSelect.value as RoofType;
  wing.name = partName('wing');
  wing.x = x;
  wing.z = z;
  wing.width = width;
  wing.depth = depth;
  wing.height = height;
  wing.roof = roof;
  wing.pitch = pitch;
  wing.overhang = overhang;
  wing.ridge = ridgeSelect.value as RidgeAxis;
  wing.walls = wallsInput.checked ? undefined : false;
  const slope = slopeSelect.value;
  if (roof === 'shed' && (slope === 'front' || slope === 'back' || slope === 'left' || slope === 'right')) {
    wing.slope = slope;
  } else {
    delete wing.slope;
  }
  if (wing.walls === false && wing.openings.length > 0) {
    wing.openings = [];
    rows = wing.openings;
    renderOpenings();
  }
  if (roof === 'hip') wing.ridge = effectiveRidge(asHouse(wing));
  ridgeSelect.value = wing.ridge;
  return null;
}

function pullChimney(x: number, z: number, width: number, depth: number): string | null {
  const rise = readNonNegative(riseInput);
  if (rise === null) return 'Enter how far the chimney rises above the roof.';
  const chimney = chimneys.find((item) => item.id === selection.id);
  if (!chimney) return 'Choose a chimney.';
  chimney.name = partName('1');
  chimney.x = x;
  chimney.z = z;
  chimney.width = width;
  chimney.depth = depth;
  chimney.rise = rise;
  return null;
}

function pullDeck(x: number, z: number, width: number, depth: number): string | null {
  const floor = readPositive(floorInput);
  const post = readPositive(postSizeInput);
  const spacing = readPositive(spacingInput);
  if (floor === null) return 'Enter a floor height greater than zero.';
  if (post === null || spacing === null) return 'Enter a post size and spacing greater than zero.';
  const deck = decks.find((item) => item.id === selection.id);
  if (!deck) return 'Choose a deck.';
  deck.name = partName('deck');
  deck.floor = floor;
  deck.posts = postKindSelect.value === 'round' ? 'round' : postKindSelect.value === 'none' ? 'none' : 'square';
  deck.post = post;
  deck.spacing = spacing;
  if (deck.rect) {
    deck.x = x;
    deck.z = z;
    deck.width = width;
    deck.depth = depth;
    deck.outline = rectOutline(x, z, width, depth);
    deck.rails = (['front', 'right', 'back', 'left'] as const)
      .filter((edge) => railInputs[edge].checked)
      .map((edge) => CARDINAL_EDGE[edge]);
  }
  return null;
}

function pullStair(x: number, z: number): string | null {
  const width = readPositive(widthInput);
  const from = readPositive(stairFromInput);
  const to = readNonNegative(stairToInput);
  const rise = readPositive(stairRiseInput);
  const tread = readPositive(stairTreadInput);
  if (width === null) return 'Enter a stair width greater than zero.';
  if (from === null || to === null || from <= to) return 'Stairs step down from a higher level.';
  if (rise === null || tread === null) return 'Enter a rise and a tread greater than zero.';
  const flight = stairs.find((item) => item.id === selection.id);
  if (!flight) return 'Choose a flight of stairs.';
  const [dx, dz] = headingVector(headingSelect.value);
  flight.name = partName('stairs');
  flight.x = x;
  flight.z = z;
  flight.dx = dx;
  flight.dz = dz;
  flight.width = width;
  flight.from = from;
  flight.to = to;
  flight.rise = rise;
  flight.tread = tread;
  flight.rails = stairRailInput.checked;
  return null;
}

function headingVector(heading: string): [number, number] {
  if (heading === 'x-') return [-1, 0];
  if (heading === 'z+') return [0, 1];
  if (heading === 'z-') return [0, -1];
  return [1, 0];
}

function headingName(dx: number, dz: number): string {
  if (Math.abs(dx) >= Math.abs(dz)) return dx >= 0 ? 'x+' : 'x-';
  return dz >= 0 ? 'z+' : 'z-';
}

function showFields(kind: PartKind) {
  const wing = kind === 'wing';
  const plan = kind === 'part';
  const chimney = kind === 'chimney';
  const deck = kind === 'deck';
  const stair = kind === 'stair';
  const deckModel = deck ? decks.find((item) => item.id === selection.id) : undefined;
  const roof = roofSelect.value;
  const fields: [string, boolean][] = [
    ['name-field', !plan],
    ['width-field', !plan],
    ['plan-x-field', !plan],
    ['plan-z-field', !plan],
    ['depth-field', !stair && !plan],
    ['height-field', wing],
    ['roof-field', wing],
    ['pitch-field', wing],
    ['ridge-field', wing],
    ['slope-field', wing && roof === 'shed'],
    ['overhang-field', wing],
    ['walls-field', wing],
    ['openings', wing && wallsInput.checked],
    ['plan-part-note', plan],
    ['rise-field', chimney],
    ['floor-field', deck],
    ['post-kind-field', deck],
    ['post-size-field', deck],
    ['spacing-field', deck],
    ['rail-field', deck && deckModel?.rect === true],
    ['outline-field', deck],
    ['stair-from-field', stair],
    ['stair-to-field', stair],
    ['stair-rise-field', stair],
    ['stair-tread-field', stair],
    ['heading-field', stair],
    ['stair-rail-field', stair],
  ];
  for (const [id, on] of fields) required<HTMLElement>(id).hidden = !on;
}

function loadForm() {
  const note = selectedNote();
  partNote.hidden = !note;
  partNote.textContent = note ?? '';
  if (selection.kind === 'part') {
    paintEstimated();
    return;
  }
  if (selection.kind === 'wing') {
    const wing = selectedWing();
    if (!wing) return;
    nameInput.value = wing.name;
    planXInput.value = formatFeet(wing.x);
    planZInput.value = formatFeet(wing.z);
    widthInput.value = formatFeet(wing.width);
    depthInput.value = formatFeet(wing.depth);
    heightInput.value = formatFeet(wing.height);
    roofSelect.value = wing.roof;
    pitchInput.value = formatFeet(wing.pitch);
    ridgeSelect.value = wing.ridge;
    slopeSelect.value = wing.slope ?? '';
    overhangInput.value = formatFeet(wing.overhang);
    wallsInput.checked = wing.walls !== false;
    paintEstimated();
    return;
  }
  if (selection.kind === 'chimney') {
    const chimney = chimneys.find((item) => item.id === selection.id) ?? chimneys[0];
    nameInput.value = chimney.name;
    planXInput.value = formatFeet(chimney.x);
    planZInput.value = formatFeet(chimney.z);
    widthInput.value = formatFeet(chimney.width);
    depthInput.value = formatFeet(chimney.depth);
    riseInput.value = formatFeet(chimney.rise);
    paintEstimated();
    return;
  }
  if (selection.kind === 'stair') {
    const flight = stairs.find((item) => item.id === selection.id) ?? stairs[0];
    nameInput.value = flight.name;
    planXInput.value = formatFeet(flight.x);
    planZInput.value = formatFeet(flight.z);
    widthInput.value = formatFeet(flight.width);
    stairFromInput.value = formatFeet(flight.from);
    stairToInput.value = formatFeet(flight.to);
    stairRiseInput.value = formatFeet(flight.rise);
    stairTreadInput.value = formatFeet(flight.tread);
    headingSelect.value = headingName(flight.dx, flight.dz);
    stairRailInput.checked = flight.rails;
    paintEstimated();
    return;
  }
  const deck = decks.find((item) => item.id === selection.id) ?? decks[0];
  nameInput.value = deck.name;
  planXInput.value = formatFeet(deck.x);
  planZInput.value = formatFeet(deck.z);
  widthInput.value = formatFeet(deck.width);
  depthInput.value = formatFeet(deck.depth);
  floorInput.value = formatFeet(deck.floor);
  postKindSelect.value = deck.posts;
  postSizeInput.value = formatFeet(deck.post);
  spacingInput.value = formatFeet(deck.spacing);
  for (const edge of ['front', 'right', 'back', 'left'] as const) {
    railInputs[edge].checked = deck.rails.includes(CARDINAL_EDGE[edge]);
  }
  paintEstimated();
}

function select(kind: PartKind, id: string) {
  selection = { kind, id };
  partOpen = true;
  if (kind === 'chimney' || kind === 'deck' || kind === 'stair') extrasOpen = true;
  if (kind === 'wing') {
    rows = selectedWing()?.openings ?? [];
    renderOpenings();
  }
  loadForm();
  renderParts();
  tuneRoofInputs();
  if (kind === 'deck') renderOutline();
}

function displayName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return 'Part';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function feetMark(feet: number): string {
  return `${formatNumber(feet)}'`;
}

function summaryFor(kind: string, id: string): string {
  if (kind === 'wing') {
    const wing = wings.find((item) => item.id === id);
    return wing ? `${displayName(wing.name)} — ${feetMark(wing.width)} × ${feetMark(wing.depth)} × ${feetMark(wing.height)}` : '';
  }
  if (kind === 'part') {
    const part = planParts.find((item) => item.id === id);
    return part ? `${displayName(part.name)} — ${part.kind}` : '';
  }
  if (kind === 'chimney') {
    const chimney = chimneys.find((item) => item.id === id);
    return chimney ? `Chimney ${displayName(chimney.name)} — ${feetMark(chimney.width)} × ${feetMark(chimney.depth)}` : '';
  }
  if (kind === 'deck') {
    const deck = decks.find((item) => item.id === id);
    return deck ? `Deck ${displayName(deck.name)} — ${feetMark(deck.width)} × ${feetMark(deck.depth)}` : '';
  }
  const flight = stairs.find((item) => item.id === id);
  return flight ? `Stairs ${displayName(flight.name)} — ${feetMark(flight.from)} to ${feetMark(flight.to)}` : '';
}

function updateSummaries() {
  for (const header of partList.querySelectorAll<HTMLButtonElement>('[data-part]')) {
    header.textContent = summaryFor(header.dataset.kind ?? '', header.dataset.part ?? '');
  }
}

function renderParts() {
  partFields.remove();
  partFields.hidden = true;
  partList.replaceChildren();
  const homes: HTMLDivElement[] = [];
  const addItem = (kind: PartKind, id: string, parent: HTMLElement) => {
    const item = document.createElement('div');
    item.className = 'part-item';
    const header = document.createElement('button');
    header.type = 'button';
    header.className = 'part-select';
    header.dataset.part = id;
    header.dataset.kind = kind;
    header.textContent = summaryFor(kind, id);
    const open = partOpen && selection.kind === kind && selection.id === id;
    header.setAttribute('aria-expanded', String(open));
    header.addEventListener('click', () => {
      if (open) {
        partOpen = false;
        renderParts();
        return;
      }
      select(kind, id);
    });
    item.append(header);
    if (open) {
      const body = document.createElement('div');
      body.className = 'part-body';
      item.append(body);
      homes.push(body);
    }
    parent.append(item);
  };
  for (const wing of wings) addItem('wing', wing.id, partList);
  for (const part of planParts) addItem('part', part.id, partList);

  const extras = document.createElement('div');
  extras.className = 'part-item extras';
  const extrasHeader = document.createElement('button');
  extrasHeader.type = 'button';
  extrasHeader.className = 'part-select';
  extrasHeader.textContent = 'Extras';
  extrasHeader.setAttribute('aria-expanded', String(extrasOpen));
  extrasHeader.addEventListener('click', () => {
    extrasOpen = !extrasOpen;
    renderParts();
  });
  extras.append(extrasHeader);
  if (extrasOpen) {
    const box = document.createElement('div');
    box.className = 'part-body';
    if (chimneys.length + decks.length + stairs.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'note';
      empty.textContent = 'No chimneys, decks, or stairs.';
      box.append(empty);
    }
    for (const chimney of chimneys) addItem('chimney', chimney.id, box);
    for (const deck of decks) addItem('deck', deck.id, box);
    for (const flight of stairs) addItem('stair', flight.id, box);
    extras.append(box);
  }
  partList.append(extras);
  const fieldHome = homes[0];
  if (fieldHome) {
    partFields.hidden = false;
    fieldHome.append(partFields);
  }
  removeButton.disabled = (selection.kind === 'wing' || selection.kind === 'part') && wings.length + planParts.length <= 1;
  paintEstimated();
}

function tuneRoofInputs() {
  if (selection.kind === 'wing' && roofSelect.value === 'gable') wallsInput.checked = true;
  showFields(selection.kind);
  if (selection.kind === 'wing') {
    pitchInput.disabled = roofSelect.value === 'flat';
    ridgeSelect.disabled = roofSelect.value === 'flat' || roofSelect.value === 'hip';
    wallsInput.disabled = roofSelect.value === 'gable';
  }
}

function syncDraft() {
  tuneRoofInputs();
  const error = lockedSpec ? null : pullForm();
  updateSummaries();
  if (error) {
    formError.hidden = false;
    formError.textContent = error;
  } else if (!lockedSpec) {
    formError.hidden = true;
  }
  showHint();
}

function showHint() {
  if (!applied || lockedSpec) {
    refreshHint.hidden = true;
    return;
  }
  let dirty = false;
  try {
    dirty = JSON.stringify(massingFromModels()) !== JSON.stringify(applied);
  } catch {
    dirty = true;
  }
  refreshHint.hidden = !dirty;
}

function applyModel() {
  tuneRoofInputs();
  const error = lockedSpec ? null : pullForm();
  renderParts();
  if (error) {
    formError.hidden = false;
    formError.textContent = error;
    showHint();
    return;
  }

  const spec = lockedSpec ?? massingFromModels();
  let mesh;
  try {
    mesh = buildMassing(spec);
  } catch (caught) {
    formError.hidden = false;
    formError.textContent = caught instanceof Error ? caught.message : 'The house could not be built.';
    if (!applied) setExports(false);
    showHint();
    return;
  }

  formError.hidden = true;
  applied = structuredClone(spec);
  setExports(true);
  const bounds = meshBounds(mesh.vertices);
  const sizeX = (bounds.max[0] - bounds.min[0]) * CM_PER_FOOT;
  const sizeY = (bounds.max[1] - bounds.min[1]) * CM_PER_FOOT;
  const sizeZ = (bounds.max[2] - bounds.min[2]) * CM_PER_FOOT;
  if (isPlainHouse(spec)) {
    const wing = spec.wings[0];
    const extent = houseExtents(wing);
    const plainX = (extent.max[0] - extent.min[0]) * CM_PER_FOOT;
    const plainY = (extent.max[1] - extent.min[1]) * CM_PER_FOOT;
    const plainZ = (extent.max[2] - extent.min[2]) * CM_PER_FOOT;
    exportNote.textContent = `Walls ${formatNumber(wing.width)} × ${formatNumber(wing.depth)} × ${formatNumber(wing.height)} ft. OBJ overall ${formatNumber(plainX)} × ${formatNumber(plainY)} × ${formatNumber(plainZ)} cm (width × height × depth), Y-up.`;
  } else {
    const foot = wallFootprint(spec);
    exportNote.textContent = `Wall footprint ${formatNumber(foot.width)} × ${formatNumber(foot.depth)} ft. OBJ overall ${formatNumber(sizeX)} × ${formatNumber(sizeY)} × ${formatNumber(sizeZ)} cm (width × height × depth), Y-up.`;
  }

  const lock = required<HTMLParagraphElement>('house-lock');
  if (lockedSpec) {
    viewCaption.textContent = 'samples/house_95x79.json';
    lock.hidden = false;
    lock.textContent = 'Showing samples/house_95x79.json. The fields on the left are not this house.';
  } else {
    lock.hidden = true;
  }

  if (selection.kind === 'wing') {
    const wing = selectedWing();
    if (wing) {
      const house = asHouse(wing);
      const roofName = wing.roof === 'flat' ? 'flat roof' : `${formatNumber(wing.pitch)}/12 ${wing.roof}`;
      if (!lockedSpec) {
        viewCaption.textContent = `${formatNumber(wing.width)} ft wide × ${formatNumber(wing.depth)} ft deep × ${formatNumber(wing.height)} ft walls, ${roofName}`;
      }
      const ridgeNote = wing.roof === 'hip' ? ' Hip ridge runs along the longer side.' : '';
      const skipped = mesh.skipped.length
        ? ` ${mesh.skipped.length} opening${mesh.skipped.length === 1 ? '' : 's'} sit outside a wall and are left out.`
        : '';
      roofReadout.textContent = `Ridge ${formatNumber(ridgeHeightOf(house))} ft. Eave edge ${formatNumber(eaveEdgeHeight(house))} ft.${ridgeNote}${skipped}`;
      markOpenings(wing);
    }
  } else if (selection.kind === 'part') {
    const part = planParts.find((item) => item.id === selection.id);
    if (part && !lockedSpec) {
      viewCaption.textContent = `${displayName(part.name)}, ${part.kind} plan`;
      roofReadout.textContent = part.note || 'The plan outline stays as loaded.';
    }
  } else if (selection.kind === 'chimney') {
    const chimney = chimneys.find((row) => row.id === selection.id);
    if (chimney) {
      if (!lockedSpec) viewCaption.textContent = `Chimney ${chimney.name}, ${formatNumber(chimney.width)} × ${formatNumber(chimney.depth)} ft`;
      roofReadout.textContent = `${formatNumber(chimney.rise)} ft above the highest roof under it.`;
    }
  } else if (selection.kind === 'deck') {
    const deck = decks.find((row) => row.id === selection.id);
    if (deck) {
      if (!lockedSpec) viewCaption.textContent = `Deck ${deck.name}, floor at ${formatNumber(deck.floor)} ft`;
      roofReadout.textContent = `Slab ${formatNumber(DECK_THICKNESS_FT)} ft thick. ${deck.outline.length} corners. Railing ${formatNumber(RAILING_HEIGHT_FT)} ft on ${deck.rails.length} edge${deck.rails.length === 1 ? '' : 's'}.`;
    }
  } else {
    const flight = stairs.find((row) => row.id === selection.id);
    if (flight) {
      const count = Math.ceil((flight.from - flight.to) / flight.rise - 1e-9);
      if (!lockedSpec) {
        viewCaption.textContent = `Stairs ${flight.name}, ${count} steps from ${formatNumber(flight.from)} ft to ${formatNumber(flight.to)} ft`;
      }
      roofReadout.textContent = `Rise ${formatNumber(flight.rise)} ft, tread ${formatNumber(flight.tread)} ft, ${formatNumber(flight.width)} ft wide.`;
    }
  }
  preview.setMassing(spec);
  photoCheck.setSpec(spec);
  showHint();
}

function markOpenings(wing: WingModel) {
  const house = asHouse(wing);
  for (const row of wing.openings) {
    const warn = openingList.querySelector<HTMLElement>(`[data-warn="${row.id}"]`);
    if (!warn) continue;
    const opening = house.openings[wing.openings.indexOf(row)];
    warn.hidden = openingFits(house, opening);
  }
}

function setExports(on: boolean) {
  exportButton.disabled = !on;
  exportPlanButton.disabled = !on;
}

function download(filename: string, contents: string) {
  downloadBlob(filename, new Blob([contents], { type: 'text/plain' }));
}

function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function planTitle(): string {
  return lockedSpec ? 'house 95x79' : 'House';
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The plan image could not be drawn.'));
    image.src = url;
  });
}

async function planPng(spec: MassingSpec): Promise<Blob> {
  const drawn = planSvg(planSheet(spec, planTitle()));
  const url = URL.createObjectURL(new Blob([drawn.svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const image = await loadImage(url);
    const canvas = document.createElement('canvas');
    canvas.width = drawn.width;
    canvas.height = drawn.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('The plan image could not be drawn.');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, drawn.width, drawn.height);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('The plan image could not be drawn.');
    return png;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function legend(row: OpeningRow): string {
  const name = row.kind === 'door' ? 'Door' : 'Window';
  const same = rows.filter((item) => item.kind === row.kind);
  const number = same.indexOf(row) + 1;
  const title = same.length > 1 ? `${name} ${number}` : name;
  return `${title} on the ${row.wall}`;
}

function renderOpenings() {
  openingList.replaceChildren();
  rows.forEach((row) => {
    const card = document.createElement('fieldset');
    card.className = 'opening';
    const legendEl = document.createElement('legend');
    legendEl.textContent = legend(row);
    card.append(legendEl);

    const head = document.createElement('div');
    head.className = 'opening-head';
    const kind = document.createElement('select');
    kind.setAttribute('aria-label', `${legend(row)} kind`);
    for (const [value, label] of [['window', 'Window'], ['door', 'Door']] as const) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      kind.append(option);
    }
    kind.value = row.kind;
    const wall = document.createElement('select');
    wall.setAttribute('aria-label', `${legend(row)} wall`);
    for (const value of ['front', 'back', 'left', 'right'] as const) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = value[0].toUpperCase() + value.slice(1);
      wall.append(option);
    }
    wall.value = row.wall;
    const unitsWrap = document.createElement('label');
    unitsWrap.textContent = 'Units';
    const units = document.createElement('input');
    units.type = 'number';
    units.min = '1';
    units.step = '1';
    units.value = String(row.units.length);
    units.setAttribute('aria-label', `${legend(row)} units`);
    unitsWrap.append(units);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'opening-remove';
    remove.textContent = 'Remove';
    head.append(kind, wall, unitsWrap, remove);

    const grid = document.createElement('div');
    grid.className = 'opening-grid';
    row.units.forEach((width, index) => {
      const label = row.units.length > 1 ? `Width ${index + 1}` : 'Width';
      const wrap = document.createElement('label');
      wrap.textContent = label;
      const input = document.createElement('input');
      input.type = 'number';
      input.step = 'any';
      input.min = '0';
      input.value = formatFeet(width);
      input.setAttribute('aria-label', `${legend(row)} ${label.toLowerCase()}`);
      wrap.append(input);
      grid.append(wrap);
      input.addEventListener('input', () => {
        row.pinned = true;
        const value = Number(input.value);
        if (!Number.isFinite(value)) return;
        row.units[index] = value;
        syncDraft();
      });
    });
    const fields: [keyof OpeningRow, string][] = [
      ['height', 'Height'],
      ['offset', 'From left'],
      ['sill', 'Sill'],
    ];
    for (const [key, label] of fields) {
      const wrap = document.createElement('label');
      wrap.textContent = label;
      const input = document.createElement('input');
      input.type = 'number';
      input.step = 'any';
      input.min = '0';
      input.value = formatFeet(row[key] as number);
      input.setAttribute('aria-label', `${legend(row)} ${label.toLowerCase()}`);
      wrap.append(input);
      grid.append(wrap);
      input.addEventListener('input', () => {
        row.pinned = true;
        const value = Number(input.value);
        if (!Number.isFinite(value)) return;
        if (key === 'height' || key === 'offset' || key === 'sill') row[key] = value;
        syncDraft();
      });
    }

    const warn = document.createElement('p');
    warn.className = 'opening-warn';
    warn.dataset.warn = row.id;
    warn.hidden = true;
    warn.textContent = 'This opening sits outside the wall, so it is left out of the file.';

    kind.addEventListener('change', () => {
      row.pinned = true;
      row.kind = kind.value === 'door' ? 'door' : 'window';
      renderOpenings();
      applyModel();
    });
    wall.addEventListener('change', () => {
      row.pinned = true;
      row.wall = wall.value as WallId;
      renderOpenings();
      applyModel();
    });
    units.addEventListener('change', () => {
      row.pinned = true;
      const count = Math.max(1, Math.round(Number(units.value)));
      if (!Number.isFinite(count)) return;
      const last = row.units[row.units.length - 1] ?? 3;
      while (row.units.length < count) row.units.push(last);
      row.units.splice(count);
      renderOpenings();
      applyModel();
    });
    remove.addEventListener('click', () => {
      const traceId = row.traceId;
      const at = rows.indexOf(row);
      if (at >= 0) rows.splice(at, 1);
      if (traceId) photos.clearTrace(traceId);
      renderOpenings();
      applyModel();
    });

    card.append(head, grid, warn);
    openingList.append(card);
  });
}

function sameOpening(row: OpeningRow, opening: TracedOpening): boolean {
  return (
    row.kind === opening.kind &&
    row.wall === opening.wall &&
    row.units.length === 1 &&
    row.units[0] === opening.width &&
    row.height === opening.height &&
    row.offset === opening.offset &&
    row.sill === opening.sill
  );
}

function applyTrace(update: TraceUpdate) {
  if (wings.length === 0) return;
  if (selection.kind !== 'wing') {
    selection = { kind: 'wing', id: wings[0].id };
    rows = wings[0].openings;
    partOpen = true;
    loadForm();
  }
  for (const key of ['width', 'depth', 'height'] as const) {
    if (update.box[key] === traced[key]) continue;
    traced[key] = update.box[key];
    if (update.box[key] !== undefined) inputs[key].value = formatFeet(update.box[key]!);
  }
  if (update.ridgeHeight !== undefined && update.ridgeHeight !== tracedRidge) {
    tracedRidge = update.ridgeHeight;
    const width = readPositive(widthInput);
    const depth = readPositive(depthInput);
    const height = readPositive(heightInput);
    if (width !== null && depth !== null && height !== null) {
      const slope = slopeSelect.value;
      const pitch = pitchFromRidge(
        {
          roof: roofSelect.value as RoofType,
          ridge: ridgeSelect.value as RidgeAxis,
          width,
          depth,
          height,
          ...(roofSelect.value === 'shed' &&
          (slope === 'front' || slope === 'back' || slope === 'left' || slope === 'right')
            ? { slope }
            : {}),
        },
        update.ridgeHeight,
      );
      if (pitch !== null) pitchInput.value = formatFeet(pitch);
    }
  }

  const incoming = new Map(update.openings.map((opening) => [opening.traceId, opening]));
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (!row.traceId || row.pinned) continue;
    if (!incoming.has(row.traceId)) rows.splice(i, 1);
  }
  let structure = openingList.childElementCount !== rows.length;
  for (const opening of update.openings) {
    const existing = rows.find((row) => row.traceId === opening.traceId);
    if (!existing) {
      rows.push({
        id: nextId(),
        pinned: false,
        traceId: opening.traceId,
        kind: opening.kind,
        wall: opening.wall,
        offset: opening.offset,
        sill: opening.sill,
        height: opening.height,
        units: [opening.width],
      });
      structure = true;
      continue;
    }
    if (existing.pinned || sameOpening(existing, opening)) continue;
    existing.kind = opening.kind;
    existing.wall = opening.wall;
    existing.offset = opening.offset;
    existing.sill = opening.sill;
    existing.height = opening.height;
    existing.units = [opening.width];
    structure = true;
  }
  if (structure) renderOpenings();
  applyModel();
}

form.addEventListener('submit', (event) => event.preventDefault());
function onShapeInput() {
  if (selection.kind === 'deck') {
    const deck = decks.find((item) => item.id === selection.id);
    if (deck) deck.rect = true;
  }
  syncDraft();
  if (selection.kind === 'deck') renderOutline();
}
for (const input of [widthInput, depthInput, planXInput, planZInput]) {
  input.addEventListener('input', onShapeInput);
}
for (const input of [
  heightInput,
  pitchInput,
  overhangInput,
  nameInput,
  riseInput,
  floorInput,
  postSizeInput,
  spacingInput,
  stairFromInput,
  stairToInput,
  stairRiseInput,
  stairTreadInput,
]) {
  input.addEventListener('input', syncDraft);
}
roofSelect.addEventListener('change', syncDraft);
ridgeSelect.addEventListener('change', syncDraft);
slopeSelect.addEventListener('change', syncDraft);
wallsInput.addEventListener('change', syncDraft);
postKindSelect.addEventListener('change', syncDraft);
headingSelect.addEventListener('change', syncDraft);
stairRailInput.addEventListener('change', syncDraft);
for (const input of Object.values(railInputs)) input.addEventListener('change', syncDraft);

required<HTMLButtonElement>('add-window').addEventListener('click', () => {
  if (selection.kind !== 'wing') select('wing', wings[0].id);
  rows.push({
    id: nextId(),
    pinned: true,
    kind: 'window',
    wall: 'front',
    offset: 0,
    sill: 3,
    units: [4],
    height: 4,
  });
  renderOpenings();
  applyModel();
});
required<HTMLButtonElement>('add-door').addEventListener('click', () => {
  if (selection.kind !== 'wing') select('wing', wings[0].id);
  rows.push({
    id: nextId(),
    pinned: true,
    kind: 'door',
    wall: 'front',
    offset: 0,
    sill: 0,
    units: [3],
    height: 7,
  });
  renderOpenings();
  applyModel();
});
required<HTMLButtonElement>('add-wing').addEventListener('click', () => {
  const wing: WingModel = {
    id: nextId(),
    name: `w${wings.length + 1}`,
    x: 0,
    z: 0,
    width: 16,
    depth: 20,
    height: 12,
    roof: 'gable',
    pitch: 6,
    ridge: 'z',
    overhang: STANDARD_OVERHANG_FT,
    openings: [],
    estimated: [],
  };
  wings.push(wing);
  select('wing', wing.id);
  applyModel();
});
required<HTMLButtonElement>('add-chimney').addEventListener('click', () => {
  const chimney: ChimneyModel = {
    id: nextId(),
    name: String(chimneys.length + 1),
    x: 0,
    z: 0,
    width: 3,
    depth: 5,
    rise: CHIMNEY_RISE_FT,
    estimated: [],
  };
  chimneys.push(chimney);
  select('chimney', chimney.id);
  applyModel();
});
required<HTMLButtonElement>('add-deck').addEventListener('click', () => {
  const deck: DeckModel = {
    id: nextId(),
    name: String(decks.length + 1),
    x: 0,
    z: 0,
    width: 12,
    depth: 10,
    rect: true,
    outline: rectOutline(0, 0, 12, 10),
    floor: 4,
    posts: 'round',
    post: 1,
    spacing: 8,
    rails: [0, 1, 2, 3],
    estimated: [],
  };
  decks.push(deck);
  select('deck', deck.id);
  applyModel();
});
required<HTMLButtonElement>('add-stair').addEventListener('click', () => {
  const flight: StairModel = {
    id: nextId(),
    name: String(stairs.length + 1),
    x: 0,
    z: 0,
    dx: 0,
    dz: 1,
    width: 4,
    from: 4,
    to: 0,
    rise: STEP_RISE_FT,
    tread: STEP_TREAD_FT,
    rails: true,
    estimated: [],
  };
  stairs.push(flight);
  select('stair', flight.id);
  applyModel();
});
required<HTMLButtonElement>('add-point').addEventListener('click', () => {
  const deck = decks.find((item) => item.id === selection.id);
  if (!deck) return;
  const last = deck.outline[deck.outline.length - 1] ?? [deck.x, deck.z];
  deck.rect = false;
  deck.outline.push([last[0] + 2, last[1]]);
  renderOutline();
  applyModel();
});
function focusHouse() {
  if (wings[0]) select('wing', wings[0].id);
  else if (planParts[0]) select('part', planParts[0].id);
  applyModel();
}

removeButton.addEventListener('click', () => {
  if (selection.kind === 'wing' || selection.kind === 'part') {
    if (wings.length + planParts.length <= 1) return;
    if (selection.kind === 'wing') {
      const at = wings.findIndex((wing) => wing.id === selection.id);
      if (at >= 0) wings.splice(at, 1);
    } else {
      const at = planParts.findIndex((item) => item.id === selection.id);
      if (at >= 0) planParts.splice(at, 1);
    }
    focusHouse();
    return;
  }
  if (selection.kind === 'chimney') {
    const at = chimneys.findIndex((item) => item.id === selection.id);
    if (at >= 0) chimneys.splice(at, 1);
  } else if (selection.kind === 'deck') {
    const at = decks.findIndex((item) => item.id === selection.id);
    if (at >= 0) decks.splice(at, 1);
  } else {
    const at = stairs.findIndex((item) => item.id === selection.id);
    if (at >= 0) stairs.splice(at, 1);
  }
  focusHouse();
});

function renderOutline() {
  const deck = decks.find((item) => item.id === selection.id);
  outlineList.replaceChildren();
  if (!deck || selection.kind !== 'deck') return;
  deck.outline.forEach((point, index) => {
    const row = document.createElement('div');
    row.className = 'outline-point';
    for (const [axis, label] of [
      [0, 'X'],
      [1, 'Z'],
    ] as const) {
      const wrap = document.createElement('label');
      wrap.textContent = `${label} ${index + 1}`;
      const input = document.createElement('input');
      input.type = 'number';
      input.step = 'any';
      input.value = formatFeet(point[axis]);
      input.setAttribute('aria-label', `Corner ${index + 1} ${label}`);
      input.addEventListener('input', () => {
        const wasRect = deck.rect;
        deck.rect = false;
        const value = Number(input.value);
        if (Number.isFinite(value)) deck.outline[index][axis] = value;
        syncDraft();
        if (wasRect) renderOutline();
      });
      wrap.append(input);
      row.append(wrap);
    }
    if (!deck.rect) {
      const rail = document.createElement('label');
      rail.className = 'outline-rail';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = deck.rails.includes(index);
      box.setAttribute('aria-label', `Rail edge ${index + 1}`);
      box.addEventListener('change', () => {
        deck.rect = false;
        deck.rails = box.checked ? [...deck.rails, index].sort((a, b) => a - b) : deck.rails.filter((edge) => edge !== index);
        syncDraft();
      });
      rail.append(box, document.createTextNode('Rail'));
      row.append(rail);
    }
    if (deck.outline.length > 3) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'opening-remove';
      remove.textContent = 'Delete corner';
      remove.addEventListener('click', () => {
        deck.rect = false;
        deck.outline.splice(index, 1);
        deck.rails = deck.rails
          .filter((edge) => edge !== index)
          .map((edge) => (edge > index ? edge - 1 : edge));
        renderOutline();
        applyModel();
      });
      row.append(remove);
    }
    outlineList.append(row);
  });
}

function currentSpec(): MassingSpec | null {
  return applied;
}

function savePlan(spec: MassingSpec) {
  void planPng(spec).then(
    (png) => downloadBlob('house-plan.png', png),
    () => {
      formError.hidden = false;
      formError.textContent = 'The plan image could not be drawn.';
    },
  );
}

exportButton.addEventListener('click', () => {
  const spec = currentSpec();
  if (!spec) return;
  download('house.obj', toMassingObj(spec, 'house.mtl'));
  setTimeout(() => download('house.mtl', toMassingMtl(spec)), 200);
  savePlan(spec);
});

exportPlanButton.addEventListener('click', () => {
  const spec = currentSpec();
  if (!spec) return;
  savePlan(spec);
});

const photos = mountPhotos(applyTrace);

const ESTIMATED_INPUTS: readonly [string, string][] = [
  ['part-name', 'name'],
  ['width', 'width'],
  ['depth', 'depth'],
  ['plan-x', 'x'],
  ['plan-z', 'z'],
  ['height', 'height'],
  ['roof', 'roof'],
  ['pitch', 'pitch'],
  ['ridge', 'ridge'],
  ['slope', 'slope'],
  ['overhang', 'overhang'],
  ['walls', 'walls'],
  ['rise', 'rise'],
  ['floor', 'floor'],
  ['post-kind', 'posts'],
  ['post-size', 'post'],
  ['spacing', 'spacing'],
  ['stair-from', 'from'],
  ['stair-to', 'to'],
  ['stair-rise', 'rise'],
  ['stair-tread', 'tread'],
  ['heading', 'dx'],
  ['stair-rail', 'rails'],
];

function selectedNote(): string | undefined {
  if (selection.kind === 'wing') return selectedWing()?.note;
  if (selection.kind === 'part') return planParts.find((item) => item.id === selection.id)?.note;
  if (selection.kind === 'chimney') return chimneys.find((item) => item.id === selection.id)?.note;
  if (selection.kind === 'deck') return decks.find((item) => item.id === selection.id)?.note;
  return stairs.find((item) => item.id === selection.id)?.note;
}

function currentEstimated(): readonly string[] {
  if (selection.kind === 'wing') return selectedWing()?.estimated ?? [];
  if (selection.kind === 'part') return planParts.find((item) => item.id === selection.id)?.estimated ?? [];
  if (selection.kind === 'chimney') return chimneys.find((item) => item.id === selection.id)?.estimated ?? [];
  if (selection.kind === 'deck') return decks.find((item) => item.id === selection.id)?.estimated ?? [];
  return stairs.find((item) => item.id === selection.id)?.estimated ?? [];
}

function paintEstimated() {
  for (const badge of document.querySelectorAll('.estimated')) badge.remove();
  const names = currentEstimated();
  for (const [id, key] of ESTIMATED_INPUTS) {
    const marked = names.includes(key) || (id === 'heading' && names.includes('dz'));
    if (!marked) continue;
    const input = document.getElementById(id);
    const label = input?.closest('label');
    if (!label) continue;
    const badge = document.createElement('span');
    badge.className = 'estimated';
    badge.textContent = 'estimated';
    label.insertBefore(badge, input);
  }
  if (names.includes('rails')) {
    const legend = document.querySelector('#rail-field legend');
    if (legend) {
      const badge = document.createElement('span');
      badge.className = 'estimated';
      badge.textContent = 'estimated';
      legend.append(badge);
    }
  }
  if (names.includes('openings')) {
    const heading = document.querySelector('#openings h2');
    if (heading) {
      const badge = document.createElement('span');
      badge.className = 'estimated';
      badge.textContent = 'estimated';
      heading.append(badge);
    }
  }
}

function wingModel(wing: SpecWing): WingModel {
  return {
    id: nextId(),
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
    walls: wing.walls,
    slope: wing.slope,
    note: wing.note,
    estimated: [...wing.estimated],
    openings: wing.openings.map((opening) => ({
      ...opening,
      units: [...opening.units],
      id: nextId(),
      pinned: true,
    })),
  };
}

function partModel(part: SpecPlanPart): PlanPartModel {
  return {
    id: nextId(),
    name: part.name,
    wall: part.wall.map((point) => [point[0], point[1]]),
    roof: part.roof.map((point) => [point[0], point[1]]),
    wallHeight: part.wallHeight,
    kind: part.kind,
    pitch: part.pitch,
    ridge: [
      [part.ridge[0][0], part.ridge[0][1]],
      [part.ridge[1][0], part.ridge[1][1]],
    ],
    ridgeHeight: part.ridgeHeight,
    gable: part.gable,
    lowHeight: part.lowHeight,
    highHeight: part.highHeight,
    apex: [part.apex[0], part.apex[1]],
    apexHeight: part.apexHeight,
    eaveHeight: part.eaveHeight,
    estimated: [...part.estimated],
    note: part.note,
  };
}

function chimneyModel(chimney: SpecChimney): ChimneyModel {
  return { id: nextId(), ...chimney, estimated: [...chimney.estimated] };
}

function deckModel(deck: SpecDeck): DeckModel {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of deck.outline) {
    minX = Math.min(minX, x);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxZ = Math.max(maxZ, z);
  }
  const width = maxX - minX;
  const depth = maxZ - minZ;
  const rect = rectOutline(minX, minZ, width, depth);
  const rectangular =
    deck.outline.length === 4 &&
    deck.outline.every((point, index) => Math.abs(point[0] - rect[index][0]) < 1e-6 && Math.abs(point[1] - rect[index][1]) < 1e-6);
  return {
    id: nextId(),
    name: deck.name,
    x: minX,
    z: minZ,
    width,
    depth,
    rect: rectangular,
    outline: deck.outline.map((point) => [point[0], point[1]]),
    floor: deck.floor,
    posts: deck.posts,
    post: deck.post,
    spacing: deck.spacing,
    rails: [...deck.rails],
    estimated: [...deck.estimated],
    note: deck.note,
  };
}

function stairModel(flight: SpecStair): StairModel {
  return {
    id: nextId(),
    name: flight.name,
    x: flight.x,
    z: flight.z,
    dx: flight.dx,
    dz: flight.dz,
    width: flight.width,
    from: flight.from,
    to: flight.to,
    rise: flight.rise,
    tread: flight.tread,
    rails: flight.rails,
    estimated: [...flight.estimated],
    note: flight.note,
  };
}

function replaceWithFile(file: HouseSpecFile) {
  lockedSpec = null;
  wings.splice(0, wings.length, ...file.wings.map(wingModel));
  planParts.splice(0, planParts.length, ...file.parts.map(partModel));
  chimneys.splice(0, chimneys.length, ...file.chimneys.map(chimneyModel));
  decks.splice(0, decks.length, ...file.decks.map(deckModel));
  stairs.splice(0, stairs.length, ...file.stairs.map(stairModel));
  partOpen = true;
  extrasOpen = false;
  if (wings[0]) selection = { kind: 'wing', id: wings[0].id };
  else if (planParts[0]) selection = { kind: 'part', id: planParts[0].id };
  rows = wings[0]?.openings ?? [];
  loadForm();
  renderOpenings();
  applyModel();
}

function setStatus(text: string) {
  specStatus.hidden = false;
  specStatus.textContent = text;
  specError.hidden = true;
}

function showSpecError(error: unknown) {
  specError.hidden = false;
  specError.textContent = error instanceof Error ? error.message : 'The spec could not be loaded.';
  specStatus.hidden = true;
}

function installFile(file: HouseSpecFile, notice: string) {
  buildMassing(specToMassing(file));
  replaceWithFile(file);
  setStatus(notice);
}

function clearSpecHash() {
  const url = new URL(location.href);
  url.hash = '';
  history.replaceState(null, '', `${url.pathname}${url.search}`);
}

function rememberSpec(file: HouseSpecFile) {
  const next = new URL(specPageUrlFromLocation(location.href, encodeSpec(file)));
  history.replaceState(null, '', `${next.pathname}${next.search}${next.hash}`);
}

function defaultFile(): HouseSpecFile {
  return parseHouseSpec({
    version: 1,
    wings: [
      {
        name: 'main',
        width: SAMPLE_HOUSE.width,
        depth: SAMPLE_HOUSE.depth,
        height: SAMPLE_HOUSE.height,
        roof: SAMPLE_HOUSE.roof,
        pitch: SAMPLE_HOUSE.pitch,
        ridge: SAMPLE_HOUSE.ridge,
        overhang: SAMPLE_HOUSE.overhang,
        openings: SAMPLE_HOUSE.openings.map((opening) => ({ ...opening, units: [...opening.units] })),
      },
    ],
  });
}

let shareJson = '';

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

required<HTMLButtonElement>('import-spec').addEventListener('click', () => {
  importError.hidden = true;
  importDialog.showModal();
});
required<HTMLButtonElement>('import-cancel').addEventListener('click', () => importDialog.close());
required<HTMLButtonElement>('import-load').addEventListener('click', () => {
  try {
    const file = parseHouseSpec(importText.value);
    installFile(file, 'Loaded the spec.');
    rememberSpec(file);
    importDialog.close();
  } catch (error) {
    importError.hidden = false;
    importError.textContent = error instanceof Error ? error.message : 'The spec could not be loaded.';
  }
});
required<HTMLInputElement>('import-file').addEventListener('change', () => {
  const file = required<HTMLInputElement>('import-file').files?.[0];
  if (!file) return;
  void file.text().then((text) => {
    importText.value = text;
  });
});
required<HTMLButtonElement>('share-spec').addEventListener('click', () => {
  if (!lockedSpec) {
    const error = pullForm();
    if (error) {
      formError.hidden = false;
      formError.textContent = error;
      return;
    }
  }
  applyModel();
  if (!applied) return;
  const file = lockedSpec ? houseSpecFromMassing(lockedSpec) : fileFromModels();
  if (!lockedSpec) rememberSpec(file);
  shareJson = houseSpecToJson(file, 2);
  shareUrlInput.value = specPageUrlFromLocation(location.href, encodeSpec(file));
  shareNote.textContent = 'The link matches the model on screen.';
  shareDialog.showModal();
});
required<HTMLButtonElement>('copy-link').addEventListener('click', () => {
  void copyText(shareUrlInput.value).then((ok) => {
    shareNote.textContent = ok ? 'Copied the link.' : 'Select the link and copy it.';
    if (!ok) shareUrlInput.select();
  });
});
required<HTMLButtonElement>('copy-json').addEventListener('click', () => {
  void copyText(shareJson).then((ok) => {
    shareNote.textContent = ok ? 'Copied the JSON.' : 'The JSON could not be copied.';
  });
});
required<HTMLButtonElement>('download-json').addEventListener('click', () => {
  download('house.json', shareJson);
  shareNote.textContent = 'Downloaded house.json.';
});
required<HTMLButtonElement>('share-close').addEventListener('click', () => shareDialog.close());
required<HTMLButtonElement>('reset-spec').addEventListener('click', () => {
  clearSpecHash();
  installFile(defaultFile(), 'Restored the default house.');
});
required<HTMLButtonElement>('refresh-model').addEventListener('click', () => applyModel());

function loadHash() {
  const encoded = readSpecHash(location.hash);
  if (encoded === null) return false;
  installFile(decodeSpecHash(location.hash), 'Loaded this house from the link.');
  return true;
}

window.addEventListener('hashchange', () => {
  if (readSpecHash(location.hash) === null) return;
  try {
    loadHash();
  } catch (error) {
    showSpecError(error);
  }
});

async function boot() {
  if (readSpecHash(location.hash) !== null) {
    try {
      loadHash();
    } catch (error) {
      showSpecError(error);
      loadForm();
      renderOpenings();
      applyModel();
    }
    return;
  }
  if (new URLSearchParams(location.search).get('house') === '95') {
    const loaded = await import('../samples/house_95x79.json');
    lockedSpec = parseMassing(loaded.default);
  }
  loadForm();
  renderOpenings();
  applyModel();
}

boot().catch((error: unknown) => {
  formError.hidden = false;
  formError.textContent = error instanceof Error ? error.message : 'The house file did not load.';
});
