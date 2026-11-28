import { ARENA_LIMITS, type Settings } from '../config/settings';
import { el, nextFieldId } from './dom';

/**
 * 'searching' = buscando la hoja · 'manual' = marcando las esquinas de la hoja a mano ·
 * 'surface'   = colocando la arena a mano, sin hoja.
 */
export type TableSetupState = 'hidden' | 'searching' | 'manual' | 'surface';

export interface TableSetupCallbacks {
  onManual(): void;
  onConfirmManual(): void;
  onCancelManual(): void;
  /** «Jugar sin hoja»: colocar la arena a mano. */
  onUseSurface(): void;
  /** «Usar una hoja»: volver a buscar la hoja. */
  onUseSheet(): void;
  /** Sin hoja: el jugador arrastra la arena a ese punto de la pantalla. */
  onDrag(x: number, y: number): void;
  /** Sin hoja: tamaño o inclinación cambiados. */
  onSurfaceChange(): void;
  onConfirmSurface(): void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const KEY_STEP = 4;
const CORNER_NAMES = ['superior izquierda', 'superior derecha', 'inferior derecha', 'inferior izquierda'];

/**
 * Preparación de la arena sobre la mesa (antes de jugar; aquí sí se toca la pantalla):
 *  - con hoja: mientras la busca, dibuja su contorno; si no la encuentra, se marcan sus 4 esquinas;
 *  - sin hoja: se arrastra la arena con el dedo, se ajustan tamaño e inclinación y se fija.
 */
export class TableSetupView {
  readonly root: HTMLElement;
  /** Esquinas marcadas a mano, en píxeles de pantalla (x0, y0, …). */
  readonly manual = new Float64Array(8);

  private readonly svg: SVGSVGElement;
  private readonly polygon: SVGPolygonElement;
  private readonly drag: HTMLElement;
  private readonly card: HTMLElement;
  private readonly title: HTMLElement;
  private readonly text: HTMLElement;
  private readonly searchButtons: HTMLElement;
  private readonly manualButtons: HTMLElement;
  private readonly surfaceControls: HTMLElement;
  private readonly handles: HTMLButtonElement[] = [];
  private state: TableSetupState = 'hidden';
  private lastPolygon = '';
  private dragX = 0;
  private dragY = 0;

  constructor(
    private readonly settings: Settings,
    private readonly callbacks: TableSetupCallbacks,
  ) {
    this.root = el('div', 'table-setup');

    // Capa de arrastre (solo sin hoja): toda la pantalla salvo la tarjeta.
    this.drag = el('div', 'table-drag');
    this.drag.tabIndex = 0;
    this.drag.setAttribute('role', 'application');
    this.drag.setAttribute('aria-label', 'Arena: arrástrala con el dedo o muévela con las flechas');
    this.bindDrag();

    this.svg = document.createElementNS(SVG_NS, 'svg');
    this.svg.setAttribute('class', 'table-setup-svg');
    this.svg.setAttribute('aria-hidden', 'true');
    this.polygon = document.createElementNS(SVG_NS, 'polygon');
    this.svg.append(this.polygon);

    this.card = el('section', 'table-card');
    this.card.setAttribute('aria-live', 'polite');
    this.title = el('h2', 'table-card-title');
    this.text = el('p', 'table-card-text');
    this.searchButtons = el('div', 'table-card-buttons');
    this.searchButtons.append(
      this.button('Marcar esquinas a mano', () => this.callbacks.onManual()),
      this.button('Jugar sin hoja', () => this.callbacks.onUseSurface(), 'button-quiet'),
    );
    this.manualButtons = el('div', 'table-card-buttons');
    this.manualButtons.append(
      this.button('Fijar arena aquí', () => this.callbacks.onConfirmManual()),
      this.button('Cancelar', () => this.callbacks.onCancelManual(), 'button-quiet'),
    );
    this.surfaceControls = el('div', 'table-card-buttons');
    const s = this.settings;
    this.surfaceControls.append(
      this.slider('Tamaño', ARENA_LIMITS.scale, s.arenaScale, (v) => (s.arenaScale = v)),
      this.slider('Inclinación', ARENA_LIMITS.tiltDeg, s.arenaTiltDeg, (v) => (s.arenaTiltDeg = v)),
      this.button('Fijar aquí', () => this.callbacks.onConfirmSurface()),
      this.button('Usar una hoja', () => this.callbacks.onUseSheet(), 'button-quiet'),
    );
    this.card.append(this.title, this.text, this.searchButtons, this.manualButtons, this.surfaceControls);

    for (let i = 0; i < 4; i++) this.handles.push(this.makeHandle(i));
    this.root.append(this.drag, this.svg, this.card, ...this.handles);
    this.setState('hidden');
  }

  setState(state: TableSetupState): void {
    this.state = state;
    this.root.hidden = state === 'hidden';
    const manual = state === 'manual';
    const surface = state === 'surface';
    this.searchButtons.hidden = state !== 'searching';
    this.manualButtons.hidden = !manual;
    this.surfaceControls.hidden = !surface;
    this.drag.hidden = !surface;
    for (const h of this.handles) h.hidden = !manual;
    this.root.dataset.state = state;
    this.root.classList.remove('table-found');
    if (manual) {
      this.title.textContent = 'Marca la hoja';
      this.text.textContent = 'Arrastra los 4 puntos a las esquinas de la hoja y pulsa «Fijar arena aquí».';
      this.drawPolygon(this.manual);
      this.placeHandles();
      this.handles[0]!.focus({ preventScroll: true });
    } else if (state === 'searching') {
      this.title.textContent = 'Buscando la hoja…';
      this.text.textContent =
        'Pon una hoja blanca sobre la mesa, entera en la imagen y sin la mano encima. La arena se pegará a ella.';
      this.drawPolygon(null);
    } else if (surface) {
      this.title.textContent = 'Coloca la arena';
      this.text.textContent =
        'Arrástrala con el dedo hasta su sitio en la mesa. Ajusta la inclinación hasta que la rejilla parezca apoyada en la mesa y pulsa «Fijar aquí».';
      this.drawPolygon(null);
    }
  }

  get current(): TableSetupState {
    return this.state;
  }

  /** Contorno de la hoja vista (píxeles de pantalla) o null. Solo mientras busca. */
  setCandidate(corners: ArrayLike<number> | null, found: boolean): void {
    if (this.state !== 'searching') return;
    this.drawPolygon(corners);
    this.root.classList.toggle('table-found', found);
    this.title.textContent = found ? '¡Hoja encontrada! No la muevas…' : 'Buscando la hoja…';
  }

  /** Coloca los puntos manuales (píxeles de pantalla) antes de pasar al modo manual. */
  setManualCorners(corners: ArrayLike<number>): void {
    for (let i = 0; i < 8; i++) this.manual[i] = corners[i]!;
  }

  /** Posición actual del centro de la arena (para mover con las flechas). */
  setDragPoint(x: number, y: number): void {
    this.dragX = x;
    this.dragY = y;
  }

  private bindDrag(): void {
    let active = -1;
    this.drag.addEventListener('pointerdown', (e) => {
      active = e.pointerId;
      this.drag.setPointerCapture(e.pointerId);
      this.callbacks.onDrag(e.clientX, e.clientY);
      e.preventDefault();
    });
    this.drag.addEventListener('pointermove', (e) => {
      if (e.pointerId === active) this.callbacks.onDrag(e.clientX, e.clientY);
    });
    const end = (e: PointerEvent): void => {
      if (e.pointerId === active) active = -1;
    };
    this.drag.addEventListener('pointerup', end);
    this.drag.addEventListener('pointercancel', end);
    this.drag.addEventListener('keydown', (e) => {
      const dx = e.key === 'ArrowLeft' ? -KEY_STEP * 3 : e.key === 'ArrowRight' ? KEY_STEP * 3 : 0;
      const dy = e.key === 'ArrowUp' ? -KEY_STEP * 3 : e.key === 'ArrowDown' ? KEY_STEP * 3 : 0;
      if (dx === 0 && dy === 0) return;
      e.preventDefault();
      this.callbacks.onDrag(this.dragX + dx, this.dragY + dy);
    });
  }

  private drawPolygon(corners: ArrayLike<number> | null): void {
    let text = '';
    if (corners) {
      for (let i = 0; i < 4; i++) text += `${corners[i * 2]!.toFixed(1)},${corners[i * 2 + 1]!.toFixed(1)} `;
    }
    if (text === this.lastPolygon) return;
    this.lastPolygon = text;
    this.polygon.setAttribute('points', text.trim());
    this.polygon.style.display = corners ? '' : 'none';
  }

  private placeHandles(): void {
    for (let i = 0; i < 4; i++) {
      const h = this.handles[i]!;
      h.style.left = `${this.manual[i * 2]!}px`;
      h.style.top = `${this.manual[i * 2 + 1]!}px`;
    }
  }

  private move(i: number, x: number, y: number): void {
    this.manual[i * 2] = Math.min(window.innerWidth, Math.max(0, x));
    this.manual[i * 2 + 1] = Math.min(window.innerHeight, Math.max(0, y));
    this.placeHandles();
    this.drawPolygon(this.manual);
  }

  private makeHandle(i: number): HTMLButtonElement {
    const h = el('button', 'table-handle');
    h.type = 'button';
    h.setAttribute('aria-label', `Esquina ${CORNER_NAMES[i]} de la hoja. Muévela con las flechas.`);
    h.hidden = true;
    let dragging = false;
    h.addEventListener('pointerdown', (e) => {
      dragging = true;
      h.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    h.addEventListener('pointermove', (e) => {
      if (dragging) this.move(i, e.clientX, e.clientY);
    });
    const end = (): void => {
      dragging = false;
    };
    h.addEventListener('pointerup', end);
    h.addEventListener('pointercancel', end);
    h.addEventListener('keydown', (e) => {
      const dx = e.key === 'ArrowLeft' ? -KEY_STEP : e.key === 'ArrowRight' ? KEY_STEP : 0;
      const dy = e.key === 'ArrowUp' ? -KEY_STEP : e.key === 'ArrowDown' ? KEY_STEP : 0;
      if (dx === 0 && dy === 0) return;
      e.preventDefault();
      this.move(i, this.manual[i * 2]! + dx, this.manual[i * 2 + 1]! + dy);
    });
    return h;
  }

  private slider(
    label: string,
    limits: { min: number; max: number; step: number },
    value: number,
    apply: (v: number) => void,
  ): HTMLElement {
    const id = nextFieldId();
    const row = el('div', 'field');
    const text = el('label', '', label);
    text.htmlFor = id;
    const input = el('input');
    input.id = id;
    input.type = 'range';
    input.min = String(limits.min);
    input.max = String(limits.max);
    input.step = String(limits.step);
    input.value = String(value);
    input.addEventListener('input', () => {
      apply(Number(input.value));
      this.callbacks.onSurfaceChange();
    });
    row.append(text, input);
    return row;
  }

  private button(label: string, onClick: () => void, extra = ''): HTMLButtonElement {
    const b = el('button', `button-small ${extra}`.trim(), label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }
}
