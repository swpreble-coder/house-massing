import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { Vec3 } from '../src/geometry/box';
import { SAMPLE_HOUSE, eaveEdgeHeight, ridgeHeightOf } from '../src/geometry/house';
import { buildMassing, parseMassing, singleWing } from '../src/geometry/massing';
import {
  cameraBasis,
  demoCamera,
  heightAt,
  impliedPitch,
  keyPoints,
  project,
  solveCamera,
  type Camera,
  type KeyPoint,
} from '../src/photo/check';
import { renderOverlay, syntheticPhoto } from '../src/photo/overlay';

function dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function nearMesh(point: Vec3, vertices: readonly Vec3[], limit: number): boolean {
  return vertices.some((vertex) => dist(point, vertex) < limit);
}

function house95() {
  return parseMassing(JSON.parse(readFileSync('samples/house_95x79.json', 'utf8')));
}

describe('key points', () => {
  it('names the sample gable corners', () => {
    const spec = singleWing(SAMPLE_HOUSE);
    const points = keyPoints(spec);
    const eaves = points.filter((point) => point.role === 'eave');
    const walls = points.filter((point) => point.role === 'wall');
    const ridges = points.filter((point) => point.role === 'ridge');
    expect(eaves).toHaveLength(4);
    expect(walls).toHaveLength(4);
    expect(ridges).toHaveLength(2);
    for (const eave of eaves) expect(eave.at[1]).toBeCloseTo(eaveEdgeHeight(SAMPLE_HOUSE), 5);
    for (const wall of walls) expect(wall.at[1]).toBeCloseTo(SAMPLE_HOUSE.height, 5);
    for (const ridge of ridges) expect(ridge.at[1]).toBeCloseTo(ridgeHeightOf(SAMPLE_HOUSE), 5);
    expect(points.map((point) => point.name)).toEqual(expect.arrayContaining(['main.peak.low', 'main.peak.high']));
    const mesh = buildMassing(spec);
    for (const point of points) {
      if (point.role === 'wall') continue;
      expect(nearMesh(point.at, mesh.vertices, 0.05)).toBe(true);
    }
  });

  it('names the 95 ft house corners', () => {
    const spec = house95();
    const points = keyPoints(spec);
    const names = points.map((point) => point.name);
    expect(new Set(names).size).toBe(names.length);
    const of = (part: string) => points.filter((point) => point.part === part);
    expect(of('main_2story').some((point) => point.role === 'eave')).toBe(true);
    expect(of('main_2story').some((point) => point.role === 'wall')).toBe(true);
    expect(of('main_2story').some((point) => point.role === 'ridge')).toBe(true);
    expect(of('main_2story').some((point) => point.role === 'peak')).toBe(false);
    expect(names).toContain('left_wing_front_gable.peak.high');
    expect(names).toContain('front_middle_gable.peak.low');
    expect(names).toContain('front_middle_gable.peak.high');
    expect(names).toContain('left_bay_polygon.peak');
    expect(names).toContain('dormer_left.peak.low');
    expect(names).toContain('dormer_right.peak.low');
    expect(names).toContain('dormer_left.eave.0');
    expect(of('rear_porch_metal').some((point) => point.role === 'eave')).toBe(true);
    expect(of('rear_porch_metal').some((point) => point.role === 'wall')).toBe(false);
    expect(points).toHaveLength(133);
    const mesh = buildMassing(spec);
    const onRoof = points.filter((point) => point.role === 'eave' || point.role === 'ridge' || point.role === 'peak');
    for (const point of onRoof) expect(nearMesh(point.at, mesh.vertices, 0.05)).toBe(true);
  });
});

describe('camera match', () => {
  const width = 1280;
  const height = 960;
  const truth: Camera = {
    eye: [18, 28, -62],
    yaw: Math.PI - 0.25,
    pitch: -0.28,
    roll: 0.04,
    fovY: 38,
  };

  function visible(points: readonly KeyPoint[]): KeyPoint[] {
    return points.filter((point) => {
      const hit = project(truth, point.at, width, height);
      return hit !== null && hit[0] > 30 && hit[1] > 30 && hit[0] < width - 30 && hit[1] < height - 30;
    });
  }

  it('recovers a known camera from a synthetic photo', () => {
    const points = visible(keyPoints(house95()));
    expect(points.length).toBeGreaterThanOrEqual(8);
    const chosen = points.filter((point) => point.role === 'eave' || point.role === 'ridge' || point.role === 'peak').slice(0, 8);
    expect(chosen.length).toBeGreaterThanOrEqual(8);
    const pairs = chosen.map((point) => ({
      model: point.at,
      photo: project(truth, point.at, width, height) as [number, number],
    }));
    const solved = solveCamera(pairs.slice(0, 6), width, height);
    expect(solved.meanErrorPx).toBeLessThan(0.1);
    for (const pair of pairs.slice(6)) {
      const hit = project(solved.camera, pair.model, width, height);
      expect(hit).not.toBeNull();
      expect(Math.hypot(hit![0] - pair.photo[0], hit![1] - pair.photo[1])).toBeLessThan(1);
    }
    expect(dist(solved.camera.eye, truth.eye)).toBeLessThan(0.25);
    expect(Math.abs(solved.camera.fovY - truth.fovY)).toBeLessThan(0.25);
    const locked = solveCamera(pairs.slice(0, 6), width, height, 50);
    expect(locked.camera.fovY).toBeCloseTo(50, 5);
  });

  it('uses the same pixels as a three.js camera', () => {
    const basis = cameraBasis(truth);
    const camera = new THREE.PerspectiveCamera(truth.fovY, width / height, 0.05, 5000);
    const matrix = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(basis.right[0], basis.right[1], basis.right[2]),
      new THREE.Vector3(basis.up[0], basis.up[1], basis.up[2]),
      new THREE.Vector3(-basis.forward[0], -basis.forward[1], -basis.forward[2]),
    );
    matrix.setPosition(truth.eye[0], truth.eye[1], truth.eye[2]);
    camera.matrixAutoUpdate = false;
    camera.matrix.copy(matrix);
    camera.updateMatrixWorld(true);
    const samples = keyPoints(house95()).slice(0, 12);
    let seen = 0;
    for (const point of samples) {
      const hit = project(truth, point.at, width, height);
      if (!hit) continue;
      seen += 1;
      const ndc = new THREE.Vector3(point.at[0], point.at[1], point.at[2]).project(camera);
      const px = (ndc.x * 0.5 + 0.5) * width;
      const py = (0.5 - ndc.y * 0.5) * height;
      expect(Math.hypot(px - hit[0], py - hit[1])).toBeLessThan(0.05);
    }
    expect(seen).toBeGreaterThan(0);
  });

  it('reads an eave height and a gable pitch', () => {
    const points = keyPoints(house95());
    const camera = demoCamera(points);
    const eave = points.find((point) => point.name === 'main_2story.eave.0');
    expect(eave).toBeDefined();
    const photo = project(camera, eave!.at, width, height);
    expect(photo).not.toBeNull();
    const read = heightAt(camera, eave!.at, photo!, width, height);
    expect(Math.abs(read.heightFt - eave!.at[1])).toBeLessThan(0.2);
    const raised = project(camera, [eave!.at[0], eave!.at[1] + 3, eave!.at[2]], width, height);
    expect(raised).not.toBeNull();
    const raisedRead = heightAt(camera, eave!.at, raised!, width, height);
    expect(Math.abs(raisedRead.heightFt - (eave!.at[1] + 3))).toBeLessThan(0.2);
    const part = points.filter((point) => point.part === 'left_wing_front_gable');
    const peak = part.find((point) => point.name.endsWith('peak.high'));
    const eaveEnd = part
      .filter((point) => point.role === 'eave')
      .sort((a, b) => b.at[2] - a.at[2])[0];
    expect(peak).toBeDefined();
    expect(Math.abs(impliedPitch({ at: peak!.at }, { at: eaveEnd.at }) - 10)).toBeLessThan(0.15);
  });
});

describe('overlay', () => {
  it('draws the model on a synthetic photo', () => {
    const spec = house95();
    const mesh = buildMassing(spec);
    const camera = demoCamera(keyPoints(spec));
    const photo = syntheticPhoto({
      vertices: mesh.vertices,
      faces: mesh.faces,
      camera,
      width: 480,
      height: 320,
    });
    const overlay = renderOverlay({
      vertices: mesh.vertices,
      faces: mesh.faces,
      camera,
      photo: photo.png,
      opacity: 0.45,
      edges: true,
    });
    expect(overlay.width).toBe(480);
    expect(overlay.height).toBe(320);
    expect(overlay.png.equals(photo.png)).toBe(false);
    expect(overlay.png[0]).toBe(137);
    expect(overlay.png[1]).toBe(80);
  });
});
