/**
 * Geometría para anclar la arena a un rectángulo real (una hoja sobre la mesa).
 *
 * A partir de las 4 esquinas de la hoja en la imagen se calcula la pose de la cámara respecto a la mesa:
 * homografía → estimación de la distancia focal → rotación y traslación → refinamiento por mínimos
 * cuadrados (Levenberg–Marquardt) para que las esquinas reproyectadas caigan exactamente en su sitio.
 *
 * Convenio de cámara (el de visión por computador): x a la derecha, y hacia abajo, z hacia delante.
 * Funciones puras, sin DOM ni Three.js, para poder probarlas con datos sintéticos.
 */

/** Matriz 3×3 por filas. */
export type Mat3 = Float64Array;

export interface PlanePose {
  /** Distancia focal en píxeles de pantalla. */
  focal: number;
  /** Rotación cámara←plano (por filas). Columnas: eje X de la hoja, eje Y de la hoja y normal hacia la cámara. */
  rotation: Mat3;
  /** Origen del plano (esquina 0 de la hoja) en coordenadas de cámara, en metros. */
  translation: Float64Array;
  /** Tamaño de la hoja a lo largo de los ejes X e Y del plano elegidos (metros). */
  sizeX: number;
  sizeY: number;
  /** Error cuadrático medio de reproyección de las 4 esquinas, en píxeles. */
  error: number;
}

export interface PoseOptions {
  /** Centro óptico en píxeles de pantalla. */
  cx: number;
  cy: number;
  /** Lados de la hoja en metros (largo y corto). */
  long: number;
  short: number;
  /** Focal supuesta si no se puede estimar, y límites razonables. */
  defaultFocal: number;
  minFocal: number;
  maxFocal: number;
}

const LM_ITERATIONS = 20;
const PARAMS = 7;
/** Peso del término que mantiene la focal cerca de la estimación inicial (en "píxeles" por 100 % de cambio). */
const FOCAL_PRIOR_WEIGHT = 2;

/**
 * Homografía que lleva los puntos src (x0, y0, x1, y1, …) a dst. Exactamente 4 parejas.
 * Devuelve false si los puntos están degenerados (tres alineados, etc.).
 */
export function homographyFromPoints(src: ArrayLike<number>, dst: ArrayLike<number>, out: Mat3): boolean {
  const a = new Float64Array(8 * 9);
  for (let i = 0; i < 4; i++) {
    const x = src[i * 2]!;
    const y = src[i * 2 + 1]!;
    const u = dst[i * 2]!;
    const v = dst[i * 2 + 1]!;
    const r1 = i * 2 * 9;
    const r2 = r1 + 9;
    a.set([x, y, 1, 0, 0, 0, -x * u, -y * u, u], r1);
    a.set([0, 0, 0, x, y, 1, -x * v, -y * v, v], r2);
  }
  const h = solveLinear(a, 8);
  if (!h) return false;
  out.set(h);
  out[8] = 1;
  return true;
}

/**
 * Resuelve un sistema n×n dado como matriz aumentada n×(n+1) por filas (eliminación gaussiana con pivote).
 * Modifica la matriz. Devuelve null si es singular.
 */
export function solveLinear(m: Float64Array, n: number): Float64Array | null {
  const w = n + 1;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(m[r * w + col]!) > Math.abs(m[pivot * w + col]!)) pivot = r;
    }
    const p = m[pivot * w + col]!;
    if (Math.abs(p) < 1e-12) return null;
    if (pivot !== col) {
      for (let c = 0; c < w; c++) {
        const t = m[col * w + c]!;
        m[col * w + c] = m[pivot * w + c]!;
        m[pivot * w + c] = t;
      }
    }
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = m[r * w + col]! / p;
      if (f === 0) continue;
      for (let c = col; c < w; c++) m[r * w + c]! -= f * m[col * w + c]!;
    }
  }
  const x = new Float64Array(n);
  for (let r = 0; r < n; r++) x[r] = m[r * w + n]! / m[r * w + r]!;
  return x;
}

/**
 * Focal a partir de la homografía plano(métrico)→imagen, con el centro óptico ya restado.
 * Usa las dos condiciones de una rotación: ejes X e Y perpendiculares y de igual longitud.
 * Devuelve NaN si la vista no permite estimarla (hoja vista de frente).
 */
export function estimateFocal(h: Mat3, f0: number): number {
  const a1 = h[0]!, a2 = h[1]!;
  const b1 = h[3]!, b2 = h[4]!;
  const c1 = h[6]!, c2 = h[7]!;
  // Incógnita v = f0² / f²: cada condición es lineal en v (A·v + B = 0).
  const eqs: Array<[number, number]> = [
    [(a1 * a2 + b1 * b2) / (f0 * f0), c1 * c2],
    [(a1 * a1 + b1 * b1 - a2 * a2 - b2 * b2) / (f0 * f0), c1 * c1 - c2 * c2],
  ];
  let num = 0;
  let den = 0;
  for (const [A, B] of eqs) {
    const norm = Math.hypot(A, B);
    if (norm < 1e-15) continue;
    num += (A / norm) * (B / norm);
    den += (A / norm) * (A / norm);
  }
  if (den < 1e-6) return Number.NaN;
  const v = -num / den;
  return v > 0 ? f0 / Math.sqrt(v) : Number.NaN;
}

/** Matriz de rotación (por filas) a partir de un vector de rotación (Rodrigues). */
export function rodrigues(wx: number, wy: number, wz: number, out: Mat3): Mat3 {
  const theta = Math.hypot(wx, wy, wz);
  if (theta < 1e-12) {
    out.set([1, -wz, wy, wz, 1, -wx, -wy, wx, 1]);
    return out;
  }
  const kx = wx / theta, ky = wy / theta, kz = wz / theta;
  const c = Math.cos(theta), s = Math.sin(theta), t = 1 - c;
  out.set([
    t * kx * kx + c, t * kx * ky - s * kz, t * kx * kz + s * ky,
    t * kx * ky + s * kz, t * ky * ky + c, t * ky * kz - s * kx,
    t * kx * kz - s * ky, t * ky * kz + s * kx, t * kz * kz + c,
  ]);
  return out;
}

export function multiply3(a: Mat3, b: Mat3, out: Mat3): Mat3 {
  const r = new Float64Array(9);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      r[i * 3 + j] = a[i * 3]! * b[j]! + a[i * 3 + 1]! * b[3 + j]! + a[i * 3 + 2]! * b[6 + j]!;
    }
  }
  out.set(r);
  return out;
}

/** Proyecta un punto del plano (X, Y, 0) a píxeles. Devuelve false si queda detrás de la cámara. */
export function projectPlanePoint(
  rot: Mat3,
  t: ArrayLike<number>,
  focal: number,
  cx: number,
  cy: number,
  X: number,
  Y: number,
  out: { x: number; y: number },
): boolean {
  const x = rot[0]! * X + rot[1]! * Y + t[0]!;
  const y = rot[3]! * X + rot[4]! * Y + t[1]!;
  const z = rot[6]! * X + rot[7]! * Y + t[2]!;
  if (z <= 1e-6) return false;
  out.x = (focal * x) / z + cx;
  out.y = (focal * y) / z + cy;
  return true;
}

interface Candidate {
  focal: number;
  rot: Mat3;
  t: Float64Array;
}

/** Pose inicial a partir de la homografía (centrada) y una focal. */
function poseFromHomography(h: Mat3, focal: number): Candidate | null {
  const k1 = [h[0]! / focal, h[3]! / focal, h[6]!];
  const k2 = [h[1]! / focal, h[4]! / focal, h[7]!];
  const k3 = [h[2]! / focal, h[5]! / focal, h[8]!];
  const n1 = Math.hypot(k1[0]!, k1[1]!, k1[2]!);
  const n2 = Math.hypot(k2[0]!, k2[1]!, k2[2]!);
  if (n1 < 1e-12 || n2 < 1e-12) return null;
  let mu = (n1 + n2) / 2;
  if (k3[2]! / mu < 0) mu = -mu; // la hoja tiene que estar delante de la cámara
  const r1 = k1.map((v) => v / mu);
  const r2 = k2.map((v) => v / mu);
  const t = new Float64Array(k3.map((v) => v / mu));
  // Gram–Schmidt: el ruido de las esquinas deja r1 y r2 casi (pero no del todo) perpendiculares.
  const l1 = Math.hypot(r1[0]!, r1[1]!, r1[2]!);
  for (let i = 0; i < 3; i++) r1[i]! /= l1;
  const d = r1[0]! * r2[0]! + r1[1]! * r2[1]! + r1[2]! * r2[2]!;
  for (let i = 0; i < 3; i++) r2[i]! -= d * r1[i]!;
  const l2 = Math.hypot(r2[0]!, r2[1]!, r2[2]!);
  for (let i = 0; i < 3; i++) r2[i]! /= l2;
  const r3 = [
    r1[1]! * r2[2]! - r1[2]! * r2[1]!,
    r1[2]! * r2[0]! - r1[0]! * r2[2]!,
    r1[0]! * r2[1]! - r1[1]! * r2[0]!,
  ];
  const rot = new Float64Array([r1[0]!, r2[0]!, r3[0]!, r1[1]!, r2[1]!, r3[1]!, r1[2]!, r2[2]!, r3[2]!]);
  return { focal, rot, t };
}

/** Residuos de reproyección (8 valores) más el término de focal. Devuelve false si algo queda detrás. */
function residuals(
  c: Candidate,
  model: ArrayLike<number>,
  image: ArrayLike<number>,
  cx: number,
  cy: number,
  focalPrior: number,
  out: Float64Array,
): boolean {
  const p = { x: 0, y: 0 };
  for (let i = 0; i < 4; i++) {
    if (!projectPlanePoint(c.rot, c.t, c.focal, cx, cy, model[i * 2]!, model[i * 2 + 1]!, p)) return false;
    out[i * 2] = p.x - image[i * 2]!;
    out[i * 2 + 1] = p.y - image[i * 2 + 1]!;
  }
  out[8] = ((c.focal - focalPrior) / focalPrior) * FOCAL_PRIOR_WEIGHT;
  return true;
}

function sumSquares(r: Float64Array, count: number): number {
  let s = 0;
  for (let i = 0; i < count; i++) s += r[i]! * r[i]!;
  return s;
}

const scratchRot = new Float64Array(9);

/** Aplica un incremento de parámetros [df, ωx, ωy, ωz, dtx, dty, dtz] a una pose. */
function perturb(c: Candidate, d: ArrayLike<number>, o: PoseOptions): Candidate {
  const rot = multiply3(rodrigues(d[1]!, d[2]!, d[3]!, scratchRot), c.rot, new Float64Array(9));
  const t = new Float64Array([c.t[0]! + d[4]!, c.t[1]! + d[5]!, c.t[2]! + d[6]!]);
  const focal = Math.min(o.maxFocal, Math.max(o.minFocal, c.focal + d[0]!));
  return { focal, rot, t };
}

/** Levenberg–Marquardt con jacobiano numérico: 9 residuos, 7 parámetros. */
function refine(c: Candidate, model: ArrayLike<number>, image: ArrayLike<number>, o: PoseOptions): Candidate {
  const focalPrior = c.focal;
  const r = new Float64Array(9);
  const rTry = new Float64Array(9);
  const jac = new Float64Array(9 * PARAMS);
  const delta = new Float64Array(PARAMS);
  if (!residuals(c, model, image, o.cx, o.cy, focalPrior, r)) return c;
  let cost = sumSquares(r, 9);
  let lambda = 1e-3;
  const scale = Math.max(1, Math.abs(c.t[2]!));
  const steps = [c.focal * 1e-4, 1e-6, 1e-6, 1e-6, scale * 1e-6, scale * 1e-6, scale * 1e-6];

  for (let iter = 0; iter < LM_ITERATIONS; iter++) {
    for (let p = 0; p < PARAMS; p++) {
      delta.fill(0);
      delta[p] = steps[p]!;
      if (!residuals(perturb(c, delta, o), model, image, o.cx, o.cy, focalPrior, rTry)) return c;
      for (let i = 0; i < 9; i++) jac[i * PARAMS + p] = (rTry[i]! - r[i]!) / steps[p]!;
    }
    let improved = false;
    for (let attempt = 0; attempt < 6 && !improved; attempt++) {
      // (JᵀJ + λ·diag(JᵀJ)) δ = −Jᵀr
      const m = new Float64Array(PARAMS * (PARAMS + 1));
      for (let a = 0; a < PARAMS; a++) {
        let g = 0;
        for (let i = 0; i < 9; i++) g += jac[i * PARAMS + a]! * r[i]!;
        m[a * (PARAMS + 1) + PARAMS] = -g;
        for (let b = 0; b < PARAMS; b++) {
          let s = 0;
          for (let i = 0; i < 9; i++) s += jac[i * PARAMS + a]! * jac[i * PARAMS + b]!;
          m[a * (PARAMS + 1) + b] = s;
        }
        m[a * (PARAMS + 1) + a]! *= 1 + lambda;
        m[a * (PARAMS + 1) + a]! += 1e-12;
      }
      const step = solveLinear(m, PARAMS);
      if (!step) {
        lambda *= 10;
        continue;
      }
      const next = perturb(c, step, o);
      if (residuals(next, model, image, o.cx, o.cy, focalPrior, rTry)) {
        const nextCost = sumSquares(rTry, 9);
        if (nextCost < cost) {
          c = next;
          r.set(rTry);
          const gain = cost - nextCost;
          cost = nextCost;
          lambda = Math.max(1e-7, lambda / 5);
          improved = true;
          if (gain < 1e-10) return c;
          continue;
        }
      }
      lambda *= 10;
    }
    if (!improved) break;
  }
  return c;
}

/**
 * Pose de la cámara respecto a una hoja rectangular a partir de sus 4 esquinas en pantalla,
 * en orden cíclico (cualquier sentido, cualquier esquina inicial). Prueba qué lado es el largo y
 * en qué sentido se recorren las esquinas, y se queda con la combinación coherente de menor error.
 */
export function solvePlanePose(image: ArrayLike<number>, o: PoseOptions): PlanePose | null {
  let best: PlanePose | null = null;
  const orders = [
    [0, 1, 2, 3],
    [0, 3, 2, 1],
  ];
  const sizes: Array<[number, number]> = [
    [o.long, o.short],
    [o.short, o.long],
  ];
  const h = new Float64Array(9);
  const centered = new Float64Array(8);
  for (const order of orders) {
    for (let i = 0; i < 4; i++) {
      centered[i * 2] = image[order[i]! * 2]! - o.cx;
      centered[i * 2 + 1] = image[order[i]! * 2 + 1]! - o.cy;
    }
    for (const [sx, sy] of sizes) {
      const model = [0, 0, sx, 0, sx, sy, 0, sy];
      if (!homographyFromPoints(model, centered, h)) continue;
      let focal = estimateFocal(h, o.defaultFocal);
      if (!Number.isFinite(focal)) focal = o.defaultFocal;
      focal = Math.min(o.maxFocal, Math.max(o.minFocal, focal));
      const initial = poseFromHomography(h, focal);
      if (!initial) continue;
      // La normal (columna 3) debe mirar hacia la cámara: si no, el recorrido está invertido.
      const t = initial.t;
      const facing = initial.rot[2]! * t[0]! + initial.rot[5]! * t[1]! + initial.rot[8]! * t[2]!;
      if (facing >= 0) continue;
      const pose = refine(initial, model, centered, { ...o, cx: 0, cy: 0 });
      const r = new Float64Array(9);
      if (!residuals(pose, model, centered, 0, 0, pose.focal, r)) continue;
      const error = Math.sqrt(sumSquares(r, 8) / 4);
      if (!best || error < best.error) {
        // Las esquinas se reordenaron: se reexpresa la pose para que la esquina 0 de la imagen original
        // no importe a quien la usa (solo se necesitan el centro, los ejes y la normal).
        best = { focal: pose.focal, rotation: pose.rot, translation: pose.t, sizeX: sx, sizeY: sy, error };
      }
    }
  }
  return best;
}
