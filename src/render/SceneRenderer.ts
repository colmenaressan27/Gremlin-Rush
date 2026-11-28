import {
  DirectionalLight,
  Group,
  HemisphereLight,
  Scene,
  WebGLRenderer,
  type Object3D,
  type PerspectiveCamera,
} from 'three';
import { PALETTE } from '../config/gameConfig';

/**
 * Capa de "primer plano": se dibuja en una segunda pasada, después de la silueta de la mano,
 * así que nunca queda tapada por ella (gremlin sujeto, anillos de agarre, cursor, flecha).
 */
export const FOREGROUND_LAYER = 1;

/** Pone un objeto y todos sus descendientes en la capa indicada (las capas no se heredan). */
export function setLayerDeep(object: Object3D, layer: number): void {
  object.traverse((child) => child.layers.set(layer));
}

/**
 * Render 3D transparente sobre el vídeo de la cámara (el vídeo es un elemento HTML debajo del canvas,
 * más barato que subirlo como textura). Todo lo virtual cuelga de `root`, que es lo único que se sacude.
 */
export class SceneRenderer {
  readonly scene = new Scene();
  readonly root = new Group();
  private readonly renderer: WebGLRenderer;
  private pixelRatioCap = 2;
  private width = 1;
  private height = 1;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.autoClear = false;

    const sky = new HemisphereLight(PALETTE.smokeWhite, PALETTE.ink, 1.7);
    const sun = new DirectionalLight(0xffffff, 1.9);
    sun.position.set(-1.5, 3, 2);
    // Las luces también respetan las capas: tienen que iluminar las dos pasadas.
    sky.layers.enableAll();
    sun.layers.enableAll();
    this.scene.add(sky, sun, this.root);
  }

  /** Añade algo fuera de `root` (no se sacude con la arena), p. ej. la silueta de la mano. */
  addFixed(object: Object3D): void {
    this.scene.add(object);
  }

  /** Invierte el lienzo en horizontal cuando la cámara se muestra en espejo y la arena está pegada a la mesa. */
  setMirrored(mirrored: boolean): void {
    this.canvas.classList.toggle('mirrored', mirrored);
  }

  setPixelRatioCap(cap: number): void {
    this.pixelRatioCap = cap;
    this.resize(this.width, this.height);
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.pixelRatioCap));
    this.renderer.setSize(width, height, false);
  }

  render(camera: PerspectiveCamera): void {
    const r = this.renderer;
    r.clear();
    camera.layers.set(0);
    r.render(this.scene, camera);
    r.clearDepth();
    camera.layers.set(FOREGROUND_LAYER);
    r.render(this.scene, camera);
    camera.layers.set(0);
  }
}
