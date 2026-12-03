import {
  CM_PER_FOOT,
  DEFAULT_BOX,
  buildBox,
  formatNumber,
  toMtl,
  toObj,
} from './geometry/box';
import { mountPreview } from './preview';

function required<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing #${id}`);
  return node as T;
}

const widthInput = required<HTMLInputElement>('width');
const depthInput = required<HTMLInputElement>('depth');
const heightInput = required<HTMLInputElement>('height');
const exportNote = required<HTMLParagraphElement>('export-note');
const formError = required<HTMLParagraphElement>('form-error');
const exportButton = required<HTMLButtonElement>('export');
const viewCaption = required<HTMLParagraphElement>('view-caption');
const photoInput = required<HTMLInputElement>('photos');
const photoList = required<HTMLDivElement>('photo-list');
const photoEmpty = required<HTMLParagraphElement>('photo-empty');
const form = required<HTMLFormElement>('dims');

widthInput.value = String(DEFAULT_BOX.width);
depthInput.value = String(DEFAULT_BOX.depth);
heightInput.value = String(DEFAULT_BOX.height);

const preview = mountPreview(required<HTMLDivElement>('viewport'));

function readPositive(input: HTMLInputElement): number | null {
  const value = Number(input.value);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
}

function refresh() {
  const width = readPositive(widthInput);
  const depth = readPositive(depthInput);
  const height = readPositive(heightInput);
  const ready = width !== null && depth !== null && height !== null;
  formError.hidden = ready;
  exportButton.disabled = !ready;
  if (!ready || width === null || depth === null || height === null) return;

  exportNote.textContent = `OBJ: ${formatNumber(width * CM_PER_FOOT)} × ${formatNumber(depth * CM_PER_FOOT)} × ${formatNumber(height * CM_PER_FOOT)} cm (width × depth × height), Y-up.`;
  viewCaption.textContent = `${formatNumber(width)} ft wide × ${formatNumber(depth)} ft deep × ${formatNumber(height)} ft high`;
  preview.setBox(width, depth, height);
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

form.addEventListener('submit', (event) => event.preventDefault());
for (const input of [widthInput, depthInput, heightInput]) {
  input.addEventListener('input', refresh);
}

exportButton.addEventListener('click', () => {
  const width = readPositive(widthInput);
  const depth = readPositive(depthInput);
  const height = readPositive(heightInput);
  if (width === null || depth === null || height === null) return;
  const mesh = buildBox(width, depth, height);
  download('house.obj', toObj(mesh, 'house.mtl'));
  setTimeout(() => download('house.mtl', toMtl()), 200);
});

photoInput.addEventListener('change', () => {
  const files = photoInput.files;
  if (!files) return;
  for (const file of files) {
    const url = URL.createObjectURL(file);
    const figure = document.createElement('figure');
    const img = document.createElement('img');
    img.src = url;
    img.alt = file.name;
    const caption = document.createElement('figcaption');
    const name = document.createElement('span');
    name.textContent = file.name;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Remove';
    remove.addEventListener('click', () => {
      URL.revokeObjectURL(url);
      figure.remove();
      photoEmpty.hidden = photoList.querySelector('figure') !== null;
    });
    caption.append(name, remove);
    figure.append(img, caption);
    photoList.append(figure);
  }
  photoInput.value = '';
  photoEmpty.hidden = true;
});

refresh();
