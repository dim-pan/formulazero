// three's texture and model loaders, downloading through fetchRetry so a stalled or dropped request is retried.
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { fetchBytes } from '@fz/sim/track/fetchRetry';

function decodeImage(buf: ArrayBuffer): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(new Blob([buf]));
  const img = new Image();
  return new Promise<HTMLImageElement>((resolve, reject) => {
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image decode failed'));
    img.src = url;
  }).finally(() => URL.revokeObjectURL(url));
}

export class RetryTextureLoader extends THREE.TextureLoader {
  override load(url: string, onLoad?: (t: THREE.Texture<HTMLImageElement>) => void, _onProgress?: unknown, onError?: (e: unknown) => void): THREE.Texture<HTMLImageElement> {
    const tex = new THREE.Texture<HTMLImageElement>();
    const full = this.manager.resolveURL(this.path + url);
    this.manager.itemStart(full);
    fetchBytes(full).then(decodeImage).then((img) => {
      tex.image = img;
      tex.needsUpdate = true;
      onLoad?.(tex);
    }).catch((e: unknown) => { // onLoad errors too, as three's loaders do
      if (onError) onError(e); else console.warn(e);
      this.manager.itemError(full);
    }).finally(() => this.manager.itemEnd(full));
    return tex;
  }
}

export class RetryGLTFLoader extends GLTFLoader {
  override load(url: string, onLoad: (g: GLTF) => void, _onProgress?: unknown, onError?: (e: unknown) => void) {
    const full = this.manager.resolveURL(this.path + url);
    this.manager.itemStart(full);
    fetchBytes(full).then((buf) => this.parseAsync(buf, THREE.LoaderUtils.extractUrlBase(full))).then(onLoad).catch((e: unknown) => { // onLoad errors too, as GLTFLoader does
      if (onError) onError(e); else console.warn(e);
      this.manager.itemError(full);
    }).finally(() => this.manager.itemEnd(full));
  }
}
