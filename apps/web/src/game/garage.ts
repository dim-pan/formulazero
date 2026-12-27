// Dev-only studio for inspecting the car model: preset views via buttons or #view in the URL.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Car } from '@fz/sim/car';
import { car2026 } from '@fz/sim/params';
import { v3 } from '@fz/sim/math';
import { createCarMesh } from './carMesh';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const canvas = document.getElementById('view') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x2a2c30);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.9;
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(4, 8, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4 });
scene.add(sun);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: 0x3a3c40, roughness: 0.8 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

const params = car2026();
const car = new Car(params);
car.reset(v3(), 0, 0);
for (let i = 0; i < 4000; i++) car.step(1 / 2000, { steer: 0, throttle: 0, brake: 0, boost: false, aeroMode: 'corner', shiftUp: false, shiftDown: false });
const view = createCarMesh(params);
scene.add(view.group);
const state = car.state;
state.rpm = 11000; state.gear = 5;

const camera = new THREE.PerspectiveCamera(30, 1, 0.02, 200);
const controls = new OrbitControls(camera, canvas);
const VIEWS: Record<string, [number[], number[], number]> = {
  side: [[0.3, 0.45, -11], [0.3, 0.45, 0], 22],
  top: [[0.3, 12, 0.001], [0.3, 0, 0], 22],
  front34: [[5.5, 1.6, -4.5], [0.2, 0.35, 0], 30],
  rear34: [[-5.5, 1.8, 4], [-0.5, 0.4, 0], 30],
  front: [[9, 0.5, 0], [0, 0.4, 0], 18],
  cockpitClose: [[0.2, 1.3, -1.2], [0.8, 0.35, 0], 40],
};
const views = document.getElementById('views')!;
let steer = 0, cockpit = false;
function set(name: string) {
  cockpit = name === 'cockpit';
  view.setCockpitView(cockpit);
  controls.enabled = !cockpit;
  if (cockpit) return;
  const [p, t, fov] = VIEWS[name];
  camera.position.set(p[0], p[1], p[2]);
  controls.target.set(t[0], t[1], t[2]);
  camera.fov = fov;
  camera.updateProjectionMatrix();
  location.hash = name;
}
for (const n of [...Object.keys(VIEWS), 'cockpit']) {
  const b = document.createElement('button');
  b.textContent = n;
  b.onclick = () => set(n);
  views.appendChild(b);
}
set(location.hash.slice(1) || 'front34');
/** Show a GLB on its own beside the car, for checking generated models. */
function preview(url: string) {
  new GLTFLoader().load(url, (g) => {
    view.group.visible = false;
    g.scene.position.set(0, 1, 0);
    scene.add(g.scene);
    camera.position.set(0, 1.2, 3.2);
    controls.target.set(0, 1, 0);
    controls.update();
  });
}
(window as unknown as { garage: object }).garage = { set, camera, controls, view, preview, steer: (v: number) => { steer = v; } };

function frame(t: number) {
  const w = innerWidth, h = innerHeight;
  if (canvas.width !== w * renderer.getPixelRatio()) { renderer.setSize(w, h, false); }
  camera.aspect = w / h;
  state.steer = steer;
  state.time = t / 1000;
  view.update(state);
  if (cockpit) {
    camera.position.copy(view.eye).applyQuaternion(view.group.quaternion).add(view.group.position);
    camera.lookAt(camera.position.clone().add(new THREE.Vector3(20, -0.55, 0)));
    camera.fov = 66;
  } else controls.update();
  camera.updateProjectionMatrix();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
