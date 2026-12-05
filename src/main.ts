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
  type WallId,
} from './geometry/house';
import {
  CHIMNEY_RISE_FT,
  DECK_THICKNESS_FT,
  RAILING_HEIGHT_FT,
  buildMassing,
  isPlainHouse,
  meshBounds,
  toMassingMtl,
  toMassingObj,
  wallFootprint,
  type DeckEdge,
  type MassingSpec,
  type PostKind,
  type WingSpec,
} from './geometry/massing';
import { formatFeet, type BoxDimensions } from './measure/scale';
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
const removeButton = required<HTMLButtonElement>('remove-part');
const viewCaption = required<HTMLParagraphElement>('view-caption');
const form = required<HTMLFormElement>('dims');
const railInputs = Object.fromEntries(
  [...document.querySelectorAll<HTMLInputElement>('#rail-field .rail')].map((input) => [input.value, input]),
) as Record<DeckEdge, HTMLInputElement>;

const preview = mountPreview(required<HTMLDivElement>('viewport'));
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
  floor: number;
  posts: PostKind;
  post: number;
  spacing: number;
  rails: DeckEdge[];
}

type PartKind = 'wing' | 'chimney' | 'deck';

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
  },
];
const chimneys: ChimneyModel[] = [];
const decks: DeckModel[] = [];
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

function selectedWing(): WingModel {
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
      height: row.height,
      units: row.units,
    })),
  };
}

function wingSpec(wing: WingModel): WingSpec {
  return { name: wing.name, x: wing.x, z: wing.z, ...asHouse(wing) };
}

function massingFromModels(): MassingSpec {
  return {
    wings: wings.map(wingSpec),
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
      x: deck.x,
      z: deck.z,
      width: deck.width,
      depth: deck.depth,
      floor: deck.floor,
      posts: deck.posts,
      post: deck.post,
      spacing: deck.spacing,
      rails: deck.rails,
    })),
  };
}

function pullForm(): string | null {
  const x = readFinite(planXInput);
  const z = readFinite(planZInput);
  const width = readPositive(widthInput);
  const depth = readPositive(depthInput);
  if (x === null || z === null) return 'Enter a plan position.';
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
  deck.x = x;
  deck.z = z;
  deck.width = width;
  deck.depth = depth;
  deck.floor = floor;
  deck.posts = postKindSelect.value === 'round' ? 'round' : 'square';
  deck.post = post;
  deck.spacing = spacing;
  deck.rails = (['front', 'back', 'left', 'right'] as const).filter((edge) => railInputs[edge].checked);
  return null;
}

function showFields(kind: PartKind) {
  const wing = kind === 'wing';
  const chimney = kind === 'chimney';
  const deck = kind === 'deck';
  const fields: [string, boolean][] = [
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
    ['rail-field', deck],
  ];
  for (const [id, on] of fields) required<HTMLElement>(id).hidden = !on;
}

function loadForm() {
  if (selection.kind === 'wing') {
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
  if (selection.kind === 'chimney') {
    const chimney = chimneys.find((item) => item.id === selection.id) ?? chimneys[0];
    nameInput.value = chimney.name;
    planXInput.value = formatFeet(chimney.x);
    planZInput.value = formatFeet(chimney.z);
    widthInput.value = formatFeet(chimney.width);
    depthInput.value = formatFeet(chimney.depth);
    riseInput.value = formatFeet(chimney.rise);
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
  for (const edge of ['front', 'back', 'left', 'right'] as const) {
    railInputs[edge].checked = deck.rails.includes(edge);
  }
}

function select(kind: PartKind, id: string) {
  selection = { kind, id };
  if (kind === 'wing') {
    rows = selectedWing().openings;
    renderOpenings();
  }
  loadForm();
  refresh();
}

function renderParts() {
  partList.replaceChildren();
  const add = (kind: PartKind, id: string, label: string) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'part-select';
    button.textContent = label;
    button.setAttribute('aria-pressed', String(selection.kind === kind && selection.id === id));
    button.addEventListener('click', () => select(kind, id));
    partList.append(button);
  };
  for (const wing of wings) add('wing', wing.id, `Wing ${wing.name}`);
  for (const chimney of chimneys) add('chimney', chimney.id, `Chimney ${chimney.name}`);
  for (const deck of decks) add('deck', deck.id, `Deck ${deck.name}`);
  removeButton.disabled = selection.kind === 'wing' && wings.length === 1;
}

function refresh() {
  showFields(selection.kind);
  if (selection.kind === 'wing') {
    pitchInput.disabled = roofSelect.value === 'flat';
    ridgeSelect.disabled = roofSelect.value === 'flat' || roofSelect.value === 'hip';
  }
  const error = pullForm();
  renderParts();
  if (error) {
    formError.hidden = false;
    formError.textContent = error;
    exportButton.disabled = true;
    return;
  }

  const spec = massingFromModels();
  let mesh;
  try {
    mesh = buildMassing(spec);
  } catch (caught) {
    formError.hidden = false;
    formError.textContent = caught instanceof Error ? caught.message : 'The house could not be built.';
    exportButton.disabled = true;
    return;
  }

  formError.hidden = true;
  exportButton.disabled = false;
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

  if (selection.kind === 'wing') {
    const wing = selectedWing();
    const house = asHouse(wing);
    const roofName = wing.roof === 'flat' ? 'flat roof' : `${formatNumber(wing.pitch)}/12 ${wing.roof}`;
    viewCaption.textContent = `${formatNumber(wing.width)} ft wide × ${formatNumber(wing.depth)} ft deep × ${formatNumber(wing.height)} ft walls, ${roofName}`;
    const ridgeNote = wing.roof === 'hip' ? ' Hip ridge runs along the longer side.' : '';
    const skipped = mesh.skipped.length
      ? ` ${mesh.skipped.length} opening${mesh.skipped.length === 1 ? '' : 's'} sit outside a wall and are left out.`
      : '';
    roofReadout.textContent = `Ridge ${formatNumber(ridgeHeightOf(house))} ft. Eave edge ${formatNumber(eaveEdgeHeight(house))} ft.${ridgeNote}${skipped}`;
    markOpenings(wing);
  } else if (selection.kind === 'chimney') {
    const chimney = spec.chimneys[chimneys.findIndex((row) => row.id === selection.id)];
    viewCaption.textContent = `Chimney ${chimney.name}, ${formatNumber(chimney.width)} × ${formatNumber(chimney.depth)} ft`;
    roofReadout.textContent = `${formatNumber(chimney.rise)} ft above the highest roof under it.`;
  } else {
    const deck = spec.decks[decks.findIndex((row) => row.id === selection.id)];
    viewCaption.textContent = `Deck ${deck.name}, floor at ${formatNumber(deck.floor)} ft`;
    roofReadout.textContent = `Slab ${formatNumber(DECK_THICKNESS_FT)} ft thick. Railing ${formatNumber(RAILING_HEIGHT_FT)} ft on ${deck.rails.length} edge${deck.rails.length === 1 ? '' : 's'}.`;
  }
  preview.setMassing(spec);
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

function download(filename: string, contents: string) {
  const blob = new Blob([contents], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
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
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'opening-remove';
    remove.textContent = 'Remove';
    head.append(kind, wall, remove);

    const grid = document.createElement('div');
    grid.className = 'opening-grid';
    const countWrap = document.createElement('label');
    countWrap.textContent = 'Units';
    const count = document.createElement('input');
    count.type = 'number';
    count.min = '1';
    count.step = '1';
    count.value = String(row.units.length);
    count.setAttribute('aria-label', `${legend(row)} units`);
    countWrap.append(count);
    grid.append(countWrap);

    row.units.forEach((unit, index) => {
      const wrap = document.createElement('label');
      const label = row.units.length === 1 ? 'Width' : `Unit ${index + 1}`;
      wrap.textContent = label;
      const input = document.createElement('input');
      input.type = 'number';
      input.step = 'any';
      input.min = '0';
      input.value = formatFeet(unit);
      input.setAttribute('aria-label', `${legend(row)} ${label.toLowerCase()}`);
      wrap.append(input);
      grid.append(wrap);
      input.addEventListener('input', () => {
        pin();
        const value = Number(input.value);
        if (!Number.isFinite(value)) return;
        row.units[index] = value;
        refresh();
      });
    });

    const fields: [keyof OpeningSpec, string][] = [
      ['height', 'Height'],
      ['offset', 'From left'],
      ['sill', 'Sill'],
    ];
    const inputsByName = new Map<string, HTMLInputElement>();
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
      inputsByName.set(key, input);
    }

    const warn = document.createElement('p');
    warn.className = 'opening-warn';
    warn.dataset.warn = row.id;
    warn.hidden = true;
    warn.textContent = 'This opening sits outside the wall, so it is left out of the file.';

    const pin = () => {
      row.pinned = true;
    };
    count.addEventListener('input', () => {
      const next = Math.round(Number(count.value));
      if (!Number.isFinite(next) || next < 1) return;
      pin();
      const last = row.units[row.units.length - 1] ?? 3;
      while (row.units.length < next) row.units.push(last);
      row.units.splice(next);
      renderOpenings();
      refresh();
    });
    kind.addEventListener('change', () => {
      pin();
      row.kind = kind.value === 'door' ? 'door' : 'window';
      renderOpenings();
      refresh();
    });
    wall.addEventListener('change', () => {
      pin();
      row.wall = wall.value as WallId;
      renderOpenings();
      refresh();
    });
    for (const [key, input] of inputsByName) {
      input.addEventListener('input', () => {
        pin();
        const value = Number(input.value);
        if (!Number.isFinite(value)) return;
        if (key === 'height' || key === 'offset' || key === 'sill') {
          row[key] = value;
        }
        refresh();
      });
    }
    remove.addEventListener('click', () => {
      const traceId = row.traceId;
      const at = rows.indexOf(row);
      if (at >= 0) rows.splice(at, 1);
      if (traceId) photos.clearTrace(traceId);
      renderOpenings();
      refresh();
    });

    card.append(head, grid, warn);
    openingList.append(card);
  });
}

function groupFromTrace(opening: TracedOpening): Omit<OpeningRow, 'id' | 'pinned'> {
  return {
    traceId: opening.traceId,
    kind: opening.kind,
    wall: opening.wall,
    offset: opening.offset,
    sill: opening.sill,
    height: opening.height,
    units: [opening.width],
  };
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
  if (selection.kind !== 'wing') {
    selection = { kind: 'wing', id: wings[0].id };
    rows = wings[0].openings;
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
      const pitch = pitchFromRidge(
        {
          roof: roofSelect.value as RoofType,
          ridge: ridgeSelect.value as RidgeAxis,
          width,
          depth,
          height,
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
      rows.push({ ...groupFromTrace(opening), id: nextId(), pinned: false });
      structure = true;
      continue;
    }
    if (existing.pinned || sameOpening(existing, opening)) continue;
    Object.assign(existing, groupFromTrace(opening));
    structure = true;
  }
  if (structure) renderOpenings();
  refresh();
}

form.addEventListener('submit', (event) => event.preventDefault());
for (const input of [
  widthInput,
  depthInput,
  heightInput,
  pitchInput,
  overhangInput,
  planXInput,
  planZInput,
  nameInput,
  riseInput,
  floorInput,
  postSizeInput,
  spacingInput,
]) {
  input.addEventListener('input', refresh);
}
roofSelect.addEventListener('change', refresh);
ridgeSelect.addEventListener('change', refresh);
postKindSelect.addEventListener('change', refresh);
for (const input of Object.values(railInputs)) input.addEventListener('change', refresh);

required<HTMLButtonElement>('add-window').addEventListener('click', () => {
  if (selection.kind !== 'wing') select('wing', wings[0].id);
  rows.push({
    id: nextId(),
    pinned: true,
    kind: 'window',
    wall: 'front',
    offset: 0,
    sill: 3,
    height: 4,
    units: [4],
  });
  renderOpenings();
  refresh();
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
    height: 7,
    units: [3],
  });
  renderOpenings();
  refresh();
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
  };
  wings.push(wing);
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
    floor: 4,
    posts: 'round',
    post: 1,
    spacing: 8,
    rails: ['front', 'back', 'left', 'right'],
  };
  decks.push(deck);
  select('deck', deck.id);
});
removeButton.addEventListener('click', () => {
  if (selection.kind === 'wing') {
    if (wings.length === 1) return;
    const at = wings.findIndex((wing) => wing.id === selection.id);
    if (at >= 0) wings.splice(at, 1);
    select('wing', wings[0].id);
    return;
  }
  if (selection.kind === 'chimney') {
    const at = chimneys.findIndex((item) => item.id === selection.id);
    if (at >= 0) chimneys.splice(at, 1);
  } else {
    const at = decks.findIndex((item) => item.id === selection.id);
    if (at >= 0) decks.splice(at, 1);
  }
  select('wing', wings[0].id);
});

exportButton.addEventListener('click', () => {
  if (pullForm()) return;
  const spec = massingFromModels();
  try {
    buildMassing(spec);
  } catch {
    return;
  }
  download('house.obj', toMassingObj(spec, 'house.mtl'));
  setTimeout(() => download('house.mtl', toMassingMtl(spec)), 200);
});

const photos = mountPhotos(applyTrace);
loadForm();
renderOpenings();
refresh();
