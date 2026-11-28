/**
 * Detector de una hoja de papel blanca sobre la mesa, en una imagen RGBA pequeña (≈320 px de ancho).
 *
 * Pasos: luminancia y "blancura" (poca saturación) → umbral de Otsu → apertura morfológica →
 * componentes conexas → envolvente convexa del borde → cuadrilátero de área máxima inscrito.
 * Se acepta la componente que llena bien su cuadrilátero, no toca el borde de la imagen y tiene
 * ángulos razonables. Sin dependencias: solo bucles sobre arrays tipados, reutilizados entre llamadas.
 */

export interface DetectorOptions {
  /** Fracción mínima y máxima de la imagen que puede ocupar la hoja. */
  minAreaFraction: number;
  maxAreaFraction: number;
  /**
   * Relleno = área de la mancha / área del cuadrilátero. Por debajo del mínimo hay huecos (texto impreso,
   * sombras); por encima del máximo la forma no es un cuadrilátero (un círculo da ≈1,57).
   */
  fillMin: number;
  fillMax: number;
  /** Ángulo interior mínimo de las esquinas, en grados. */
  minCornerDeg: number;
}

export const DEFAULT_DETECTOR_OPTIONS: DetectorOptions = {
  minAreaFraction: 0.012,
  maxAreaFraction: 0.6,
  fillMin: 0.8,
  fillMax: 1.12,
  minCornerDeg: 32,
};

const MAX_HULL = 64;
const MIN_LUMA = 90;

export class SheetDetector {
  private size = 0;
  private luma = new Uint8Array(0);
  private white = new Uint8Array(0);
  private mask = new Uint8Array(0);
  private tmp = new Uint8Array(0);
  private labels = new Int32Array(0);
  private stack = new Int32Array(0);
  private readonly hist = new Uint32Array(256);
  private readonly hullX = new Float64Array(4096);
  private readonly hullY = new Float64Array(4096);
  /** Puntuación de la última detección (mayor = más clara). */
  score = 0;

  constructor(private readonly options: DetectorOptions = DEFAULT_DETECTOR_OPTIONS) {}

  /**
   * @param out recibe las 4 esquinas en píxeles (x0, y0, …), en sentido horario en pantalla
   *            empezando por la más cercana a la esquina superior izquierda.
   * @returns true si encontró una hoja.
   */
  detect(rgba: ArrayLike<number>, width: number, height: number, out: Float64Array): boolean {
    const n = width * height;
    this.ensure(n);
    const { luma, white, hist } = this;
    hist.fill(0);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const r = rgba[p]!;
      const g = rgba[p + 1]!;
      const b = rgba[p + 2]!;
      const y = (77 * r + 150 * g + 29 * b) >> 8;
      luma[i] = y;
      hist[y]!++;
      const mx = r > g ? (r > b ? r : b) : g > b ? g : b;
      const mn = r < g ? (r < b ? r : b) : g < b ? g : b;
      // Blanco o gris claro bajo luz cálida: poca saturación relativa.
      white[i] = mx - mn <= Math.max(40, mx * 0.32) ? 1 : 0;
    }
    const otsu = otsuThreshold(hist, n);
    const high = percentile(hist, n, 0.985);
    const thresholds = [Math.max(MIN_LUMA, otsu), Math.max(MIN_LUMA, otsu + (high - otsu) * 0.4)];

    let bestScore = 0;
    const candidate = new Float64Array(8);
    for (const threshold of thresholds) {
      const { mask } = this;
      for (let i = 0; i < n; i++) mask[i] = white[i]! && luma[i]! > threshold ? 1 : 0;
      this.open(width, height);
      const score = this.bestComponent(width, height, candidate);
      if (score > bestScore) {
        bestScore = score;
        out.set(candidate);
      }
    }
    this.score = bestScore;
    return bestScore > 0;
  }

  private ensure(n: number): void {
    if (n <= this.size) return;
    this.size = n;
    this.luma = new Uint8Array(n);
    this.white = new Uint8Array(n);
    this.mask = new Uint8Array(n);
    this.tmp = new Uint8Array(n);
    this.labels = new Int32Array(n);
    this.stack = new Int32Array(n);
  }

  /** Apertura 3×3 en cruz (erosión + dilatación): quita ruido y separa manchas unidas por un hilo. */
  private open(w: number, h: number): void {
    const { mask, tmp } = this;
    tmp.fill(0);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        tmp[i] = mask[i]! & mask[i - 1]! & mask[i + 1]! & mask[i - w]! & mask[i + w]!;
      }
    }
    mask.fill(0);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        mask[i] = tmp[i]! | tmp[i - 1]! | tmp[i + 1]! | tmp[i - w]! | tmp[i + w]!;
      }
    }
  }

  /** Recorre las componentes conexas y devuelve la puntuación de la mejor (0 si ninguna sirve). */
  private bestComponent(w: number, h: number, out: Float64Array): number {
    const { mask, labels, stack } = this;
    const n = w * h;
    const o = this.options;
    labels.fill(0);
    let label = 0;
    let bestScore = 0;
    const quad = new Float64Array(8);

    for (let seed = 0; seed < n; seed++) {
      if (!mask[seed] || labels[seed]) continue;
      label++;
      let top = 0;
      stack[top++] = seed;
      labels[seed] = label;
      let area = 0;
      let touches = false;
      let hullCount = 0;
      while (top > 0) {
        const i = stack[--top]!;
        area++;
        const x = i % w;
        const y = (i - x) / w;
        let boundary = false;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) boundary = true;
        // La apertura deja a cero el marco de 1 px: tocar el borde es llegar a la segunda fila o columna.
        if (x <= 1 || y <= 1 || x >= w - 2 || y >= h - 2) touches = true;
        // 4 vecinos: los de la mancha se apilan; si alguno no lo es, este píxel es del borde.
        for (let k = 0; k < 4; k++) {
          let j: number;
          if (k === 0) {
            if (x === 0) continue;
            j = i - 1;
          } else if (k === 1) {
            if (x === w - 1) continue;
            j = i + 1;
          } else if (k === 2) {
            if (y === 0) continue;
            j = i - w;
          } else {
            if (y === h - 1) continue;
            j = i + w;
          }
          if (!mask[j]) {
            boundary = true;
          } else if (!labels[j]) {
            labels[j] = label;
            stack[top++] = j;
          }
        }
        if (boundary && hullCount < this.hullX.length) {
          this.hullX[hullCount] = x;
          this.hullY[hullCount] = y;
          hullCount++;
        }
      }

      if (touches) continue; // la hoja tiene que verse entera
      if (area < n * o.minAreaFraction || area > n * o.maxAreaFraction) continue;
      const score = this.scoreComponent(hullCount, area, quad);
      if (score > bestScore) {
        bestScore = score;
        out.set(quad);
      }
    }
    return bestScore;
  }

  private scoreComponent(count: number, area: number, out: Float64Array): number {
    const hull = convexHull(this.hullX, this.hullY, count);
    if (hull.length < 4 * 2) return 0;
    const best = maxAreaQuad(hull);
    if (!best) return 0;
    out.set(best);
    // El polígono pasa por los centros de los píxeles del borde: se amplía medio píxel para comparar áreas.
    const quadArea = polygonArea(out) + 0.5 * perimeter(out) + 1;
    const fill = area / quadArea;
    if (fill < this.options.fillMin || fill > this.options.fillMax) return 0;
    if (!anglesOk(out, this.options.minCornerDeg)) return 0;
    refineCorners(out, this.hullX, this.hullY, count);
    orderClockwise(out);
    return area * (1 - Math.abs(1 - fill) * 3);
  }
}

/** Umbral de Otsu sobre un histograma de 256 niveles. */
export function otsuThreshold(hist: ArrayLike<number>, total: number): number {
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i]!;
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let threshold = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]!;
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t]!;
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return threshold;
}

function percentile(hist: ArrayLike<number>, total: number, p: number): number {
  const target = total * p;
  let acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i]!;
    if (acc >= target) return i;
  }
  return 255;
}

/** Envolvente convexa (cadena monótona). Devuelve [x0, y0, x1, y1, …] en sentido antihorario matemático. */
export function convexHull(xs: ArrayLike<number>, ys: ArrayLike<number>, count: number): number[] {
  const idx: number[] = [];
  for (let i = 0; i < count; i++) idx.push(i);
  idx.sort((a, b) => xs[a]! - xs[b]! || ys[a]! - ys[b]!);
  const cross = (o: number, a: number, b: number): number =>
    (xs[a]! - xs[o]!) * (ys[b]! - ys[o]!) - (ys[a]! - ys[o]!) * (xs[b]! - xs[o]!);
  const lower: number[] = [];
  for (const i of idx) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, i) <= 0) lower.pop();
    lower.push(i);
  }
  const upper: number[] = [];
  for (let k = idx.length - 1; k >= 0; k--) {
    const i = idx[k]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, i) <= 0) upper.pop();
    upper.push(i);
  }
  lower.pop();
  upper.pop();
  const result: number[] = [];
  for (const i of lower.concat(upper)) result.push(xs[i]!, ys[i]!);
  return result;
}

const triArea = (p: number[], a: number, b: number, c: number): number =>
  Math.abs((p[b * 2]! - p[a * 2]!) * (p[c * 2 + 1]! - p[a * 2 + 1]!) - (p[c * 2]! - p[a * 2]!) * (p[b * 2 + 1]! - p[a * 2 + 1]!)) / 2;

/** Cuadrilátero de área máxima con vértices en la envolvente (fuerza bruta acotada, O(n³)). */
export function maxAreaQuad(hullIn: number[]): Float64Array | null {
  let hull = hullIn;
  let n = hull.length / 2;
  if (n < 4) return null;
  if (n > MAX_HULL) {
    // Submuestreo uniforme: el cuadrilátero óptimo apenas cambia y el coste se mantiene acotado.
    const reduced: number[] = [];
    for (let k = 0; k < MAX_HULL; k++) {
      const i = Math.floor((k * n) / MAX_HULL);
      reduced.push(hull[i * 2]!, hull[i * 2 + 1]!);
    }
    hull = reduced;
    n = MAX_HULL;
  }
  let best = 0;
  let bi = 0, bj = 0, bk = 0, bl = 0;
  for (let i = 0; i < n; i++) {
    for (let k = i + 2; k < n; k++) {
      if (i === 0 && k === n - 1) continue;
      let a1 = 0, j1 = -1;
      for (let j = i + 1; j < k; j++) {
        const a = triArea(hull, i, j, k);
        if (a > a1) {
          a1 = a;
          j1 = j;
        }
      }
      let a2 = 0, l1 = -1;
      for (let l = k + 1; l < n + i; l++) {
        const a = triArea(hull, k, l % n, i);
        if (a > a2) {
          a2 = a;
          l1 = l % n;
        }
      }
      if (j1 < 0 || l1 < 0) continue;
      if (a1 + a2 > best) {
        best = a1 + a2;
        bi = i;
        bj = j1;
        bk = k;
        bl = l1;
      }
    }
  }
  if (best <= 0) return null;
  return new Float64Array([
    hull[bi * 2]!, hull[bi * 2 + 1]!,
    hull[bj * 2]!, hull[bj * 2 + 1]!,
    hull[bk * 2]!, hull[bk * 2 + 1]!,
    hull[bl * 2]!, hull[bl * 2 + 1]!,
  ]);
}

/** Área con signo (positiva = sentido horario en pantalla, con y hacia abajo). */
export function signedArea(q: ArrayLike<number>): number {
  let s = 0;
  const n = q.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    s += q[i * 2]! * q[j * 2 + 1]! - q[j * 2]! * q[i * 2 + 1]!;
  }
  return s / 2;
}

function polygonArea(q: ArrayLike<number>): number {
  return Math.abs(signedArea(q));
}

function perimeter(q: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    s += Math.hypot(q[j * 2]! - q[i * 2]!, q[j * 2 + 1]! - q[i * 2 + 1]!);
  }
  return s;
}

function anglesOk(q: ArrayLike<number>, minDeg: number): boolean {
  const minCos = Math.cos((minDeg * Math.PI) / 180);
  const maxCos = -minCos;
  for (let i = 0; i < 4; i++) {
    const p = (i + 3) % 4;
    const nx = (i + 1) % 4;
    const ax = q[p * 2]! - q[i * 2]!, ay = q[p * 2 + 1]! - q[i * 2 + 1]!;
    const bx = q[nx * 2]! - q[i * 2]!, by = q[nx * 2 + 1]! - q[i * 2 + 1]!;
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (la < 4 || lb < 4) return false;
    const c = (ax * bx + ay * by) / (la * lb);
    if (c > minCos || c < maxCos) return false;
  }
  return true;
}

/** Distancia máxima (px) de un píxel de borde a un lado para usarlo en el ajuste de ese lado. */
const EDGE_BAND = 1.8;
/** Se ignoran los extremos de cada lado: cerca de las esquinas el borde se curva por el pixelado. */
const EDGE_TRIM = 0.12;
const MIN_EDGE_POINTS = 5;

/**
 * Precisión subpíxel: ajusta una recta (mínimos cuadrados totales) a los píxeles de borde de cada lado,
 * la desplaza medio píxel hacia fuera (del centro del píxel a su borde) y corta lados contiguos.
 */
function refineCorners(q: Float64Array, xs: ArrayLike<number>, ys: ArrayLike<number>, count: number): void {
  const cx = (q[0]! + q[2]! + q[4]! + q[6]!) / 4;
  const cy = (q[1]! + q[3]! + q[5]! + q[7]!) / 4;
  // Cada lado como recta: punto (px, py) y dirección unitaria (dx, dy).
  const lines = new Float64Array(16);
  for (let e = 0; e < 4; e++) {
    const ax = q[e * 2]!, ay = q[e * 2 + 1]!;
    const bx = q[((e + 1) % 4) * 2]!, by = q[((e + 1) % 4) * 2 + 1]!;
    const len = Math.hypot(bx - ax, by - ay) || 1;
    let dx = (bx - ax) / len;
    let dy = (by - ay) / len;
    let nx = -dy;
    let ny = dx;
    if ((ax - cx) * nx + (ay - cy) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    let n = 0, mx = 0, my = 0;
    for (let i = 0; i < count; i++) {
      const rx = xs[i]! - ax, ry = ys[i]! - ay;
      const t = (rx * dx + ry * dy) / len;
      if (t < EDGE_TRIM || t > 1 - EDGE_TRIM) continue;
      if (Math.abs(rx * nx + ry * ny) > EDGE_BAND) continue;
      n++;
      mx += xs[i]!;
      my += ys[i]!;
    }
    let px = ax, py = ay;
    if (n >= MIN_EDGE_POINTS) {
      mx /= n;
      my /= n;
      let sxx = 0, sxy = 0, syy = 0;
      for (let i = 0; i < count; i++) {
        const rx = xs[i]! - ax, ry = ys[i]! - ay;
        const t = (rx * dx + ry * dy) / len;
        if (t < EDGE_TRIM || t > 1 - EDGE_TRIM) continue;
        if (Math.abs(rx * nx + ry * ny) > EDGE_BAND) continue;
        const ux = xs[i]! - mx, uy = ys[i]! - my;
        sxx += ux * ux;
        sxy += ux * uy;
        syy += uy * uy;
      }
      // Dirección principal de la nube de puntos.
      const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
      let fx = Math.cos(angle), fy = Math.sin(angle);
      if (fx * dx + fy * dy < 0) {
        fx = -fx;
        fy = -fy;
      }
      dx = fx;
      dy = fy;
      nx = -dy;
      ny = dx;
      if ((mx - cx) * nx + (my - cy) * ny < 0) {
        nx = -nx;
        ny = -ny;
      }
      px = mx;
      py = my;
    }
    lines.set([px + nx * 0.5, py + ny * 0.5, dx, dy], e * 4);
  }
  const refined = new Float64Array(8);
  for (let c = 0; c < 4; c++) {
    // La esquina c une el lado c−1 (que llega a ella) con el lado c (que sale de ella).
    const l1 = ((c + 3) % 4) * 4;
    const l2 = c * 4;
    const p1x = lines[l1]!, p1y = lines[l1 + 1]!, d1x = lines[l1 + 2]!, d1y = lines[l1 + 3]!;
    const p2x = lines[l2]!, p2y = lines[l2 + 1]!, d2x = lines[l2 + 2]!, d2y = lines[l2 + 3]!;
    const den = d1x * d2y - d1y * d2x;
    if (Math.abs(den) < 1e-6) return; // lados casi paralelos: se deja la estimación inicial
    const s = ((p2x - p1x) * d2y - (p2y - p1y) * d2x) / den;
    refined[c * 2] = p1x + d1x * s;
    refined[c * 2 + 1] = p1y + d1y * s;
  }
  // Una corrección grande indica un ajuste fallido: se acepta solo si es pequeña.
  for (let i = 0; i < 8; i++) if (Math.abs(refined[i]! - q[i]!) > 4) return;
  q.set(refined);
}

/** Sentido horario en pantalla, empezando por la esquina más cercana a la superior izquierda. */
export function orderClockwise(q: Float64Array): void {
  if (signedArea(q) < 0) {
    // Invierte el recorrido conservando la primera esquina.
    const x1 = q[2]!, y1 = q[3]!;
    q[2] = q[6]!;
    q[3] = q[7]!;
    q[6] = x1;
    q[7] = y1;
  }
  let start = 0;
  let bestSum = Infinity;
  for (let i = 0; i < 4; i++) {
    const s = q[i * 2]! + q[i * 2 + 1]!;
    if (s < bestSum) {
      bestSum = s;
      start = i;
    }
  }
  if (start === 0) return;
  const copy = Float64Array.from(q);
  for (let i = 0; i < 4; i++) {
    const k = (start + i) % 4;
    q[i * 2] = copy[k * 2]!;
    q[i * 2 + 1] = copy[k * 2 + 1]!;
  }
}
