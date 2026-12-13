import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { WALLS_MATERIAL, faceNormal, type Vec3 } from './geometry/box';
import { cameraBasis, type Camera } from './photo/check';
import { DOOR_MATERIAL, ROOF_MATERIAL, WINDOW_MATERIAL } from './geometry/house';
import {
  CHIMNEY_MATERIAL,
  DECK_MATERIAL,
  POST_MATERIAL,
  RAILING_MATERIAL,
  buildMassing,
  meshBounds,
  type MassingFace,
  type MassingSpec,
} from './geometry/massing';
import { dimensionLabels } from './orbit/labels';
import {
  STORY_COLOR_HEX,
  bandWallFace,
  faceHint,
  wallStories,
  type StoryColor,
} from './orbit/stories';

const COLORS: Record<string, number> = {
  walls: 0xdbd4c2,
  [ROOF_MATERIAL]: 0x665c54,
  [WINDOW_MATERIAL]: 0x73a8c4,
  [DOOR_MATERIAL]: 0x7a4430,
  [CHIMNEY_MATERIAL]: 0x9e523e,
  [DECK_MATERIAL]: 0xb88452,
  [POST_MATERIAL]: 0x7a5638,
  [RAILING_MATERIAL]: 0x8c948f,
};

const STORY_ORDER: readonly StoryColor[] = ['green', 'yellow', 'orange'];

function geometryFor(
  vertices: readonly Vec3[],
  faces: readonly MassingFace[],
  material: string,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  for (const face of faces) {
    if (face.material !== material) continue;
    const normal = faceNormal(vertices, face.verts);
    for (let i = 1; i < face.verts.length - 1; i++) {
      for (const index of [face.verts[0], face.verts[i], face.verts[i + 1]]) {
        const v = vertices[index];
        positions.push(v[0], v[1], v[2]);
        normals.push(normal[0], normal[1], normal[2]);
      }
    }
  }
  return bufferFrom(positions, normals);
}

function bufferFrom(positions: number[], normals: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geometry;
}

function appendFan(positions: number[], normals: number[], points: readonly Vec3[], hint: Vec3) {
  const normal = faceHint(points);
  const flip = normal[0] * hint[0] + normal[1] * hint[1] + normal[2] * hint[2] < 0;
  const ordered = flip ? [...points].reverse() : points;
  const outward = flip ? ([-normal[0], -normal[1], -normal[2]] as Vec3) : normal;
  for (let i = 1; i < ordered.length - 1; i++) {
    for (const point of [ordered[0], ordered[i], ordered[i + 1]]) {
      positions.push(point[0], point[1], point[2]);
      normals.push(outward[0], outward[1], outward[2]);
    }
  }
}

function makeSprite(text: string, at: Vec3, houseSpan: number): THREE.Sprite {
  const pixelScale = 2;
  const fontPx = 48;
  const padX = 22;
  const padY = 12;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('The dimension label could not be drawn');
  const font = `650 ${fontPx}px sans-serif`;
  ctx.font = font;
  const width = Math.ceil(ctx.measureText(text).width + padX * 2);
  const height = fontPx + padY * 2;
  canvas.width = width * pixelScale;
  canvas.height = height * pixelScale;
  ctx.scale(pixelScale, pixelScale);
  ctx.font = font;
  ctx.beginPath();
  ctx.roundRect(1.5, 1.5, width - 3, height - 3, height / 2);
  ctx.fillStyle = 'rgba(28, 27, 25, 0.88)';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(247, 246, 243, 0.95)';
  ctx.stroke();
  ctx.fillStyle = '#f7f6f3';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, width / 2, height / 2 + 1);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(material);
  const worldH = Math.min(3.4, Math.max(1.8, houseSpan * 0.05));
  sprite.scale.set(worldH * (width / height), worldH, 1);
  sprite.position.set(at[0], at[1], at[2]);
  sprite.renderOrder = 3;
  return sprite;
}

export interface FrameBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PreviewController {
  setMassing(spec: MassingSpec): void;
  setOpacity(opacity: number): void;
  setEdges(on: boolean): void;
  setPhotoMode(on: boolean): void;
  setFrame(box: FrameBox | null): void;
  applyCamera(camera: Camera, aspect: number): void;
  releaseCamera(): void;
  pick(clientX: number, clientY: number): Vec3 | null;
  capture(camera: Camera, width: number, height: number): Promise<Blob>;
}

export function mountPreview(container: HTMLElement): PreviewController {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0xe6eaec, 1);
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 4000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.maxPolarAngle = Math.PI / 2 - 0.04;
  controls.target.set(0, 6, 0);

  let userAimed = false;
  controls.addEventListener('start', () => {
    userAimed = true;
  });

  const size = { width: 1, depth: 1, height: 1 };

  function frame() {
    const target = new THREE.Vector3(0, size.height / 2, 0);
    controls.target.copy(target);
    if (!userAimed) {
      const aspect = Math.max(camera.aspect || 1, 0.01);
      const halfFovY = (camera.fov * Math.PI) / 360;
      const halfFovX = Math.atan(Math.tan(halfFovY) * aspect);
      const radius = 0.5 * Math.hypot(size.width, size.height, size.depth);
      const dist = (radius / Math.sin(Math.min(halfFovX, halfFovY))) * 1.35;
      const offset = new THREE.Vector3(0.7, 0.48, -0.9).normalize().multiplyScalar(dist);
      camera.position.copy(target).add(offset);
      camera.near = Math.max(0.1, dist / 200);
      camera.far = dist * 30;
      camera.updateProjectionMatrix();
    }
    controls.update();
  }

  scene.add(new THREE.AmbientLight(0xffffff, 0.62));
  const sun = new THREE.DirectionalLight(0xffffff, 1.15);
  sun.position.set(50, 90, 40);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xffffff, 0.35);
  fill.position.set(-60, 30, -50);
  scene.add(fill);

  const grid = new THREE.GridHelper(240, 24, 0xb7b1a6, 0xd2cdc2);
  grid.position.y = -0.05;
  scene.add(grid);

  const parts = Object.entries(COLORS).map(([name, color]) => {
    const mesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshLambertMaterial({ color }),
    );
    mesh.name = name;
    scene.add(mesh);
    return mesh;
  });
  const storyMeshes = STORY_ORDER.map((color) => {
    const mesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshLambertMaterial({ color: STORY_COLOR_HEX[color] }),
    );
    mesh.name = `story-${color}`;
    mesh.visible = false;
    scene.add(mesh);
    return mesh;
  });
  const bandLines = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: 0x1c2820 }),
  );
  bandLines.name = 'story-bands';
  bandLines.visible = false;
  bandLines.renderOrder = 2;
  scene.add(bandLines);
  const labelGroup = new THREE.Group();
  labelGroup.name = 'dimensions';
  labelGroup.visible = false;
  scene.add(labelGroup);

  const edgeMaterial = new THREE.LineBasicMaterial({ color: 0x3e3a34 });
  const edgeLines: THREE.LineSegments[] = [];
  let edgesOn = false;
  let storyOn = false;
  let dimsOn = false;
  let matched = false;
  let photoMode = false;
  let frameBox: FrameBox | null = null;
  let fallbackFullscreen = false;
  const raycaster = new THREE.Raycaster();

  function render() {
    renderer.render(scene, camera);
  }

  function wallsMesh(): THREE.Mesh | undefined {
    return parts.find((mesh) => mesh.name === WALLS_MATERIAL);
  }

  function showOverlays() {
    const walls = wallsMesh();
    if (walls) walls.visible = !storyOn;
    for (const mesh of storyMeshes) mesh.visible = storyOn;
    bandLines.visible = storyOn;
    labelGroup.visible = dimsOn;
    container.dataset.storyColors = storyOn ? 'on' : 'off';
    container.dataset.dimensions = dimsOn ? 'on' : 'off';
  }

  function edgeTargets(): THREE.Mesh[] {
    const meshes: THREE.Mesh[] = [];
    for (const mesh of parts) {
      if (mesh.name === WALLS_MATERIAL && storyOn) continue;
      meshes.push(mesh);
    }
    if (storyOn) meshes.push(...storyMeshes);
    return meshes;
  }

  function rebuildEdges() {
    for (const line of edgeLines) {
      line.geometry.dispose();
      scene.remove(line);
    }
    edgeLines.length = 0;
    const show = edgesOn || storyOn;
    for (const mesh of edgeTargets()) {
      const count = mesh.geometry.getAttribute('position')?.count ?? 0;
      if (count === 0) continue;
      const line = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 20), edgeMaterial);
      line.visible = show;
      scene.add(line);
      edgeLines.push(line);
    }
  }

  function clearLabels() {
    for (const child of [...labelGroup.children]) {
      labelGroup.remove(child);
      if (!(child instanceof THREE.Sprite)) continue;
      const material = child.material;
      if (material instanceof THREE.SpriteMaterial) {
        material.map?.dispose();
        material.dispose();
      }
    }
  }

  function rebuildLabels(spec: MassingSpec) {
    clearLabels();
    const span = Math.max(size.width, size.depth, size.height, 1);
    const labels = dimensionLabels(spec);
    for (const label of labels) labelGroup.add(makeSprite(label.text, label.at, span));
    container.dataset.dimensionCount = String(labels.length);
  }

  function fillStory(spec: MassingSpec, vertices: readonly Vec3[], faces: readonly MassingFace[]) {
    const table = wallStories(spec);
    const span = new Map<string, { min: number; max: number }>();
    for (const face of faces) {
      if (face.material !== WALLS_MATERIAL) continue;
      const box = span.get(face.object) ?? { min: Infinity, max: -Infinity };
      for (const index of face.verts) {
        const y = vertices[index][1];
        box.min = Math.min(box.min, y);
        box.max = Math.max(box.max, y);
      }
      span.set(face.object, box);
    }

    const buckets: Record<StoryColor, { positions: number[]; normals: number[] }> = {
      green: { positions: [], normals: [] },
      yellow: { positions: [], normals: [] },
      orange: { positions: [], normals: [] },
    };
    const lines: number[] = [];
    for (const face of faces) {
      if (face.material !== WALLS_MATERIAL) continue;
      const poly = face.verts.map((index) => vertices[index]);
      const measured = span.get(face.object);
      const known = table.get(face.object);
      const baseY = measured?.min ?? 0;
      const height = known?.height ?? Math.max(0, (measured?.max ?? 0) - baseY);
      const hint = faceHint(poly);
      const banded = bandWallFace(poly, height, baseY, known?.storyOffset);
      for (const piece of banded.pieces) {
        const bucket = buckets[piece.color];
        appendFan(bucket.positions, bucket.normals, piece.points, hint);
      }
      const lift = 0.04;
      for (const [a, b] of banded.cuts) {
        lines.push(
          a[0] + hint[0] * lift, a[1] + hint[1] * lift, a[2] + hint[2] * lift,
          b[0] + hint[0] * lift, b[1] + hint[1] * lift, b[2] + hint[2] * lift,
        );
      }
    }

    for (const mesh of storyMeshes) {
      const color = mesh.name.slice('story-'.length) as StoryColor;
      mesh.geometry.dispose();
      mesh.geometry = bufferFrom(buckets[color].positions, buckets[color].normals);
    }
    bandLines.geometry.dispose();
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
    bandLines.geometry = lineGeo;
  }

  function placeCamera(next: Camera, aspect: number) {
    const basis = cameraBasis(next);
    const matrix = new THREE.Matrix4();
    matrix.makeBasis(
      new THREE.Vector3(basis.right[0], basis.right[1], basis.right[2]),
      new THREE.Vector3(basis.up[0], basis.up[1], basis.up[2]),
      new THREE.Vector3(-basis.forward[0], -basis.forward[1], -basis.forward[2]),
    );
    matrix.setPosition(next.eye[0], next.eye[1], next.eye[2]);
    camera.matrixAutoUpdate = false;
    camera.matrix.copy(matrix);
    camera.fov = next.fovY;
    camera.aspect = aspect;
    camera.near = 0.05;
    camera.far = 5000;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  }

  function layout() {
    const canvas = renderer.domElement;
    if (!frameBox) {
      canvas.style.left = '0';
      canvas.style.top = '0';
      canvas.style.right = 'auto';
      canvas.style.bottom = 'auto';
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      const width = container.clientWidth || 1;
      const height = Math.max(container.clientHeight, 1);
      renderer.setSize(width, height, false);
      if (!matched) {
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        frame();
      }
    } else {
      canvas.style.left = `${frameBox.x}px`;
      canvas.style.top = `${frameBox.y}px`;
      canvas.style.right = 'auto';
      canvas.style.bottom = 'auto';
      canvas.style.width = `${frameBox.w}px`;
      canvas.style.height = `${frameBox.h}px`;
      renderer.setPixelRatio(1);
      renderer.setSize(Math.max(1, Math.round(frameBox.w)), Math.max(1, Math.round(frameBox.h)), false);
      if (!matched) {
        camera.aspect = frameBox.w / Math.max(frameBox.h, 1);
        camera.updateProjectionMatrix();
        frame();
      }
    }
    render();
  }

  function button(id: string): HTMLButtonElement {
    const node = container.querySelector<HTMLButtonElement>(`#${id}`);
    if (!node) throw new Error(`missing #${id}`);
    return node;
  }

  const storyButton = button('story-colors');
  const dimButton = button('dimensions');
  const fullButton = button('fullscreen');

  function fullscreenOn(): boolean {
    return document.fullscreenElement === container || fallbackFullscreen;
  }

  function syncFullscreen() {
    const on = fullscreenOn();
    container.dataset.fullscreen = on ? 'on' : 'off';
    fullButton.setAttribute('aria-pressed', on ? 'true' : 'false');
    fullButton.textContent = on ? 'Exit Full Screen' : 'Full Screen';
  }

  async function toggleFullscreen() {
    if (fullscreenOn()) {
      fallbackFullscreen = false;
      container.classList.remove('orbit-fallback-fullscreen');
      if (document.fullscreenElement === container) {
        try {
          await document.exitFullscreen();
        } catch {
          // The browser already left full screen.
        }
      }
      syncFullscreen();
      layout();
      return;
    }
    let native = false;
    if (typeof container.requestFullscreen === 'function') {
      try {
        await container.requestFullscreen();
        native = true;
      } catch {
        native = false;
      }
    }
    fallbackFullscreen = !native;
    container.classList.toggle('orbit-fallback-fullscreen', fallbackFullscreen);
    syncFullscreen();
    layout();
    requestAnimationFrame(() => layout());
  }

  storyButton.addEventListener('click', () => {
    storyOn = !storyOn;
    storyButton.setAttribute('aria-pressed', storyOn ? 'true' : 'false');
    showOverlays();
    rebuildEdges();
    render();
  });
  dimButton.addEventListener('click', () => {
    dimsOn = !dimsOn;
    dimButton.setAttribute('aria-pressed', dimsOn ? 'true' : 'false');
    showOverlays();
    render();
  });
  fullButton.addEventListener('click', () => {
    void toggleFullscreen();
  });
  document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement !== container) fallbackFullscreen = false;
    container.classList.toggle('orbit-fallback-fullscreen', fallbackFullscreen);
    syncFullscreen();
    layout();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !fallbackFullscreen) return;
    fallbackFullscreen = false;
    container.classList.remove('orbit-fallback-fullscreen');
    syncFullscreen();
    layout();
  });
  showOverlays();
  syncFullscreen();

  const observer = new ResizeObserver(() => layout());
  observer.observe(container);
  controls.addEventListener('change', render);

  return {
    setMassing(spec) {
      const house = buildMassing(spec);
      const bounds = meshBounds(house.vertices);
      size.width = bounds.max[0] - bounds.min[0];
      size.depth = bounds.max[2] - bounds.min[2];
      size.height = bounds.max[1];
      for (const mesh of parts) {
        mesh.geometry.dispose();
        mesh.geometry = geometryFor(house.vertices, house.faces, mesh.name);
      }
      fillStory(spec, house.vertices, house.faces);
      rebuildLabels(spec);
      showOverlays();
      rebuildEdges();
      if (!matched) frame();
      render();
    },
    setOpacity(opacity) {
      for (const mesh of [...parts, ...storyMeshes]) {
        const material = mesh.material;
        if (!(material instanceof THREE.MeshLambertMaterial)) continue;
        material.opacity = opacity;
        material.transparent = opacity < 0.999;
        material.needsUpdate = true;
      }
      render();
    },
    setEdges(on) {
      edgesOn = on;
      for (const line of edgeLines) line.visible = on || storyOn;
      render();
    },
    setPhotoMode(on) {
      photoMode = on;
      grid.visible = !on;
      renderer.setClearColor(0xe6eaec, on ? 0 : 1);
      render();
    },
    setFrame(box) {
      frameBox = box;
      layout();
    },
    applyCamera(next, aspect) {
      matched = true;
      controls.enabled = false;
      placeCamera(next, aspect);
      render();
    },
    releaseCamera() {
      matched = false;
      userAimed = false;
      controls.enabled = true;
      camera.matrixAutoUpdate = true;
      camera.fov = 40;
      camera.near = 0.1;
      camera.far = 4000;
      layout();
    },
    pick(clientX, clientY) {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      raycaster.setFromCamera(
        new THREE.Vector2(
          ((clientX - rect.left) / rect.width) * 2 - 1,
          -((clientY - rect.top) / rect.height) * 2 + 1,
        ),
        camera,
      );
      const targets = [...parts, ...storyMeshes].filter((mesh) => mesh.visible);
      const hits = raycaster.intersectObjects(targets, false);
      if (hits.length === 0) return null;
      const point = hits[0].point;
      return [point.x, point.y, point.z];
    },
    capture(next, width, height) {
      const canvas = renderer.domElement;
      const storyWas = storyOn;
      const dimsWere = dimsOn;
      const gridWas = grid.visible;
      const edgesWere = edgesOn;
      renderer.setPixelRatio(1);
      renderer.setSize(width, height, false);
      renderer.setClearColor(0xe6eaec, 1);
      grid.visible = false;
      storyOn = false;
      dimsOn = false;
      showOverlays();
      for (const line of edgeLines) line.visible = false;
      placeCamera(next, width / height);
      renderer.render(scene, camera);
      return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
          storyOn = storyWas;
          dimsOn = dimsWere;
          grid.visible = photoMode ? false : gridWas;
          showOverlays();
          for (const line of edgeLines) line.visible = edgesWere || storyOn;
          renderer.setClearColor(0xe6eaec, photoMode ? 0 : 1);
          if (!matched) camera.matrixAutoUpdate = true;
          if (matched) controls.enabled = false;
          layout();
          if (!blob) reject(new Error('The preview did not render'));
          else resolve(blob);
        }, 'image/png');
      });
    },
  };
}
