import { describe, expect, it } from 'vitest';
import { normalizedCorrelation } from '../src/ar/MotionWatch';
import { projectPlanePoint, solvePlanePose } from '../src/ar/planePose';
import { SheetDetector } from '../src/ar/sheetDetector';
import { SHEET_SIZES, TableAnchor } from '../src/ar/TableAnchor';
import { screenToVideo, videoToScreen } from '../src/ar/viewportMapping';

const W = 1280;
const H = 720;
const FOCAL = 900;
const SHEET = SHEET_SIZES.letter;

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};

/**
 * Cámara sintética que mira una mesa (plano Z = 0, Z hacia arriba) desde `eye` hacia `target`.
 * Devuelve la rotación cámara←plano (por filas) y la traslación, en el convenio de visión por computador.
 */
function lookAt(eye: V3, target: V3): { rot: Float64Array; t: Float64Array } {
  const forward = norm(sub(target, eye));
  const right = norm(cross(forward, [0, 0, 1]));
  const down = cross(forward, right);
  const rot = new Float64Array([...right, ...down, ...forward]);
  const t = new Float64Array(3);
  for (let i = 0; i < 3; i++) t[i] = -(rot[i * 3]! * eye[0] + rot[i * 3 + 1]! * eye[1] + rot[i * 3 + 2]! * eye[2]);
  return { rot, t };
}

/** Escena: hoja carta girada 20° sobre la mesa, móvil a 32 cm de altura y algo desplazado. */
function scene(): {
  rot: Float64Array;
  t: Float64Array;
  corners: Float64Array;
  center: { x: number; y: number };
  plane: Array<[number, number]>;
} {
  const center: [number, number] = [0.1, 0.14];
  const { rot, t } = lookAt([0.06, -0.3, 0.32], [center[0], center[1], 0]);
  const a = (20 * Math.PI) / 180;
  const plane: Array<[number, number]> = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([sx, sy]) => {
    const dx = (sx! * SHEET.short) / 2;
    const dy = (sy! * SHEET.long) / 2;
    return [center[0] + dx * Math.cos(a) - dy * Math.sin(a), center[1] + dx * Math.sin(a) + dy * Math.cos(a)];
  });
  const corners = new Float64Array(8);
  const p = { x: 0, y: 0 };
  plane.forEach(([X, Y], i) => {
    expect(projectPlanePoint(rot, t, FOCAL, W / 2, H / 2, X, Y, p)).toBe(true);
    corners[i * 2] = p.x;
    corners[i * 2 + 1] = p.y;
  });
  const c = { x: 0, y: 0 };
  projectPlanePoint(rot, t, FOCAL, W / 2, H / 2, center[0], center[1], c);
  return { rot, t, corners, center: c, plane };
}

const poseOptions = {
  cx: W / 2,
  cy: H / 2,
  long: SHEET.long,
  short: SHEET.short,
  defaultFocal: 1100,
  minFocal: 500,
  maxFocal: 2500,
};

describe('Pose de la cámara a partir de una hoja', () => {
  it('recupera la focal, la altura y la posición de la hoja con esquinas exactas', () => {
    const { corners, center } = scene();
    const pose = solvePlanePose(corners, poseOptions)!;
    expect(pose).not.toBeNull();
    expect(pose.error).toBeLessThan(0.05);
    expect(Math.abs(pose.focal - FOCAL) / FOCAL).toBeLessThan(0.02);
    const p = { x: 0, y: 0 };
    projectPlanePoint(pose.rotation, pose.translation, pose.focal, W / 2, H / 2, pose.sizeX / 2, pose.sizeY / 2, p);
    expect(Math.hypot(p.x - center.x, p.y - center.y)).toBeLessThan(0.5);
  });

  it('da igual por qué esquina empiece y en qué sentido se recorran', () => {
    const { corners } = scene();
    const reversed = new Float64Array([corners[2]!, corners[3]!, corners[0]!, corners[1]!, corners[6]!, corners[7]!, corners[4]!, corners[5]!]);
    const pose = solvePlanePose(reversed, poseOptions)!;
    expect(pose.error).toBeLessThan(0.05);
    expect(Math.abs(pose.focal - FOCAL) / FOCAL).toBeLessThan(0.02);
  });

  it('tolera esquinas con ruido de un par de píxeles', () => {
    const { corners, center } = scene();
    const noisy = corners.map((v, i) => v + [1.5, -1, -2, 1, 1, 2, -1.5, -1][i]!);
    const pose = solvePlanePose(noisy, poseOptions)!;
    expect(pose.error).toBeLessThan(3);
    expect(Math.abs(pose.focal - FOCAL) / FOCAL).toBeLessThan(0.15);
    const p = { x: 0, y: 0 };
    projectPlanePoint(pose.rotation, pose.translation, pose.focal, W / 2, H / 2, pose.sizeX / 2, pose.sizeY / 2, p);
    expect(Math.hypot(p.x - center.x, p.y - center.y)).toBeLessThan(4);
  });
});

describe('TableAnchor (arena pegada a la hoja)', () => {
  const anchorFor = (mirrored: boolean): { anchor: TableAnchor; s: ReturnType<typeof scene> } => {
    const s = scene();
    const anchor = new TableAnchor();
    const uv = new Float64Array(8);
    const out = { x: 0, y: 0 };
    for (let i = 0; i < 4; i++) {
      screenToVideo(s.corners[i * 2]!, s.corners[i * 2 + 1]!, W, H, W, H, false, out);
      uv[i * 2] = out.x;
      uv[i * 2 + 1] = out.y;
    }
    anchor.setSheet(uv, W, H, SHEET);
    anchor.setMirrored(mirrored);
    anchor.layout(W, H, { scale: 1, offsetY: 0, tiltDeg: 50 });
    return { anchor, s };
  };

  it('coloca el núcleo exactamente en el centro de la hoja y la cámara a su altura real', () => {
    const { anchor, s } = anchorFor(false);
    expect(anchor.ready).toBe(true);
    const core = anchor.arenaToScreen(0, 0, 0, { x: 0, y: 0 });
    expect(Math.hypot(core.x - s.center.x, core.y - s.center.y)).toBeLessThan(1);
    expect(anchor.heightMeters).toBeCloseTo(0.32, 2);
    expect(anchor.radiusMeters).toBeGreaterThan(0.07);
    expect(anchor.radiusMeters).toBeLessThanOrEqual(0.4);
  });

  it('pantalla → mesa respeta las distancias reales (escala métrica)', () => {
    const { anchor, s } = anchorFor(false);
    const hit = { x: 0, y: 0 };
    const halfDiagonal = Math.hypot(SHEET.long, SHEET.short) / 2;
    for (let i = 0; i < 4; i++) {
      expect(anchor.screenToArena(s.corners[i * 2]!, s.corners[i * 2 + 1]!, 0, hit)).toBe(true);
      const meters = Math.hypot(hit.x, hit.y) * anchor.radiusMeters;
      expect(Math.abs(meters - halfDiagonal)).toBeLessThan(0.003);
    }
  });

  it('el borde de la arena cabe en pantalla dentro de los márgenes', () => {
    const { anchor } = anchorFor(false);
    const p = { x: 0, y: 0 };
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      anchor.arenaToScreen(Math.cos(a), 0, Math.sin(a), p);
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(W);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(H);
    }
  });

  it('la cámara virtual queda del lado +z de la arena, como en el modo superpuesto', () => {
    const { anchor } = anchorFor(false);
    expect(Math.abs(anchor.camera.position.x)).toBeLessThan(1e-6);
    expect(anchor.camera.position.z).toBeGreaterThan(0);
    expect(anchor.camera.position.y).toBeGreaterThan(0);
  });

  it('con la imagen en espejo, entrada y salida se reflejan de forma coherente', () => {
    const { anchor, s } = anchorFor(true);
    const core = anchor.arenaToScreen(0, 0, 0, { x: 0, y: 0 });
    expect(Math.abs(core.x - (W - s.center.x))).toBeLessThan(1);
    const hit = { x: 0, y: 0 };
    expect(anchor.screenToArena(W - s.center.x, s.center.y, 0, hit)).toBe(true);
    expect(Math.hypot(hit.x, hit.y)).toBeLessThan(0.01);
  });

  it('sin hoja no está lista y no proyecta la mano', () => {
    const anchor = new TableAnchor();
    anchor.layout(W, H, { scale: 1, offsetY: 0, tiltDeg: 50 });
    expect(anchor.ready).toBe(false);
    expect(anchor.screenToArena(640, 360, 0, { x: 0, y: 0 })).toBe(false);
  });

  it('un cuadrilátero imposible (esquinas cruzadas) se rechaza', () => {
    const anchor = new TableAnchor();
    anchor.setSheet([0.3, 0.3, 0.7, 0.7, 0.7, 0.3, 0.3, 0.7], W, H, SHEET);
    anchor.layout(W, H, { scale: 1, offsetY: 0, tiltDeg: 50 });
    expect(anchor.ready).toBe(false);
  });

  it('videoToScreen y screenToVideo son inversas (con recorte y espejo)', () => {
    const p = { x: 0, y: 0 };
    const q = { x: 0, y: 0 };
    videoToScreen(0.3, 0.7, 640, 480, 844, 390, true, p);
    screenToVideo(p.x, p.y, 640, 480, 844, 390, true, q);
    expect(q.x).toBeCloseTo(0.3, 9);
    expect(q.y).toBeCloseTo(0.7, 9);
  });
});

/** Generador pseudoaleatorio determinista para el ruido de las imágenes sintéticas. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function insideConvex(q: ArrayLike<number>, x: number, y: number): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    const c = (q[j * 2]! - q[i * 2]!) * (y - q[i * 2 + 1]!) - (q[j * 2 + 1]! - q[i * 2 + 1]!) * (x - q[i * 2]!);
    if (c === 0) continue;
    const s = Math.sign(c);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/** Mesa de madera con ruido, una hoja blanca (cuadrilátero) y opcionalmente un círculo blanco y una lámpara amarilla. */
function synthImage(
  w: number,
  h: number,
  quad: number[] | null,
  extras: { circle?: [number, number, number]; lamp?: [number, number, number] } = {},
): Uint8ClampedArray {
  const rand = lcg(42);
  const img = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const n = (rand() - 0.5) * 24;
      const grain = Math.sin(x * 0.15 + Math.sin(y * 0.05) * 3) * 10;
      let r = 150 + n + grain;
      let g = 105 + n + grain * 0.7;
      let b = 70 + n * 0.6;
      const px = x + 0.5;
      const py = y + 0.5;
      if (quad && insideConvex(quad, px, py)) {
        const m = (rand() - 0.5) * 14;
        r = 236 + m;
        g = 232 + m;
        b = 222 + m;
      }
      const c = extras.circle;
      if (c && Math.hypot(px - c[0], py - c[1]) < c[2]) {
        r = 240;
        g = 240;
        b = 236;
      }
      const l = extras.lamp;
      if (l && Math.hypot(px - l[0], py - l[1]) < l[2]) {
        r = 255;
        g = 214;
        b = 40;
      }
      img[i] = r;
      img[i + 1] = g;
      img[i + 2] = b;
      img[i + 3] = 255;
    }
  }
  return img;
}

describe('Detector de la hoja', () => {
  const w = 320;
  const h = 180;
  const truth = [112.3, 61.7, 206.1, 50.2, 229.4, 139.6, 96.8, 151.1];

  it('encuentra las 4 esquinas de una hoja en perspectiva con precisión subpíxel', () => {
    const detector = new SheetDetector();
    const out = new Float64Array(8);
    const img = synthImage(w, h, truth, { lamp: [40, 40, 18] });
    expect(detector.detect(img, w, h, out)).toBe(true);
    // El detector da índices de píxel; el centro del píxel i está en i + 0,5.
    for (let i = 0; i < 4; i++) {
      const dx = out[i * 2]! + 0.5 - truth[i * 2]!;
      const dy = out[i * 2 + 1]! + 0.5 - truth[i * 2 + 1]!;
      expect(Math.hypot(dx, dy)).toBeLessThan(0.6);
    }
  });

  it('no confunde un círculo blanco ni una lámpara amarilla con una hoja', () => {
    const detector = new SheetDetector();
    const out = new Float64Array(8);
    expect(detector.detect(synthImage(w, h, null, { circle: [160, 90, 40], lamp: [260, 50, 25] }), w, h, out)).toBe(false);
  });

  it('una hoja cortada por el borde de la imagen no sirve (tiene que verse entera)', () => {
    const detector = new SheetDetector();
    const out = new Float64Array(8);
    const cut = [-20, 40, 90, 35, 100, 130, -10, 140];
    expect(detector.detect(synthImage(w, h, cut), w, h, out)).toBe(false);
  });

  it('detección + pose: con la hoja detectada, el centro de la arena cae en el centro real de la hoja', () => {
    const s = scene();
    // Imagen reducida a 320 px de ancho, como hace el escáner.
    const k = w / W;
    const quad = Array.from(s.corners, (v) => v * k);
    const detector = new SheetDetector();
    const out = new Float64Array(8);
    expect(detector.detect(synthImage(w, h, quad), w, h, out)).toBe(true);
    const uv = Array.from(out, (v, i) => (v + 0.5) / (i % 2 === 0 ? w : h));
    const anchor = new TableAnchor();
    anchor.setSheet(uv, W, H, SHEET);
    anchor.layout(W, H, { scale: 1, offsetY: 0, tiltDeg: 50 });
    expect(anchor.ready).toBe(true);
    const core = anchor.arenaToScreen(0, 0, 0, { x: 0, y: 0 });
    // Un píxel de error en la imagen reducida son 4 en pantalla completa.
    expect(Math.hypot(core.x - s.center.x, core.y - s.center.y)).toBeLessThan(8);
    expect(anchor.heightMeters).toBeGreaterThan(0.22);
    expect(anchor.heightMeters).toBeLessThan(0.42);
  });
});

describe('Vigilancia de movimiento del móvil (pérdida de anclaje)', () => {
  const w = 48;
  const h = 27;
  /** Miniatura en grises de una mesa con una hoja; (ox, oy) desplaza la vista como si se moviera el móvil. */
  const thumb = (ox: number, oy: number, gain = 1, offset = 0, seed = 3): Float32Array => {
    const rand = lcg(seed);
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const X = x + ox;
        const Y = y + oy;
        let v = 110 + Math.sin(X * 0.45 + Math.sin(Y * 0.2) * 2) * 22;
        if (X > 18 && X < 32 && Y > 6 && Y < 22) v = 225;
        out[y * w + x] = v * gain + offset + (rand() - 0.5) * 4;
      }
    }
    return out;
  };

  it('la misma escena con ruido de cámara y cambio de exposición se reconoce', () => {
    expect(normalizedCorrelation(thumb(0, 0), thumb(0, 0, 1, 0, 9), null)).toBeGreaterThan(0.95);
    expect(normalizedCorrelation(thumb(0, 0), thumb(0, 0, 0.7, 25, 9), null)).toBeGreaterThan(0.95);
  });

  it('si la cámara se desplaza, la escena deja de parecerse', () => {
    expect(normalizedCorrelation(thumb(0, 0), thumb(9, 4), null)).toBeLessThan(0.55);
  });

  it('la mano tapando parte de la imagen no cuenta como movimiento si se excluye su zona', () => {
    const ref = thumb(0, 0);
    const withHand = thumb(0, 0, 1, 0, 9);
    const mask = new Uint8Array(w * h);
    for (let y = 8; y < h; y++) for (let x = 20; x < 40; x++) {
      withHand[y * w + x] = 200; // la mano
      mask[y * w + x] = 1;
    }
    expect(normalizedCorrelation(ref, withHand, mask)).toBeGreaterThan(0.95);
  });

  it('una escena sin textura no permite decidir y no dispara falsas alarmas', () => {
    const flat = new Float32Array(w * h).fill(120);
    const other = thumb(5, 5);
    expect(normalizedCorrelation(flat, other, null)).toBe(1);
  });
});
