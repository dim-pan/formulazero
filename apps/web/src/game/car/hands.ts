// Gloved hands from the rigged WebXR generic hand (MIT, see public/models/CREDITS.md), posed in code so the
// fingers wrap the steering-wheel grips. The model's joints are flat children of its armature (WebXR style):
// each joint's local -Z points along the bone toward the tip and +Y out of the back of the hand, so a pose is
// just a world transform per joint, and the skinned mesh follows.
import * as THREE from 'three';
import { RetryGLTFLoader } from '../assets';
import { gloveMaterial } from './gloveDesign';

const FINGERS = ['index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'] as const;
const FINGER_JOINTS = ['metacarpal', 'phalanx-proximal', 'phalanx-intermediate', 'phalanx-distal', 'tip'];
const THUMB_JOINTS = ['thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip'];

export interface GripSpec {
  centre: THREE.Vector3; // grip axis point at the middle of the hand (right hand; left mirrors z)
  halfX: number; // grip half-depth (toward the nose)
  halfZ: number; // grip half-width (across the car)
}

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Orientation with local -Z along `dir` and local +Y as close as possible to `up`. */
function frame(dir: THREE.Vector3, up: THREE.Vector3): THREE.Quaternion {
  const z = dir.clone().normalize().negate();
  const y = up.clone().addScaledVector(z, -up.dot(z)).normalize();
  const x = y.clone().cross(z);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}

/**
 * Loads both hands into `parent` (the turning steering wheel) and poses them around the grips.
 * Each glove gets its gauntlet as one piece with it: an oval cuff on the wrist joint, overlapping the glove's own
 * cuff and running up the forearm. `onReady` receives, right then left in parent space, the gauntlet's open end
 * (where the arm aims) and a point inside it (where the suit sleeve finishes).
 */
export interface Cuff { end: THREE.Vector3; inside: THREE.Vector3 }
export const GAUNTLET_LEN = 0.085; // m, the cuff up the forearm from the wrist joint
export function loadGripHands(parent: THREE.Object3D, grip: GripSpec, glove: THREE.Material, gauntlet: THREE.Material,
  onReady: (cuffs: Cuff[]) => void) {
  const loader = new RetryGLTFLoader();
  const base = `${import.meta.env.BASE_URL}models/`;
  const cuffs: Cuff[] = [];
  let pending = 2;
  for (const side of [1, -1]) {
    const mat = gloveMaterial(glove, side);
    loader.load(`${base}hand_${side > 0 ? 'right' : 'left'}.glb`, (gltf) => {
      const root = gltf.scene;
      parent.add(root);
      const joints = new Map<string, THREE.Object3D>();
      root.traverse((o) => {
        if ((o as THREE.Bone).isBone) joints.set(o.name, o);
        const mesh = o as THREE.SkinnedMesh;
        if (mesh.isSkinnedMesh) { mesh.material = mat; mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; }
      });
      // Rest-pose bone lengths, so the posed hand keeps its proportions.
      root.updateMatrixWorld(true);
      const rest = (n: string) => joints.get(n)!.getWorldPosition(new THREE.Vector3());
      const len = (a: string, b: string) => rest(a).distanceTo(rest(b));
      pose(joints, parent, grip, side, len);
      // Gauntlet on the wrist joint (local +z runs up the forearm; the joint carries the model's 1.1 scale).
      const wristJoint = joints.get('wrist')!;
      const k = 1 / wristJoint.getWorldScale(new THREE.Vector3()).x;
      const cuff = new THREE.Mesh(gauntletGeometry(GAUNTLET_LEN * k), gauntlet);
      cuff.castShadow = cuff.receiveShadow = true;
      wristJoint.add(cuff);
      parent.updateMatrixWorld(true);
      const at = (z: number) => parent.worldToLocal(wristJoint.localToWorld(new THREE.Vector3(0.001, 0, z * k)));
      cuffs[side > 0 ? 0 : 1] = { end: at(GAUNTLET_LEN), inside: at(GAUNTLET_LEN - 0.03) };
      if (--pending === 0) onReady(cuffs);
    });
  }
}

/**
 * Oval gauntlet tube along +z from the wrist joint: just over the glove's own cuff (5.3 x 3.8 cm across in the
 * joint's frame) and flaring gently to its open end, with a slight roll at the rim. One piece with the glove.
 */
function gauntletGeometry(L: number): THREE.BufferGeometry {
  const prof: [number, number][] = [[-0.004, 0.0205], [0.02, 0.0215], [0.45, 0.024], [0.85, 0.0272], [0.97, 0.0282], [1.0, 0.0276], [0.985, 0.0262]];
  const geo = new THREE.LatheGeometry(prof.map(([t, r]) => new THREE.Vector2(r, t * L)), 48);
  geo.rotateX(Math.PI / 2); // lathe axis -> +z
  geo.scale(1.33, 1, 1); // wider across the back of the hand than through it
  return geo;
}

/** Places every joint around the grip; returns the cuff point in parent space. */
function pose(joints: Map<string, THREE.Object3D>, parent: THREE.Object3D, g: GripSpec, s: number,
  len: (a: string, b: string) => number): { wrist: THREE.Vector3 } {
  const C = g.centre.clone().setZ(g.centre.z * s);
  const scale = 1.1; // glove bulk over the bare hand
  // Point on a ring around the grip axis at angle phi (0 = outboard, 90 = toward the nose, 180 = inboard).
  const ring = (phiDeg: number, y: number, off: number) => {
    const p = (phiDeg * Math.PI) / 180;
    return v(C.x + (g.halfX + off) * Math.sin(p), C.y + y, C.z + s * (g.halfZ + off) * Math.cos(p));
  };
  const outward = (p: THREE.Vector3) => v(p.x - C.x, 0, p.z - C.z).normalize();
  const target = new Map<string, { p: THREE.Vector3; q: THREE.Quaternion }>();

  // Wrist behind and outboard of the grip; metacarpals run forward to the knuckles on the outboard side.
  const wrist = v(C.x - 0.085, C.y - 0.012, C.z + s * 0.03);
  const knuckleY = [0.027, 0.008, -0.011, -0.028];
  const mcp = FINGERS.map((_, i) => ring(-18 + i * 4, knuckleY[i], 0.016));
  const backOfHand = v(-0.25, 0.25, s).normalize();
  target.set('wrist', { p: wrist, q: frame(mcp[1].clone().sub(wrist), backOfHand) });

  FINGERS.forEach((f, i) => {
    const names = FINGER_JOINTS.map((j) => `${f}-${j}`);
    // Metacarpal joint sits near the wrist, spread across the palm.
    const meta = wrist.clone().add(v(0.012, knuckleY[i] * 0.55, s * 0.004));
    target.set(names[0], { p: meta, q: frame(mcp[i].clone().sub(meta), backOfHand) });
    // Phalanges walk round the grip, each keeping its rest length.
    let phi = -18 + i * 4;
    let prev = mcp[i];
    const pts = [prev];
    for (let k = 2; k < names.length; k++) {
      const L = len(names[k - 1], names[k]) * scale;
      let next = prev;
      for (let step = 0; step < 400; step++) { phi += 0.5; next = ring(phi, knuckleY[i] - 0.002 * (k - 1), 0.0085); if (next.distanceTo(prev) >= L) break; }
      pts.push(next);
      prev = next;
    }
    for (let k = 1; k < names.length; k++) {
      const p = pts[k - 1], n = pts[Math.min(k, pts.length - 1)];
      const dir = k < names.length - 1 ? n.clone().sub(p) : p.clone().sub(pts[k - 2]);
      const mid = p.clone().add(n).multiplyScalar(0.5);
      target.set(names[k], { p, q: frame(dir, outward(mid)) });
    }
  });

  // Thumb: from the base of the palm round the near (driver) side of the grip, tip on the inboard edge.
  const tPts = [wrist.clone().add(v(0.018, 0.022, -s * 0.008)), ring(-80, 0.04, 0.013), ring(-118, 0.043, 0.01), ring(-150, 0.044, 0.009)];
  THUMB_JOINTS.forEach((n, k) => {
    const p = tPts[k];
    const dir = k < tPts.length - 1 ? tPts[k + 1].clone().sub(p) : p.clone().sub(tPts[k - 1]);
    target.set(n, { p, q: frame(dir, outward(p).add(v(0, 0.6, 0)).normalize()) });
  });

  // Apply: joint transforms are given in parent (wheel) space; convert into the armature's space.
  parent.updateMatrixWorld(true);
  const armature = joints.get('wrist')!.parent!;
  armature.updateMatrixWorld(true);
  const toArm = parent.matrixWorld.clone().invert().multiply(armature.matrixWorld).invert();
  const S = new THREE.Vector3(scale, scale, scale);
  for (const [name, t] of target) {
    const j = joints.get(name);
    if (!j) continue;
    const m = new THREE.Matrix4().compose(t.p, t.q, S).premultiply(toArm);
    m.decompose(j.position, j.quaternion, j.scale);
  }
  return { wrist };
}
