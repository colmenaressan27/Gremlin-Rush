import { MathUtils, PerspectiveCamera } from 'three';
import { CONFIG } from '../config/gameConfig';
import type { Vec2 } from '../core/math';
import type { ArenaAnchor, ArenaCalibration } from './ArenaAnchor';
import { screenRayToPlane, worldToScreen } from './cameraRay';
import { fitArenaRadius, focalForFov, placeArenaCamera } from './planeCamera';
import { solvePlanePose, type PlanePose } from './planePose';
import { videoToScreen } from './viewportMapping';

export interface SheetSize {
  /** Lados en metros. */
  long: number;
  short: number;
}

export const SHEET_SIZES = {
  letter: { long: 0.2794, short: 0.2159 },
  a4: { long: 0.297, short: 0.21 },
} as const satisfies Record<string, SheetSize>;

export type SheetName = keyof typeof SHEET_SIZES;

const T = CONFIG.table;
const NEAR = 0.01;
const FAR = 200;

/**
 * Arena pegada a la mesa. Con las 4 esquinas de una hoja de tamaño conocido se calcula dónde está
 * la cámara respecto a la mesa, y la cámara virtual se coloca exactamente ahí: la arena se dibuja
 * sobre la hoja con la perspectiva real. Como el móvil está en un soporte, basta con calcularlo
 * una vez; si el móvil se mueve, hay que volver a buscar la hoja.
 *
 * Trabaja internamente en "pantalla sin espejo". Si la imagen se muestra en espejo (cámara frontal),
 * el lienzo 3D se invierte con CSS y aquí se traducen las coordenadas en la entrada y la salida.
 */
export class TableAnchor implements ArenaAnchor {
  readonly mode = 'table' as const;
  readonly label = 'Arena pegada a la mesa · no muevas el móvil';
  readonly camera = new PerspectiveCamera(50, 1, NEAR, FAR);
  ready = false;
  /** Datos de la última pose (diagnóstico y pruebas). */
  radiusMeters = 0;
  focalPx = 0;
  poseErrorPx = 0;
  heightMeters = 0;

  private readonly uv = new Float64Array(8);
  private hasSheet = false;
  private videoWidth = 1;
  private videoHeight = 1;
  private sheet: SheetSize = SHEET_SIZES.letter;
  private mirrored = false;
  private viewWidth = 1;
  private viewHeight = 1;
  private readonly screen = new Float64Array(8);
  private readonly tmp: Vec2 = { x: 0, y: 0 };

  /**
   * @param uv esquinas de la hoja en el fotograma de cámara SIN espejo, normalizadas (u0, v0, …),
   *           en orden cíclico.
   */
  setSheet(uv: ArrayLike<number>, videoWidth: number, videoHeight: number, sheet: SheetSize): void {
    for (let i = 0; i < 8; i++) this.uv[i] = uv[i]!;
    this.videoWidth = Math.max(1, videoWidth);
    this.videoHeight = Math.max(1, videoHeight);
    this.sheet = sheet;
    this.hasSheet = true;
  }

  clear(): void {
    this.hasSheet = false;
    this.ready = false;
  }

  get hasSheetCorners(): boolean {
    return this.hasSheet;
  }

  /** Esquinas de la hoja normalizadas al fotograma (copia). */
  sheetCorners(out: Float64Array): Float64Array {
    out.set(this.uv);
    return out;
  }

  setMirrored(mirrored: boolean): void {
    this.mirrored = mirrored;
  }

  layout(viewWidth: number, viewHeight: number, calibration: ArenaCalibration): void {
    this.viewWidth = Math.max(1, viewWidth);
    this.viewHeight = Math.max(1, viewHeight);
    this.ready = false;
    if (!this.hasSheet) return;
    const W = this.viewWidth;
    const H = this.viewHeight;
    for (let i = 0; i < 4; i++) {
      videoToScreen(this.uv[i * 2]!, this.uv[i * 2 + 1]!, this.videoWidth, this.videoHeight, W, H, false, this.tmp);
      this.screen[i * 2] = this.tmp.x;
      this.screen[i * 2 + 1] = this.tmp.y;
    }
    const focalFor = (fovDeg: number): number => focalForFov(fovDeg, this.videoWidth, this.videoHeight, W, H);
    const pose = solvePlanePose(this.screen, {
      cx: W / 2,
      cy: H / 2,
      long: this.sheet.long,
      short: this.sheet.short,
      defaultFocal: focalFor(T.defaultFovDeg),
      minFocal: focalFor(T.maxFovDeg),
      maxFocal: focalFor(T.minFovDeg),
    });
    if (!pose || pose.error > T.maxPoseErrorPx) return;
    this.applyPose(pose, calibration.scale);
    this.ready = true;
  }

  private applyPose(pose: PlanePose, scale: number): void {
    const W = this.viewWidth;
    const H = this.viewHeight;
    const cx = pose.sizeX / 2;
    const cy = pose.sizeY / 2;
    // Radio: el mayor que deja el borde de la arena dentro de los márgenes de pantalla.
    const fitted = fitArenaRadius(pose.rotation, pose.translation, pose.focal, W, H, cx, cy, T.minRadiusM, T.maxRadiusM, {
      x: T.fitMarginX,
      top: T.fitMarginTop,
      bottom: T.fitMarginBottom,
    });
    const radius = MathUtils.clamp(fitted * scale, T.minRadiusM * 0.5, T.maxRadiusM * 1.5);
    const placed = placeArenaCamera(this.camera, pose.rotation, pose.translation, pose.focal, W, H, cx, cy, radius);
    this.radiusMeters = radius;
    this.focalPx = pose.focal;
    this.poseErrorPx = pose.error;
    this.heightMeters = placed.height;
  }

  screenToArena(xPx: number, yPx: number, planeY: number, out: Vec2): boolean {
    if (!this.ready) return false;
    const x = this.mirrored ? this.viewWidth - xPx : xPx;
    return screenRayToPlane(this.camera, this.viewWidth, this.viewHeight, x, yPx, planeY, out);
  }

  arenaToScreen(x: number, height: number, z: number, out: Vec2): Vec2 {
    worldToScreen(this.camera, this.viewWidth, this.viewHeight, x, height, z, out);
    if (this.mirrored) out.x = this.viewWidth - out.x;
    return out;
  }
}
