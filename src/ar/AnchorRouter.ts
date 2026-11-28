import type { PerspectiveCamera } from 'three';
import type { Vec2 } from '../core/math';
import type { AnchorMode, ArenaAnchor, ArenaCalibration } from './ArenaAnchor';

/**
 * Anclaje activo intercambiable. Gestos, efectos y HUD guardan una referencia a este objeto,
 * así que cambiar entre "pegada a la mesa" y "superpuesta" no obliga a reconstruir nada.
 */
export class AnchorRouter implements ArenaAnchor {
  constructor(private active: ArenaAnchor) {}

  use(anchor: ArenaAnchor): void {
    this.active = anchor;
  }

  get current(): ArenaAnchor {
    return this.active;
  }

  get mode(): AnchorMode {
    return this.active.mode;
  }

  get label(): string {
    return this.active.label;
  }

  get camera(): PerspectiveCamera {
    return this.active.camera;
  }

  get ready(): boolean {
    return this.active.ready;
  }

  layout(viewWidth: number, viewHeight: number, calibration: ArenaCalibration): void {
    this.active.layout(viewWidth, viewHeight, calibration);
  }

  screenToArena(xPx: number, yPx: number, planeY: number, out: Vec2): boolean {
    return this.active.screenToArena(xPx, yPx, planeY, out);
  }

  arenaToScreen(x: number, height: number, z: number, out: Vec2): Vec2 {
    return this.active.arenaToScreen(x, height, z, out);
  }
}
