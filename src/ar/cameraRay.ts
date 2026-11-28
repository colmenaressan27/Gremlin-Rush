import { Vector3, type PerspectiveCamera } from 'three';
import type { Vec2 } from '../core/math';

/** Componente vertical mínima del rayo para considerar que apunta hacia el suelo. */
const MIN_DOWNWARD = 1e-4;
const point = new Vector3();
const origin = new Vector3();

/**
 * Corta el rayo que sale de la cámara por el píxel (xPx, yPx) con el plano horizontal y = planeY.
 * out.x / out.y reciben las coordenadas X / Z del punto. Devuelve false si el rayo no baja hacia el plano.
 */
export function screenRayToPlane(
  camera: PerspectiveCamera,
  viewWidth: number,
  viewHeight: number,
  xPx: number,
  yPx: number,
  planeY: number,
  out: Vec2,
): boolean {
  const ndcX = (xPx / viewWidth) * 2 - 1;
  const ndcY = -((yPx / viewHeight) * 2 - 1);
  origin.setFromMatrixPosition(camera.matrixWorld);
  point.set(ndcX, ndcY, 0.5).unproject(camera).sub(origin);
  if (point.y > -MIN_DOWNWARD || origin.y <= planeY) return false;
  const t = (planeY - origin.y) / point.y;
  out.x = origin.x + point.x * t;
  out.y = origin.z + point.z * t;
  return true;
}

/** Proyecta un punto 3D a píxeles de pantalla. */
export function worldToScreen(
  camera: PerspectiveCamera,
  viewWidth: number,
  viewHeight: number,
  x: number,
  y: number,
  z: number,
  out: Vec2,
): Vec2 {
  point.set(x, y, z).project(camera);
  out.x = (point.x * 0.5 + 0.5) * viewWidth;
  out.y = (-point.y * 0.5 + 0.5) * viewHeight;
  return out;
}
