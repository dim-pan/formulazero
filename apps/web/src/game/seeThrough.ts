// Draws a whole model see-through as one solid shape: its front surface at one opacity, with nothing inside showing through.
// Fading each material on its own would stack up wherever parts overlap (wheel behind bodywork behind arm) and look anything but even.
// So each part is drawn twice: first into the depth buffer only, then in colour where it is the nearest part.
// It is on screen all the time (Compare), so it is kept cheap: no bolts and lights too small to notice, no lacquer, fabric sheen
// or shadows falling on it, and a depth pass that shades nothing. That took it from about 5 ms a frame to under 1 on a laptop.
import * as THREE from 'three';

const TINY = 0.05; // m, parts within this radius are left out
const DEPTH_ORDER = 20, COLOR_ORDER = 21, GLASS_ORDER = 22; // after the sky, the track and other see-through things (racing line, trees): they show through it

const NO_SHADING = `#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(1.0);
}`;

const scale = new THREE.Vector3();
/** Radius of a part as it stands in the world, m. */
function size(mesh: THREE.Mesh): number {
  const many = mesh as THREE.InstancedMesh, of = many.isInstancedMesh ? many : mesh.geometry;
  if (!of.boundingSphere) of.computeBoundingSphere();
  mesh.getWorldScale(scale);
  return of.boundingSphere!.radius * Math.max(Math.abs(scale.x), Math.abs(scale.y), Math.abs(scale.z));
}

export class SeeThrough {
  private mats = new Map<THREE.Material, number>(); // and its own opacity (glass)
  private seen = new Set<THREE.Object3D>();
  private depth = new Map<THREE.Material, THREE.Material>();
  private k = 1;

  constructor(private root: THREE.Object3D) { this.refresh(); }

  /** Takes in parts that joined the model since (downloaded ones). */
  refresh() {
    const parts: THREE.Mesh[] = [];
    this.root.updateMatrixWorld(true);
    this.root.traverse((o) => { if ((o as THREE.Mesh).isMesh && !this.seen.has(o)) parts.push(o as THREE.Mesh); });
    for (const mesh of parts) {
      this.seen.add(mesh);
      mesh.castShadow = mesh.receiveShadow = false;
      if (size(mesh) < TINY) { mesh.layers.mask = 0; continue; } // the model may still switch its `visible`
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const solid = mats.every((m) => this.mats.has(m) ? this.depth.has(m) : !m.transparent && m.depthWrite);
      for (const m of mats) this.fade(m, solid);
      if (!solid) { // glass and stickers go over the solid parts, the shadow on the road (below 0) stays under them
        if (mesh.renderOrder >= 0) mesh.renderOrder = GLASS_ORDER;
        continue;
      }
      mesh.renderOrder = COLOR_ORDER;
      const twin = mesh.clone(false); // shares the geometry and a driver's skeleton
      twin.material = Array.isArray(mesh.material) ? mats.map((m) => this.depth.get(m)!) : this.depth.get(mats[0])!;
      twin.position.set(0, 0, 0);
      twin.quaternion.identity();
      twin.scale.setScalar(1);
      twin.renderOrder = DEPTH_ORDER;
      this.seen.add(twin);
      mesh.add(twin);
    }
  }

  private fade(m: THREE.Material, solid: boolean) {
    if (this.mats.has(m)) return;
    this.mats.set(m, m.opacity);
    m.transparent = true;
    m.depthWrite = false;
    m.opacity *= this.k;
    m.forceSinglePass = true; // the depth pass has already picked the nearest side
    if (m instanceof THREE.MeshPhysicalMaterial) m.clearcoat = m.sheen = m.iridescence = 0;
    m.needsUpdate = true;
    if (!solid) return;
    const d = m.clone();
    // Same vertex program as the part itself (squashed tyres), or the two would not line up; no shading.
    d.onBeforeCompile = (sh, renderer) => { m.onBeforeCompile(sh, renderer); sh.fragmentShader = NO_SHADING; };
    d.customProgramCacheKey = () => `depth|${m.customProgramCacheKey()}`;
    d.colorWrite = false;
    d.depthWrite = true;
    this.depth.set(m, d);
  }

  /** How visible the whole model is, 0-1. */
  set opacity(k: number) {
    if (k === this.k) return;
    this.k = k;
    for (const [m, own] of this.mats) m.opacity = own * k;
  }
}
