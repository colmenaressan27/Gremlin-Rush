import { describe, expect, it } from 'vitest';
import { SurfaceAnchor } from '../src/ar/SurfaceAnchor';

const W = 1280;
const H = 720;
const calibration = (tiltDeg = 50, scale = 1) => ({ scale, offsetY: 0, tiltDeg });

function anchorAt(x: number, y: number, tiltDeg = 50): SurfaceAnchor {
  const a = new SurfaceAnchor();
  a.setVideo(1280, 720);
  a.layout(W, H, calibration(tiltDeg));
  expect(a.moveTo(x, y)).toBe(true);
  return a;
}

/** Alto y ancho en pantalla del borde de la arena. */
function rimExtent(a: SurfaceAnchor): { width: number; height: number } {
  const p = { x: 0, y: 0 };
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < 64; i++) {
    const t = (i / 64) * Math.PI * 2;
    a.arenaToScreen(Math.cos(t), 0, Math.sin(t), p);
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  return { width: maxX - minX, height: maxY - minY };
}

describe('SurfaceAnchor (arena colocada a mano, sin hoja)', () => {
  it('el núcleo queda justo bajo el dedo, se arrastre donde se arrastre', () => {
    for (const [x, y] of [
      [640, 450],
      [300, 520],
      [1000, 380],
    ] as const) {
      const a = anchorAt(x, y);
      const core = a.arenaToScreen(0, 0, 0, { x: 0, y: 0 });
      expect(Math.hypot(core.x - x, core.y - y)).toBeLessThan(0.5);
      const hit = { x: 0, y: 0 };
      expect(a.screenToArena(x, y, 0, hit)).toBe(true);
      expect(Math.hypot(hit.x, hit.y)).toBeLessThan(1e-3);
    }
  });

  it('con tamaño 1 la arena cabe entera en pantalla esté donde esté', () => {
    for (const [x, y] of [
      [640, 450],
      [200, 600],
      [1100, 300],
      [640, 690],
    ] as const) {
      const a = anchorAt(x, y);
      const p = { x: 0, y: 0 };
      for (let i = 0; i < 64; i++) {
        const t = (i / 64) * Math.PI * 2;
        a.arenaToScreen(Math.cos(t), 0, Math.sin(t), p);
        expect(p.x).toBeGreaterThanOrEqual(-1);
        expect(p.x).toBeLessThanOrEqual(W + 1);
        expect(p.y).toBeGreaterThanOrEqual(-1);
        expect(p.y).toBeLessThanOrEqual(H + 1);
      }
    }
  });

  it('tiene perspectiva real: más al fondo, la arena se ve más escorzada', () => {
    const near = rimExtent(anchorAt(640, 520));
    const far = rimExtent(anchorAt(640, 330));
    // Al fondo se ve más "tumbada" (más plana) que cerca.
    expect(far.height / far.width).toBeLessThan(near.height / near.width);
  });

  it('la inclinación cambia el escorzo: mirando más desde arriba, la arena se ve más redonda', () => {
    const low = rimExtent(anchorAt(640, 450, 30));
    const high = rimExtent(anchorAt(640, 450, 80));
    expect(high.height / high.width).toBeGreaterThan(low.height / low.width);
  });

  it('el tamaño elegido escala la arena', () => {
    const a = anchorAt(640, 450);
    const base = rimExtent(a).width;
    a.layout(W, H, calibration(50, 1.3));
    expect(rimExtent(a).width / base).toBeCloseTo(1.3, 1);
  });

  it('no se puede llevar la arena por encima del horizonte', () => {
    // Con el móvil casi horizontal (15°), la parte de arriba de la imagen es pared, no mesa.
    const a = anchorAt(640, 600, 15);
    const before = { x: a.centerX, y: a.centerY };
    expect(a.moveTo(640, 5)).toBe(false);
    expect(a.centerX).toBe(before.x);
    expect(a.centerY).toBe(before.y);
  });

  it('la cámara queda del lado +z y por encima de la mesa, como con la hoja', () => {
    const a = anchorAt(900, 500);
    expect(Math.abs(a.camera.position.x)).toBeLessThan(1e-6);
    expect(a.camera.position.z).toBeGreaterThan(0);
    expect(a.camera.position.y).toBeGreaterThan(0);
  });

  it('si con poca inclinación el centro quedara por encima del horizonte, se baja a la mesa', () => {
    const a = new SurfaceAnchor();
    a.setVideo(1280, 720);
    a.setCenter(0.5, 0.05);
    a.layout(W, H, calibration(15));
    const core = a.arenaToScreen(0, 0, 0, { x: 0, y: 0 });
    expect(core.y).toBeGreaterThan(H * 0.3);
  });
});
