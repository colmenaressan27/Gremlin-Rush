/**
 * ¿Se ha movido el móvil desde que se fijó la arena? Compara una miniatura en grises de la imagen
 * actual con la del momento del anclaje (correlación normalizada: insensible a cambios de brillo
 * o de exposición automática). La zona de la mano se excluye; si casi toda la imagen deja de
 * parecerse durante un rato, la cámara se ha desplazado y la arena ya no está sobre la hoja.
 */

const THUMB_LONG_SIDE = 48;
const CHECK_INTERVAL_MS = 300;
/** Por debajo de esta correlación la imagen "no se parece" a la de referencia. */
const MOVED_CORRELATION = 0.55;
/** Comprobaciones seguidas por debajo del umbral para dar el movimiento por bueno (~1,2 s). */
const STRIKES_TO_MOVE = 4;
/** Con la escena estable y sin mano, la referencia se adapta despacio a cambios de luz. */
const ADAPT_CORRELATION = 0.92;
const ADAPT_RATE = 0.05;
/** Escenas casi lisas (desviación < este valor en niveles de gris): no hay base para decidir. */
const MIN_TEXTURE = 3;
/** Margen alrededor de la caja de la mano (fracción del fotograma). */
const HAND_MARGIN = 0.06;
const BRIGHTNESS_INTERVAL_MS = 1000;

/**
 * Correlación normalizada entre dos imágenes del mismo tamaño, ignorando las celdas marcadas en mask.
 * Devuelve 1 si no hay suficientes celdas útiles o si la referencia no tiene textura (no se puede decidir).
 */
export function normalizedCorrelation(a: ArrayLike<number>, b: ArrayLike<number>, mask: ArrayLike<number> | null): number {
  const n = a.length;
  let count = 0;
  let sa = 0;
  let sb = 0;
  for (let i = 0; i < n; i++) {
    if (mask && mask[i]) continue;
    sa += a[i]!;
    sb += b[i]!;
    count++;
  }
  if (count < n * 0.3) return 1;
  const ma = sa / count;
  const mb = sb / count;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    if (mask && mask[i]) continue;
    const x = a[i]! - ma;
    const y = b[i]! - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  if (Math.sqrt(da / count) < MIN_TEXTURE) return 1;
  if (db < 1e-9) return 0;
  return num / Math.sqrt(da * db);
}

export class MotionWatch {
  /** Última correlación medida (diagnóstico). */
  correlation = 1;
  private readonly canvas: HTMLCanvasElement | null =
    typeof document === 'undefined' ? null : document.createElement('canvas');
  private ctx: CanvasRenderingContext2D | null = null;
  private reference: Float32Array | null = null;
  private current = new Float32Array(0);
  private mask = new Uint8Array(0);
  private width = 0;
  private height = 0;
  private lastCheck = Number.NEGATIVE_INFINITY;
  private strikes = 0;
  private lastBrightness = Number.NEGATIVE_INFINITY;
  private meanBrightness = 255;

  reset(): void {
    this.reference = null;
    this.strikes = 0;
    this.correlation = 1;
  }

  /** Guarda la imagen de referencia (justo al fijar la arena). */
  capture(video: HTMLVideoElement): void {
    this.strikes = 0;
    this.lastCheck = performance.now();
    this.reference = this.sample(video) ? Float32Array.from(this.current) : null;
  }

  /**
   * @param handBox caja de la mano en coordenadas normalizadas del fotograma [u0, v0, u1, v1], o null.
   * @returns true cuando la imagen lleva un rato sin parecerse a la de referencia (el móvil se movió).
   */
  update(video: HTMLVideoElement, now: number, handBox: ArrayLike<number> | null): boolean {
    const correlation = this.measure(video, now, handBox);
    if (correlation === null || !this.reference) return false;
    if (correlation < MOVED_CORRELATION) {
      this.strikes++;
    } else {
      this.strikes = 0;
      if (correlation > ADAPT_CORRELATION && !handBox) {
        for (let i = 0; i < this.reference.length; i++) {
          this.reference[i]! += (this.current[i]! - this.reference[i]!) * ADAPT_RATE;
        }
      }
    }
    return this.strikes >= STRIKES_TO_MOVE;
  }

  /**
   * Brillo medio de la imagen (0–255), medido como mucho una vez por segundo. Sirve para avisar de que
   * falta luz: con poca luz la cámara alarga la exposición, los dedos salen movidos y el detector falla.
   */
  brightness(video: HTMLVideoElement, now: number): number {
    if (now - this.lastBrightness >= BRIGHTNESS_INTERVAL_MS) {
      this.lastBrightness = now;
      if (this.sample(video)) {
        let sum = 0;
        for (let i = 0; i < this.current.length; i++) sum += this.current[i]!;
        this.meanBrightness = sum / Math.max(1, this.current.length);
      }
    }
    return this.meanBrightness;
  }

  /**
   * Correlación de la imagen actual con la de referencia (como mucho cada 300 ms; null si no toca o no
   * hay referencia). No cambia la referencia.
   */
  measure(video: HTMLVideoElement, now: number, handBox: ArrayLike<number> | null): number | null {
    if (!this.reference || now - this.lastCheck < CHECK_INTERVAL_MS) return null;
    this.lastCheck = now;
    if (!this.sample(video) || this.current.length !== this.reference.length) return null;

    const w = this.width;
    const h = this.height;
    this.mask.fill(0);
    if (handBox) {
      const x0 = Math.max(0, Math.floor((handBox[0]! - HAND_MARGIN) * w));
      const y0 = Math.max(0, Math.floor((handBox[1]! - HAND_MARGIN) * h));
      const x1 = Math.min(w - 1, Math.ceil((handBox[2]! + HAND_MARGIN) * w));
      // El antebrazo entra desde abajo: se tapa todo lo que queda bajo el borde superior de la mano.
      for (let y = y0; y < h; y++) for (let x = x0; x <= x1; x++) this.mask[y * w + x] = 1;
    }
    this.correlation = normalizedCorrelation(this.reference, this.current, handBox ? this.mask : null);
    return this.correlation;
  }

  private sample(video: HTMLVideoElement): boolean {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!this.canvas || !vw || !vh || video.readyState < 2) return false;
    const scale = THUMB_LONG_SIDE / Math.max(vw, vh);
    const w = Math.max(4, Math.round(vw * scale));
    const h = Math.max(4, Math.round(vh * scale));
    if (w !== this.width || h !== this.height) {
      this.width = w;
      this.height = h;
      this.canvas.width = w;
      this.canvas.height = h;
      this.current = new Float32Array(w * h);
      this.mask = new Uint8Array(w * h);
    }
    this.ctx ??= this.canvas.getContext('2d', { willReadFrequently: true });
    if (!this.ctx) return false;
    try {
      this.ctx.drawImage(video, 0, 0, w, h);
      const data = this.ctx.getImageData(0, 0, w, h).data;
      for (let i = 0, p = 0; i < w * h; i++, p += 4) {
        this.current[i] = 0.299 * data[p]! + 0.587 * data[p + 1]! + 0.114 * data[p + 2]!;
      }
      return true;
    } catch {
      return false;
    }
  }
}
