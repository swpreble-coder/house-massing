import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { faceNormal, type Vec3 } from './geometry/box';
import { cameraBasis, type Camera } from './photo/check';
import { DOOR_MATERIAL, ROOF_MATERIAL, WINDOW_MATERIAL } from './geometry/house';
import { GARAGE_DOOR_MATERIAL } from './geometry/planPart';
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

const COLORS: Record<string, number> = {
  walls: 0xdbd4c2,
  [ROOF_MATERIAL]: 0x665c54,
  [WINDOW_MATERIAL]: 0x73a8c4,
  [DOOR_MATERIAL]: 0x7a4430,
  [GARAGE_DOOR_MATERIAL]: 0xc7bda8,
  [CHIMNEY_MATERIAL]: 0x9e523e,
  [DECK_MATERIAL]: 0xb88452,
  [POST_MATERIAL]: 0x7a5638,
  [RAILING_MATERIAL]: 0x8c948f,
};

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
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geometry;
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
  const edgeMaterial = new THREE.LineBasicMaterial({ color: 0x3e3a34 });
  const edgeLines: THREE.LineSegments[] = [];
  let edgesOn = false;
  let matched = false;
  let photoMode = false;
  let frameBox: FrameBox | null = null;
  const raycaster = new THREE.Raycaster();

  function render() {
    renderer.render(scene, camera);
  }

  function rebuildEdges() {
    for (const line of edgeLines) {
      line.geometry.dispose();
      scene.remove(line);
    }
    edgeLines.length = 0;
    for (const mesh of parts) {
      const line = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 20), edgeMaterial);
      line.visible = edgesOn;
      scene.add(line);
      edgeLines.push(line);
    }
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
      rebuildEdges();
      if (!matched) frame();
      render();
    },
    setOpacity(opacity) {
      for (const mesh of parts) {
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
      for (const line of edgeLines) line.visible = on;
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
      const hits = raycaster.intersectObjects(parts, false);
      if (hits.length === 0) return null;
      const point = hits[0].point;
      return [point.x, point.y, point.z];
    },
    capture(next, width, height) {
      const canvas = renderer.domElement;
      renderer.setPixelRatio(1);
      renderer.setSize(width, height, false);
      renderer.setClearColor(0xe6eaec, 1);
      const gridWas = grid.visible;
      const edgesWere = edgesOn;
      grid.visible = false;
      for (const line of edgeLines) line.visible = false;
      placeCamera(next, width / height);
      renderer.render(scene, camera);
      return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
          grid.visible = photoMode ? false : gridWas;
          for (const line of edgeLines) line.visible = edgesWere;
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
