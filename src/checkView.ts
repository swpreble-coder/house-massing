import type { Vec3 } from './geometry/box';
import { formatNumber } from './geometry/box';
import type { MassingSpec } from './geometry/massing';
import { imagePointFromClient } from './measure/scale';
import { fitContain } from './measure/scale';
import {
  demoCamera,
  heightAt,
  impliedPitch,
  keyPoints,
  project,
  solveCamera,
  type Camera,
  type KeyPoint,
  type KeyRole,
} from './photo/check';
import type { PreviewController } from './preview';

interface PairRow {
  point: KeyPoint;
  photo: [number, number];
}

interface HeightClick {
  point: KeyPoint;
  heightFt: number;
}

type Tool = 'model' | 'photo' | 'height';

function required<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing #${id}`);
  return node as T;
}

export interface CheckController {
  setSpec(spec: MassingSpec): void;
}

export function mountCheck(preview: PreviewController): CheckController {
  const fileInput = required<HTMLInputElement>('check-file');
  const syntheticButton = required<HTMLButtonElement>('check-synthetic');
  const solveButton = required<HTMLButtonElement>('check-solve');
  const orbitButton = required<HTMLButtonElement>('check-orbit');
  const opacityInput = required<HTMLInputElement>('check-opacity');
  const edgesInput = required<HTMLInputElement>('check-edges');
  const toolButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-check-tool]')];
  const pending = required<HTMLParagraphElement>('check-pending');
  const pairs = required<HTMLUListElement>('check-pairs');
  const readout = required<HTMLParagraphElement>('check-readout');
  const heightReadout = required<HTMLParagraphElement>('check-height');
  const photo = required<HTMLImageElement>('check-photo');
  const viewport = required<HTMLDivElement>('viewport');
  const sliders = [...document.querySelectorAll<HTMLInputElement>('[data-nudge]')];

  let spec: MassingSpec | null = null;
  let points: KeyPoint[] = [];
  let tool: Tool = 'model';
  let selected: KeyPoint | null = null;
  let rows: PairRow[] = [];
  let camera: Camera | null = null;
  let photoWidth = 0;
  let photoHeight = 0;
  let writingSliders = false;
  let objectUrl: string | null = null;
  const heights: HeightClick[] = [];

  function currentPoints(): KeyPoint[] {
    return points;
  }

  function setTool(next: Tool) {
    tool = next;
    for (const button of toolButtons) {
      button.setAttribute('aria-pressed', button.dataset.checkTool === next ? 'true' : 'false');
    }
  }

  function showPending() {
    pending.textContent = selected ? selected.name : rows.length > 0 ? `${rows.length} pairs` : 'No model point yet.';
    solveButton.disabled = rows.length < 5 || photoWidth === 0;
  }

  function renderPairs() {
    pairs.replaceChildren();
    rows.forEach((row, index) => {
      const item = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = `${row.point.name} → ${Math.round(row.photo[0])}, ${Math.round(row.photo[1])}`;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Remove';
      remove.addEventListener('click', () => {
        rows = rows.filter((_, itemIndex) => itemIndex !== index);
        renderPairs();
        showPending();
      });
      item.append(label, remove);
      pairs.append(item);
    });
    showPending();
  }

  function layoutPhoto() {
    if (!photoWidth) {
      preview.setFrame(null);
      return;
    }
    const fit = fitContain(viewport.clientWidth, viewport.clientHeight, photoWidth, photoHeight);
    photo.hidden = false;
    photo.style.left = `${fit.offsetX}px`;
    photo.style.top = `${fit.offsetY}px`;
    photo.style.width = `${fit.width}px`;
    photo.style.height = `${fit.height}px`;
    preview.setFrame({ x: fit.offsetX, y: fit.offsetY, w: fit.width, h: fit.height });
    if (camera) preview.applyCamera(camera, photoWidth / photoHeight);
  }

  function writeSliders(next: Camera) {
    writingSliders = true;
    const values: Record<string, number> = {
      x: next.eye[0],
      y: next.eye[1],
      z: next.eye[2],
      yaw: (next.yaw * 180) / Math.PI,
      pitch: (next.pitch * 180) / Math.PI,
      roll: (next.roll * 180) / Math.PI,
      fov: next.fovY,
    };
    for (const slider of sliders) {
      const key = slider.dataset.nudge;
      if (!key || values[key] === undefined) continue;
      slider.value = String(values[key]);
      const output = slider.parentElement?.querySelector('output');
      if (output) output.textContent = Number(values[key]).toFixed(1);
    }
    writingSliders = false;
  }

  function cameraFromSliders(): Camera {
    const value = (key: string) => Number(sliders.find((slider) => slider.dataset.nudge === key)?.value);
    return {
      eye: [value('x'), value('y'), value('z')],
      yaw: (value('yaw') * Math.PI) / 180,
      pitch: (value('pitch') * Math.PI) / 180,
      roll: (value('roll') * Math.PI) / 180,
      fovY: value('fov'),
    };
  }

  function apply(next: Camera) {
    camera = next;
    if (photoWidth > 0) preview.applyCamera(next, photoWidth / photoHeight);
    writeSliders(next);
  }

  function usePhoto(url: string) {
    if (objectUrl && objectUrl !== url) URL.revokeObjectURL(objectUrl);
    objectUrl = url.startsWith('blob:') ? url : null;
    photo.src = url;
  }

  function nearest(hit: Vec3): KeyPoint | null {
    let best: KeyPoint | null = null;
    let bestDist = 2;
    for (const point of currentPoints()) {
      const gap = Math.hypot(point.at[0] - hit[0], point.at[1] - hit[1], point.at[2] - hit[2]);
      if (gap < bestDist) {
        bestDist = gap;
        best = point;
      }
    }
    return best;
  }

  function photoPixel(event: PointerEvent): [number, number] | null {
    if (!photoWidth) return null;
    const rect = viewport.getBoundingClientRect();
    const fit = fitContain(rect.width, rect.height, photoWidth, photoHeight);
    const point = imagePointFromClient(event.clientX, event.clientY, rect.left, rect.top, fit, photoWidth, photoHeight);
    if (!point) return null;
    if (point.x < 0 || point.y < 0 || point.x > photoWidth || point.y > photoHeight) return null;
    return [point.x, point.y];
  }

  function reportHeight(point: KeyPoint, pixel: [number, number]) {
    if (!camera || !photoWidth) {
      heightReadout.textContent = 'Solve the camera first.';
      return;
    }
    const read = heightAt(camera, point.at, pixel, photoWidth, photoHeight);
    heights.push({ point, heightFt: read.heightFt });
    let text = `${point.name} reads ${read.heightFt.toFixed(1)} ft vs model ${point.at[1].toFixed(1)} ft`;
    const last = heights.slice(-2);
    if (last.length === 2) {
      const peak = last.find((item) => item.point.role === 'peak');
      const eave = last.find((item) => item.point.role === 'eave');
      if (peak && eave && peak.point.part === eave.point.part) {
        const pitch = impliedPitch(
          { at: [peak.point.at[0], peak.heightFt, peak.point.at[2]] },
          { at: [eave.point.at[0], eave.heightFt, eave.point.at[2]] },
        );
        const model = peak.point.pitch;
        text += `. Pitch reads ${formatNumber(pitch)}/12 vs model ${formatNumber(model ?? 0)}/12`;
      }
    }
    heightReadout.textContent = text;
  }

  function solve() {
    if (rows.length < 5 || !photoWidth) return;
    const solved = solveCamera(
      rows.map((row) => ({ model: row.point.at, photo: row.photo })),
      photoWidth,
      photoHeight,
    );
    apply(solved.camera);
    readout.textContent = `Mean error ${solved.meanErrorPx.toFixed(1)} px. Max ${solved.maxErrorPx.toFixed(1)} px.`;
  }

  async function synthetic() {
    if (!spec) return;
    const corners = keyPoints(spec);
    const known = demoCamera(corners);
    const blob = await preview.capture(known, 960, 640);
    const url = URL.createObjectURL(blob);
    photoWidth = 960;
    photoHeight = 640;
    usePhoto(url);
    preview.setPhotoMode(true);
    preview.setOpacity(Number(opacityInput.value));
    preview.setEdges(edgesInput.checked);
    layoutPhoto();
    const inside = corners.filter((point) => {
      const hit = project(known, point.at, 960, 640);
      return hit !== null && hit[0] > 40 && hit[1] > 40 && hit[0] < 920 && hit[1] < 600;
    });
    const chosen = spread(inside, 8);
    if (chosen.length < 6) {
      readout.textContent = 'The synthetic camera cannot see 6 corners.';
      return;
    }
    rows = chosen.map((point) => ({
      point,
      photo: project(known, point.at, 960, 640) as [number, number],
    }));
    renderPairs();
    solve();
  }

  photo.addEventListener('load', () => {
    photoWidth = photo.naturalWidth;
    photoHeight = photo.naturalHeight;
    preview.setPhotoMode(true);
    preview.setOpacity(Number(opacityInput.value));
    preview.setEdges(edgesInput.checked);
    layoutPhoto();
    showPending();
  });

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    rows = [];
    renderPairs();
    readout.textContent = '';
    heightReadout.textContent = '';
    usePhoto(URL.createObjectURL(file));
    fileInput.value = '';
  });

  syntheticButton.addEventListener('click', () => {
    synthetic().catch((error: unknown) => {
      readout.textContent = error instanceof Error ? error.message : 'The synthetic photo failed.';
    });
  });
  solveButton.addEventListener('click', solve);
  orbitButton.addEventListener('click', () => {
    camera = null;
    preview.releaseCamera();
  });

  for (const button of toolButtons) {
    button.addEventListener('click', () => {
      const next = button.dataset.checkTool;
      if (next === 'model' || next === 'photo' || next === 'height') setTool(next);
    });
  }

  opacityInput.addEventListener('input', () => {
    preview.setOpacity(Number(opacityInput.value));
  });
  edgesInput.addEventListener('change', () => {
    preview.setEdges(edgesInput.checked);
  });

  for (const slider of sliders) {
    slider.addEventListener('input', () => {
      const output = slider.parentElement?.querySelector('output');
      if (output) output.textContent = Number(slider.value).toFixed(1);
      if (writingSliders || !photoWidth) return;
      apply(cameraFromSliders());
      readout.textContent = 'Camera nudged.';
    });
  }

  viewport.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const target = event.target;
    if (!(target instanceof Element) || target.tagName !== 'CANVAS') return;
    if (tool === 'model') {
      const hit = preview.pick(event.clientX, event.clientY);
      if (!hit) return;
      const point = nearest(hit);
      if (!point) {
        pending.textContent = 'No corner within 2 ft of that click.';
        return;
      }
      selected = point;
      showPending();
      return;
    }
    const pixel = photoPixel(event);
    if (!pixel) return;
    if (tool === 'height') {
      if (!selected) {
        heightReadout.textContent = 'Pick a model corner first.';
        return;
      }
      reportHeight(selected, pixel);
      return;
    }
    if (!selected) {
      pending.textContent = 'Pick a model corner first.';
      return;
    }
    rows = [...rows, { point: selected, photo: pixel }];
    renderPairs();
  });

  const observer = new ResizeObserver(() => {
    if (photoWidth) layoutPhoto();
  });
  observer.observe(viewport);

  showPending();

  return {
    setSpec(next) {
      spec = next;
      points = keyPoints(next);
      const known = demoCamera(points);
      if (!camera) writeSliders(known);
    },
  };
}

function spread(list: readonly KeyPoint[], count: number): KeyPoint[] {
  const buckets: Record<KeyRole, KeyPoint[]> = { eave: [], wall: [], ridge: [], peak: [] };
  for (const point of list) buckets[point.role].push(point);
  const order: KeyRole[] = ['eave', 'ridge', 'peak', 'wall'];
  const chosen: KeyPoint[] = [];
  while (chosen.length < count) {
    let added = false;
    for (const role of order) {
      const next = buckets[role].shift();
      if (!next) continue;
      chosen.push(next);
      added = true;
      if (chosen.length === count) break;
    }
    if (!added) break;
  }
  return chosen;
}
