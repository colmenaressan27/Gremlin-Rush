import { MathUtils, PerspectiveCamera } from 'three';
import { CONFIG } from '../config/gameConfig';
import type { Vec2 } from '../core/math';
import type { ArenaAnchor, ArenaCalibration } from './ArenaAnchor';
import { screenRayToPlane, worldToScreen } from './cameraRay';
import { fitArenaRadius, focalForFov, placeArenaCamera } from './planeCamera';

const NEAR = 0.01;
const FAR = 400;
/** La cámara se supone a 1 unidad sobre la mesa: con el móvil fijo, la escala real no importa. */
const CAMERA_HEIGHT = 1;
/** Distancia máxima (en alturas de cámara) a la que se puede llevar la arena hacia el fondo. */
const MAX_REACH = 12;
/** Límites del radio de la arena, en alturas de cámara. */
const MIN_RADIUS = 0.03;
const MAX_RADIUS = 4;

/**
 * Arena colocada a mano sobre la mesa, sin hoja. Se modela una cámara a una altura fija que mira la
 * mesa con la inclinación elegida por el jugador; la arena se apoya en el punto de la mesa que hay
 * bajo el dedo, con la perspectiva que le corresponde a esa posición (más lejos = más pequeña y más
 * escorzada). Con el móvil en un soporte, una vez fijada se queda en ese sitio de la mesa.
 *
 * No se usa espejo: la colocación se hace directamente sobre la imagen tal como se ve.
 */
export class SurfaceAnchor implements ArenaAnchor {
  readonly mode = 'surface' as const;
  readonly label = 'Arena fijada a la mesa · no muevas el móvil';
  readonly camera = new PerspectiveCamera(50, 1, NEAR, FAR);
  readonly ready = true;
  /** Centro de la arena en pantalla, en fracciones del ancho y alto (0..1). */
  centerX = 0.5;
  centerY = 0.62;

  private videoWidth = 16;
  private videoHeight = 9;
  private viewWidth = 1;
  private viewHeight = 1;
  private calibration: ArenaCalibration = { scale: 1, offsetY: 0, tiltDeg: CONFIG.arena.defaultTiltDeg };
  private focal = 1;
  private readonly rot = new Float64Array(9);
  private readonly t = new Float64Array(3);

  /** Tamaño del vídeo, para estimar el campo de visión real de la cámara. */
  setVideo(videoWidth: number, videoHeight: number): void {
    if (videoWidth > 0 && videoHeight > 0) {
      this.videoWidth = videoWidth;
      this.videoHeight = videoHeight;
    }
  }

  setCenter(fx: number, fy: number): void {
    this.centerX = MathUtils.clamp(fx, 0, 1);
    this.centerY = MathUtils.clamp(fy, 0, 1);
  }

  /**
   * Lleva el centro de la arena al píxel indicado si ese punto está sobre la mesa (por debajo del
   * horizonte y no demasiado lejos). Devuelve false si no se pudo.
   */
  moveTo(xPx: number, yPx: number): boolean {
    if (!this.hitTable(xPx, yPx)) return false;
    this.centerX = MathUtils.clamp(xPx / this.viewWidth, 0, 1);
    this.centerY = MathUtils.clamp(yPx / this.viewHeight, 0, 1);
    this.layout(this.viewWidth, this.viewHeight, this.calibration);
    return true;
  }

  layout(viewWidth: number, viewHeight: number, calibration: ArenaCalibration): void {
    this.viewWidth = Math.max(1, viewWidth);
    this.viewHeight = Math.max(1, viewHeight);
    this.calibration = calibration;
    const W = this.viewWidth;
    const H = this.viewHeight;
    this.focal = focalForFov(CONFIG.table.defaultFovDeg, this.videoWidth, this.videoHeight, W, H);
    this.buildPose(calibration.tiltDeg);

    // Si el centro guardado quedó por encima del horizonte (p. ej. al cambiar la inclinación), se baja.
    let px = this.centerX * W;
    let py = this.centerY * H;
    if (!this.hitTable(px, py)) {
      px = W / 2;
      py = H * 0.62;
      for (let i = 0; i < 20 && !this.hitTable(px, py); i++) py += H * 0.02;
      this.centerX = px / W;
      this.centerY = py / H;
    }
    const hit = { x: 0, y: 0, depth: 0 };
    this.rayToTable(px, py, hit);
    // Radio: con tamaño 1, el mayor que deja la arena entera dentro de la pantalla en ese sitio
    // (cerca de la cámara la perspectiva agranda el borde cercano, así que allí cabe una arena menor).
    const T = CONFIG.table;
    const fitted = fitArenaRadius(this.rot, this.t, this.focal, W, H, hit.x, hit.y, MIN_RADIUS, MAX_RADIUS, {
      x: T.fitMarginX,
      top: T.fitMarginTop,
      bottom: T.fitMarginBottom,
    });
    const radius = calibration.scale * fitted;
    placeArenaCamera(this.camera, this.rot, this.t, this.focal, W, H, hit.x, hit.y, Math.max(1e-4, radius));
  }

  screenToArena(xPx: number, yPx: number, planeY: number, out: Vec2): boolean {
    return screenRayToPlane(this.camera, this.viewWidth, this.viewHeight, xPx, yPx, planeY, out);
  }

  arenaToScreen(x: number, height: number, z: number, out: Vec2): Vec2 {
    return worldToScreen(this.camera, this.viewWidth, this.viewHeight, x, height, z, out);
  }

  /**
   * Pose cámara←mesa (filas de R = ejes de la cámara en la mesa): cámara a CAMERA_HEIGHT sobre el
   * origen, mirando hacia +Y y hacia abajo con la inclinación indicada.
   */
  private buildPose(tiltDeg: number): void {
    const p = MathUtils.degToRad(MathUtils.clamp(tiltDeg, 5, 89.5));
    const s = Math.sin(p);
    const c = Math.cos(p);
    // derecha = (1, 0, 0); abajo = (0, −sen, −cos); adelante = (0, cos, −sen)
    this.rot.set([1, 0, 0, 0, -s, -c, 0, c, -s]);
    // t = −R·C con C = (0, 0, h)
    this.t[0] = 0;
    this.t[1] = c * CAMERA_HEIGHT;
    this.t[2] = s * CAMERA_HEIGHT;
  }

  /** Corta el rayo del píxel con la mesa. depth = profundidad del punto respecto a la cámara. */
  private rayToTable(xPx: number, yPx: number, out: { x: number; y: number; depth: number }): boolean {
    const R = this.rot;
    const dx = (xPx - this.viewWidth / 2) / this.focal;
    const dy = (yPx - this.viewHeight / 2) / this.focal;
    // Dirección en ejes de la mesa = Rᵀ · (dx, dy, 1)
    const X = R[0]! * dx + R[3]! * dy + R[6]!;
    const Y = R[1]! * dx + R[4]! * dy + R[7]!;
    const N = R[2]! * dx + R[5]! * dy + R[8]!;
    if (N >= -1e-6) return false;
    const lambda = -CAMERA_HEIGHT / N;
    out.x = X * lambda;
    out.y = Y * lambda;
    out.depth = lambda; // la componente "adelante" de (dx, dy, 1) es 1
    return Math.hypot(out.x, out.y) <= MAX_REACH * CAMERA_HEIGHT;
  }

  private hitTable(xPx: number, yPx: number): boolean {
    return this.rayToTable(xPx, yPx, { x: 0, y: 0, depth: 0 });
  }
}
