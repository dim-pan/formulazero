// Makes a rival cheap to draw. The model is some 250 separate parts, most of which never move against each other: those are joined
// into one mesh per material (and size, so that small ones can still be left out from afar). The four rivals share the joined shapes.
// The suspension's rods all move, but are many of one kind: they are one mesh too, whose points are put in place again each frame.
import * as THREE from 'three';

/** A drawn piece and its size: half its longest side, m. */
export interface Part { mesh: THREE.Mesh; r: number }
interface Piece { mesh: THREE.Mesh; m: THREE.Matrix4 }

const SIZES = [0.03, 0.06, 0.12, 0.25]; // m, pieces are joined with others up to the same one of these
const SHADOW_LONG = 0.4, SHADOW_THICK = 0.08; // m, longest and second longest side of the smallest thing that throws a shadow
const LOOSE = 4; // this many moving parts of one kind are worth a mesh of their own
const GIVE = 0.3; // m they may move out of where they were when joined
const PLAIN = new Set(['position', 'normal', 'uv', 'uv1', 'color']); // attributes that can be joined
const NOTHING = THREE.Object3D.prototype.onBeforeRender;

/** Which nodes under `root` move, turn, or come and go while `move(k)` runs for k = 0..steps-1. */
export function movers(root: THREE.Object3D, move: (k: number) => void, steps: number): Set<THREE.Object3D> {
  const was = new Map<THREE.Object3D, { m: THREE.Matrix4; on: boolean }>(), out = new Set<THREE.Object3D>();
  const look = (first: boolean) => root.traverse((o) => {
    if (o === root) return;
    if (o.matrixAutoUpdate) o.updateMatrix();
    const w = was.get(o);
    if (first || !w) was.set(o, { m: o.matrix.clone(), on: o.visible });
    else if (w.on !== o.visible || !w.m.equals(o.matrix)) out.add(o);
  });
  move(0);
  look(true);
  for (let k = 1; k < steps; k++) { move(k); look(false); }
  return out;
}

const seen = (o: THREE.Object3D, root: THREE.Object3D): boolean => { for (let p: THREE.Object3D | null = o; p && p !== root; p = p.parent) if (!p.visible) return false; return true; };

/** Position-painted bodywork: its artwork follows the part's own coordinates, so it can only be joined where those are the body's. */
const painted = (m: THREE.Material) => m.customProgramCacheKey().startsWith('livery');

function canJoin(mesh: THREE.Mesh, m: THREE.Matrix4): boolean {
  const mat = mesh.material, g = mesh.geometry;
  if (Array.isArray(mat) || mat.transparent || (mesh as THREE.SkinnedMesh).isSkinnedMesh || (mesh as unknown as THREE.InstancedMesh).isInstancedMesh) return false;
  if (mesh.renderOrder !== 0 || mesh.onBeforeRender !== NOTHING || mesh.customDepthMaterial || Object.keys(g.morphAttributes).length) return false;
  if (g.drawRange.start !== 0 || g.drawRange.count !== Infinity || !Object.keys(g.attributes).every((k) => PLAIN.has(k)) || !g.attributes.normal) return false;
  return !painted(mat) || m.equals(new THREE.Matrix4());
}

/** Longest and second longest side of a mesh, m. */
function sides(mesh: THREE.Mesh): [number, number] {
  const g = mesh.geometry, v = new THREE.Vector3(), scale = mesh.getWorldScale(new THREE.Vector3());
  if (!g.boundingBox) g.computeBoundingBox();
  const [, b, a] = g.boundingBox!.getSize(v).multiply(scale).toArray().map(Math.abs).sort((x, y) => x - y);
  return [a, b];
}

const v = new THREE.Vector3(), nm = new THREE.Matrix3();
/** Writes a piece's points or normals where its matrix puts them, from place `at` on; returns the place after them. */
function put(to: Float32Array, at: number, { mesh, m }: Piece, name: 'position' | 'normal'): number {
  const from = mesh.geometry.attributes[name];
  if (name === 'normal') nm.getNormalMatrix(m);
  for (let i = 0; i < from.count; i++, at += 3) {
    v.fromBufferAttribute(from, i);
    (name === 'normal' ? v.applyMatrix3(nm).normalize() : v.applyMatrix4(m)).toArray(to, at);
  }
  return at;
}

function join(pieces: readonly Piece[]): THREE.BufferGeometry {
  const names = Object.keys(pieces[0].mesh.geometry.attributes), out = new THREE.BufferGeometry();
  const count = pieces.reduce((n, p) => n + p.mesh.geometry.attributes.position.count, 0);
  for (const name of names) {
    const size = pieces[0].mesh.geometry.attributes[name].itemSize, to = new Float32Array(count * size);
    let at = 0;
    for (const piece of pieces) {
      if (name === 'position' || name === 'normal') { at = put(to, at, piece, name); continue; }
      const from = piece.mesh.geometry.attributes[name];
      for (let i = 0; i < from.count; i++, at += size) for (let c = 0; c < size; c++) to[at + c] = from.getComponent(i, c);
    }
    out.setAttribute(name, new THREE.BufferAttribute(to, size));
  }
  const index: number[] = [];
  let base = 0;
  for (const { mesh, m } of pieces) {
    const g = mesh.geometry, n = g.index ? g.index.count : g.attributes.position.count, turned = m.determinant() < 0; // mirrored: the faces would look inwards
    for (let i = 0; i < n; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => base + (g.index ? g.index.getX(i + k) : i + k));
      if (turned) index.push(a, c, b); else index.push(a, b, c);
    }
    base += g.attributes.position.count;
  }
  out.setIndex(index);
  out.computeBoundingSphere();
  return out;
}

export class Baked {
  /** Everything there is to draw. */
  readonly parts: Part[] = [];
  private readonly made: THREE.Mesh[] = [];
  private readonly out: { mesh: THREE.Mesh; parent: THREE.Object3D | null; mask: number }[] = [];
  private readonly kept: { o: THREE.Object3D; m: THREE.Matrix4 }[] = [];
  private readonly loose: { mesh: THREE.Mesh; pieces: Piece[] }[] = [];

  /** `moving`: from movers(). `shapes`: joined shapes by what they are made of, shared between copies of one model. */
  constructor(root: THREE.Object3D, moving: ReadonlySet<THREE.Object3D>, shapes: Map<string, THREE.BufferGeometry>) {
    root.updateWorldMatrix(true, true);
    const nodes: THREE.Object3D[] = [], mats: THREE.Material[] = [], groups = new Map<string, { on: THREE.Object3D; pieces: Piece[]; r: number }>();
    const kinds = new Map<string, { pieces: Piece[]; r: number }>();
    root.traverse((o) => {
      nodes.push(o);
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !seen(mesh, root)) return;
      const [long, thick] = sides(mesh), skinned = (mesh as THREE.SkinnedMesh).isSkinnedMesh, r = skinned ? 1 : long / 2;
      if (!skinned && (long < SHADOW_LONG || thick < SHADOW_THICK)) mesh.castShadow = false;
      // What it is fixed to: the nearest node above it that moves.
      const m = new THREE.Matrix4();
      let on: THREE.Object3D = mesh;
      while (on !== root && !moving.has(on)) { m.premultiply(on.matrix); this.kept.push({ o: on, m: on.matrix.clone() }); on = on.parent!; }
      if (on === mesh && mesh.parent === root && !mesh.children.length && canJoin(mesh, mesh.matrix)) {
        const kind = `${(mesh.material as THREE.Material).uuid} ${mesh.geometry.uuid} ${+mesh.castShadow}${+mesh.receiveShadow}`, k = kinds.get(kind) ?? { pieces: [], r: 0 };
        k.pieces.push({ mesh, m: mesh.matrix });
        k.r = Math.max(k.r, r);
        kinds.set(kind, k);
        return;
      }
      if (on === mesh || !canJoin(mesh, m)) { this.parts.push({ mesh, r }); return; }
      const mat = mesh.material as THREE.Material, size = SIZES.findIndex((x) => r <= x), g = mesh.geometry;
      if (!mats.includes(mat)) mats.push(mat);
      const key = [nodes.indexOf(on), mats.indexOf(mat), size, +mesh.castShadow, +mesh.receiveShadow, ...Object.keys(g.attributes).sort().map((k) => k + g.attributes[k].itemSize)].join();
      const group = groups.get(key) ?? { on, pieces: [], r: 0 };
      group.pieces.push({ mesh, m });
      group.r = Math.max(group.r, r);
      groups.set(key, group);
    });
    for (const [key, { on, pieces, r }] of groups) {
      const first = pieces[0].mesh;
      if (pieces.length === 1) { this.parts.push({ mesh: first, r }); continue; }
      const name = `${key}|${pieces.map((p) => p.mesh.geometry.attributes.position.count).join()}`, shape = shapes.get(name) ?? join(pieces);
      shapes.set(name, shape);
      this.replace(pieces, shape, on, r);
    }
    for (const { pieces, r } of kinds.values()) {
      if (pieces.length < LOOSE) { for (const { mesh } of pieces) this.parts.push({ mesh, r }); continue; }
      const shape = join(pieces);
      shape.boundingSphere!.radius += GIVE;
      for (const name of ['position', 'normal']) (shape.attributes[name] as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage);
      this.loose.push({ mesh: this.replace(pieces, shape, root, r), pieces });
    }
  }

  private replace(pieces: readonly Piece[], shape: THREE.BufferGeometry, on: THREE.Object3D, r: number): THREE.Mesh {
    const first = pieces[0].mesh, mesh = new THREE.Mesh(shape, first.material);
    mesh.castShadow = first.castShadow;
    mesh.receiveShadow = first.receiveShadow;
    for (const { mesh: old } of pieces) {
      this.out.push({ mesh: old, parent: old.parent, mask: old.layers.mask });
      if (old.children.length) old.layers.disableAll(); else old.removeFromParent();
    }
    on.add(mesh);
    this.made.push(mesh);
    this.parts.push({ mesh, r });
    return mesh;
  }

  /** Once a frame, after the model has moved: the joined moving parts go where the model has put them. */
  follow(): void {
    for (const { mesh, pieces } of this.loose) {
      if (!mesh.layers.mask) continue; // too far away to be drawn
      for (const { mesh: from } of pieces) from.updateMatrix();
      for (const name of ['position', 'normal'] as const) {
        const a = mesh.geometry.attributes[name] as THREE.BufferAttribute;
        let at = 0;
        for (const piece of pieces) at = put(a.array as Float32Array, at, piece, name);
        a.needsUpdate = true;
      }
    }
  }

  /** Nodes that have moved after all, though they were taken for fixed. */
  strays(): THREE.Object3D[] {
    return [...new Set(this.kept.filter(({ o, m }) => { if (o.matrixAutoUpdate) o.updateMatrix(); return !m.equals(o.matrix); }).map((k) => k.o))];
  }

  /** Back to the separate parts. */
  undo(): void {
    for (const m of this.made) m.removeFromParent();
    for (const { mesh } of this.loose) mesh.geometry.dispose();
    for (const { mesh, parent, mask } of this.out) { if (!mesh.parent) parent?.add(mesh); mesh.layers.mask = mask; }
    for (const { mesh } of this.parts) mesh.layers.enable(0);
  }
}
