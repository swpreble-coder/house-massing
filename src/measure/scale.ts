// Photo scale rules: docs/shape-rules.md

export interface Point {
  x: number;
  y: number;
}

/** One corner to the opposite corner, in image pixels. */
export interface LineShape {
  kind: 'line';
  a: Point;
  b: Point;
}

export interface RectShape {
  kind: 'rect';
  a: Point;
  b: Point;
}

export type TraceShape = LineShape | RectShape;

/**
 * Width, depth, and wall height fill the box.
 * Eave, ridge, window, and door are stored for the roof and opening build.
 */
export type MeasureRole =
  | 'width'
  | 'depth'
  | 'wall-height'
  | 'eave'
  | 'ridge'
  | 'window'
  | 'door';

export const MEASURE_ROLES: readonly { id: MeasureRole; label: string; kind: 'box' | 'later' }[] = [
  { id: 'width', label: 'Width', kind: 'box' },
  { id: 'depth', label: 'Depth', kind: 'box' },
  { id: 'wall-height', label: 'Wall height', kind: 'box' },
  { id: 'eave', label: 'Eave height', kind: 'later' },
  { id: 'ridge', label: 'Ridge height', kind: 'later' },
  { id: 'window', label: 'Window', kind: 'later' },
  { id: 'door', label: 'Door', kind: 'later' },
];

export function isMeasureRole(value: string): value is MeasureRole {
  return MEASURE_ROLES.some((role) => role.id === value);
}

export interface Span {
  pixels: number;
  feet: number;
}

export interface AssignedTrace {
  shape: TraceShape;
  role: MeasureRole | null;
}

export interface Opening {
  role: 'window' | 'door';
  /** Horizontal span, in feet. */
  width: number;
  /** Vertical span, in feet. A line has no second span, so it repeats the length. */
  height: number;
}

export interface HouseMeasures {
  width?: number;
  depth?: number;
  height?: number;
  /** Last traced ridge, ground to ridge, in feet. */
  ridgeHeight?: number;
  eaves: number[];
  ridges: number[];
  openings: Opening[];
}

export interface BoxDimensions {
  width?: number;
  depth?: number;
  height?: number;
}

/** Nearest image pixel. Tracing stores points on the photo's pixel grid. */
export function snapPixel(point: Point): Point {
  return { x: Math.round(point.x), y: Math.round(point.y) };
}

/**
 * A line has one span, its length.
 * A rectangle has the horizontal span, then the vertical span.
 */
export function shapeSpans(shape: TraceShape): number[] {
  const dx = shape.b.x - shape.a.x;
  const dy = shape.b.y - shape.a.y;
  if (shape.kind === 'line') return [Math.hypot(dx, dy)];
  return [Math.abs(dx), Math.abs(dy)];
}

/** Feet per image pixel from the one known line on that photo. */
export function feetPerPixel(referencePixels: number, referenceFeet: number): number {
  if (!(referencePixels > 0) || !(referenceFeet > 0)) {
    throw new Error('Reference length must be positive');
  }
  return referenceFeet / referencePixels;
}

/** `scale` is that photo's feet per pixel. */
export function pixelsToFeet(pixels: number, scale: number): number {
  if (!(pixels >= 0) || !(scale > 0)) {
    throw new Error('Pixel length and scale must be positive');
  }
  return pixels * scale;
}

export function spansInFeet(shape: TraceShape, scale: number): Span[] {
  return shapeSpans(shape).map((pixels) => ({
    pixels,
    feet: pixelsToFeet(pixels, scale),
  }));
}

/** The single length used by width, depth, wall height, eave, and ridge. */
export function primaryFeet(spans: readonly Span[]): number {
  if (spans.length === 0) throw new Error('A trace has no length');
  let best = spans[0];
  for (const span of spans) {
    if (span.feet > best.feet) best = span;
  }
  return best.feet;
}

/**
 * Later traces win when two traces on the same photo share a box dimension.
 * Pass null when that photo has no scale yet.
 */
export function collectMeasures(traces: readonly AssignedTrace[], scale: number | null): HouseMeasures {
  const result: HouseMeasures = { eaves: [], ridges: [], openings: [] };
  if (scale === null) return result;

  for (const trace of traces) {
    if (!trace.role) continue;
    const spans = spansInFeet(trace.shape, scale);
    const length = primaryFeet(spans);
    switch (trace.role) {
      case 'width':
        result.width = length;
        break;
      case 'depth':
        result.depth = length;
        break;
      case 'wall-height':
        result.height = length;
        break;
      case 'eave':
        result.eaves.push(length);
        result.height = length;
        break;
      case 'ridge':
        result.ridges.push(length);
        result.ridgeHeight = length;
        break;
      case 'window':
      case 'door':
        result.openings.push({
          role: trace.role,
          width: spans[0].feet,
          height: spans.length > 1 ? spans[1].feet : spans[0].feet,
        });
        break;
      default: {
        const unknown: never = trace.role;
        throw new Error(`unknown role ${unknown}`);
      }
    }
  }
  return result;
}

/** Later photos win when two photos assign the same box dimension. */
export function mergeBoxDimensions(parts: readonly BoxDimensions[]): BoxDimensions {
  const merged: BoxDimensions = {};
  for (const part of parts) {
    if (part.width !== undefined) merged.width = part.width;
    if (part.depth !== undefined) merged.depth = part.depth;
    if (part.height !== undefined) merged.height = part.height;
  }
  return merged;
}

/**
 * Decimal feet (`16`, `16.5`, `16 ft`) or feet and inches (`6'8"`, `6 ft 8 in`, `8"`).
 * Empty or non-positive text returns null.
 */
export function parseLengthFeet(input: string): number | null {
  const raw = input.trim().toLowerCase();
  if (raw === '') return null;
  const text = raw.replace(/inches|inch/g, 'in').replace(/feet|foot/g, 'ft').replace(/\s+/g, ' ').trim();

  const inchesOnly = text.match(/^(\d+(?:\.\d+)?)\s*(?:"|in)$/);
  if (inchesOnly) return positive(Number(inchesOnly[1]) / 12);

  const feetInches = text.match(
    /^(\d+(?:\.\d+)?)\s*(?:'|ft)\s*(?:-\s*)?(\d+(?:\.\d+)?)?\s*(?:"|in)?$/,
  );
  if (feetInches) {
    const feet = Number(feetInches[1]);
    const inches = feetInches[2] === undefined ? 0 : Number(feetInches[2]);
    if (!Number.isFinite(inches) || inches < 0) return null;
    return positive(feet + inches / 12);
  }

  const feetOnly = text.match(/^(\d+(?:\.\d+)?)$/);
  if (feetOnly) return positive(Number(feetOnly[1]));
  return null;
}

export interface PhotoOrigin {
  /** Image x of the wall's left corner. */
  leftX: number;
  /** Image y of the ground. Image y grows downward. */
  groundY: number;
}

/**
 * A rectangle's width, height, and its place on the wall.
 * Offset and sill are null until the photo has a corner and a ground line.
 */
export function measureRect(
  shape: RectShape,
  scale: number,
  origin: PhotoOrigin | null,
): { width: number; height: number; offset: number | null; sill: number | null } {
  const left = Math.min(shape.a.x, shape.b.x);
  const right = Math.max(shape.a.x, shape.b.x);
  const top = Math.min(shape.a.y, shape.b.y);
  const bottom = Math.max(shape.a.y, shape.b.y);
  return {
    width: pixelsToFeet(right - left, scale),
    height: pixelsToFeet(bottom - top, scale),
    offset: origin ? (left - origin.leftX) * scale : null,
    sill: origin ? (origin.groundY - bottom) * scale : null,
  };
}

export function formatFeet(feet: number): string {
  const rounded = Math.round((feet + 0) * 10000) / 10000;
  if (Object.is(rounded, -0) || rounded === 0) return '0';
  return String(rounded);
}

export interface DisplayRect {
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
}

/** Where an image drawn with object-fit: contain sits inside a box. */
export function fitContain(
  boxWidth: number,
  boxHeight: number,
  imageWidth: number,
  imageHeight: number,
): DisplayRect {
  if (!(boxWidth > 0) || !(boxHeight > 0) || !(imageWidth > 0) || !(imageHeight > 0)) {
    return { offsetX: 0, offsetY: 0, width: 0, height: 0 };
  }
  const scale = Math.min(boxWidth / imageWidth, boxHeight / imageHeight);
  const width = imageWidth * scale;
  const height = imageHeight * scale;
  return {
    offsetX: (boxWidth - width) / 2,
    offsetY: (boxHeight - height) / 2,
    width,
    height,
  };
}

/** Map a pointer into image pixels, clamped to the photo. */
export function imagePointFromClient(
  clientX: number,
  clientY: number,
  boxLeft: number,
  boxTop: number,
  fit: DisplayRect,
  imageWidth: number,
  imageHeight: number,
): Point | null {
  if (!(fit.width > 0) || !(fit.height > 0) || !(imageWidth > 0) || !(imageHeight > 0)) return null;
  const x = ((clientX - boxLeft - fit.offsetX) / fit.width) * imageWidth;
  const y = ((clientY - boxTop - fit.offsetY) / fit.height) * imageHeight;
  return {
    x: Math.min(imageWidth, Math.max(0, x)),
    y: Math.min(imageHeight, Math.max(0, y)),
  };
}

function positive(value: number): number | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
}
