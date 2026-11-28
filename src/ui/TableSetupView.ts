import { el } from './dom';

export type TableSetupState = 'hidden' | 'searching' | 'manual';

export interface TableSetupCallbacks {
  onManual(): void;
  onConfirmManual(): void;
  onCancelManual(): void;
  onUseOverlay(): void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const KEY_STEP = 4;
const CORNER_NAMES = ['superior izquierda', 'superior derecha', 'inferior derecha', 'inferior izquierda'];

/**
 * Preparación de la arena pegada a la mesa (antes de jugar; aquí sí se toca la pantalla):
 *  - mientras busca la hoja, dibuja su contorno cuando la ve;
 *  - si no la encuentra, el jugador puede arrastrar 4 puntos a las esquinas (o moverlos con las flechas).
 */
export class TableSetupView {
  readonly root: HTMLElement;
  /** Esquinas marcadas a mano, en píxeles de pantalla (x0, y0, …). */
  readonly manual = new Float64Array(8);

  private readonly svg: SVGSVGElement;
  private readonly polygon: SVGPolygonElement;
  private readonly card: HTMLElement;
  private readonly title: HTMLElement;
  private readonly text: HTMLElement;
  private readonly searchButtons: HTMLElement;
  private readonly manualButtons: HTMLElement;
  private readonly handles: HTMLButtonElement[] = [];
  private state: TableSetupState = 'hidden';
  private lastPolygon = '';

  constructor(private readonly callbacks: TableSetupCallbacks) {
    this.root = el('div', 'table-setup');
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
      this.button('Jugar sin hoja', () => this.callbacks.onUseOverlay(), 'button-quiet'),
    );
    this.manualButtons = el('div', 'table-card-buttons');
    this.manualButtons.append(
      this.button('Fijar arena aquí', () => this.callbacks.onConfirmManual()),
      this.button('Cancelar', () => this.callbacks.onCancelManual(), 'button-quiet'),
    );
    this.card.append(this.title, this.text, this.searchButtons, this.manualButtons);

    for (let i = 0; i < 4; i++) this.handles.push(this.makeHandle(i));
    this.root.append(this.svg, this.card, ...this.handles);
    this.setState('hidden');
  }

  setState(state: TableSetupState): void {
    this.state = state;
    this.root.hidden = state === 'hidden';
    const manual = state === 'manual';
    this.searchButtons.hidden = manual;
    this.manualButtons.hidden = !manual;
    for (const h of this.handles) h.hidden = !manual;
    this.root.dataset.state = state;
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

  private button(label: string, onClick: () => void, extra = ''): HTMLButtonElement {
    const b = el('button', `button-small ${extra}`.trim(), label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }
}
