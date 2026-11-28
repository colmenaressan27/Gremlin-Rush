import { CONFIG } from '../config/gameConfig';
import { SheetDetector } from './sheetDetector';

const T = CONFIG.table;

/**
 * Busca la hoja en el vídeo unas pocas veces por segundo (no en cada fotograma) sobre una copia
 * reducida de la imagen, y decide cuándo la detección es estable para fijar la arena sola.
 * Solo trabaja durante la preparación: en la partida la mano taparía la hoja.
 */
export class SheetScanner {
  /** Última hoja vista, en coordenadas normalizadas del fotograma sin espejo (u0, v0, …). */
  readonly corners = new Float64Array(8);
  found = false;
  /** Varias detecciones seguidas casi idénticas: lista para fijar. */
  stable = false;

  private readonly detector = new SheetDetector();
  private readonly canvas = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D | null = null;
  private readonly px = new Float64Array(8);
  private readonly previous = new Float64Array(8);
  private streak = 0;
  private lastScan = Number.NEGATIVE_INFINITY;

  reset(): void {
    this.found = false;
    this.stable = false;
    this.streak = 0;
    this.lastScan = Number.NEGATIVE_INFINITY;
  }

  /** Analiza un fotograma si ha pasado el intervalo. Devuelve true si hubo análisis. */
  update(video: HTMLVideoElement, now: number): boolean {
    if (now - this.lastScan < T.scanIntervalMs) return false;
    this.lastScan = now;
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh || video.readyState < 2) return false;
    const scale = T.scanWidth / Math.max(vw, vh);
    const w = Math.max(8, Math.round(vw * scale));
    const h = Math.max(8, Math.round(vh * scale));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.ctx ??= this.canvas.getContext('2d', { willReadFrequently: true });
    if (!this.ctx) return false;
    let data: Uint8ClampedArray;
    try {
      this.ctx.drawImage(video, 0, 0, w, h);
      data = this.ctx.getImageData(0, 0, w, h).data;
    } catch {
      return false;
    }

    if (!this.detector.detect(data, w, h, this.px)) {
      this.found = false;
      this.stable = false;
      this.streak = 0;
      return true;
    }
    // Centro del píxel i = i + 0,5 en coordenadas continuas.
    for (let i = 0; i < 4; i++) {
      this.corners[i * 2] = (this.px[i * 2]! + 0.5) / w;
      this.corners[i * 2 + 1] = (this.px[i * 2 + 1]! + 0.5) / h;
    }
    let delta = Number.POSITIVE_INFINITY;
    if (this.found) {
      delta = 0;
      for (let i = 0; i < 8; i++) delta = Math.max(delta, Math.abs(this.corners[i]! - this.previous[i]!));
    }
    this.streak = delta <= T.stableTolerance ? this.streak + 1 : 1;
    this.previous.set(this.corners);
    this.found = true;
    this.stable = this.streak >= T.stableScans;
    return true;
  }
}
