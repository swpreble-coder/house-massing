import { formatNumber } from './geometry/box';
import type { WallId } from './geometry/house';
import {
  MEASURE_ROLES,
  collectMeasures,
  feetPerPixel,
  fitContain,
  imagePointFromClient,
  isMeasureRole,
  measureRect,
  mergeBoxDimensions,
  parseLengthFeet,
  pixelsToFeet,
  shapeSpans,
  snapPixel,
  type BoxDimensions,
  type LineShape,
  type MeasureRole,
  type Point,
  type TraceShape,
} from './measure/scale';

const WALLS: readonly WallId[] = ['front', 'back', 'left', 'right'];

interface Trace {
  id: string;
  shape: TraceShape;
  role: MeasureRole | null;
  wall: WallId | null;
}

export interface TracedOpening {
  traceId: string;
  kind: 'window' | 'door';
  wall: WallId;
  width: number;
  height: number;
  offset: number;
  sill: number;
}

export interface TraceUpdate {
  box: BoxDimensions;
  ridgeHeight?: number;
  openings: TracedOpening[];
}

export interface PhotoController {
  clearTrace(traceId: string): void;
}

interface Photo {
  id: string;
  name: string;
  url: string;
  reference: LineShape | null;
  referenceFeet: number | null;
  referenceText: string;
  traces: Trace[];
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function required<T extends Element>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing #${id}`);
  return node as unknown as T;
}

export function mountPhotos(onChange: (update: TraceUpdate) => void): PhotoController {
  const fileInput = required<HTMLInputElement>('photos');
  const photoList = required<HTMLDivElement>('photo-list');
  const photoEmpty = required<HTMLParagraphElement>('photo-empty');
  const tracer = required<HTMLDivElement>('tracer');
  const traceTitle = required<HTMLParagraphElement>('trace-title');
  const scaleButton = required<HTMLButtonElement>('mode-scale');
  const measureButton = required<HTMLButtonElement>('mode-measure');
  const rectButton = required<HTMLButtonElement>('mode-rect');
  const scaleInput = required<HTMLInputElement>('scale-length');
  const applyButton = required<HTMLButtonElement>('apply-scale');
  const readout = required<HTMLParagraphElement>('scale-readout');
  const scaleError = required<HTMLParagraphElement>('scale-error');
  const traceHint = required<HTMLParagraphElement>('trace-hint');
  const stage = required<HTMLDivElement>('trace-stage');
  const traceImage = required<HTMLImageElement>('trace-image');
  const overlay = required<SVGSVGElement>('trace-overlay');
  const measureList = required<HTMLUListElement>('measure-list');

  const photos: Photo[] = [];
  let activeId: string | null = null;
  let mode: 'scale' | 'measure' | 'rect' = 'scale';
  let draftStart: Point | null = null;
  let draftEnd: Point | null = null;
  let seq = 0;

  function nextId(): string {
    seq += 1;
    return String(seq);
  }

  function current(): Photo | null {
    return photos.find((photo) => photo.id === activeId) ?? null;
  }

  function photoScale(photo: Photo): number | null {
    if (!photo.reference || photo.referenceFeet === null) return null;
    const pixels = shapeSpans(photo.reference)[0];
    if (!(pixels > 0)) return null;
    return feetPerPixel(pixels, photo.referenceFeet);
  }

  function publish() {
    const measured = photos.map((photo) => collectMeasures(photo.traces, photoScale(photo)));
    let ridgeHeight: number | undefined;
    for (const part of measured) {
      if (part.ridgeHeight !== undefined) ridgeHeight = part.ridgeHeight;
    }
    onChange({
      box: mergeBoxDimensions(measured),
      ridgeHeight,
      openings: tracedOpenings(),
    });
  }

  function tracedOpenings(): TracedOpening[] {
    const openings: TracedOpening[] = [];
    for (const photo of photos) {
      const scale = photoScale(photo);
      if (scale === null) continue;
      for (const trace of photo.traces) {
        if ((trace.role !== 'window' && trace.role !== 'door') || !trace.wall) continue;
        const spans = shapeSpans(trace.shape).map((pixels) => pixelsToFeet(pixels, scale));
        let width = spans[0];
        let height = spans.length > 1 ? spans[1] : spans[0];
        let offset = 0;
        let sill = 0;
        if (trace.shape.kind === 'rect') {
          const placed = measureRect(trace.shape, scale, originFor(photo, trace.wall));
          width = placed.width;
          height = placed.height;
          offset = placed.offset ?? 0;
          sill = placed.sill ?? 0;
        }
        if (trace.role === 'door') sill = 0;
        openings.push({
          traceId: trace.id,
          kind: trace.role,
          wall: trace.wall,
          width,
          height,
          offset,
          sill,
        });
      }
    }
    return openings;
  }

  function originFor(photo: Photo, wall: WallId) {
    const horizontalRole = wall === 'left' || wall === 'right' ? 'depth' : 'width';
    let horizontal: TraceShape | null = null;
    let vertical: TraceShape | null = null;
    for (const trace of photo.traces) {
      if (trace.role === horizontalRole) horizontal = trace.shape;
      if (trace.role === 'wall-height' || trace.role === 'eave') vertical = trace.shape;
    }
    if (!horizontal || !vertical) return null;
    return {
      leftX: Math.min(horizontal.a.x, horizontal.b.x),
      groundY: Math.max(vertical.a.y, vertical.b.y),
    };
  }

  function showError(message: string) {
    scaleError.hidden = false;
    scaleError.textContent = message;
  }

  function stageFit() {
    if (!traceImage.naturalWidth || tracer.hidden) return null;
    const rect = stage.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return null;
    return {
      rect,
      fit: fitContain(rect.width, rect.height, traceImage.naturalWidth, traceImage.naturalHeight),
    };
  }

  function placeImage() {
    const fitted = stageFit();
    if (!fitted) return;
    const { fit } = fitted;
    for (const el of [traceImage, overlay]) {
      el.style.left = `${fit.offsetX}px`;
      el.style.top = `${fit.offsetY}px`;
      el.style.width = `${fit.width}px`;
      el.style.height = `${fit.height}px`;
    }
    overlay.setAttribute('viewBox', `0 0 ${traceImage.naturalWidth} ${traceImage.naturalHeight}`);
  }

  function pointFromEvent(event: PointerEvent): Point | null {
    const fitted = stageFit();
    if (!fitted) return null;
    const raw = imagePointFromClient(
      event.clientX,
      event.clientY,
      fitted.rect.left,
      fitted.rect.top,
      fitted.fit,
      traceImage.naturalWidth,
      traceImage.naturalHeight,
    );
    return raw ? snapPixel(raw) : null;
  }

  function lengthLabel(shape: TraceShape, scale: number | null): string {
    const pixels = shapeSpans(shape);
    if (scale === null) {
      if (shape.kind === 'rect') {
        return `${formatNumber(pixels[0])} × ${formatNumber(pixels[1])} px`;
      }
      return `${formatNumber(pixels[0])} px`;
    }
    const feet = pixels.map((px) => pixelsToFeet(px, scale));
    if (shape.kind === 'rect') return `${formatNumber(feet[0])} × ${formatNumber(feet[1])} ft`;
    return `${formatNumber(feet[0])} ft`;
  }

  function renderChrome() {
    const photo = current();
    photoEmpty.hidden = photos.length > 0;
    scaleButton.setAttribute('aria-pressed', mode === 'scale' ? 'true' : 'false');
    measureButton.setAttribute('aria-pressed', mode === 'measure' ? 'true' : 'false');
    rectButton.setAttribute('aria-pressed', mode === 'rect' ? 'true' : 'false');
    const scaled = Boolean(photo && photo.referenceFeet !== null);
    measureButton.disabled = !scaled;
    rectButton.disabled = !scaled;
    if (!photo) return;

    traceTitle.textContent = photo.name;
    const pixels = photo.reference ? shapeSpans(photo.reference)[0] : 0;
    if (!photo.reference) {
      readout.textContent = 'Draw a line on the photo, then enter its real length.';
    } else if (photo.referenceFeet === null) {
      readout.textContent = `Reference line is ${formatNumber(pixels)} px. Enter its real length.`;
    } else {
      const scale = feetPerPixel(pixels, photo.referenceFeet);
      readout.textContent = `${formatNumber(photo.referenceFeet)} ft = ${formatNumber(pixels)} px, so ${formatNumber(scale)} ft per pixel.`;
    }
    traceHint.textContent = mode === 'scale'
      ? 'Drag a line over a known size, such as a 16 ft garage door or a 6\'8" front door.'
      : mode === 'rect'
        ? 'Drag a rectangle around a window or a door, then assign the wall.'
        : 'Drag a line along an edge, then assign it. Head-on photos are the most accurate.';
  }

  function renderThumbs() {
    photoList.querySelectorAll('.photo-row').forEach((row) => row.remove());
    for (const photo of photos) {
      const row = document.createElement('div');
      row.className = 'photo-row';
      const open = document.createElement('button');
      open.type = 'button';
      open.className = photo.id === activeId ? 'photo-open is-selected' : 'photo-open';
      const thumb = document.createElement('img');
      thumb.src = photo.url;
      thumb.alt = '';
      const name = document.createElement('span');
      name.textContent = photo.name;
      open.append(thumb, name);
      open.addEventListener('click', () => selectPhoto(photo.id));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'photo-remove';
      remove.textContent = 'Remove';
      remove.addEventListener('click', () => removePhoto(photo.id));
      row.append(open, remove);
      photoList.append(row);
    }
  }

  function addSvgLine(a: Point, b: Point, color: string, width: number, className: string) {
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', String(a.x));
    line.setAttribute('y1', String(a.y));
    line.setAttribute('x2', String(b.x));
    line.setAttribute('y2', String(b.y));
    line.setAttribute('stroke', color);
    line.setAttribute('stroke-width', String(width));
    line.setAttribute('stroke-linecap', 'round');
    if (className) line.setAttribute('class', className);
    overlay.append(line);
  }

  function addLabel(at: Point, text: string, fontSize: number) {
    const label = document.createElementNS(SVG_NS, 'text');
    label.setAttribute('x', String(at.x));
    label.setAttribute('y', String(at.y));
    label.setAttribute('font-size', String(fontSize));
    label.setAttribute('stroke-width', String(fontSize / 5));
    label.textContent = text;
    overlay.append(label);
  }

  function renderOverlay() {
    overlay.replaceChildren();
    const photo = current();
    if (!photo || !traceImage.naturalWidth) return;
    const scale = photoScale(photo);
    const stroke = Math.max(2, traceImage.naturalWidth / 180);
    const fontSize = Math.max(16, traceImage.naturalWidth / 28);

    const drawShape = (shape: TraceShape, color: string, className: string, label: string) => {
      if (shape.kind === 'line') {
        addSvgLine(shape.a, shape.b, '#f7f6f3', stroke + 3, '');
        addSvgLine(shape.a, shape.b, color, stroke, className);
        addLabel(
          { x: (shape.a.x + shape.b.x) / 2 + 8, y: (shape.a.y + shape.b.y) / 2 - 8 },
          label,
          fontSize,
        );
        return;
      }
      const x = Math.min(shape.a.x, shape.b.x);
      const y = Math.min(shape.a.y, shape.b.y);
      const rect = document.createElementNS(SVG_NS, 'rect');
      rect.setAttribute('x', String(x));
      rect.setAttribute('y', String(y));
      rect.setAttribute('width', String(Math.abs(shape.b.x - shape.a.x)));
      rect.setAttribute('height', String(Math.abs(shape.b.y - shape.a.y)));
      rect.setAttribute('fill', 'none');
      rect.setAttribute('stroke', color);
      rect.setAttribute('stroke-width', String(stroke));
      rect.setAttribute('class', className);
      overlay.append(rect);
      addLabel({ x: x + 8, y: y + fontSize }, label, fontSize);
    };

    if (photo.reference) {
      drawShape(photo.reference, '#c47b2b', 'ref', lengthLabel(photo.reference, scale));
    }
    for (const trace of photo.traces) {
      drawShape(trace.shape, '#2f5d50', 'trace', lengthLabel(trace.shape, scale));
    }
    if (draftStart && draftEnd) {
      const color = mode === 'scale' ? '#c47b2b' : '#2f5d50';
      if (mode === 'rect') {
        const rect = document.createElementNS(SVG_NS, 'rect');
        rect.setAttribute('x', String(Math.min(draftStart.x, draftEnd.x)));
        rect.setAttribute('y', String(Math.min(draftStart.y, draftEnd.y)));
        rect.setAttribute('width', String(Math.abs(draftEnd.x - draftStart.x)));
        rect.setAttribute('height', String(Math.abs(draftEnd.y - draftStart.y)));
        rect.setAttribute('fill', 'none');
        rect.setAttribute('stroke', color);
        rect.setAttribute('stroke-width', String(stroke));
        rect.setAttribute('class', 'draft');
        overlay.append(rect);
      } else {
        addSvgLine(draftStart, draftEnd, color, stroke, 'draft');
      }
    }
  }

  function renderMeasures() {
    measureList.replaceChildren();
    const photo = current();
    if (!photo) return;
    const scale = photoScale(photo);
    for (const trace of photo.traces) {
      const row = document.createElement('li');
      const feet = document.createElement('span');
      feet.className = 'measure-feet';
      const label = lengthLabel(trace.shape, scale);
      feet.textContent = label;
      const select = document.createElement('select');
      select.setAttribute('aria-label', `Assign ${label}`);
      const empty = document.createElement('option');
      empty.value = '';
      empty.textContent = 'Assign';
      select.append(empty);
      for (const role of MEASURE_ROLES) {
        const option = document.createElement('option');
        option.value = role.id;
        option.textContent = role.label;
        select.append(option);
      }
      select.value = trace.role ?? '';
      select.addEventListener('change', () => {
        trace.role = isMeasureRole(select.value) ? select.value : null;
        if (trace.role !== 'window' && trace.role !== 'door') trace.wall = null;
        else if (!trace.wall) trace.wall = 'front';
        publish();
        renderMeasures();
        renderOverlay();
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Remove';
      remove.addEventListener('click', () => {
        photo.traces = photo.traces.filter((item) => item.id !== trace.id);
        publish();
        renderMeasures();
        renderOverlay();
      });
      row.append(feet, select);
      if (trace.role === 'window' || trace.role === 'door') {
        const wall = document.createElement('select');
        wall.setAttribute('aria-label', `Wall for ${label}`);
        for (const id of WALLS) {
          const option = document.createElement('option');
          option.value = id;
          option.textContent = id[0].toUpperCase() + id.slice(1);
          wall.append(option);
        }
        wall.value = trace.wall ?? 'front';
        if (!trace.wall) trace.wall = 'front';
        wall.addEventListener('change', () => {
          trace.wall = wall.value as WallId;
          publish();
          renderMeasures();
        });
        row.append(wall);
      } else if (trace.role === 'eave') {
        const note = document.createElement('span');
        note.className = 'later-note';
        note.textContent = 'Sets the wall height';
        row.append(note);
      } else if (trace.role === 'ridge') {
        const note = document.createElement('span');
        note.className = 'later-note';
        note.textContent = 'Sets the pitch';
        row.append(note);
      }
      row.append(remove);
      measureList.append(row);
    }
  }

  function selectPhoto(id: string) {
    const photo = photos.find((item) => item.id === id);
    if (!photo) return;
    activeId = photo.id;
    mode = photo.referenceFeet === null ? 'scale' : 'measure';
    draftStart = null;
    draftEnd = null;
    tracer.hidden = false;
    scaleInput.value = photo.referenceText;
    scaleError.hidden = true;
    traceImage.alt = photo.name;
    if (traceImage.getAttribute('src') !== photo.url) traceImage.src = photo.url;
    renderThumbs();
    renderChrome();
    renderMeasures();
    placeImage();
    renderOverlay();
  }

  function removePhoto(id: string) {
    const photo = photos.find((item) => item.id === id);
    if (!photo) return;
    URL.revokeObjectURL(photo.url);
    const index = photos.findIndex((item) => item.id === id);
    photos.splice(index, 1);
    if (activeId === id) {
      activeId = photos[0]?.id ?? null;
      if (!activeId) {
        tracer.hidden = true;
        traceImage.removeAttribute('src');
      }
    }
    publish();
    renderThumbs();
    if (activeId) selectPhoto(activeId);
    else renderChrome();
  }

  function commit(a: Point, b: Point) {
    const photo = current();
    if (!photo) return;
    if (shapeSpans({ kind: 'line', a, b })[0] < 1) {
      renderOverlay();
      return;
    }
    if (mode === 'scale') {
      photo.reference = { kind: 'line', a, b };
      scaleError.hidden = true;
      if (photo.referenceFeet !== null) publish();
    } else if (mode === 'rect') {
      if (Math.abs(b.x - a.x) < 1 || Math.abs(b.y - a.y) < 1) {
        renderOverlay();
        return;
      }
      photo.traces.push({ id: nextId(), shape: { kind: 'rect', a, b }, role: null, wall: null });
    } else {
      photo.traces.push({ id: nextId(), shape: { kind: 'line', a, b }, role: null, wall: null });
    }
    renderChrome();
    renderMeasures();
    renderOverlay();
  }

  function applyScale() {
    const photo = current();
    if (!photo) return;
    if (!photo.reference) {
      showError('Draw the reference line first.');
      return;
    }
    const feet = parseLengthFeet(scaleInput.value);
    if (feet === null) {
      showError('Enter a length in feet, such as 16 or 6\'8".');
      return;
    }
    photo.referenceText = scaleInput.value.trim();
    photo.referenceFeet = feet;
    scaleError.hidden = true;
    mode = 'measure';
    publish();
    renderChrome();
    renderMeasures();
    renderOverlay();
  }

  fileInput.addEventListener('change', () => {
    const files = fileInput.files;
    if (!files) return;
    let selectId = activeId;
    for (const file of files) {
      const photo: Photo = {
        id: nextId(),
        name: file.name,
        url: URL.createObjectURL(file),
        reference: null,
        referenceFeet: null,
        referenceText: '',
        traces: [],
      };
      photos.push(photo);
      if (!selectId) selectId = photo.id;
    }
    fileInput.value = '';
    if (selectId) selectPhoto(selectId);
    else renderThumbs();
  });

  scaleButton.addEventListener('click', () => {
    mode = 'scale';
    draftStart = null;
    draftEnd = null;
    renderChrome();
    renderOverlay();
  });

  measureButton.addEventListener('click', () => {
    if (measureButton.disabled) return;
    mode = 'measure';
    draftStart = null;
    draftEnd = null;
    renderChrome();
    renderOverlay();
  });

  rectButton.addEventListener('click', () => {
    if (rectButton.disabled) return;
    mode = 'rect';
    draftStart = null;
    draftEnd = null;
    renderChrome();
    renderOverlay();
  });

  applyButton.addEventListener('click', applyScale);
  scaleInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    applyScale();
  });

  overlay.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const photo = current();
    if (!photo) return;
    if (mode === 'measure' && photo.referenceFeet === null) {
      showError('Set a scale before measuring.');
      return;
    }
    const point = pointFromEvent(event);
    if (!point) return;
    event.preventDefault();
    draftStart = point;
    draftEnd = point;
    overlay.setPointerCapture(event.pointerId);
    renderOverlay();
  });

  overlay.addEventListener('pointermove', (event) => {
    if (!draftStart) return;
    const point = pointFromEvent(event);
    if (!point) return;
    draftEnd = point;
    renderOverlay();
  });

  overlay.addEventListener('pointerup', (event) => {
    if (!draftStart) return;
    const start = draftStart;
    const end = pointFromEvent(event) ?? draftEnd;
    draftStart = null;
    draftEnd = null;
    if (!end) {
      renderOverlay();
      return;
    }
    commit(start, end);
  });

  overlay.addEventListener('pointercancel', () => {
    draftStart = null;
    draftEnd = null;
    renderOverlay();
  });

  traceImage.addEventListener('load', () => {
    placeImage();
    renderOverlay();
  });

  const observer = new ResizeObserver(() => {
    placeImage();
    renderOverlay();
  });
  observer.observe(stage);

  return {
    clearTrace(traceId: string) {
      for (const photo of photos) {
        const trace = photo.traces.find((item) => item.id === traceId);
        if (!trace) continue;
        trace.role = null;
        trace.wall = null;
        publish();
        if (photo.id === activeId) {
          renderMeasures();
          renderOverlay();
        }
        return;
      }
    },
  };
}
