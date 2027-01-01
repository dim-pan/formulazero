import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { SeeThrough } from './seeThrough';

const mesh = (m: THREE.Material) => new THREE.Mesh(new THREE.BoxGeometry(), m);

describe('see-through model', () => {
  it('draws every solid part into depth first, then in colour at one opacity', () => {
    const root = new THREE.Group(), paint = new THREE.MeshStandardMaterial(), glass = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.4, depthWrite: false });
    const body = mesh(paint), wheel = mesh(paint), visor = mesh(glass);
    root.add(body, wheel, visor);
    const look = new SeeThrough(root);
    look.opacity = 0.5;
    expect(paint.opacity).toBe(0.5);
    expect(paint.depthWrite).toBe(false);
    expect(glass.opacity).toBeCloseTo(0.2);
    for (const part of [body, wheel]) {
      const [twin] = part.children as THREE.Mesh[], m = twin.material as THREE.Material;
      expect(twin.geometry).toBe(part.geometry);
      expect([m.colorWrite, m.depthWrite, m.transparent]).toEqual([false, true, true]); // transparent: drawn after the sky
      expect(twin.renderOrder).toBeLessThan(part.renderOrder);
    }
    expect(visor.children).toHaveLength(0); // what is behind glass shows
    look.opacity = 0.25;
    expect(paint.opacity).toBe(0.25);
    expect(glass.opacity).toBeCloseTo(0.1);
  });

  it('takes in parts that arrive later, once each', () => {
    const root = new THREE.Group();
    root.add(mesh(new THREE.MeshStandardMaterial()));
    const look = new SeeThrough(root);
    look.opacity = 0.5;
    const late = mesh(new THREE.MeshStandardMaterial());
    root.add(late);
    look.refresh();
    look.refresh();
    expect((late.material as THREE.Material).opacity).toBe(0.5);
    expect(late.children).toHaveLength(1);
    expect(root.children[0].children).toHaveLength(1);
  });

  it("copies a part's own shader changes, so depth and colour line up", () => {
    const m = new THREE.MeshStandardMaterial(), root = mesh(m);
    m.onBeforeCompile = (sh) => { sh.vertexShader = `squashed ${sh.vertexShader}`; };
    m.customProgramCacheKey = () => 'squash';
    new SeeThrough(root);
    const twin = (root.children[0] as THREE.Mesh).material as THREE.Material;
    const sh = { vertexShader: 'v', fragmentShader: 'f', uniforms: {} } as unknown as THREE.WebGLProgramParametersWithUniforms;
    twin.onBeforeCompile(sh, null as unknown as THREE.WebGLRenderer);
    expect(sh.vertexShader).toBe('squashed v');
    expect(sh.fragmentShader).toContain('void main()'); // and nothing is shaded twice
    expect(twin.customProgramCacheKey()).toBe('depth|squash');
  });

  it('leaves out what is too small to notice and the costly finishes', () => {
    const root = new THREE.Group(), lacquer = new THREE.MeshPhysicalMaterial({ clearcoat: 1, sheen: 1, side: THREE.DoubleSide });
    const panel = mesh(lacquer), bolt = new THREE.Mesh(new THREE.SphereGeometry(0.01), lacquer), scaled = new THREE.Mesh(new THREE.SphereGeometry(10), lacquer);
    scaled.scale.setScalar(0.001);
    root.add(panel, bolt, scaled);
    new SeeThrough(root);
    const camera = new THREE.PerspectiveCamera();
    expect([panel, bolt, scaled].map((p) => p.layers.test(camera.layers))).toEqual([true, false, false]);
    expect(bolt.children).toHaveLength(0);
    expect([lacquer.clearcoat, lacquer.sheen, lacquer.forceSinglePass]).toEqual([0, 0, true]);
    expect(panel.receiveShadow || panel.castShadow).toBe(false);
  });
});
