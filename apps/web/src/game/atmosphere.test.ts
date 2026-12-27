import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { AerialPerspectiveEffect } from '@takram/three-atmosphere';
import { SunLight } from 'three/examples/jsm/lights/SunLight.js';
import { AERIAL_MIN_DISTANCE, SHADOW_BIAS_M, guardNearInscatter, shadowBias } from './atmosphere';

describe('aerial perspective near-camera guard', () => {
  it('patches the shipped shader so pixels next to the camera skip inscatter', () => {
    const shader = new AerialPerspectiveEffect(new THREE.PerspectiveCamera()).getFragmentShader();
    const patched = guardNearInscatter(shader);
    expect(patched).toContain(`if (length(viewPosition) > ${AERIAL_MIN_DISTANCE.toFixed(1)}) applyTransmittanceInscatter(`);
  });

  it('fails loudly if the library shader no longer has the call', () => {
    expect(() => guardNearInscatter('void main() {}')).toThrow();
  });
});

describe('shadow bias', () => {
  it('is a fixed world distance whatever the cascade depth range', () => {
    for (const range of [220, 323, 611]) expect(-shadowBias(range) * range).toBeCloseTo(SHADOW_BIAS_M, 6);
  });
  it('can still read the cascade cameras it rescales from', () => {
    const cams = (new SunLight().shadow as unknown as { _cameras?: THREE.OrthographicCamera[] })._cameras;
    expect(cams?.[0]).toBeInstanceOf(THREE.OrthographicCamera);
  });
});
