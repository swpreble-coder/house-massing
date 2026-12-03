import { CM_PER_FOOT, formatNumber } from './geometry/box';
import {
  SAMPLE_HOUSE,
  buildHouse,
  eaveEdgeHeight,
  effectiveRidge,
  houseExtents,
  openingFits,
  pitchFromRidge,
  ridgeHeightOf,
  toHouseMtl,
  toHouseObj,
  type HouseSpec,
  type OpeningSpec,
  type RidgeAxis,
  type RoofType,
  type WallId,
} from './geometry/house';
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
const roofReadout = required<HTMLParagraphElement>('roof-readout');
const openingList = required<HTMLDivElement>('opening-list');
const exportNote = required<HTMLParagraphElement>('export-note');
const formError = required<HTMLParagraphElement>('form-error');
const exportButton = required<HTMLButtonElement>('export');
const viewCaption = required<HTMLParagraphElement>('view-caption');
const form = required<HTMLFormElement>('dims');

widthInput.value = String(SAMPLE_HOUSE.width);
depthInput.value = String(SAMPLE_HOUSE.depth);
heightInput.value = String(SAMPLE_HOUSE.height);
roofSelect.value = SAMPLE_HOUSE.roof;
pitchInput.value = String(SAMPLE_HOUSE.pitch);
ridgeSelect.value = SAMPLE_HOUSE.ridge;
overhangInput.value = String(SAMPLE_HOUSE.overhang);

const preview = mountPreview(required<HTMLDivElement>('viewport'));
const inputs = { width: widthInput, depth: depthInput, height: heightInput };
const traced: BoxDimensions = {};
let tracedRidge: number | undefined;
let seq = 0;

interface OpeningRow extends OpeningSpec {
  id: string;
  traceId?: string;
  pinned: boolean;
}

const rows: OpeningRow[] = SAMPLE_HOUSE.openings.map((opening) => ({
  ...opening,
  id: nextId(),
  pinned: false,
}));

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

function currentSpec(): HouseSpec | null {
  const width = readPositive(widthInput);
  const depth = readPositive(depthInput);
  const height = readPositive(heightInput);
  const overhang = readNonNegative(overhangInput);
  const pitch = readNonNegative(pitchInput);
  if (width === null || depth === null || height === null || overhang === null || pitch === null) return null;
  const roof = roofSelect.value as RoofType;
  const spec: HouseSpec = {
    width,
    depth,
    height,
    roof,
    pitch,
    ridge: ridgeSelect.value as RidgeAxis,
    overhang,
    openings: rows.map(({ kind, wall, offset, sill, width: openingWidth, height: openingHeight }) => ({
      kind,
      wall,
      offset,
      sill: kind === 'door' ? 0 : sill,
      width: openingWidth,
      height: openingHeight,
    })),
  };
  if (roof === 'hip') spec.ridge = effectiveRidge(spec);
  return spec;
}

function refresh() {
  const spec = currentSpec();
  const ready = spec !== null;
  formError.hidden = ready;
  exportButton.disabled = !ready;
  pitchInput.disabled = spec?.roof === 'flat';
  ridgeSelect.disabled = spec?.roof === 'flat' || spec?.roof === 'hip';
  if (spec?.roof === 'hip') ridgeSelect.value = spec.ridge;
  if (!ready || spec === null) {
    if (!ready) formError.textContent = 'Enter a width, depth, and wall height greater than zero.';
    return;
  }

  let mesh;
  try {
    mesh = buildHouse(spec);
  } catch (error) {
    formError.hidden = false;
    formError.textContent = error instanceof Error ? error.message : 'The house could not be built.';
    exportButton.disabled = true;
    return;
  }

  const extent = houseExtents(spec);
  const sizeX = (extent.max[0] - extent.min[0]) * CM_PER_FOOT;
  const sizeY = (extent.max[1] - extent.min[1]) * CM_PER_FOOT;
  const sizeZ = (extent.max[2] - extent.min[2]) * CM_PER_FOOT;
  const roofName = spec.roof === 'flat' ? 'flat roof' : `${formatNumber(spec.pitch)}/12 ${spec.roof}`;
  exportNote.textContent = `Walls ${formatNumber(spec.width)} × ${formatNumber(spec.depth)} × ${formatNumber(spec.height)} ft. OBJ overall ${formatNumber(sizeX)} × ${formatNumber(sizeY)} × ${formatNumber(sizeZ)} cm (width × height × depth), Y-up.`;
  viewCaption.textContent = `${formatNumber(spec.width)} ft wide × ${formatNumber(spec.depth)} ft deep × ${formatNumber(spec.height)} ft walls, ${roofName}`;
  const ridgeNote = spec.roof === 'hip' ? ' Hip ridge runs along the longer side.' : '';
  const skipped = mesh.skipped.length
    ? ` ${mesh.skipped.length} opening${mesh.skipped.length === 1 ? '' : 's'} sit outside a wall and are left out.`
    : '';
  roofReadout.textContent = `Ridge ${formatNumber(ridgeHeightOf(spec))} ft. Eave edge ${formatNumber(eaveEdgeHeight(spec))} ft.${ridgeNote}${skipped}`;
  markOpenings(spec);
  preview.setHouse(spec);
}

function markOpenings(spec: HouseSpec) {
  for (const row of rows) {
    const warn = openingList.querySelector<HTMLElement>(`[data-warn="${row.id}"]`);
    if (!warn) continue;
    const opening = spec.openings[rows.indexOf(row)];
    warn.hidden = openingFits(spec, opening);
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
    const fields: [keyof OpeningSpec, string][] = [
      ['width', 'Width'],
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
      input.min = key === 'offset' || key === 'sill' ? '0' : '0';
      input.value = formatFeet(row[key] as number);
      input.setAttribute('aria-label', `${legend(row)} ${label.toLowerCase()}`);
      if (key === 'sill' && row.kind === 'door') input.disabled = true;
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
    kind.addEventListener('change', () => {
      pin();
      row.kind = kind.value === 'door' ? 'door' : 'window';
      if (row.kind === 'door') row.sill = 0;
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
        if (key === 'width' || key === 'height' || key === 'offset' || key === 'sill') {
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

function sameOpening(row: OpeningRow, opening: TracedOpening): boolean {
  return (
    row.kind === opening.kind &&
    row.wall === opening.wall &&
    row.width === opening.width &&
    row.height === opening.height &&
    row.offset === opening.offset &&
    row.sill === opening.sill
  );
}

function applyTrace(update: TraceUpdate) {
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
      rows.push({ ...opening, id: nextId(), pinned: false });
      structure = true;
      continue;
    }
    if (existing.pinned || sameOpening(existing, opening)) continue;
    Object.assign(existing, opening);
    structure = true;
  }
  if (structure) renderOpenings();
  refresh();
}

form.addEventListener('submit', (event) => event.preventDefault());
for (const input of [widthInput, depthInput, heightInput, pitchInput, overhangInput]) {
  input.addEventListener('input', refresh);
}
roofSelect.addEventListener('change', refresh);
ridgeSelect.addEventListener('change', refresh);

required<HTMLButtonElement>('add-window').addEventListener('click', () => {
  rows.push({
    id: nextId(),
    pinned: true,
    kind: 'window',
    wall: 'front',
    offset: 0,
    sill: 3,
    width: 4,
    height: 4,
  });
  renderOpenings();
  refresh();
});
required<HTMLButtonElement>('add-door').addEventListener('click', () => {
  rows.push({
    id: nextId(),
    pinned: true,
    kind: 'door',
    wall: 'front',
    offset: 0,
    sill: 0,
    width: 3,
    height: 7,
  });
  renderOpenings();
  refresh();
});

exportButton.addEventListener('click', () => {
  const spec = currentSpec();
  if (!spec) return;
  let mesh;
  try {
    mesh = buildHouse(spec);
  } catch {
    return;
  }
  download('house.obj', toHouseObj(mesh, 'house.mtl'));
  setTimeout(() => download('house.mtl', toHouseMtl()), 200);
});

const photos = mountPhotos(applyTrace);
renderOpenings();
refresh();
