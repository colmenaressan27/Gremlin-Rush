import { MathUtils, Matrix4, Vector3, type PerspectiveCamera } from 'three';
import { projectPlanePoint, type Mat3 } from './planePose';

/**
 * Colocación de la cámara virtual a partir de una pose cámara←mesa (convenio de visión por computador:
 * x derecha, y abajo, z adelante). Común a la arena sobre la hoja y a la arena colocada a mano.
 *
 * Ejes de la mesa → ejes de la arena: X → x, normal (N, hacia la cámara) → y (arriba), Y → −z.
 * La arena se gira alrededor de la vertical para que la cámara quede siempre del lado +z.
 */

const basis = new Matrix4();
const ax = new Vector3();
const ay = new Vector3();
const az = new Vector3();
const tmp = { x: 0, y: 0 };

export interface PlacedCamera {
  /** Altura de la cámara sobre la mesa, en las unidades del plano. */
  height: number;
}

/**
 * @param centerX/centerY centro de la arena en coordenadas del plano.
 * @param radius          radio de la arena en unidades del plano (se convierte en 1 unidad de arena).
 */
export function placeArenaCamera(
  camera: PerspectiveCamera,
  R: Mat3,
  t: ArrayLike<number>,
  focal: number,
  viewWidth: number,
  viewHeight: number,
  centerX: number,
  centerY: number,
  radius: number,
): PlacedCamera {
  // Centro de la arena en coordenadas de cámara y posición de la cámara respecto a ese centro,
  // expresada en los ejes de la mesa.
  const p0x = R[0]! * centerX + R[1]! * centerY + t[0]!;
  const p0y = R[3]! * centerX + R[4]! * centerY + t[1]!;
  const p0z = R[6]! * centerX + R[7]! * centerY + t[2]!;
  const camX = -(R[0]! * p0x + R[3]! * p0y + R[6]! * p0z);
  const camY = -(R[1]! * p0x + R[4]! * p0y + R[7]! * p0z);
  const camN = -(R[2]! * p0x + R[5]! * p0y + R[8]! * p0z);

  const theta = Math.atan2(camX, -camY);
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const toArena = (X: number, Y: number, N: number, out: Vector3): Vector3 => {
    const z = -Y;
    return out.set(X * cos - z * sin, N, X * sin + z * cos);
  };

  toArena(camX, camY, camN, camera.position).multiplyScalar(1 / radius);
  // Ejes de la cámara expresados en los ejes de la mesa = filas de R.
  toArena(R[0]!, R[1]!, R[2]!, ax);
  toArena(R[3]!, R[4]!, R[5]!, ay).negate();
  toArena(R[6]!, R[7]!, R[8]!, az).negate();
  basis.makeBasis(ax, ay, az);
  camera.quaternion.setFromRotationMatrix(basis);
  camera.aspect = viewWidth / viewHeight;
  camera.fov = MathUtils.radToDeg(2 * Math.atan(viewHeight / 2 / focal));
  camera.clearViewOffset();
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return { height: camN };
}

export interface FitMargins {
  x: number;
  top: number;
  bottom: number;
}

/** Mayor radio (entre min y max) con el que el borde de la arena queda dentro de los márgenes de pantalla. */
export function fitArenaRadius(
  R: Mat3,
  t: ArrayLike<number>,
  focal: number,
  viewWidth: number,
  viewHeight: number,
  centerX: number,
  centerY: number,
  minRadius: number,
  maxRadius: number,
  margins: FitMargins,
): number {
  const samples = 32;
  const fits = (r: number): boolean => {
    for (let i = 0; i < samples; i++) {
      const a = (i / samples) * Math.PI * 2;
      const X = centerX + Math.cos(a) * r;
      const Y = centerY + Math.sin(a) * r;
      if (!projectPlanePoint(R, t, focal, viewWidth / 2, viewHeight / 2, X, Y, tmp)) return false;
      if (tmp.x < viewWidth * margins.x || tmp.x > viewWidth * (1 - margins.x)) return false;
      if (tmp.y < viewHeight * margins.top || tmp.y > viewHeight * (1 - margins.bottom)) return false;
    }
    return true;
  };
  if (fits(maxRadius)) return maxRadius;
  if (!fits(minRadius)) return minRadius;
  let lo = minRadius;
  let hi = maxRadius;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Focal en píxeles de pantalla para un campo de visión del lado largo del vídeo mostrado con "cover". */
export function focalForFov(
  fovDeg: number,
  videoWidth: number,
  videoHeight: number,
  viewWidth: number,
  viewHeight: number,
): number {
  const cover = Math.max(viewWidth / videoWidth, viewHeight / videoHeight);
  const longSide = Math.max(videoWidth, videoHeight);
  return (longSide / 2 / Math.tan(MathUtils.degToRad(fovDeg) / 2)) * cover;
}
