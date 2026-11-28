import {
  BufferGeometry,
  DoubleSide,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Mesh,
  MeshBasicMaterial,
  Vector3,
  type PerspectiveCamera,
} from 'three';

const MAX_TRIANGLES = 320;
const FINGERS = [
  [1, 2, 3, 4],
  [5, 6, 7, 8],
  [9, 10, 11, 12],
  [13, 14, 15, 16],
  [17, 18, 19, 20],
] as const;
const PALM = [0, 1, 2, 5, 9, 13, 17] as const;
const DISC_SIDES = 8;
/** Profundidad NDC casi en el plano cercano: la mano real queda delante de todo lo virtual. */
const NDC_DEPTH = -0.995;
/** Grosor de los dedos y del antebrazo respecto al ancho de la palma. */
const FINGER_HALF = 0.13;
const THUMB_HALF = 0.15;
const FOREARM_HALF = 0.42;
const FOREARM_LENGTH = 1.6;

/**
 * "La mano tapa a los gremlins": una silueta invisible de la mano, construida con los 21 puntos
 * detectados, que solo escribe profundidad delante de todo. Donde está la mano no se dibuja nada
 * virtual y se ve la mano real del vídeo. El gremlin sujeto y las señales de interfaz se dibujan
 * después, en una segunda pasada, para que nunca queden ocultos.
 *
 * Va un fotograma de detección por detrás de la mano real, por eso la silueta es algo más gruesa.
 */
export class HandOccluder {
  readonly mesh: Mesh;
  private readonly geometry = new BufferGeometry();
  private readonly attribute: Float32BufferAttribute;
  private readonly flat = new Float32Array(MAX_TRIANGLES * 6);
  private count = 0;
  private readonly v = new Vector3();
  private readonly hullX = new Float64Array(PALM.length);
  private readonly hullY = new Float64Array(PALM.length);
  private readonly angle = new Float64Array(PALM.length);
  private readonly order = new Int32Array(PALM.length);

  constructor() {
    this.attribute = new Float32BufferAttribute(new Float32Array(MAX_TRIANGLES * 9), 3);
    this.attribute.setUsage(DynamicDrawUsage);
    this.geometry.setAttribute('position', this.attribute);
    this.geometry.setDrawRange(0, 0);
    const material = new MeshBasicMaterial({
      colorWrite: false,
      depthWrite: true,
      depthTest: false,
      side: DoubleSide,
    });
    this.mesh = new Mesh(this.geometry, material);
    this.mesh.renderOrder = -1000;
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.visible = false;
  }

  /**
   * @param points 21 puntos de la mano en píxeles del lienzo (x0, y0, x1, y1, …).
   * @param dilate factor de engrosamiento (1 = tamaño medido).
   */
  update(
    points: ArrayLike<number>,
    visible: boolean,
    camera: PerspectiveCamera,
    viewWidth: number,
    viewHeight: number,
    dilate: number,
  ): void {
    if (!visible) {
      this.mesh.visible = false;
      return;
    }
    const px = (i: number): number => points[i * 2]!;
    const py = (i: number): number => points[i * 2 + 1]!;
    const palmWidth = Math.max(8, Math.hypot(px(5) - px(17), py(5) - py(17)));
    this.count = 0;

    this.palm(points, palmWidth * FINGER_HALF * dilate);
    for (let f = 0; f < FINGERS.length; f++) {
      const chain = FINGERS[f]!;
      const half = palmWidth * (f === 0 ? THUMB_HALF : FINGER_HALF) * dilate;
      for (let k = 0; k < chain.length; k++) {
        const i = chain[k]!;
        this.disc(px(i), py(i), half);
        if (k > 0) {
          const j = chain[k - 1]!;
          this.segment(px(j), py(j), px(i), py(i), half);
        }
      }
    }
    // Antebrazo: se prolonga desde la muñeca en sentido contrario a los dedos.
    const dx = px(0) - px(9);
    const dy = py(0) - py(9);
    const len = Math.hypot(dx, dy) || 1;
    const reach = len * FOREARM_LENGTH;
    const half = palmWidth * FOREARM_HALF * dilate;
    this.segment(px(0), py(0), px(0) + (dx / len) * reach, py(0) + (dy / len) * reach, half);
    this.disc(px(0), py(0), half);

    // Píxeles de lienzo → coordenadas locales de la cámara, justo delante del plano cercano.
    const out = this.attribute.array as Float32Array;
    const inverse = camera.projectionMatrixInverse;
    const vertices = this.count * 3;
    for (let i = 0; i < vertices; i++) {
      const ndcX = (this.flat[i * 2]! / viewWidth) * 2 - 1;
      const ndcY = 1 - (this.flat[i * 2 + 1]! / viewHeight) * 2;
      this.v.set(ndcX, ndcY, NDC_DEPTH).applyMatrix4(inverse);
      out[i * 3] = this.v.x;
      out[i * 3 + 1] = this.v.y;
      out[i * 3 + 2] = this.v.z;
    }
    this.attribute.needsUpdate = true;
    this.geometry.setDrawRange(0, vertices);
    this.mesh.matrix.copy(camera.matrixWorld);
    this.mesh.matrixWorldNeedsUpdate = true;
    this.mesh.visible = true;
  }

  private tri(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): void {
    if (this.count >= MAX_TRIANGLES) return;
    const o = this.count * 6;
    const f = this.flat;
    f[o] = ax;
    f[o + 1] = ay;
    f[o + 2] = bx;
    f[o + 3] = by;
    f[o + 4] = cx;
    f[o + 5] = cy;
    this.count++;
  }

  private segment(ax: number, ay: number, bx: number, by: number, half: number): void {
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 1e-3) return;
    const nx = (-(by - ay) / len) * half;
    const ny = ((bx - ax) / len) * half;
    this.tri(ax + nx, ay + ny, bx + nx, by + ny, bx - nx, by - ny);
    this.tri(ax + nx, ay + ny, bx - nx, by - ny, ax - nx, ay - ny);
  }

  private disc(cx: number, cy: number, r: number): void {
    const step = (Math.PI * 2) / DISC_SIDES;
    for (let s = 0; s < DISC_SIDES; s++) {
      const a = s * step;
      this.tri(cx, cy, cx + Math.cos(a) * r, cy + Math.sin(a) * r, cx + Math.cos(a + step) * r, cy + Math.sin(a + step) * r);
    }
  }

  /** Palma: envolvente de muñeca y nudillos, ensanchada hacia fuera y triangulada en abanico. */
  private palm(points: ArrayLike<number>, grow: number): void {
    let cx = 0;
    let cy = 0;
    for (let k = 0; k < PALM.length; k++) {
      this.hullX[k] = points[PALM[k]! * 2]!;
      this.hullY[k] = points[PALM[k]! * 2 + 1]!;
      cx += this.hullX[k]!;
      cy += this.hullY[k]!;
    }
    cx /= PALM.length;
    cy /= PALM.length;
    // Orden angular alrededor del centro (inserción, sin crear arrays): con 7 puntos de una palma
    // basta para un polígono sin cruces.
    const order = this.order;
    for (let k = 0; k < order.length; k++) {
      order[k] = k;
      this.angle[k] = Math.atan2(this.hullY[k]! - cy, this.hullX[k]! - cx);
    }
    for (let k = 1; k < order.length; k++) {
      const item = order[k]!;
      let j = k - 1;
      while (j >= 0 && this.angle[order[j]!]! > this.angle[item]!) {
        order[j + 1] = order[j]!;
        j--;
      }
      order[j + 1] = item;
    }
    for (let k = 0; k < order.length; k++) {
      const a = order[k]!;
      const b = order[(k + 1) % order.length]!;
      const ax = this.hullX[a]!, ay = this.hullY[a]!;
      const bx = this.hullX[b]!, by = this.hullY[b]!;
      const la = Math.hypot(ax - cx, ay - cy) || 1;
      const lb = Math.hypot(bx - cx, by - cy) || 1;
      this.tri(
        cx,
        cy,
        ax + ((ax - cx) / la) * grow,
        ay + ((ay - cy) / la) * grow,
        bx + ((bx - cx) / lb) * grow,
        by + ((by - cy) / lb) * grow,
      );
    }
  }
}
