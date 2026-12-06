import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { faceNormal, type Vec3 } from './geometry/box';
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

export interface PreviewController {
  setMassing(spec: MassingSpec): void;
}

export function mountPreview(container: HTMLElement): PreviewController {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0xe6eaec);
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

  function render() {
    renderer.render(scene, camera);
  }

  function resize() {
    const width = container.clientWidth || 1;
    const height = Math.max(container.clientHeight, 1);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    frame();
    render();
  }

  const observer = new ResizeObserver(resize);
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
      frame();
      render();
    },
  };
}
