import {
  BoxGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  GridHelper,
  LineBasicMaterial,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  OctahedronGeometry,
  RingGeometry,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  type Object3D,
} from 'three';
import { CONFIG, PALETTE } from '../config/gameConfig';
import { clamp } from '../core/math';
import { World } from '../game/World';
import { addOutline, toon } from './toon';

const A = CONFIG.arena;
const FLAT = -Math.PI / 2;
const TWO_PI = Math.PI * 2;
const CORE_SEGMENTS = 3;
const CORE_HEIGHT = 0.22;
const LOST_SEGMENT_OPACITY = 0.18;
const PULSE_DECAY = 2.2;
const LAMPS = 12;
const APPEAR_SECONDS = 0.75;
const PORTAL_PULSE_DECAY = 2.5;
/** Opacidad del suelo: sobre la mesa se deja ver la superficie real a través de la arena. */
const FLOOR_OPACITY_OVERLAY = 0.86;
const FLOOR_OPACITY_TABLE = 0.62;

const easeOutBack = (t: number): number => {
  const c = 1.9;
  const u = t - 1;
  return 1 + (c + 1) * u * u * u + c * u * u;
};

/** Suelo de la arena: degradado radial con rejilla hexagonal tenue, generado una vez en un canvas. */
function floorTexture(): CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const c = size / 2;
  const g = ctx.createRadialGradient(c, c, 0, c, c, c);
  g.addColorStop(0, '#2a2c5a');
  g.addColorStop(0.7, '#1a1b3a');
  g.addColorStop(1, '#101127');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  // Rejilla hexagonal.
  ctx.strokeStyle = 'rgba(165, 240, 45, 0.13)';
  ctx.lineWidth = 2;
  const r = 26;
  const w = Math.sqrt(3) * r;
  for (let row = -1; row * r * 1.5 < size + r; row++) {
    for (let col = -1; col * w < size + w; col++) {
      const x = col * w + (row % 2 ? w / 2 : 0);
      const y = row * r * 1.5;
      ctx.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = (Math.PI / 3) * k + Math.PI / 6;
        const px = x + Math.cos(a) * r;
        const py = y + Math.sin(a) * r;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();
    }
  }
  // Anillo guía y brillo del borde.
  ctx.strokeStyle = 'rgba(245, 242, 237, 0.2)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(c, c, c * 0.6, 0, TWO_PI);
  ctx.stroke();
  const edge = ctx.createRadialGradient(c, c, c * 0.82, c, c, c);
  edge.addColorStop(0, 'rgba(165, 240, 45, 0)');
  edge.addColorStop(1, 'rgba(165, 240, 45, 0.35)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, size, size);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

interface Portal {
  group: Group;
  glow: MeshBasicMaterial;
  pulse: number;
}

/**
 * Arena y núcleo (geometría generada por código, estilo juguete): suelo con rejilla, borde en relieve
 * con luces, portales en arco en el perímetro y un cristal sobre pedestal con tres segmentos de integridad.
 */
export class ArenaView {
  readonly group = new Group();
  private readonly floorMaterial: MeshBasicMaterial;
  private readonly crystal: Mesh;
  private readonly halo: Mesh;
  private readonly segments: Mesh[] = [];
  private readonly lamps: Mesh[] = [];
  private readonly portals: Portal[] = [];
  private readonly flash: Mesh;
  private readonly flashMaterial: MeshBasicMaterial;
  private readonly placementGrid: GridHelper;
  private readonly baseEmissive = new Color(PALETTE.scoreYellow);
  private readonly hitColor = new Color(PALETTE.alertRed);
  private lives = CORE_SEGMENTS;
  private pulse = 0;
  private time = 0;
  private appearTime = APPEAR_SECONDS;

  constructor() {
    this.floorMaterial = new MeshBasicMaterial({
      color: 0xffffff,
      map: floorTexture(),
      transparent: true,
      opacity: FLOOR_OPACITY_OVERLAY,
      depthWrite: false,
    });
    const floor = new Mesh(new CircleGeometry(A.radius, 64), this.floorMaterial);
    floor.rotation.x = FLAT;
    floor.renderOrder = -3;

    const rim = new Mesh(new TorusGeometry(A.radius + 0.02, 0.028, 8, 72), toon(PALETTE.gremlinGreen));
    rim.rotation.x = FLAT;
    rim.position.y = 0.012;
    const rimShadow = this.flatRing(A.radius + 0.045, A.radius + 0.07, 0x000000, 0.35);
    const danger = this.flatRing(A.coreRadius + 0.1, A.coreRadius + 0.115, PALETTE.alertRed, 0.5);
    this.group.add(floor, rimShadow, rim, danger);

    // Luces del borde: se encienden en secuencia.
    const lampGeometry = new SphereGeometry(0.018, 8, 6);
    const lampMaterial = new MeshBasicMaterial({ color: PALETTE.scoreYellow });
    for (let i = 0; i < LAMPS; i++) {
      const a = (i / LAMPS) * TWO_PI;
      const lamp = new Mesh(lampGeometry, lampMaterial);
      lamp.position.set(Math.cos(a) * (A.radius + 0.02), 0.045, Math.sin(a) * (A.radius + 0.02));
      this.lamps.push(lamp);
      this.group.add(lamp);
    }

    // Portales: arcos de pie en el borde, mirando al centro, con un velo luminoso que destella al salir un gremlin.
    const archGeometry = new TorusGeometry(0.085, 0.017, 6, 18, Math.PI);
    const veilGeometry = new CircleGeometry(0.075, 20, 0, Math.PI);
    const baseGeometry = new BoxGeometry(0.22, 0.018, 0.06);
    const archMaterial = toon(0x8a3a10);
    const baseMaterial = toon(0x2c2d4a);
    const spot = { x: 0, y: 0 };
    for (let i = 0; i < A.portalCount; i++) {
      World.portalPosition(i, spot);
      const a = Math.atan2(spot.y, spot.x);
      const group = new Group();
      group.position.set(Math.cos(a) * (A.radius + 0.01), 0, Math.sin(a) * (A.radius + 0.01));
      group.rotation.y = Math.PI / 2 - a;
      const arch = new Mesh(archGeometry, archMaterial);
      arch.position.y = 0.012;
      const glow = new MeshBasicMaterial({
        color: PALETTE.chaosOrange,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      });
      const veil = new Mesh(veilGeometry, glow);
      veil.position.y = 0.012;
      const base = new Mesh(baseGeometry, baseMaterial);
      base.position.y = 0.009;
      group.add(base, veil, arch);
      addOutline(base, 0.12);
      this.portals.push({ group, glow, pulse: 0 });
      this.group.add(group);
    }

    // Núcleo: pedestal, cristal y halo giratorio.
    const pedestal = new Mesh(new CylinderGeometry(0.1, 0.125, 0.06, 24), toon(0x2c2d55));
    pedestal.position.y = 0.03;
    this.group.add(pedestal);
    addOutline(pedestal, 0.06);

    this.crystal = new Mesh(
      new OctahedronGeometry(A.coreRadius * 0.72, 0),
      new MeshLambertMaterial({
        color: PALETTE.smokeWhite,
        emissive: PALETTE.scoreYellow,
        emissiveIntensity: 0.55,
        flatShading: true,
      }),
    );
    this.crystal.position.y = CORE_HEIGHT;
    this.crystal.scale.y = 1.5;
    this.group.add(this.crystal);

    this.halo = new Mesh(
      new TorusGeometry(A.coreRadius * 0.95, 0.008, 6, 40),
      new MeshBasicMaterial({ color: PALETTE.scoreYellow }),
    );
    this.halo.position.y = CORE_HEIGHT;
    this.group.add(this.halo);

    // Tres arcos alrededor del núcleo: cada uno representa un punto de integridad.
    const arc = TWO_PI / CORE_SEGMENTS;
    const gap = 0.22;
    for (let i = 0; i < CORE_SEGMENTS; i++) {
      const segment = new Mesh(
        new RingGeometry(A.coreRadius, A.coreRadius + 0.035, 16, 1, i * arc + gap / 2, arc - gap),
        new MeshBasicMaterial({ color: PALETTE.scoreYellow, transparent: true, depthWrite: false }),
      );
      segment.rotation.x = FLAT;
      segment.position.y = 0.006;
      this.segments.push(segment);
      this.group.add(segment);
    }

    // Onda de aparición.
    this.flashMaterial = new MeshBasicMaterial({
      color: PALETTE.scoreYellow,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.flash = new Mesh(new RingGeometry(0.9, 1, 64), this.flashMaterial);
    this.flash.rotation.x = FLAT;
    this.flash.position.y = 0.02;
    this.flash.visible = false;
    this.group.add(this.flash);

    // Rejilla grande sobre el plano de la mesa, solo al colocar la arena sin hoja: ayuda a igualar la
    // inclinación con la de la mesa real (las líneas deben "tumbarse" como las vetas o bordes de la mesa).
    this.placementGrid = new GridHelper(9, 18, PALETTE.scoreYellow, PALETTE.gremlinGreen);
    const gridMaterial = this.placementGrid.material as LineBasicMaterial;
    gridMaterial.transparent = true;
    gridMaterial.opacity = 0.45;
    gridMaterial.depthWrite = false;
    this.placementGrid.position.y = 0.002;
    this.placementGrid.renderOrder = -4;
    this.placementGrid.visible = false;
    this.group.add(this.placementGrid);
  }

  private flatRing(inner: number, outer: number, color: number, opacity: number): Object3D {
    const ring = new Mesh(
      new RingGeometry(inner, outer, 64),
      new MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }),
    );
    ring.rotation.x = FLAT;
    ring.position.y = 0.003;
    ring.renderOrder = -2;
    return ring;
  }

  /** Sobre la mesa el suelo es más translúcido para que se vea la superficie real. */
  /** Muestra la rejilla de colocación (arena sin hoja, antes de fijarla). */
  setPlacementGrid(visible: boolean): void {
    this.placementGrid.visible = visible;
  }

  setTableMode(table: boolean): void {
    this.floorMaterial.opacity = table ? FLOOR_OPACITY_TABLE : FLOOR_OPACITY_OVERLAY;
  }

  /** La arena "se materializa": crece desde el centro con un rebote y una onda. */
  appear(): void {
    this.appearTime = 0;
    this.flash.visible = true;
  }

  /** Destello del portal más cercano al punto (aparición de un gremlin). */
  portalPulseAt(x: number, z: number): void {
    let best: Portal | null = null;
    let bestDist = Infinity;
    for (const portal of this.portals) {
      const d = Math.hypot(portal.group.position.x - x, portal.group.position.z - z);
      if (d < bestDist) {
        bestDist = d;
        best = portal;
      }
    }
    if (best) best.pulse = 1;
  }

  /** Muestra la integridad del núcleo: un arco encendido por vida; el cristal se enrojece al quedar una. */
  setLives(lives: number): void {
    if (lives === this.lives) return;
    this.lives = lives;
    for (let i = 0; i < this.segments.length; i++) {
      const material = this.segments[i]!.material as MeshBasicMaterial;
      material.opacity = i < lives ? 1 : LOST_SEGMENT_OPACITY;
      material.color.setHex(i < lives ? PALETTE.scoreYellow : PALETTE.alertRed);
    }
    this.baseEmissive.setHex(lives <= 1 ? PALETTE.alertRed : PALETTE.scoreYellow);
    (this.halo.material as MeshBasicMaterial).color.setHex(lives <= 1 ? PALETTE.alertRed : PALETTE.scoreYellow);
  }

  /** Destello rojo breve al recibir daño. */
  hit(): void {
    this.pulse = 1;
  }

  update(dtSeconds: number): void {
    this.time += dtSeconds;
    const t = this.time;

    if (this.appearTime < APPEAR_SECONDS) {
      this.appearTime += dtSeconds;
      const k = clamp(this.appearTime / APPEAR_SECONDS, 0, 1);
      this.group.scale.setScalar(Math.max(0.001, easeOutBack(k)));
      this.flash.scale.setScalar(0.2 + k * 1.1);
      this.flashMaterial.opacity = 0.9 * (1 - k);
      if (k >= 1) {
        this.flash.visible = false;
        this.group.scale.setScalar(1);
      }
    }

    this.pulse = Math.max(0, this.pulse - dtSeconds * PULSE_DECAY);
    const material = this.crystal.material as MeshLambertMaterial;
    material.emissive.copy(this.baseEmissive).lerp(this.hitColor, this.pulse);
    material.emissiveIntensity = 0.55 + this.pulse * 0.9 + Math.sin(t * 3) * 0.08;
    this.crystal.scale.x = this.crystal.scale.z = 1 + this.pulse * 0.35;
    this.crystal.rotation.y += dtSeconds * 0.9;
    this.crystal.position.y = CORE_HEIGHT + Math.sin(t * 2.2) * 0.012;
    this.halo.position.y = this.crystal.position.y;
    this.halo.rotation.set(FLAT + Math.sin(t * 1.3) * 0.35, t * 0.7, Math.cos(t * 1.1) * 0.35);

    // Luces del borde en secuencia (una "ola" que da vueltas).
    for (let i = 0; i < this.lamps.length; i++) {
      const wave = Math.sin(t * 3 - (i / LAMPS) * TWO_PI * 2);
      this.lamps[i]!.scale.setScalar(0.7 + Math.max(0, wave) * 0.6);
    }

    for (const portal of this.portals) {
      portal.pulse = Math.max(0, portal.pulse - dtSeconds * PORTAL_PULSE_DECAY);
      portal.glow.opacity = 0.45 + Math.sin(t * 4 + portal.group.position.x * 5) * 0.08 + portal.pulse * 0.5;
      portal.group.scale.setScalar(1 + portal.pulse * 0.25);
    }
  }
}
