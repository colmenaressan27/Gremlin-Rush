import type { PerspectiveCamera } from 'three';
import type { Vec2 } from '../core/math';

export interface ArenaCalibration {
  scale: number;
  offsetY: number;
  tiltDeg: number;
}

export type AnchorMode = 'overlay' | 'table';

/**
 * Contrato de anclaje: cómo se relaciona la pantalla con el plano de juego.
 * El resto del juego solo conoce esta interfaz: gestos, física y render no saben si la arena
 * está superpuesta o pegada a la mesa.
 */
export interface ArenaAnchor {
  /** 'overlay' = arena superpuesta a la cámara (NO anclada al mundo). 'table' = anclada a una hoja sobre la mesa. */
  readonly mode: AnchorMode;
  /** Texto honesto que se muestra al jugador sobre el modo activo. */
  readonly label: string;
  readonly camera: PerspectiveCamera;
  /** false mientras la arena no tiene dónde colocarse (p. ej. todavía no se ha encontrado la hoja). */
  readonly ready: boolean;

  layout(viewWidth: number, viewHeight: number, calibration: ArenaCalibration): void;

  /**
   * Proyecta un punto de pantalla al plano horizontal de altura planeY.
   * out.x / out.y son las coordenadas X / Z de la arena. Devuelve false si el rayo no corta el plano.
   */
  screenToArena(xPx: number, yPx: number, planeY: number, out: Vec2): boolean;

  /** Proyecta un punto de la arena (x, altura, z) a píxeles de pantalla. */
  arenaToScreen(x: number, height: number, z: number, out: Vec2): Vec2;
}
