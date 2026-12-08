import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { CM_PER_FOOT } from '../../src/geometry/box';
import { parseObj } from '../../src/geometry/parseObj';
import { fitContain } from '../../src/measure/scale';
import { encodePng, renderPreview } from '../../src/render/previewPng';

/**
 * Synthetic elevations, not a client photo.
 * Front: 160 px reference = 16 ft, 300 px width = 30 ft, 120 px wall height = 12 ft.
 * Side: 200 px reference = 20 ft, 400 px depth = 40 ft.
 * Feet per pixel is 0.1 on both, so the box is 30 x 40 x 12 ft.
 */
const FRONT = { width: 640, height: 480 };
const SIDE = { width: 640, height: 480 };

function paint(
  rgba: Uint8Array,
  imageWidth: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: readonly [number, number, number],
) {
  const left = Math.max(0, Math.min(x0, x1));
  const right = Math.min(imageWidth, Math.max(x0, x1));
  const top = Math.max(0, Math.min(y0, y1));
  const bottom = Math.min(rgba.length / (imageWidth * 4), Math.max(y0, y1));
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const offset = (y * imageWidth + x) * 4;
      rgba[offset] = color[0];
      rgba[offset + 1] = color[1];
      rgba[offset + 2] = color[2];
      rgba[offset + 3] = 255;
    }
  }
}

function drawFront(): Buffer {
  const width = FRONT.width;
  const height = FRONT.height;
  const sky: [number, number, number] = [213, 226, 234];
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = sky[0];
    rgba[i * 4 + 1] = sky[1];
    rgba[i * 4 + 2] = sky[2];
    rgba[i * 4 + 3] = 255;
  }
  paint(rgba, width, 0, 200, width, height, [228, 224, 214]);
  paint(rgba, width, 40, 80, 340, 200, [244, 241, 234]);
  paint(rgba, width, 80, 110, 140, 160, [196, 214, 222]);
  paint(rgba, width, 240, 120, 300, 200, [109, 98, 86]);
  // 160 px reference bar, y = 36, x = 40 to 200.
  paint(rgba, width, 40, 28, 43, 44, [28, 27, 25]);
  paint(rgba, width, 197, 28, 200, 44, [28, 27, 25]);
  paint(rgba, width, 40, 34, 200, 39, [28, 27, 25]);
  return encodePng(width, height, rgba);
}

function drawSide(): Buffer {
  const width = SIDE.width;
  const height = SIDE.height;
  const sky: [number, number, number] = [213, 226, 234];
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = sky[0];
    rgba[i * 4 + 1] = sky[1];
    rgba[i * 4 + 2] = sky[2];
    rgba[i * 4 + 3] = 255;
  }
  paint(rgba, width, 0, 220, width, height, [228, 224, 214]);
  paint(rgba, width, 40, 100, 440, 220, [232, 226, 214]);
  // 200 px reference bar, y = 36, x = 40 to 240.
  paint(rgba, width, 40, 28, 43, 44, [28, 27, 25]);
  paint(rgba, width, 237, 28, 240, 44, [28, 27, 25]);
  paint(rgba, width, 40, 34, 240, 39, [28, 27, 25]);
  return encodePng(width, height, rgba);
}

async function dragLine(page: Page, stage: Locator, image: Locator, x0: number, y0: number, x1: number, y1: number) {
  await stage.scrollIntoViewIfNeeded();
  const box = await stage.boundingBox();
  if (!box) throw new Error('trace stage has no box');
  const natural = await image.evaluate((img: HTMLImageElement) => ({
    w: img.naturalWidth,
    h: img.naturalHeight,
  }));
  const fit = fitContain(box.width, box.height, natural.w, natural.h);
  if (Math.abs(fit.width - natural.w) > 0.5 || Math.abs(fit.height - natural.h) > 0.5) {
    throw new Error(`photo is not 1:1 (stage ${box.width}x${box.height}, image ${fit.width}x${fit.height})`);
  }
  const client = (x: number, y: number) => ({
    x: box.x + fit.offsetX + (x / natural.w) * fit.width,
    y: box.y + fit.offsetY + (y / natural.h) * fit.height,
  });
  const start = client(x0, y0);
  const end = client(x1, y1);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 12 });
  await page.mouse.up();
}

async function lineLength(line: Locator): Promise<number> {
  const [x1, y1, x2, y2] = await Promise.all([
    line.getAttribute('x1'),
    line.getAttribute('y1'),
    line.getAttribute('x2'),
    line.getAttribute('y2'),
  ]);
  return Math.hypot(Number(x2) - Number(x1), Number(y2) - Number(y1));
}

test('traced feet become the OBJ bounding box in centimeters', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'massing-'));
  const proof = process.env.PROOF_DIR ?? join(dir, 'proof');
  mkdirSync(proof, { recursive: true });
  const frontPath = join(dir, 'front.png');
  const sidePath = join(dir, 'side.png');
  writeFileSync(frontPath, drawFront());
  writeFileSync(sidePath, drawSide());

  await page.goto('/');
  await expect(page.locator('#photo-hint')).toContainText('Head-on photos are the most accurate');
  await page.locator('#photos').setInputFiles([frontPath, sidePath]);
  await expect(page.locator('#tracer')).toBeVisible();
  await expect(page.locator('#trace-title')).toHaveText('front.png');
  await page.locator('#trace-image').evaluate((img: HTMLImageElement) => img.decode());
  await expect.poll(async () => (await page.locator('#trace-overlay').boundingBox())?.width ?? 0).toBeGreaterThan(600);

  const stage = page.locator('#trace-stage');
  const image = page.locator('#trace-image');

  await dragLine(page, stage, image, 40, 36, 200, 36);
  expect(await lineLength(page.locator('#trace-overlay line.ref'))).toBe(160);
  await page.getByLabel('Known length').fill('16');
  await page.getByRole('button', { name: 'Set scale' }).click();
  await expect(page.locator('#scale-readout')).toHaveText('16 ft = 160 px, so 0.1 ft per pixel.');
  await expect(page.locator('#mode-measure')).toHaveAttribute('aria-pressed', 'true');

  await dragLine(page, stage, image, 40, 80, 340, 80);
  await dragLine(page, stage, image, 40, 80, 40, 200);
  const traces = page.locator('#trace-overlay line.trace');
  expect(await lineLength(traces.nth(0))).toBe(300);
  expect(await lineLength(traces.nth(1))).toBe(120);

  await expect(page.getByLabel('Assign 30 ft').locator('option')).toHaveText([
    'Assign',
    'Width',
    'Depth',
    'Wall height',
    'Eave height',
    'Ridge height',
    'Window',
    'Door',
  ]);
  await page.getByLabel('Assign 30 ft').selectOption('width');
  await page.getByLabel('Assign 12 ft').selectOption('wall-height');
  await expect(page.getByLabel('Part for 30 ft')).toHaveValue('Main');
  await page.getByRole('button', { name: 'Create Model' }).click();
  await expect(page.locator('summary')).toContainText('Main');
  await expect(page.locator('#width')).toHaveValue('30');
  await expect(page.locator('#height')).toHaveValue('12');
  await expect(page.locator('label', { has: page.locator('#width') }).locator('.source-mark')).toBeHidden();
  await expect(page.locator('label', { has: page.locator('#overhang') }).locator('.source-mark')).toBeVisible();
  await expect(page.locator('#depth')).toHaveValue('100');

  await page.getByRole('button', { name: 'side.png' }).click();
  await expect(page.locator('#trace-title')).toHaveText('side.png');
  await page.locator('#trace-image').evaluate((img: HTMLImageElement) => img.decode());
  await dragLine(page, stage, image, 40, 36, 240, 36);
  expect(await lineLength(page.locator('#trace-overlay line.ref'))).toBe(200);
  await page.getByLabel('Known length').fill('20');
  await page.getByRole('button', { name: 'Set scale' }).click();
  await expect(page.locator('#scale-readout')).toHaveText('20 ft = 200 px, so 0.1 ft per pixel.');

  await dragLine(page, stage, image, 40, 100, 440, 100);
  expect(await lineLength(page.locator('#trace-overlay line.trace'))).toBe(400);
  await page.getByLabel('Assign 40 ft').selectOption('depth');
  await page.getByRole('button', { name: 'Create Model' }).click();
  await expect(page.locator('#depth')).toHaveValue('40');
  await expect(page.locator('label', { has: page.locator('#depth') }).locator('.source-mark')).toBeHidden();
  await expect(page.locator('#view-caption')).toHaveText('30 ft wide × 40 ft deep × 12 ft walls, 6/12 gable');
  await expect(page.locator('#export-note')).toContainText('975.36 × 594.36 × 1280.16 cm');
  await page.locator('.photo-open img').last().evaluate((img: HTMLImageElement) => img.decode());
  await page.screenshot({ path: join(proof, 'photo_trace_side.png') });

  await page.getByRole('button', { name: 'front.png' }).click();
  await expect(page.locator('#trace-title')).toHaveText('front.png');
  await expect(page.locator('#mode-measure')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#trace-image').evaluate((img: HTMLImageElement) => img.decode());
  await page.locator('.photo-open img').first().evaluate((img: HTMLImageElement) => img.decode());
  await expect(traces).toHaveCount(2);
  await page.screenshot({ path: join(proof, 'photo_trace_front.png') });

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download house.obj' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('house.obj');
  const objPath = await download.path();
  if (!objPath) throw new Error('download has no file');
  const obj = readFileSync(objPath, 'utf8');
  const parsed = parseObj(obj);

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const [x, y, z] of parsed.vertices) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
    maxZ = Math.max(maxZ, z);
  }
  const size = [maxX - minX, maxY - minY, maxZ - minZ];
  console.log(`traced feet: width 30, depth 40, height 12`);
  console.log(
    `measured bbox cm: X ${size[0]} (${minX} to ${maxX}), Y ${size[1]} (${minY} to ${maxY}), Z ${size[2]} (${minZ} to ${maxZ})`,
  );

  expect(size[0]).toBeCloseTo(32 * CM_PER_FOOT, 4);
  expect(size[1]).toBeCloseTo(19.5 * CM_PER_FOOT, 4);
  expect(size[2]).toBeCloseTo(42 * CM_PER_FOOT, 4);
  expect(minY).toBeCloseTo(0, 6);
  expect(minX).toBeCloseTo(-maxX, 6);
  expect(minZ).toBeCloseTo(-maxZ, 6);
  expect(parsed.vertices.length).toBeGreaterThan(0);
  expect(parsed.faces.length).toBeGreaterThan(0);
  for (const face of parsed.faces) {
    expect(face.verts.length).toBeGreaterThanOrEqual(3);
    for (const index of face.verts) {
      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThan(parsed.vertices.length);
    }
  }
  console.log(`traced OBJ vertices ${parsed.vertices.length}, faces ${parsed.faces.length}`);

  await page.locator('#height').fill('15');
  await expect(page.locator('#model-dirty')).toBeVisible();
  await page.getByRole('button', { name: 'Refresh Model' }).click();
  await expect(page.locator('#model-dirty')).toBeHidden();
  await expect(page.locator('#view-caption')).toHaveText('30 ft wide × 40 ft deep × 15 ft walls, 6/12 gable');
  await page.screenshot({ path: join(proof, 'create_model_ui.png'), fullPage: true });

  const later: { name: string; body: string }[] = [];
  page.on('download', async (download) => {
    const path = await download.path();
    if (!path) return;
    later.push({ name: download.suggestedFilename(), body: readFileSync(path, 'utf8') });
  });
  await page.getByRole('button', { name: 'Download house.obj' }).click();
  await expect.poll(() => later.filter((file) => file.name === 'house.obj').length).toBe(1);
  const editedFile = later.find((file) => file.name === 'house.obj');
  if (!editedFile) throw new Error('edited house.obj did not download');
  const edited = parseObj(editedFile.body);
  let editedMinY = Infinity;
  let editedMaxY = -Infinity;
  let editedMinX = Infinity;
  let editedMaxX = -Infinity;
  let editedMinZ = Infinity;
  let editedMaxZ = -Infinity;
  for (const [x, y, z] of edited.vertices) {
    editedMinY = Math.min(editedMinY, y);
    editedMaxY = Math.max(editedMaxY, y);
    editedMinX = Math.min(editedMinX, x);
    editedMaxX = Math.max(editedMaxX, x);
    editedMinZ = Math.min(editedMinZ, z);
    editedMaxZ = Math.max(editedMaxZ, z);
  }
  expect(edited.vertices.length).toBe(parsed.vertices.length);
  expect(edited.faces.length).toBe(parsed.faces.length);
  expect(editedMinY).toBeCloseTo(0, 6);
  expect(editedMaxY - editedMinY).toBeCloseTo(22.5 * CM_PER_FOOT, 4);
  expect(editedMaxX - editedMinX).toBeCloseTo(32 * CM_PER_FOOT, 4);
  expect(editedMaxZ - editedMinZ).toBeCloseTo(42 * CM_PER_FOOT, 4);
  console.log(
    `edited wall height 15 ft bbox cm: Y ${editedMaxY - editedMinY} (was ${size[1]})`,
  );

  const imageOut = renderPreview(edited);
  writeFileSync(join(proof, 'traced_box_preview.png'), imageOut.png);
  writeFileSync(join(proof, 'create_model_preview.png'), imageOut.png);
  expect(imageOut.drawnPixels).toBeGreaterThan(8000);
  console.log(`proof dir: ${proof}`);
});

test('traced roof and openings are in the exported house', async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), 'massing-openings-'));
  const proof = process.env.PROOF_DIR ?? join(dir, 'proof');
  mkdirSync(proof, { recursive: true });
  const frontPath = join(dir, 'front.png');
  const sidePath = join(dir, 'side.png');
  writeFileSync(frontPath, drawFront());
  writeFileSync(sidePath, drawSide());

  await page.goto('/');
  await expect(page.locator('.opening')).toHaveCount(0);

  await page.locator('#photos').setInputFiles([frontPath, sidePath]);
  await page.locator('#trace-image').evaluate((img: HTMLImageElement) => img.decode());
  await expect.poll(async () => (await page.locator('#trace-overlay').boundingBox())?.width ?? 0).toBeGreaterThan(600);
  const stage = page.locator('#trace-stage');
  const image = page.locator('#trace-image');

  await dragLine(page, stage, image, 40, 36, 200, 36);
  await page.getByLabel('Known length').fill('16');
  await page.getByRole('button', { name: 'Set scale' }).click();
  await expect(page.locator('#scale-readout')).toHaveText('16 ft = 160 px, so 0.1 ft per pixel.');

  await dragLine(page, stage, image, 40, 80, 340, 80);
  await dragLine(page, stage, image, 40, 80, 40, 200);
  await dragLine(page, stage, image, 340, 80, 340, 200);
  await dragLine(page, stage, image, 300, 5, 300, 200);
  await page.getByLabel('Assign 30 ft').selectOption('width');
  await page.getByLabel('Assign 12 ft').nth(0).selectOption('wall-height');
  await page.getByLabel('Assign 12 ft').nth(1).selectOption('eave');
  await page.getByLabel('Assign 19.5 ft').selectOption('ridge');

  await page.locator('#mode-rect').click();
  await expect(page.locator('#mode-rect')).toHaveAttribute('aria-pressed', 'true');
  await dragLine(page, stage, image, 80, 130, 110, 200);
  await dragLine(page, stage, image, 160, 120, 200, 160);
  const doorRect = page.locator('#trace-overlay rect.trace').nth(0);
  const windowRect = page.locator('#trace-overlay rect.trace').nth(1);
  await expect(doorRect).toHaveAttribute('width', '30');
  await expect(doorRect).toHaveAttribute('height', '70');
  await expect(windowRect).toHaveAttribute('width', '40');
  await expect(windowRect).toHaveAttribute('height', '40');
  await page.getByLabel('Assign 3 × 7 ft').selectOption('door');
  await expect(page.getByLabel('Wall for 3 × 7 ft')).toHaveValue('front');
  await page.getByLabel('Assign 4 × 4 ft').selectOption('window');
  await expect(page.getByLabel('Wall for 4 × 4 ft')).toHaveValue('front');

  await page.screenshot({ path: join(proof, 'openings_front.png') });

  await page.getByRole('button', { name: 'side.png' }).click();
  await page.locator('#trace-image').evaluate((img: HTMLImageElement) => img.decode());
  await expect(page.locator('#mode-scale')).toHaveAttribute('aria-pressed', 'true');
  await dragLine(page, stage, image, 40, 36, 240, 36);
  await page.getByLabel('Known length').fill('20');
  await page.getByRole('button', { name: 'Set scale' }).click();
  await dragLine(page, stage, image, 40, 100, 440, 100);
  await dragLine(page, stage, image, 40, 100, 40, 220);
  await page.getByLabel('Assign 40 ft').selectOption('depth');
  await page.getByLabel('Assign 12 ft').selectOption('wall-height');
  await page.locator('#mode-rect').click();
  await dragLine(page, stage, image, 140, 160, 190, 190);
  await expect(page.locator('#trace-overlay rect.trace')).toHaveAttribute('width', '50');
  await expect(page.locator('#trace-overlay rect.trace')).toHaveAttribute('height', '30');
  await page.getByLabel('Assign 5 × 3 ft').selectOption('window');
  await page.getByLabel('Wall for 5 × 3 ft').selectOption('right');
  await page.getByRole('button', { name: 'Create Model' }).click();
  await expect(page.locator('#width')).toHaveValue('30');
  await expect(page.locator('#height')).toHaveValue('12');
  await expect(page.locator('#pitch')).toHaveValue('6');
  await expect(page.locator('#depth')).toHaveValue('40');
  await expect(page.locator('label', { has: page.locator('#pitch') }).locator('.source-mark')).toBeHidden();
  await expect(page.getByRole('group', { name: 'Door on the front' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Window 1 on the front' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Window 2 on the right' })).toBeVisible();
  await page.screenshot({ path: join(proof, 'openings_side.png') });

  await page.locator('#overhang').fill('2');
  await page.getByRole('button', { name: 'Refresh Model' }).click();
  await expect(page.locator('#roof-readout')).toContainText('Eave edge 11 ft');
  await page.getByRole('button', { name: 'Add window' }).click();
  await expect(page.locator('.opening')).toHaveCount(4);
  await page.locator('.opening-remove').last().click();
  await expect(page.locator('.opening')).toHaveCount(3);
  await page.locator('#overhang').fill('1');
  await page.getByRole('group', { name: 'Door on the front' }).getByLabel('Width').fill('4');
  await page.getByRole('button', { name: 'Refresh Model' }).click();
  await expect(page.locator('#roof-readout')).toContainText('Eave edge 11.5 ft');
  await expect(page.locator('#roof-readout')).toContainText('Ridge 19.5 ft');

  const downloads: { name: string; body: string }[] = [];
  page.on('download', async (download) => {
    const path = await download.path();
    if (!path) return;
    downloads.push({ name: download.suggestedFilename(), body: readFileSync(path, 'utf8') });
  });
  await page.getByRole('button', { name: 'Download house.obj' }).click();
  await expect.poll(() => downloads.length).toBe(3);

  const obj = downloads.find((file) => file.name === 'house.obj');
  const mtl = downloads.find((file) => file.name === 'house.mtl');
  const png = downloads.find((file) => file.name === 'house-plan.png');
  if (!obj || !mtl || !png) throw new Error('house.obj, house.mtl, and house-plan.png did not all download');
  const parsed = parseObj(obj.body);
  for (const name of parsed.materials) {
    expect(mtl.body).toContain(`newmtl ${name}`);
  }
  expect(parsed.materials).toEqual(expect.arrayContaining(['walls', 'roof', 'door', 'window']));
  expect(parsed.objects).toEqual(['house']);

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (const [x, y, z] of parsed.vertices) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
    maxZ = Math.max(maxZ, z);
  }
  console.log(
    `traced house bbox cm: X ${maxX - minX}, Y ${maxY - minY}, Z ${maxZ - minZ}; eave edge target ${11.5 * CM_PER_FOOT}`,
  );
  expect(maxX - minX).toBeCloseTo(32 * CM_PER_FOOT, 3);
  expect(maxY - minY).toBeCloseTo(19.5 * CM_PER_FOOT, 3);
  expect(maxZ - minZ).toBeCloseTo(42 * CM_PER_FOOT, 3);
  expect(minY).toBeCloseTo(0, 4);
  const eave = parsed.vertices.some(
    (v) => Math.abs(Math.abs(v[0]) - 16 * CM_PER_FOOT) < 0.05 && Math.abs(v[1] - 11.5 * CM_PER_FOOT) < 0.05,
  );
  expect(eave).toBe(true);

  const doorVerts = vertsFor(parsed, 'door');
  expect(doorVerts.length).toBeGreaterThan(0);
  expect(Math.min(...doorVerts.map((v) => v[1]))).toBeCloseTo(0, 3);
  expect(Math.max(...doorVerts.map((v) => v[1]))).toBeCloseTo(7 * CM_PER_FOOT, 3);
  expect(Math.max(...doorVerts.map((v) => v[0])) - Math.min(...doorVerts.map((v) => v[0]))).toBeCloseTo(4 * CM_PER_FOOT, 3);
  expect(Math.min(...doorVerts.map((v) => v[2]))).toBeLessThan(-20 * CM_PER_FOOT);

  const windows = vertsFor(parsed, 'window');
  const onFront = windows.filter((v) => v[2] < -20 * CM_PER_FOOT);
  const onRight = windows.filter((v) => v[0] > 15 * CM_PER_FOOT);
  expect(onFront.length).toBeGreaterThan(0);
  expect(onRight.length).toBeGreaterThan(0);
  expect(Math.min(...onFront.map((v) => v[1]))).toBeCloseTo(4 * CM_PER_FOOT, 3);

  const frontView = renderPreview(parsed, 1400, 900, 'front');
  const backView = renderPreview(parsed, 1400, 900, 'back');
  writeFileSync(join(proof, 'traced_house_front.png'), frontView.png);
  writeFileSync(join(proof, 'traced_house_back.png'), backView.png);
  expect(frontView.drawnPixels).toBeGreaterThan(8000);
  expect(backView.drawnPixels).toBeGreaterThan(8000);
  console.log(`proof dir: ${proof}`);
});

function vertsFor(parsed: ReturnType<typeof parseObj>, material: string) {
  const ids = new Set<number>();
  for (const face of parsed.faces) {
    if (face.material !== material) continue;
    for (const index of face.verts) ids.add(index);
  }
  return [...ids].map((index) => parsed.vertices[index]);
}
