import { MathUtils, Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { CONFIG } from '../config/gameConfig';
import type { Vec2 } from '../core/math';
import type { ArenaAnchor, ArenaCalibration } from './ArenaAnchor';
import { screenRayToPlane, worldToScreen } from './cameraRay';
import { projectPlanePoint, solvePlanePose, type PlanePose } from './planePose';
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
const RIM_SAMPLES = 32;
const FIT_STEPS = 18;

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
  private readonly basis = new Matrix4();
  private readonly ax = new Vector3();
  private readonly ay = new Vector3();
  private readonly az = new Vector3();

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
    // Focal en píxeles de pantalla a partir de un campo de visión del lado largo del vídeo.
    const cover = Math.max(W / this.videoWidth, H / this.videoHeight);
    const longSide = Math.max(this.videoWidth, this.videoHeight);
    const focalFor = (fovDeg: number): number =>
      (longSide / 2 / Math.tan(MathUtils.degToRad(fovDeg) / 2)) * cover;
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
    const R = pose.rotation;
    const t = pose.translation;
    const W = this.viewWidth;
    const H = this.viewHeight;
    const cx = pose.sizeX / 2;
    const cy = pose.sizeY / 2;

    // Centro de la hoja en coordenadas de cámara y posición de la cámara respecto a ese centro,
    // expresada en los ejes de la hoja (X, Y sobre la mesa; N = normal hacia la cámara).
    const p0x = R[0]! * cx + R[1]! * cy + t[0]!;
    const p0y = R[3]! * cx + R[4]! * cy + t[1]!;
    const p0z = R[6]! * cx + R[7]! * cy + t[2]!;
    const camX = -(R[0]! * p0x + R[3]! * p0y + R[6]! * p0z);
    const camY = -(R[1]! * p0x + R[4]! * p0y + R[7]! * p0z);
    const camN = -(R[2]! * p0x + R[5]! * p0y + R[8]! * p0z);

    // Radio: el mayor que deja el borde de la arena dentro de los márgenes de pantalla.
    const fits = (r: number): boolean => {
      const p = this.tmp;
      for (let i = 0; i < RIM_SAMPLES; i++) {
        const a = (i / RIM_SAMPLES) * Math.PI * 2;
        if (!projectPlanePoint(R, t, pose.focal, W / 2, H / 2, cx + Math.cos(a) * r, cy + Math.sin(a) * r, p)) {
          return false;
        }
        if (p.x < W * T.fitMarginX || p.x > W * (1 - T.fitMarginX)) return false;
        if (p.y < H * T.fitMarginTop || p.y > H * (1 - T.fitMarginBottom)) return false;
      }
      return true;
    };
    let lo: number = T.minRadiusM;
    let hi: number = T.maxRadiusM;
    if (fits(hi)) lo = hi;
    else if (!fits(lo)) hi = lo;
    else {
      for (let i = 0; i < FIT_STEPS; i++) {
        const mid = (lo + hi) / 2;
        if (fits(mid)) lo = mid;
        else hi = mid;
      }
    }
    const radius = MathUtils.clamp(lo * scale, T.minRadiusM * 0.5, T.maxRadiusM * 1.5);

    // Ejes de la hoja → ejes de la arena: X→x, N→y (arriba), Y→−z. Después se gira alrededor
    // de la vertical para que la cámara quede del lado +z, como en el modo superpuesto.
    const theta = Math.atan2(camX, -camY);
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    const toArena = (X: number, Y: number, N: number, out: Vector3): Vector3 => {
      const x = X;
      const z = -Y;
      return out.set(x * cos - z * sin, N, x * sin + z * cos);
    };

    const cam = this.camera;
    toArena(camX, camY, camN, cam.position).multiplyScalar(1 / radius);
    // Ejes de la cámara (x derecha, y abajo, z adelante) expresados en los ejes de la hoja = filas de R.
    toArena(R[0]!, R[1]!, R[2]!, this.ax);
    toArena(R[3]!, R[4]!, R[5]!, this.ay).negate();
    toArena(R[6]!, R[7]!, R[8]!, this.az).negate();
    this.basis.makeBasis(this.ax, this.ay, this.az);
    cam.quaternion.setFromRotationMatrix(this.basis);
    cam.aspect = W / H;
    cam.fov = MathUtils.radToDeg(2 * Math.atan(H / 2 / pose.focal));
    cam.clearViewOffset();
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld(true);

    this.radiusMeters = radius;
    this.focalPx = pose.focal;
    this.poseErrorPx = pose.error;
    this.heightMeters = camN;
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
