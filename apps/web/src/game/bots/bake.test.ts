import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Baked, movers, type Part } from './bake';

/** A small machine: a body of six parts (one mirrored), a wheel of two that turns, a glass screen and a hidden part. */
function machine() {
  const root = new THREE.Group(), wheel = new THREE.Group(), paint = new THREE.MeshStandardMaterial(), metal = new THREE.MeshStandardMaterial();
  const part = (on: THREE.Object3D, mat: THREE.Material, x: number, size = 0.5) => { const m = new THREE.Mesh(new THREE.BoxGeometry(size, size, size), mat); m.position.x = x; m.castShadow = true; on.add(m); return m; };
  const body = [0, 1, 2].map((x) => part(root, paint, x)).concat([3, 4].map((x) => part(root, metal, x)));
  const mirrored = part(root, paint, 5);
  mirrored.scale.z = -1;
  part(wheel, metal, 0.1);
  part(wheel, metal, -0.1);
  root.add(wheel);
  const glass = part(root, new THREE.MeshStandardMaterial({ transparent: true }), 7), hidden = part(root, paint, 8);
  hidden.visible = false;
  root.position.set(10, 0, 0);
  return { root, wheel, body, mirrored, glass, hidden, turn: (k: number) => { wheel.rotation.z = k; wheel.position.y = k * 0.1; } };
}
const boxes = (parts: readonly Part[], root: THREE.Object3D) => { root.updateWorldMatrix(true, true); return parts.reduce((b, p) => b.union(new THREE.Box3().setFromObject(p.mesh, true)), new THREE.Box3()); };
const drawn = (root: THREE.Object3D) => { const out: THREE.Mesh[] = []; root.traverseVisible((o) => { if ((o as THREE.Mesh).isMesh && o.layers.mask) out.push(o as THREE.Mesh); }); return out; };

describe('joining up a rival', () => {
  it('finds what moves', () => {
    const { root, wheel, turn } = machine();
    expect([...movers(root, turn, 3)]).toEqual([wheel]);
  });

  it('draws the same shape in far fewer pieces, and the wheel still turns', () => {
    const { root, wheel, turn } = machine(), before = drawn(root), tris = (ms: THREE.Mesh[]) => ms.reduce((n, m) => n + m.geometry.index!.count, 0);
    const was = tris(before), box = boxes(before.map((mesh) => ({ mesh, r: 1 })), root), b = new Baked(root, movers(root, turn, 3), new Map());
    const after = drawn(root);
    expect(before.length).toBe(9);
    expect(after.length).toBe(4); // paint, metal, the wheel, the glass
    expect(tris(after)).toBe(was);
    turn(0); // as it was measured
    const now = boxes(b.parts, root);
    expect(now.min.distanceTo(box.min) + now.max.distanceTo(box.max)).toBeLessThan(1e-5);
    turn(2);
    expect(now.equals(boxes(b.parts, root))).toBe(false);
    expect(after.find((m) => m.parent === wheel)).toBeDefined();
  });

  it('keeps a mirrored part facing outwards', () => {
    const { root, turn } = machine();
    new Baked(root, movers(root, turn, 3), new Map());
    for (const m of drawn(root)) {
      const { position: p, normal: n } = m.geometry.attributes, at = (i: number) => new THREE.Vector3().fromBufferAttribute(p, m.geometry.index!.getX(i));
      for (let i = 0; i < m.geometry.index!.count; i += 3) {
        const face = at(i + 1).sub(at(i)).cross(at(i + 2).sub(at(i)));
        expect(face.dot(new THREE.Vector3().fromBufferAttribute(n, m.geometry.index!.getX(i)))).toBeGreaterThan(0);
      }
    }
  });

  it('joins the rods too, and they go on following the model', () => {
    const root = new THREE.Group(), rod = new THREE.CylinderGeometry(1, 1, 1, 8), mat = new THREE.MeshStandardMaterial();
    const rods = [0, 1, 2, 3, 4].map(() => { const m = new THREE.Mesh(rod, mat); root.add(m); return m; });
    const move = (k: number) => rods.forEach((m, i) => { m.position.set(i, 0.1 * k, 0); m.rotation.x = 0.1 * k; m.scale.set(0.02, 0.5, 0.02); });
    const moving = movers(root, move, 3);
    move(1);
    const want = boxes(rods.map((mesh) => ({ mesh, r: 1 })), root), b = new Baked(root, moving, new Map());
    move(2);
    b.follow();
    expect(drawn(root).length).toBe(1);
    expect(boxes(b.parts, root).min.distanceTo(want.min)).toBeGreaterThan(0.05);
    move(1);
    b.follow();
    expect(boxes(b.parts, root).min.distanceTo(want.min)).toBeLessThan(1e-5);
    b.undo();
    expect(drawn(root)).toEqual(rods);
  });

  it('shares the shapes between copies, notices what it took for fixed, and can be undone', () => {
    const shapes = new Map<string, THREE.BufferGeometry>(), a = machine(), c = machine();
    const one = new Baked(a.root, movers(a.root, a.turn, 3), shapes), n = shapes.size;
    new Baked(c.root, movers(c.root, c.turn, 3), shapes);
    expect(shapes.size).toBe(n);
    expect(one.strays()).toEqual([]);
    a.body[1].position.y = 1;
    expect(one.strays()).toEqual([a.body[1]]);
    one.undo();
    expect(drawn(a.root).length).toBe(9);
  });
});
