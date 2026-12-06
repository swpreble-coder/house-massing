import { describe, expect, it } from 'vitest';
import {
  collectMeasures,
  feetPerPixel,
  fitContain,
  formatFeet,
  imagePointFromClient,
  measureRect,
  mergeBoxDimensions,
  parseLengthFeet,
  pixelsToFeet,
  shapeSpans,
  snapPixel,
  type LineShape,
} from '../src/measure/scale';

const line = (x0: number, y0: number, x1: number, y1: number): LineShape => ({
  kind: 'line',
  a: { x: x0, y: y0 },
  b: { x: x1, y: y1 },
});

describe('photo scale', () => {
  it('turns a 160 px reference of 16 ft into 0.1 ft per pixel, then a 300 px line into 30 ft', () => {
    const reference = line(10, 20, 170, 20);
    const width = line(10, 80, 310, 80);
    expect(shapeSpans(reference)[0]).toBe(160);
    expect(shapeSpans(width)[0]).toBe(300);

    const scale = feetPerPixel(shapeSpans(reference)[0], 16);
    expect(scale).toBeCloseTo(0.1, 10);
    expect(pixelsToFeet(shapeSpans(width)[0], scale)).toBe(30);
    expect(formatFeet(pixelsToFeet(300, scale))).toBe('30');

    const measured = collectMeasures([{ shape: width, role: 'width' }], scale);
    expect(measured.width).toBe(30);
    expect(measured.depth).toBeUndefined();
    expect(measured.height).toBeUndefined();
  });

  it('measures a 3-4-5 line and both sides of a rectangle', () => {
    expect(shapeSpans(line(0, 0, 3, 4))[0]).toBe(5);
    expect(shapeSpans({ kind: 'rect', a: { x: 8, y: 90 }, b: { x: 48, y: 0 } })).toEqual([40, 90]);
  });

  it('rejects a non-positive reference', () => {
    expect(() => feetPerPixel(0, 16)).toThrow(/positive/);
    expect(() => feetPerPixel(160, 0)).toThrow(/positive/);
    expect(() => pixelsToFeet(-1, 0.1)).toThrow(/positive/);
  });
});

describe('parseLengthFeet', () => {
  it('parses decimal feet', () => {
    expect(parseLengthFeet('16')).toBe(16);
    expect(parseLengthFeet('16.5')).toBe(16.5);
    expect(parseLengthFeet('16 ft')).toBe(16);
    expect(parseLengthFeet('16ft')).toBe(16);
    expect(parseLengthFeet('16 feet')).toBe(16);
  });

  it('parses feet and inches, including 6\'8"', () => {
    const door = 6 + 8 / 12;
    expect(parseLengthFeet(`6'8"`)).toBeCloseTo(door, 10);
    expect(parseLengthFeet(`6'8`)).toBeCloseTo(door, 10);
    expect(parseLengthFeet(`6' 8"`)).toBeCloseTo(door, 10);
    expect(parseLengthFeet(`6'-8"`)).toBeCloseTo(door, 10);
    expect(parseLengthFeet('6 ft 8 in')).toBeCloseTo(door, 10);
    expect(parseLengthFeet('6 feet 8 inches')).toBeCloseTo(door, 10);
    expect(parseLengthFeet('8"')).toBeCloseTo(8 / 12, 10);
    expect(parseLengthFeet('8 in')).toBeCloseTo(8 / 12, 10);
    expect(parseLengthFeet(`0'8"`)).toBeCloseTo(8 / 12, 10);

    const scale = feetPerPixel(80, parseLengthFeet(`6'8"`)!);
    expect(pixelsToFeet(120, scale)).toBeCloseTo(10, 8);
    expect(formatFeet(pixelsToFeet(120, scale))).toBe('10');
  });

  it('rejects empty, zero, and junk', () => {
    expect(parseLengthFeet('')).toBeNull();
    expect(parseLengthFeet('  ')).toBeNull();
    expect(parseLengthFeet('0')).toBeNull();
    expect(parseLengthFeet(`0'0"`)).toBeNull();
    expect(parseLengthFeet('-4')).toBeNull();
    expect(parseLengthFeet('abc')).toBeNull();
    expect(parseLengthFeet(`6'8'`)).toBeNull();
  });
});

describe('assignment', () => {
  const scale = feetPerPixel(160, 16);

  it('fills the box from width, depth, and wall height, and keeps the later roles', () => {
    const measured = collectMeasures(
      [
        { shape: line(0, 0, 300, 0), role: 'width' },
        { shape: line(0, 0, 50, 0), role: 'eave' },
        { shape: line(0, 0, 400, 0), role: 'depth' },
        { shape: line(0, 0, 0, 120), role: 'wall-height' },
        { shape: line(0, 0, 70, 0), role: 'ridge' },
        { shape: { kind: 'rect', a: { x: 0, y: 0 }, b: { x: 40, y: 80 } }, role: 'window' },
        { shape: line(0, 0, 36, 0), role: 'door' },
      ],
      scale,
    );

    expect(measured.width).toBe(30);
    expect(measured.depth).toBe(40);
    expect(measured.height).toBe(12);
    expect(measured.eaves).toEqual([5]);
    expect(measured.ridges).toEqual([7]);
    expect(measured.ridgeHeight).toBe(7);
    expect(measured.openings).toEqual([
      { role: 'window', width: 4, height: 8 },
      { role: 'door', width: 3.6, height: 3.6 },
    ]);
  });

  it('lets the later trace win and ignores a photo with no scale', () => {
    const measured = collectMeasures(
      [
        { shape: line(0, 0, 300, 0), role: 'width' },
        { shape: line(0, 0, 200, 0), role: 'width' },
      ],
      scale,
    );
    expect(measured.width).toBe(20);
    expect(collectMeasures([{ shape: line(0, 0, 300, 0), role: 'width' }], null)).toEqual({
      eaves: [],
      ridges: [],
      openings: [],
    });
  });

  it('places a rectangle from the wall corner and the ground', () => {
    const placed = measureRect(
      { kind: 'rect', a: { x: 80, y: 130 }, b: { x: 110, y: 200 } },
      scale,
      { leftX: 40, groundY: 200 },
    );
    expect(placed).toEqual({ width: 3, height: 7, offset: 4, sill: 0 });
    expect(measureRect({ kind: 'rect', a: { x: 0, y: 0 }, b: { x: 40, y: 80 } }, scale, null)).toEqual({
      width: 4,
      height: 8,
      offset: null,
      sill: null,
    });
  });

  it('lets a later eave replace the wall height', () => {
    const measured = collectMeasures(
      [
        { shape: line(0, 0, 0, 120), role: 'wall-height' },
        { shape: line(0, 0, 0, 140), role: 'eave' },
      ],
      scale,
    );
    expect(measured.height).toBe(14);
    expect(measured.eaves).toEqual([14]);
  });

  it('uses the longer side when a rectangle is assigned to a single length', () => {
    const measured = collectMeasures(
      [{ shape: { kind: 'rect', a: { x: 0, y: 0 }, b: { x: 40, y: 90 } }, role: 'eave' }],
      scale,
    );
    expect(measured.eaves).toEqual([9]);
    expect(measured.width).toBeUndefined();
  });

  it('merges photos, with the later photo winning', () => {
    expect(mergeBoxDimensions([{ width: 30, height: 12 }, { depth: 40 }])).toEqual({
      width: 30,
      height: 12,
      depth: 40,
    });
    expect(mergeBoxDimensions([{ width: 30 }, { width: 28 }])).toEqual({ width: 28 });
  });
});

describe('image pixels', () => {
  it('fits a photo inside the stage and maps a pointer back to a pixel', () => {
    const fit = fitContain(746, 480, 640, 480);
    expect(fit.width).toBe(640);
    expect(fit.height).toBe(480);
    expect(fit.offsetX).toBe(53);
    expect(fit.offsetY).toBe(0);

    const point = imagePointFromClient(100 + 53, 36, 0, 0, fit, 640, 480);
    expect(point).toEqual({ x: 100, y: 36 });
    expect(snapPixel({ x: 100.4, y: 35.6 })).toEqual({ x: 100, y: 36 });
    expect(fitContain(0, 10, 10, 10)).toEqual({ offsetX: 0, offsetY: 0, width: 0, height: 0 });
  });
});
