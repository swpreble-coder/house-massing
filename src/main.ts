import { CM_PER_FOOT, formatNumber } from './geometry/box';
import {
  eaveEdgeHeight,
  effectiveRidge,
  houseExtents,
  openingFits,
  ridgeHeightOf,
  type HouseSpec,
  type OpeningSpec,
  type RidgeAxis,
  type RoofType,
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
import {
  blankPart,
  createModel,
  refreshModel,
  type PartDraft,
  type PartField,
} from './measure/createModel';
import { formatFeet } from './measure/scale';
import { planSheet } from './plan/sheet';
import { planSvg } from './plan/svg';
import { mountCheck } from './checkView';
import { mountPhotos } from './photos';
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
const overhangInput = required<HTMLInputElement>('overhang');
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
const viewCaption = required<HTMLParagraphElement>('view-caption');
const partFields = required<HTMLDivElement>('part-fields');
const modelEmpty = required<HTMLParagraphElement>('model-empty');
const modelDirty = required<HTMLParagraphElement>('model-dirty');
const createError = required<HTMLParagraphElement>('create-error');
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

const CARDINAL_EDGE: Record<DeckEdge, number> = { front: 0, right: 1, back: 2, left: 3 };

const preview = mountPreview(required<HTMLDivElement>('viewport'));
const photoCheck = mountCheck(preview);
let lockedSpec: ReturnType<typeof parseMassing> | null = null;
let builtSpec: MassingSpec | null = null;
let seq = 0;

interface OpeningRow extends Omit<OpeningSpec, 'units'> {
  id: string;
  units: number[];
  offsetDefault?: boolean;
  sillDefault?: boolean;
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
  defaults: Set<PartField>;
}

interface ChimneyModel {
  id: string;
  name: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  rise: number;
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
}

type PartKind = 'wing' | 'chimney' | 'deck' | 'stair';

const wings: WingModel[] = [];
const chimneys: ChimneyModel[] = [];
const decks: DeckModel[] = [];
const stairs: StairModel[] = [];
let selection: { kind: PartKind; id: string } | null = null;
let rows: OpeningRow[] = [];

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

function selectedWing(): WingModel {
  const wing = wings.find((item) => item.id === selection?.id);
  if (!wing) throw new Error('no wing selected');
  return wing;
}

function markDirty() {
  modelDirty.hidden = false;
}

function clearDirty() {
  modelDirty.hidden = true;
}

function draftToWing(draft: PartDraft): WingModel {
  return {
    id: nextId(),
    name: draft.name,
    x: draft.x,
    z: draft.z,
    width: draft.width,
    depth: draft.depth,
    height: draft.height,
    roof: draft.roof,
    pitch: draft.pitch,
    ridge: draft.ridge,
    overhang: draft.overhang,
    defaults: new Set(draft.defaults),
    openings: draft.openings.map((row) => ({
      id: nextId(),
      kind: row.opening.kind,
      wall: row.opening.wall,
      offset: row.opening.offset,
      sill: row.opening.sill,
      height: row.opening.height,
      units: [...row.opening.units],
      offsetDefault: !row.offsetMeasured,
      sillDefault: !row.sillMeasured,
    })),
  };
}

function toDraft(wing: WingModel): PartDraft {
  return {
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
    defaults: [...wing.defaults],
    openings: wing.openings.map((row) => ({
      opening: {
        kind: row.kind,
        wall: row.wall,
        offset: row.offset,
        sill: row.sill,
        height: row.height,
        units: row.units,
      },
      offsetMeasured: !row.offsetDefault,
      sillMeasured: !row.sillDefault,
    })),
  };
}

function markField(input: HTMLElement, on: boolean) {
  const mark = input.closest('label')?.querySelector<HTMLElement>('.source-mark');
  if (mark) mark.hidden = !on;
}

function markSources() {
  const wing = selection?.kind === 'wing' ? selectedWing() : null;
  const fields: [HTMLElement, PartField][] = [
    [widthInput, 'width'],
    [depthInput, 'depth'],
    [planXInput, 'x'],
    [planZInput, 'z'],
    [heightInput, 'height'],
    [roofSelect, 'roof'],
    [pitchInput, 'pitch'],
    [ridgeSelect, 'ridge'],
    [overhangInput, 'overhang'],
  ];
  for (const [input, field] of fields) markField(input, wing?.defaults.has(field) ?? false);
}

function commitSelection(): boolean {
  if (!selection) return true;
  const error = pullForm();
  if (!error) {
    formError.hidden = true;
    return true;
  }
  formError.hidden = false;
  formError.textContent = error;
  return false;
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
  };
}

function massingFromModels(): MassingSpec {
  return {
    ...refreshModel(wings.map(toDraft)),
    chimneys: chimneys.map((chimney) => ({
      name: chimney.name,
      x: chimney.x,
      z: chimney.z,
      width: chimney.width,
      depth: chimney.depth,
      rise: chimney.rise,
    })),
    decks: decks.map((deck) => ({
      name: deck.name,
      outline: deck.outline.map((point) => [point[0], point[1]] as PlanPoint),
      floor: deck.floor,
      posts: deck.posts,
      post: deck.post,
      spacing: deck.spacing,
      rails: deck.rails,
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
    })),
  };
}

function pullForm(): string | null {
  if (!selection) return 'Add a part or create a model.';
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
  if (roof === 'hip') wing.ridge = effectiveRidge(asHouse(wing));
  ridgeSelect.value = wing.ridge;
  return null;
}

function pullChimney(x: number, z: number, width: number, depth: number): string | null {
  const current = selection;
  if (!current) return 'Choose a chimney.';
  const rise = readNonNegative(riseInput);
  if (rise === null) return 'Enter how far the chimney rises above the roof.';
  const chimney = chimneys.find((item) => item.id === current.id);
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
  const current = selection;
  if (!current) return 'Choose a deck.';
  const floor = readPositive(floorInput);
  const post = readPositive(postSizeInput);
  const spacing = readPositive(spacingInput);
  if (floor === null) return 'Enter a floor height greater than zero.';
  if (post === null || spacing === null) return 'Enter a post size and spacing greater than zero.';
  const deck = decks.find((item) => item.id === current.id);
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
  const current = selection;
  if (!current) return 'Choose a flight of stairs.';
  const width = readPositive(widthInput);
  const from = readPositive(stairFromInput);
  const to = readNonNegative(stairToInput);
  const rise = readPositive(stairRiseInput);
  const tread = readPositive(stairTreadInput);
  if (width === null) return 'Enter a stair width greater than zero.';
  if (from === null || to === null || from <= to) return 'Stairs step down from a higher level.';
  if (rise === null || tread === null) return 'Enter a rise and a tread greater than zero.';
  const flight = stairs.find((item) => item.id === current.id);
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

function showFields(kind: PartKind | null) {
  partFields.hidden = kind === null;
  if (kind === null) return;
  const wing = kind === 'wing';
  const chimney = kind === 'chimney';
  const deck = kind === 'deck';
  const stair = kind === 'stair';
  const deckModel = deck ? decks.find((item) => item.id === selection?.id) : undefined;
  const fields: [string, boolean][] = [
    ['depth-field', !stair],
    ['height-field', wing],
    ['roof-field', wing],
    ['pitch-field', wing],
    ['ridge-field', wing],
    ['overhang-field', wing],
    ['openings', wing],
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
  const current = selection;
  if (!current) return;
  if (current.kind === 'wing') {
    const wing = selectedWing();
    nameInput.value = wing.name;
    planXInput.value = formatFeet(wing.x);
    planZInput.value = formatFeet(wing.z);
    widthInput.value = formatFeet(wing.width);
    depthInput.value = formatFeet(wing.depth);
    heightInput.value = formatFeet(wing.height);
    roofSelect.value = wing.roof;
    pitchInput.value = formatFeet(wing.pitch);
    ridgeSelect.value = wing.ridge;
    overhangInput.value = formatFeet(wing.overhang);
    return;
  }
  if (current.kind === 'chimney') {
    const chimney = chimneys.find((item) => item.id === current.id) ?? chimneys[0];
    nameInput.value = chimney.name;
    planXInput.value = formatFeet(chimney.x);
    planZInput.value = formatFeet(chimney.z);
    widthInput.value = formatFeet(chimney.width);
    depthInput.value = formatFeet(chimney.depth);
    riseInput.value = formatFeet(chimney.rise);
    return;
  }
  if (current.kind === 'stair') {
    const flight = stairs.find((item) => item.id === current.id) ?? stairs[0];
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
    return;
  }
  const deck = decks.find((item) => item.id === current.id) ?? decks[0];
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
}

function select(kind: PartKind, id: string) {
  if (selection && (selection.kind !== kind || selection.id !== id) && !commitSelection()) {
    renderParts();
    return;
  }
  selection = { kind, id };
  if (kind === 'wing') {
    rows = selectedWing().openings;
    renderOpenings();
  }
  loadForm();
  showFields(kind);
  markSources();
  renderParts();
  if (kind === 'deck') renderOutline();
}

function partMeta(kind: PartKind, id: string): string {
  if (kind === 'wing') {
    const wing = wings.find((item) => item.id === id);
    if (!wing) return '';
    return `${formatNumber(wing.width)} × ${formatNumber(wing.depth)} × ${formatNumber(wing.height)} ft`;
  }
  if (kind === 'chimney') return 'Chimney';
  if (kind === 'deck') return 'Deck';
  return 'Stairs';
}

function renderParts() {
  document.getElementById('model')?.append(partFields);
  partList.replaceChildren();
  modelEmpty.hidden = wings.length + chimneys.length + decks.length + stairs.length > 0;
  const add = (kind: PartKind, id: string, title: string) => {
    const block = document.createElement('div');
    block.className = 'part-block';
    const details = document.createElement('details');
    details.open = selection?.kind === kind && selection.id === id;
    const summary = document.createElement('summary');
    const name = document.createElement('span');
    name.textContent = title;
    const meta = document.createElement('span');
    meta.className = 'part-meta';
    meta.textContent = partMeta(kind, id);
    summary.append(name, meta);
    summary.addEventListener('click', (event) => {
      event.preventDefault();
      select(kind, id);
    });
    const body = document.createElement('div');
    details.append(summary, body);
    if (details.open) body.append(partFields);
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'part-remove';
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label', `Remove ${title}`);
    remove.addEventListener('click', () => removePart(kind, id));
    block.append(details, remove);
    partList.append(block);
  };
  for (const wing of wings) add('wing', wing.id, wing.name);
  for (const chimney of chimneys) add('chimney', chimney.id, `Chimney ${chimney.name}`);
  for (const deck of decks) add('deck', deck.id, `Deck ${deck.name}`);
  for (const flight of stairs) add('stair', flight.id, `Stairs ${flight.name}`);
}

function refresh() {
  if (!selection) {
    showFields(null);
    renderParts();
    if (!lockedSpec) {
      formError.hidden = true;
      setExports(false);
      viewCaption.textContent = 'No model yet.';
      exportNote.textContent = '';
      clearDirty();
      return;
    }
  } else {
    showFields(selection.kind);
  }
  if (selection?.kind === 'wing') {
    pitchInput.disabled = roofSelect.value === 'flat';
    ridgeSelect.disabled = roofSelect.value === 'flat' || roofSelect.value === 'hip';
  }
  const error = lockedSpec ? null : pullForm();
  renderParts();
  if (error) {
    formError.hidden = false;
    formError.textContent = error;
    setExports(false);
    return;
  }

  const spec = lockedSpec ?? massingFromModels();
  let mesh;
  try {
    mesh = buildMassing(spec);
  } catch (caught) {
    formError.hidden = false;
    formError.textContent = caught instanceof Error ? caught.message : 'The house could not be built.';
    setExports(false);
    return;
  }

  formError.hidden = true;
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

  clearDirty();
  builtSpec = spec;
  preview.setMassing(spec);
  photoCheck.setSpec(spec);
  const current = selection;
  if (!current) return;

  if (current.kind === 'wing') {
    const wing = selectedWing();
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
  } else if (current.kind === 'chimney') {
    const chimney = chimneys.find((row) => row.id === current.id);
    if (chimney) {
      if (!lockedSpec) viewCaption.textContent = `Chimney ${chimney.name}, ${formatNumber(chimney.width)} × ${formatNumber(chimney.depth)} ft`;
      roofReadout.textContent = `${formatNumber(chimney.rise)} ft above the highest roof under it.`;
    }
  } else if (current.kind === 'deck') {
    const deck = decks.find((row) => row.id === current.id);
    if (deck) {
      if (!lockedSpec) viewCaption.textContent = `Deck ${deck.name}, floor at ${formatNumber(deck.floor)} ft`;
      roofReadout.textContent = `Slab ${formatNumber(DECK_THICKNESS_FT)} ft thick. ${deck.outline.length} corners. Railing ${formatNumber(RAILING_HEIGHT_FT)} ft on ${deck.rails.length} edge${deck.rails.length === 1 ? '' : 's'}.`;
    }
  } else {
    const flight = stairs.find((row) => row.id === current.id);
    if (flight) {
      const count = Math.ceil((flight.from - flight.to) / flight.rise - 1e-9);
      if (!lockedSpec) {
        viewCaption.textContent = `Stairs ${flight.name}, ${count} steps from ${formatNumber(flight.from)} ft to ${formatNumber(flight.to)} ft`;
      }
      roofReadout.textContent = `Rise ${formatNumber(flight.rise)} ft, tread ${formatNumber(flight.tread)} ft, ${formatNumber(flight.width)} ft wide.`;
    }
  }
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
        const value = Number(input.value);
        if (!Number.isFinite(value)) return;
        row.units[index] = value;
        markDirty();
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
      if ((key === 'offset' && row.offsetDefault) || (key === 'sill' && row.sillDefault)) {
        const mark = document.createElement('span');
        mark.className = 'source-mark';
        mark.textContent = 'default, not measured';
        wrap.append(mark);
      }
      wrap.append(input);
      grid.append(wrap);
      input.addEventListener('input', () => {
        const value = Number(input.value);
        if (!Number.isFinite(value)) return;
        if (key === 'height' || key === 'offset' || key === 'sill') row[key] = value;
        if (key === 'offset') row.offsetDefault = false;
        if (key === 'sill') row.sillDefault = false;
        wrap.querySelector('.source-mark')?.remove();
        markDirty();
      });
    }

    const warn = document.createElement('p');
    warn.className = 'opening-warn';
    warn.dataset.warn = row.id;
    warn.hidden = true;
    warn.textContent = 'This opening sits outside the wall, so it is left out of the file.';

    kind.addEventListener('change', () => {
      row.kind = kind.value === 'door' ? 'door' : 'window';
      if (row.kind === 'door') row.sill = 0;
      renderOpenings();
      markDirty();
    });
    wall.addEventListener('change', () => {
      row.wall = wall.value as WallId;
      renderOpenings();
      markDirty();
    });
    units.addEventListener('change', () => {
      const count = Math.max(1, Math.round(Number(units.value)));
      if (!Number.isFinite(count)) return;
      const last = row.units[row.units.length - 1] ?? 3;
      while (row.units.length < count) row.units.push(last);
      row.units.splice(count);
      renderOpenings();
      markDirty();
    });
    remove.addEventListener('click', () => {
      const at = rows.indexOf(row);
      if (at >= 0) rows.splice(at, 1);
      renderOpenings();
      markDirty();
    });

    card.append(head, grid, warn);
    openingList.append(card);
  });
}

function saveEdits(field: PartField | null, shape = false) {
  const current = selection;
  if (!current) return;
  if (shape && current.kind === 'deck') {
    const deck = decks.find((item) => item.id === current.id);
    if (deck) deck.rect = true;
  }
  const error = pullForm();
  markDirty();
  if (error) {
    formError.hidden = false;
    formError.textContent = error;
    return;
  }
  formError.hidden = true;
  if (field && current.kind === 'wing') {
    selectedWing().defaults.delete(field);
    markSources();
  }
  if (shape && current.kind === 'deck') renderOutline();
}

for (const [input, field] of [
  [widthInput, 'width'],
  [depthInput, 'depth'],
  [planXInput, 'x'],
  [planZInput, 'z'],
] as const) {
  input.addEventListener('input', () => saveEdits(field, true));
}
for (const [input, field] of [
  [heightInput, 'height'],
  [pitchInput, 'pitch'],
  [overhangInput, 'overhang'],
] as const) {
  input.addEventListener('input', () => saveEdits(field));
}
nameInput.addEventListener('input', () => saveEdits(null));
for (const input of [
  riseInput,
  floorInput,
  postSizeInput,
  spacingInput,
  stairFromInput,
  stairToInput,
  stairRiseInput,
  stairTreadInput,
]) {
  input.addEventListener('input', () => saveEdits(null));
}
roofSelect.addEventListener('change', () => saveEdits('roof'));
ridgeSelect.addEventListener('change', () => saveEdits('ridge'));
postKindSelect.addEventListener('change', () => saveEdits(null));
headingSelect.addEventListener('change', () => saveEdits(null));
stairRailInput.addEventListener('change', () => saveEdits(null));
for (const input of Object.values(railInputs)) input.addEventListener('change', () => saveEdits(null));

required<HTMLButtonElement>('add-window').addEventListener('click', () => {
  if (selection?.kind !== 'wing') return;
  rows.push({
    id: nextId(),
    kind: 'window',
    wall: 'front',
    offset: 0,
    sill: 3,
    units: [4],
    height: 4,
  });
  renderOpenings();
  markDirty();
});
required<HTMLButtonElement>('add-door').addEventListener('click', () => {
  if (selection?.kind !== 'wing') return;
  rows.push({
    id: nextId(),
    kind: 'door',
    wall: 'front',
    offset: 0,
    sill: 0,
    units: [3],
    height: 7,
  });
  renderOpenings();
  markDirty();
});
required<HTMLButtonElement>('add-wing').addEventListener('click', () => {
  if (!commitSelection()) return;
  const name = wings.some((wing) => wing.name.toLowerCase() === 'main') ? `Wing ${wings.length + 1}` : 'Main';
  const x = wings.reduce((sum, wing) => sum + wing.width, 0);
  const wing = draftToWing(blankPart(name, x, 0));
  wings.push(wing);
  markDirty();
  select('wing', wing.id);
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
  };
  chimneys.push(chimney);
  markDirty();
  select('chimney', chimney.id);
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
  };
  decks.push(deck);
  markDirty();
  select('deck', deck.id);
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
  };
  stairs.push(flight);
  markDirty();
  select('stair', flight.id);
});
required<HTMLButtonElement>('add-point').addEventListener('click', () => {
  const current = selection;
  if (current?.kind !== 'deck') return;
  const deck = decks.find((item) => item.id === current.id);
  if (!deck) return;
  const last = deck.outline[deck.outline.length - 1] ?? [deck.x, deck.z];
  deck.rect = false;
  deck.outline.push([last[0] + 2, last[1]]);
  renderOutline();
  markDirty();
});

function focusPart(kind: PartKind, id: string) {
  selection = { kind, id };
  if (kind === 'wing') {
    rows = selectedWing().openings;
    renderOpenings();
  }
  loadForm();
  showFields(kind);
  markSources();
  renderParts();
  if (kind === 'deck') renderOutline();
}

function removePart(kind: PartKind, id: string) {
  const removingSelection = selection?.kind === kind && selection.id === id;
  if (!removingSelection && !commitSelection()) return;
  if (kind === 'wing') {
    const at = wings.findIndex((wing) => wing.id === id);
    if (at >= 0) wings.splice(at, 1);
  } else if (kind === 'chimney') {
    const at = chimneys.findIndex((item) => item.id === id);
    if (at >= 0) chimneys.splice(at, 1);
  } else if (kind === 'deck') {
    const at = decks.findIndex((item) => item.id === id);
    if (at >= 0) decks.splice(at, 1);
  } else {
    const at = stairs.findIndex((item) => item.id === id);
    if (at >= 0) stairs.splice(at, 1);
  }
  markDirty();
  if (!removingSelection && selection) {
    renderParts();
    return;
  }
  const nextWing = wings[0];
  const nextChimney = chimneys[0];
  const nextDeck = decks[0];
  const nextStair = stairs[0];
  if (nextWing) focusPart('wing', nextWing.id);
  else if (nextChimney) focusPart('chimney', nextChimney.id);
  else if (nextDeck) focusPart('deck', nextDeck.id);
  else if (nextStair) focusPart('stair', nextStair.id);
  else {
    selection = null;
    rows = [];
    showFields(null);
    renderParts();
  }
}

function renderOutline() {
  outlineList.replaceChildren();
  const current = selection;
  if (current?.kind !== 'deck') return;
  const deck = decks.find((item) => item.id === current.id);
  if (!deck) return;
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
        markDirty();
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
        markDirty();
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
        markDirty();
      });
      row.append(remove);
    }
    outlineList.append(row);
  });
}

function currentSpec(): MassingSpec | null {
  return lockedSpec ?? builtSpec;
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

const photos = mountPhotos();

function createFromTraces() {
  const parts = createModel(photos.snapshot());
  if (parts.length === 0) {
    createError.hidden = false;
    createError.textContent = 'Assign a scaled line to a part before creating a model.';
    return;
  }
  createError.hidden = true;
  wings.splice(0, wings.length, ...parts.map(draftToWing));
  const first = wings[0];
  selection = { kind: 'wing', id: first.id };
  rows = first.openings;
  renderOpenings();
  loadForm();
  showFields('wing');
  markSources();
  renderParts();
  refresh();
}

required<HTMLButtonElement>('create-model').addEventListener('click', createFromTraces);
required<HTMLButtonElement>('refresh-model').addEventListener('click', () => refresh());

async function boot() {
  if (new URLSearchParams(location.search).get('house') === '95') {
    const loaded = await import('../samples/house_95x79.json');
    lockedSpec = parseMassing(loaded.default);
  }
  showFields(null);
  renderParts();
  refresh();
}

boot().catch((error: unknown) => {
  formError.hidden = false;
  formError.textContent = error instanceof Error ? error.message : 'The house file did not load.';
});
