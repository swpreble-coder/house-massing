import { formatNumber } from '../geometry/box';
import type { PlanPoint } from '../geometry/planPart';
import { formatFeetInches, isAxisRect, spanOf, type PlanSheet, type SheetPart, type SheetSpan } from './sheet';

const WIDTH = 3000;
const MARGIN = 60;
const PLAN_TOP = 260;
const DIM_ROOM = 230;
const MAX_PLAN_HEIGHT = 2000;
const LEGEND_GAP = 100;
const FONT = 'DejaVu Sans, Arial, Helvetica, sans-serif';
const TEXT = 24;
const LINE = 30;
const BADGE = 20;
const ROW = 36;
const INSET = 24;
const EDGES_PER_LINE = 3;
const HEADERS = ['#', 'Part', 'L', 'W', 'Wall or eave', 'Ridge or top', 'Pitch', 'Notes'];
const SUBTITLE = 'Feet and inches. Heights from patio grade. L is left to right. W is front to back.';

interface Point {
  x: number;
  y: number;
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface Label {
  x: number;
  y: number;
  lines: string[];
  box: Box;
}

interface Dim {
  a: Point;
  b: Point;
  text: string;
  side: 1 | -1;
}

interface Placed {
  part: SheetPart;
  ring: Point[];
  badge: Point;
  label: Label | null;
  dims: Dim[];
}

interface Layout {
  project: (point: PlanPoint) => Point;
  frame: Box;
  placed: Placed[];
  legendX: number;
}

export function planSvg(sheet: PlanSheet): { svg: string; width: number; height: number } {
  const columns = columnWidths(sheet.parts);
  const open = layout(sheet, 0);
  const view = open.placed.every((item) => item.label) ? open : layout(sheet, sum(columns));
  const legend = view.placed.filter((item) => !item.label).map((item) => item.part);
  const legendBottom = legend.length > 0 ? PLAN_TOP + legendHeight(legend) : 0;
  const height = Math.ceil(Math.max(view.frame.y1 + DIM_ROOM, legendBottom) + MARGIN);
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}" font-family="${FONT}">`,
    `<rect width="${WIDTH}" height="${height}" fill="#fff"/>`,
    titleSvg(sheet.title),
    frontArrow(),
    geometrySvg(view),
    dimensionsSvg(view, sheet.wall, sheet.roof),
    ...view.placed.map(partSvg),
    legendSvg(legend, view.legendX, columns),
    '</svg>',
  ].join('\n');
  return { svg: `${svg}\n`, width: WIDTH, height };
}

function layout(sheet: PlanSheet, legendWidth: number): Layout {
  const left = MARGIN + DIM_ROOM;
  const right = WIDTH - MARGIN - (legendWidth > 0 ? legendWidth + LEGEND_GAP : 0);
  const sign = sheet.front === 'maxZ' ? -1 : 1;
  const all = spanOf(sheet.parts.flatMap((part) => [part.wall, part.roof, part.ridge ?? []]));
  const scale = Math.min((right - left) / Math.max(all.widthFt, 1), MAX_PLAN_HEIGHT / Math.max(all.depthFt, 1));
  const originX = sign > 0 ? all.minX : all.maxX;
  const originZ = sign > 0 ? all.minZ : all.maxZ;
  const project = ([x, z]: PlanPoint): Point => ({
    x: left + sign * (x - originX) * scale,
    y: PLAN_TOP + sign * (z - originZ) * scale,
  });
  const frame = { x0: left, y0: PLAN_TOP, x1: left + all.widthFt * scale, y1: PLAN_TOP + all.depthFt * scale };
  return { project, frame, placed: place(sheet.parts, project), legendX: right + LEGEND_GAP };
}

function place(parts: readonly SheetPart[], project: (point: PlanPoint) => Point): Placed[] {
  const placed: Placed[] = parts.map((part) => {
    const ring = mainRing(part).map(project);
    return { part, ring, badge: centroid(ring), label: null, dims: [] };
  });
  const badges = new Map<Placed, Box>();
  for (const item of placed) {
    item.badge = freeBadge(item.badge, [...badges.values()]);
    badges.set(item, badgeBox(item.badge));
  }
  const labels: Box[] = [];
  const bySize = [...placed].sort((a, b) => Math.abs(area(b.ring)) - Math.abs(area(a.ring)));
  for (const item of bySize) {
    const others = [...badges].filter(([owner]) => owner !== item).map(([, box]) => box);
    item.label = fitLabel(item, [...others, ...labels]);
    if (!item.label) continue;
    labels.push(item.label.box);
    badges.delete(item);
  }
  const texts: Box[] = [...badges.values(), ...labels];
  for (const item of bySize) {
    if (item.label) item.dims = partDims(item, texts, labels);
  }
  return placed;
}

function freeBadge(at: Point, taken: readonly Box[]): Point {
  const step = 2 * BADGE + 8;
  const offsets = [0, 1, -1, 2, -2, 3, -3].flatMap((dy) => [0, 1, -1].map((dx) => ({ x: at.x + dx * step, y: at.y + dy * step })));
  return offsets.find((point) => !taken.some((box) => overlaps(badgeBox(point), box))) ?? at;
}

function badgeBox(at: Point): Box {
  const r = BADGE + 4;
  return { x0: at.x - r, y0: at.y - r, x1: at.x + r, y1: at.y + r };
}

function fitLabel(item: Placed, taken: readonly Box[]): Label | null {
  const lines = labelLines(item.part);
  const width = Math.max(...lines.map((line, index) => textWidth(line, TEXT, index === 0)));
  const height = lines.length * LINE;
  const ring = bounds(item.ring);
  const spreadX = (ring.x1 - ring.x0) / 4;
  const spreadY = (ring.y1 - ring.y0) / 4;
  const center = item.badge;
  const candidates = [0, -1, 1].flatMap((dy) => [0, -1, 1].map((dx) => ({ x: center.x + dx * spreadX, y: center.y + dy * spreadY })));
  for (const at of candidates) {
    const box = { x0: at.x - width / 2 - 8, y0: at.y - height / 2 - 6, x1: at.x + width / 2 + 8, y1: at.y + height / 2 + 6 };
    if (contains(item.ring, box) && !taken.some((other) => overlaps(box, other))) return { x: at.x, y: at.y, lines, box };
  }
  return null;
}

function partDims(item: Placed, texts: Box[], labels: readonly Box[]): Dim[] {
  const ring = mainRing(item.part);
  if (!isAxisRect(ring)) return [];
  const span = spanOf([ring]);
  const box = bounds(item.ring);
  const across = ([1, -1] as const).map((side): Dim => {
    const y = side > 0 ? box.y0 + INSET : box.y1 - INSET;
    return { a: { x: box.x0, y }, b: { x: box.x1, y }, text: feet(span.widthFt), side };
  });
  const down = ([1, -1] as const).map((side): Dim => {
    const x = side > 0 ? box.x0 + INSET : box.x1 - INSET;
    return { a: { x, y: box.y0 }, b: { x, y: box.y1 }, text: feet(span.depthFt), side };
  });
  const dims: Dim[] = [];
  for (const choices of [across, down]) {
    const dim = choices.find((choice) => dimFits(choice, texts, labels));
    if (!dim) continue;
    dims.push(dim);
    texts.push(dimTextBox(dim));
  }
  return dims;
}

function dimFits(dim: Dim, texts: readonly Box[], labels: readonly Box[]): boolean {
  const length = Math.hypot(dim.b.x - dim.a.x, dim.b.y - dim.a.y);
  if (length < textWidth(dim.text, TEXT) + 80) return false;
  const line = { x0: Math.min(dim.a.x, dim.b.x) - 2, y0: Math.min(dim.a.y, dim.b.y) - 2, x1: Math.max(dim.a.x, dim.b.x) + 2, y1: Math.max(dim.a.y, dim.b.y) + 2 };
  return !texts.some((box) => overlaps(dimTextBox(dim), box)) && !labels.some((box) => overlaps(line, box));
}

function dimTextBox(dim: Dim): Box {
  const at = dimCenter(dim);
  const half = textWidth(dim.text, TEXT) / 2 + 6;
  const thick = TEXT * 0.6;
  return vertical(dim)
    ? { x0: at.x - thick, y0: at.y - half, x1: at.x + thick, y1: at.y + half }
    : { x0: at.x - half, y0: at.y - thick, x1: at.x + half, y1: at.y + thick };
}

function dimCenter(dim: Dim): Point {
  const mid = midpoint(dim);
  const shift = dim.side * (TEXT * 0.6 + 4);
  return vertical(dim) ? { x: mid.x + shift, y: mid.y } : { x: mid.x, y: mid.y + shift };
}

function labelLines(part: SheetPart): string[] {
  const lines = [`${part.n} ${part.name}`, `L ${feet(part.lengthFt)} × W ${feet(part.widthFt)}`];
  if (part.wallHeightFt !== null) lines.push(`${part.wall.length > 0 ? 'Wall' : 'Eave'} ${feet(part.wallHeightFt)}`);
  if (part.topHeightFt !== null) lines.push(`${part.ridge ? 'Ridge' : 'Top'} ${feet(part.topHeightFt)}`);
  if (part.pitch !== null) lines.push(`Pitch ${pitchText(part.pitch)}`);
  if (part.outline === 'polygon') lines.push('polygon');
  if (part.outline === 'edges') lines.push(...edgeLines(part.edgesFt));
  return lines;
}

function edgeLines(edges: readonly number[]): string[] {
  const lines: string[] = [];
  for (let i = 0; i < edges.length; i += EDGES_PER_LINE) {
    const chunk = edges.slice(i, i + EDGES_PER_LINE).map(feet).join(', ');
    lines.push(i === 0 ? `Edges ${chunk}` : chunk);
  }
  return lines;
}

function legendCells(part: SheetPart): string[] {
  const eave = part.wall.length > 0 ? '' : 'eave ';
  return [
    String(part.n),
    part.name,
    feet(part.lengthFt),
    feet(part.widthFt),
    part.wallHeightFt === null ? '' : `${eave}${feet(part.wallHeightFt)}`,
    part.topHeightFt === null ? '' : feet(part.topHeightFt),
    part.pitch === null ? '' : pitchText(part.pitch),
    part.outline === 'rect' ? '' : part.outline,
  ];
}

function columnWidths(parts: readonly SheetPart[]): number[] {
  const rows = [HEADERS, ...parts.map(legendCells)];
  return HEADERS.map((_, column) => Math.max(...rows.map((row) => textWidth(row[column], TEXT, row === HEADERS))) + 28);
}

function legendHeight(parts: readonly SheetPart[]): number {
  return 90 + sum(parts.map((part) => ROW * (1 + legendEdgeLines(part).length)));
}

function legendEdgeLines(part: SheetPart): string[] {
  return part.outline === 'edges' ? edgeLines(part.edgesFt) : [];
}

function titleSvg(title: string): string {
  return [
    '<g id="title">',
    `<text x="${MARGIN}" y="96" font-size="52" font-weight="bold">${escapeXml(title)}</text>`,
    `<text x="${MARGIN}" y="150" font-size="30" fill="#333">${escapeXml(SUBTITLE)}</text>`,
    '</g>',
  ].join('\n');
}

function frontArrow(): string {
  const x = WIDTH - MARGIN - 30;
  return [
    '<g id="front-arrow">',
    `<line x1="${x}" y1="${PLAN_TOP - 50}" x2="${x}" y2="76" stroke="#222" stroke-width="5"/>`,
    `<polygon points="${x},36 ${x - 18},80 ${x + 18},80" fill="#222"/>`,
    `<text x="${x - 32}" y="150" font-size="32" font-weight="bold" text-anchor="end">Front</text>`,
    '</g>',
  ].join('\n');
}

function geometrySvg(view: Layout): string {
  const polygon = (ring: readonly PlanPoint[], style: string) =>
    ring.length > 0 ? `<polygon points="${ring.map((point) => pointText(view.project(point))).join(' ')}" fill="none" ${style}/>` : '';
  const parts = view.placed.map((item) => item.part);
  return [
    '<g id="roofs">',
    ...parts.map((part) => polygon(part.roof, 'stroke="#a3a3a3" stroke-width="2"')),
    '</g>',
    '<g id="walls">',
    ...parts.map((part) => polygon(part.wall, 'stroke="#1e1e1e" stroke-width="3" stroke-linejoin="round"')),
    '</g>',
    '<g id="ridges">',
    ...parts.flatMap((part) => (part.ridge ? [segment(view.project(part.ridge[0]), view.project(part.ridge[1]), 'stroke="#8b3a0e" stroke-width="7" stroke-linecap="round"')] : [])),
    '</g>',
  ]
    .filter((line) => line !== '')
    .join('\n');
}

function dimensionsSvg(view: Layout, wall: SheetSpan, roof: SheetSpan): string {
  const partLines = view.placed.flatMap((item) => item.dims.map((dim) => dimStroke(dim, '#4a6585', 1.5)));
  return [
    '<g id="dimensions">',
    ...partLines,
    ...overallSvg(view, 'wall', 'Walls', wall, 70),
    ...overallSvg(view, 'roof', 'Roof edge', roof, 140),
    '</g>',
  ].join('\n');
}

function overallSvg(view: Layout, key: string, word: string, span: SheetSpan, gap: number): string[] {
  const a = view.project([span.minX, span.minZ]);
  const b = view.project([span.maxX, span.maxZ]);
  const x0 = Math.min(a.x, b.x);
  const x1 = Math.max(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const y1 = Math.max(a.y, b.y);
  const y = view.frame.y1 + gap;
  const x = view.frame.x0 - gap;
  const extension = 'stroke="#9a9a9a" stroke-width="1.5"';
  const across: Dim = { a: { x: x0, y }, b: { x: x1, y }, text: `${word} ${feet(span.widthFt)}`, side: -1 };
  const down: Dim = { a: { x, y: y0 }, b: { x, y: y1 }, text: `${word} ${feet(span.depthFt)}`, side: 1 };
  return [
    segment({ x: x0, y: view.frame.y1 + 12 }, { x: x0, y: y + 14 }, extension),
    segment({ x: x1, y: view.frame.y1 + 12 }, { x: x1, y: y + 14 }, extension),
    segment({ x: view.frame.x0 - 12, y: y0 }, { x: x - 14, y: y0 }, extension),
    segment({ x: view.frame.x0 - 12, y: y1 }, { x: x - 14, y: y1 }, extension),
    dimStroke(across, '#222', 2),
    dimStroke(down, '#222', 2),
    dimText(across, '#222', `overall-${key}-width`),
    dimText(down, '#222', `overall-${key}-depth`),
  ];
}

function dimStroke(dim: Dim, color: string, weight: number): string {
  const style = `stroke="${color}" stroke-width="${weight}"`;
  const tick = (at: Point) => segment({ x: at.x - 9, y: at.y + 9 }, { x: at.x + 9, y: at.y - 9 }, style);
  return [segment(dim.a, dim.b, style), tick(dim.a), tick(dim.b)].join('\n');
}

function dimText(dim: Dim, color: string, id = ''): string {
  const at = dimCenter(dim);
  const width = textWidth(dim.text, TEXT) + 16;
  const height = TEXT + 12;
  const turn = vertical(dim) ? ` transform="rotate(-90 ${num(at.x)} ${num(at.y)})"` : '';
  const tag = id ? ` id="${id}"` : '';
  return [
    `<g${turn}>`,
    `<rect x="${num(at.x - width / 2)}" y="${num(at.y - height / 2)}" width="${num(width)}" height="${num(height)}" fill="#fff"/>`,
    `<text${tag} x="${num(at.x)}" y="${num(at.y + TEXT * 0.35)}" font-size="${TEXT}" text-anchor="middle" fill="${color}">${escapeXml(dim.text)}</text>`,
    '</g>',
  ].join('');
}

function partSvg(item: Placed): string {
  const body = item.label ? labelSvg(item.label) : badgeSvg(item.badge, item.part.n);
  return [`<g id="part-${item.part.slug}">`, body, ...item.dims.map((dim) => dimText(dim, '#2d4660')), '</g>'].join('\n');
}

function labelSvg(label: Label): string {
  const top = label.y - (label.lines.length * LINE) / 2 + LINE * 0.78;
  const plate = `<rect x="${num(label.box.x0)}" y="${num(label.box.y0)}" width="${num(label.box.x1 - label.box.x0)}" height="${num(label.box.y1 - label.box.y0)}" fill="#fff"/>`;
  const lines = label.lines.map((line, index) => {
    const weight = index === 0 ? ' font-weight="bold"' : '';
    return `<text x="${num(label.x)}" y="${num(top + index * LINE)}" font-size="${TEXT}" text-anchor="middle"${weight}>${escapeXml(line)}</text>`;
  });
  return [plate, ...lines].join('\n');
}

function badgeSvg(at: Point, n: number): string {
  return [
    `<circle cx="${num(at.x)}" cy="${num(at.y)}" r="${BADGE}" fill="#fff" stroke="#1e1e1e" stroke-width="2"/>`,
    `<text x="${num(at.x)}" y="${num(at.y + TEXT * 0.36)}" font-size="${TEXT}" font-weight="bold" text-anchor="middle">${n}</text>`,
  ].join('\n');
}

function legendSvg(parts: readonly SheetPart[], x: number, columns: readonly number[]): string {
  if (parts.length === 0) return '<g id="legend"></g>';
  const starts = columns.map((_, index) => x + sum(columns.slice(0, index)));
  const row = (cells: readonly string[], y: number, extra: string) =>
    `<text y="${num(y)}" font-size="${TEXT}"${extra}>${cells.map((cell, index) => `<tspan x="${num(starts[index])}">${escapeXml(cell)}</tspan>`).join('')}`;
  const out = [
    '<g id="legend">',
    `<text x="${num(x)}" y="${PLAN_TOP + 26}" font-size="28" font-weight="bold">Parts not labeled on the plan</text>`,
    `${row(HEADERS, PLAN_TOP + 74, ' font-weight="bold"')}</text>`,
    segment({ x, y: PLAN_TOP + 86 }, { x: x + sum(columns), y: PLAN_TOP + 86 }, 'stroke="#555" stroke-width="1.5"'),
  ];
  let y = PLAN_TOP + 90 + ROW * 0.75;
  for (const part of parts) {
    const extra = legendEdgeLines(part).map((line) => `<tspan x="${num(starts[1])}" dy="${ROW}">${escapeXml(line)}</tspan>`);
    out.push(`${row(legendCells(part), y, '')}${extra.join('')}</text>`);
    y += ROW * (1 + extra.length);
  }
  out.push('</g>');
  return out.join('\n');
}

function mainRing(part: SheetPart): PlanPoint[] {
  return part.wall.length > 0 ? part.wall : part.roof;
}

function segment(a: Point, b: Point, style: string): string {
  return `<line x1="${num(a.x)}" y1="${num(a.y)}" x2="${num(b.x)}" y2="${num(b.y)}" ${style}/>`;
}

function midpoint(dim: Dim): Point {
  return { x: (dim.a.x + dim.b.x) / 2, y: (dim.a.y + dim.b.y) / 2 };
}

function vertical(dim: Dim): boolean {
  return Math.abs(dim.b.y - dim.a.y) > Math.abs(dim.b.x - dim.a.x);
}

function area(ring: readonly Point[]): number {
  let total = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    total += a.x * b.y - b.x * a.y;
  }
  return total / 2;
}

function centroid(ring: readonly Point[]): Point {
  const twice = 2 * area(ring);
  if (Math.abs(twice) < 1e-6) {
    const box = bounds(ring);
    return { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 };
  }
  let x = 0;
  let y = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const cross = a.x * b.y - b.x * a.y;
    x += (a.x + b.x) * cross;
    y += (a.y + b.y) * cross;
  }
  return { x: x / (3 * twice), y: y / (3 * twice) };
}

function bounds(ring: readonly Point[]): Box {
  if (ring.length === 0) return { x0: 0, y0: 0, x1: 0, y1: 0 };
  const xs = ring.map((point) => point.x);
  const ys = ring.map((point) => point.y);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

function contains(ring: readonly Point[], box: Box): boolean {
  const xs = [box.x0, (box.x0 + box.x1) / 2, box.x1];
  const ys = [box.y0, (box.y0 + box.y1) / 2, box.y1];
  return xs.every((x) => ys.every((y) => inside(ring, { x, y })));
}

function inside(ring: readonly Point[], point: Point): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > point.y !== b.y > point.y && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

function overlaps(a: Box, b: Box): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

function textWidth(text: string, size: number, bold = false): number {
  let em = 0;
  for (const ch of text) em += charWidth(ch);
  return em * size * (bold ? 1.1 : 1);
}

function charWidth(ch: string): number {
  if (/[0-9]/.test(ch)) return 0.64;
  if (`ijl'|.,:;!`.includes(ch)) return 0.3;
  if (` frt-/"()`.includes(ch)) return 0.42;
  if ('mwMW×'.includes(ch)) return 0.95;
  if (/[A-Z]/.test(ch)) return 0.74;
  return 0.62;
}

function feet(value: number): string {
  return formatFeetInches(value);
}

function pitchText(pitch: number): string {
  return `${formatNumber(pitch)}/12`;
}

function pointText(point: Point): string {
  return `${num(point.x)},${num(point.y)}`;
}

function num(value: number): string {
  return value.toFixed(1);
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
