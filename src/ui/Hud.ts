import type { AnchorMode } from '../ar/ArenaAnchor';
import { ARENA_LIMITS, type Settings } from '../config/settings';
import type { TrackingStatus } from '../input/GestureInterpreter';
import { el, nextFieldId, setText } from './dom';

export type HudMode = 'hidden' | 'prepare' | 'playing' | 'result';

export interface HudCallbacks {
  onCalibrationChange(): void;
  onOpenSettings(): void;
  /** Modo mesa: volver a buscar la hoja. */
  onRescan(): void;
  /** Modo mesa: marcar las esquinas de la hoja a mano. */
  onManualCorners(): void;
  /** Colocar la arena a mano, sin hoja. */
  onUseSurface(): void;
  /** Sin hoja: volver a mover la arena. */
  onMoveArena(): void;
  /** Volver a usar una hoja. */
  onUseTable(): void;
}

export interface ResultRow {
  label: string;
  value: string;
}

/** 'anchor' = el móvil se movió con la arena sobre la hoja; 'surface' = ídem con la arena colocada a mano. */
export type PauseReason = 'hand' | 'anchor' | 'surface';

const PAUSE_TEXT: Record<PauseReason, string> = {
  hand: 'Muestra la mano para seguir',
  anchor: 'Déjalo quieto y que se vea la hoja: la arena vuelve sola',
  surface: 'Vuelve a ponerlo como estaba: la partida sigue sola',
};

const RING_RADIUS = 46;
/** Espacio (px) que necesitan bajo el anillo su etiqueta y la ayuda inferior. */
const CONFIRM_LABEL_ROOM = 110;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;
const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Interfaz mínima sobre la cámara. Durante la partida solo informa (no hay nada que tocar);
 * los controles táctiles —calibración y ajustes— existen únicamente antes y después de jugar.
 */
export class Hud {
  private readonly modeChip: HTMLElement;
  private readonly handChip: HTMLElement;
  private readonly objective: HTMLElement;
  private readonly lives: HTMLElement;
  private readonly left: HTMLElement;
  private readonly timer: HTMLElement;
  private readonly pause: HTMLElement;
  private readonly pauseTitle: HTMLElement;
  private readonly pauseText: HTMLElement;
  private readonly fingers: SVGSVGElement;
  private readonly fingerLine: SVGLineElement;
  private readonly thumbDot: SVGCircleElement;
  private readonly indexDot: SVGCircleElement;
  private fingersVisible = false;
  private fingersPinching = false;
  private lastLives = -1;
  private readonly combo: HTMLElement;
  private readonly comboLabel: HTMLElement;
  private readonly comboBar: HTMLElement;
  private lastCombo = 0;
  private lastComboWidth = -1;
  private readonly wave: HTMLElement;
  private readonly waveTitle: HTMLElement;
  private readonly waveSubtitle: HTMLElement;
  private readonly tutorial: HTMLElement;
  private readonly tutorialStep: HTMLElement;
  private readonly tutorialIcon: HTMLElement;
  private readonly tutorialText: HTMLElement;
  private lastTutorial = '';
  private readonly hint: HTMLElement;
  private readonly calibration: HTMLElement;
  /** Controles del panel de ajuste que solo tienen sentido en ciertos modos de anclaje. */
  private readonly modeOnly = new Map<HTMLElement, AnchorMode[]>();
  private readonly settingsButton: HTMLButtonElement;
  private readonly result: HTMLElement;
  private readonly resultTitle: HTMLElement;
  private readonly resultList: HTMLElement;
  private readonly confirm: HTMLElement;
  private readonly confirmArc: SVGCircleElement;
  private readonly banner: HTMLElement;
  private lastHand = '';
  private lastProgress = -1;
  private lastConfirmBox = '';

  constructor(
    private readonly root: HTMLElement,
    private readonly settings: Settings,
    private readonly callbacks: HudCallbacks,
  ) {
    this.modeChip = el('p', 'chip chip-mode');
    this.handChip = el('p', 'chip chip-hand');
    this.handChip.setAttribute('role', 'status');
    this.objective = el('p', 'chip chip-objective');
    this.lives = el('p', 'chip chip-lives');
    this.lives.setAttribute('role', 'img');
    this.left = el('div', 'hud-left');
    this.left.append(this.objective, this.lives);
    this.timer = el('p', 'chip chip-timer');
    this.timer.setAttribute('role', 'timer');
    this.pause = el('div', 'pause');
    this.pause.setAttribute('role', 'status');
    this.pauseTitle = el('p', 'pause-title', 'Pausa');
    this.pauseText = el('p', '', PAUSE_TEXT.hand);
    this.pause.append(this.pauseTitle, this.pauseText);
    this.pause.hidden = true;

    // Combo: multiplicador grande y una barra que se vacía con la ventana de tiempo.
    this.combo = el('div', 'combo');
    this.combo.setAttribute('aria-hidden', 'true');
    this.comboLabel = el('p', 'combo-label');
    const comboTrack = el('div', 'combo-track');
    this.comboBar = el('div', 'combo-bar');
    comboTrack.append(this.comboBar);
    this.combo.append(this.comboLabel, comboTrack);
    this.combo.hidden = true;

    this.wave = el('div', 'wave');
    this.wave.setAttribute('role', 'status');
    this.waveTitle = el('p', 'wave-title');
    this.waveSubtitle = el('p', 'wave-subtitle');
    this.wave.append(this.waveTitle, this.waveSubtitle);
    this.wave.hidden = true;

    this.tutorial = el('div', 'tutorial');
    this.tutorial.setAttribute('role', 'status');
    this.tutorialIcon = el('span', 'tutorial-icon');
    this.tutorialIcon.setAttribute('aria-hidden', 'true');
    this.tutorialStep = el('p', 'tutorial-step');
    this.tutorialText = el('p', 'tutorial-text');
    const tutorialCopy = el('div', 'tutorial-copy');
    tutorialCopy.append(this.tutorialStep, this.tutorialText);
    this.tutorial.append(this.tutorialIcon, tutorialCopy);
    this.tutorial.hidden = true;

    this.hint = el('p', 'hint');
    this.hint.setAttribute('role', 'status');
    this.banner = el('p', 'chip chip-banner');
    this.banner.hidden = true;

    this.settingsButton = el('button', 'button-ghost', 'Ajustes');
    this.settingsButton.type = 'button';
    this.settingsButton.addEventListener('click', () => this.callbacks.onOpenSettings());

    this.calibration = this.buildCalibration();

    this.result = el('section', 'result');
    this.result.setAttribute('aria-live', 'polite');
    this.resultTitle = el('h2', 'subtitle');
    this.resultList = el('dl', 'stats');
    this.result.append(
      this.resultTitle,
      this.resultList,
      el('p', 'result-next', 'Otra ronda: palma abierta sobre el núcleo.'),
    );

    // Cuenta atrás del gesto de confirmación: anillo que se llena alrededor del núcleo.
    this.confirm = el('div', 'confirm');
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('aria-hidden', 'true');
    const track = document.createElementNS(SVG_NS, 'circle');
    track.setAttribute('class', 'confirm-track');
    this.confirmArc = document.createElementNS(SVG_NS, 'circle');
    this.confirmArc.setAttribute('class', 'confirm-arc');
    for (const circle of [track, this.confirmArc]) {
      circle.setAttribute('cx', '50');
      circle.setAttribute('cy', '50');
      circle.setAttribute('r', String(RING_RADIUS));
    }
    this.confirmArc.setAttribute('stroke-dasharray', String(RING_LENGTH));
    svg.append(track, this.confirmArc);
    this.confirm.append(svg, el('span', 'confirm-label', 'Palma abierta aquí'));

    // Dedos detectados: puntas de pulgar e índice unidas por una línea (amarilla al pellizcar).
    this.fingers = document.createElementNS(SVG_NS, 'svg');
    this.fingers.setAttribute('class', 'fingers');
    this.fingers.setAttribute('aria-hidden', 'true');
    this.fingerLine = document.createElementNS(SVG_NS, 'line');
    this.thumbDot = document.createElementNS(SVG_NS, 'circle');
    this.indexDot = document.createElementNS(SVG_NS, 'circle');
    for (const dot of [this.thumbDot, this.indexDot]) dot.setAttribute('r', '7');
    this.fingers.append(this.fingerLine, this.thumbDot, this.indexDot);
    this.fingers.style.display = 'none';

    root.append(
      this.fingers,
      this.modeChip,
      this.handChip,
      this.left,
      this.timer,
      this.combo,
      this.wave,
      this.pause,
      this.banner,
      this.confirm,
      this.tutorial,
      this.hint,
      this.calibration,
      this.settingsButton,
      this.result,
    );
    this.setMode('hidden');
  }

  setMode(mode: HudMode): void {
    this.root.dataset.mode = mode;
    this.root.hidden = mode === 'hidden';
    this.calibration.hidden = mode !== 'prepare' || !this.calibrationAllowed;
    this.settingsButton.hidden = mode !== 'prepare' && mode !== 'result';
    this.result.hidden = mode !== 'result';
    this.left.hidden = mode !== 'playing';
    this.timer.hidden = mode !== 'playing' || this.timer.textContent === '';
    if (mode !== 'playing') {
      this.pause.hidden = true;
      this.combo.hidden = true;
      this.wave.hidden = true;
      this.tutorial.hidden = true;
      this.lastCombo = 0;
      this.lastTutorial = '';
    }
    this.confirm.hidden = (mode !== 'prepare' && mode !== 'result') || !this.confirmAllowed;
  }

  /**
   * Combo en curso. Solo se muestra a partir de dos impactos encadenados.
   * @param combo      impactos encadenados.
   * @param multiplier multiplicador de puntos que se está aplicando.
   * @param fraction   tiempo restante de la ventana de combo, 0..1.
   */
  setCombo(combo: number, multiplier: number, fraction: number): void {
    const visible = combo >= 2;
    if (this.combo.hidden === visible) this.combo.hidden = !visible;
    if (!visible) {
      this.lastCombo = 0;
      return;
    }
    if (combo !== this.lastCombo) {
      this.lastCombo = combo;
      this.comboLabel.textContent = `COMBO x${multiplier}`;
      // Reinicia el "golpe" de escala cada vez que el combo sube.
      this.combo.classList.remove('combo-bump');
      void this.combo.offsetWidth;
      this.combo.classList.add('combo-bump');
    }
    const width = Math.round(fraction * 50) * 2;
    if (width !== this.lastComboWidth) {
      this.lastComboWidth = width;
      this.comboBar.style.width = `${width}%`;
    }
  }

  /** Rótulo breve de cambio de oleada; desaparece solo. */
  showWave(title: string, subtitle: string): void {
    this.waveTitle.textContent = title;
    this.waveSubtitle.textContent = subtitle;
    this.wave.hidden = false;
    this.wave.classList.remove('wave-show');
    void this.wave.offsetWidth;
    this.wave.classList.add('wave-show');
  }

  /**
   * Tarjeta del tutorial guiado. step = 0 la oculta.
   * @param icon pictograma (emoji) que acompaña al texto: la instrucción no depende solo de leer.
   */
  setTutorial(step: number, total: number, icon: string, text: string): void {
    const key = step === 0 ? '' : `${step}|${text}`;
    if (key === this.lastTutorial) return;
    this.lastTutorial = key;
    this.tutorial.hidden = step === 0;
    if (step === 0) return;
    this.tutorialStep.textContent = `Paso ${step} de ${total}`;
    this.tutorialIcon.textContent = icon;
    this.tutorialText.textContent = text;
    this.tutorial.classList.remove('tutorial-in');
    void this.tutorial.offsetWidth;
    this.tutorial.classList.add('tutorial-in');
  }

  /**
   * Información de partida en los bordes superiores.
   * @param lives vidas del núcleo, o null para ocultarlas (práctica).
   * @param timer texto del cronómetro, o '' para ocultarlo (práctica).
   */
  setMatchInfo(objective: string, lives: number | null, maxLives: number, timer: string, urgent: boolean): void {
    setText(this.objective, objective);
    this.lives.hidden = lives === null;
    if (lives !== null && lives !== this.lastLives) {
      this.lastLives = lives;
      // Corazones llenos y vacíos: la integridad no depende solo del color.
      this.lives.textContent = '♥'.repeat(lives) + '♡'.repeat(Math.max(0, maxLives - lives));
      this.lives.setAttribute('aria-label', `Núcleo: ${lives} de ${maxLives} vidas`);
      this.lives.classList.toggle('chip-critical', lives === 1);
    }
    this.timer.hidden = timer === '';
    setText(this.timer, timer);
    this.timer.classList.toggle('chip-critical', urgent);
  }

  /** @param reason 'hand' = falta la mano; 'anchor' = el móvil se movió y se busca otra vez la hoja. */
  setPaused(paused: boolean, reason: PauseReason = 'hand'): void {
    if (this.pause.hidden === paused) this.pause.hidden = !paused;
    if (!paused) return;
    setText(this.pauseTitle, reason === 'hand' ? 'Pausa' : 'El móvil se movió');
    setText(this.pauseText, PAUSE_TEXT[reason]);
  }

  setAnchorLabel(text: string): void {
    setText(this.modeChip, text);
  }

  setBanner(text: string): void {
    this.banner.hidden = text === '';
    setText(this.banner, text);
  }

  setHand(tracking: TrackingStatus): void {
    if (tracking === this.lastHand) return;
    this.lastHand = tracking;
    this.handChip.dataset.state = tracking;
    this.handChip.textContent =
      tracking === 'ok' ? '✋ Mano detectada' : tracking === 'grace' ? '✋ Recuperando…' : '✋ Acerca la mano';
  }

  /**
   * Puntas de pulgar e índice tal como las ve el detector (píxeles de pantalla): así el jugador sabe
   * en todo momento si sus dedos se están viendo y cuándo cuenta el pellizco.
   */
  setFingers(visible: boolean, tx: number, ty: number, ix: number, iy: number, pinching: boolean): void {
    if (!visible) {
      if (this.fingersVisible) {
        this.fingersVisible = false;
        this.fingers.style.display = 'none';
      }
      return;
    }
    if (!this.fingersVisible) {
      this.fingersVisible = true;
      this.fingers.style.display = '';
    }
    if (pinching !== this.fingersPinching) {
      this.fingersPinching = pinching;
      this.fingers.classList.toggle('fingers-pinching', pinching);
    }
    const r = (v: number): string => v.toFixed(1);
    this.thumbDot.setAttribute('cx', r(tx));
    this.thumbDot.setAttribute('cy', r(ty));
    this.indexDot.setAttribute('cx', r(ix));
    this.indexDot.setAttribute('cy', r(iy));
    this.fingerLine.setAttribute('x1', r(tx));
    this.fingerLine.setAttribute('y1', r(ty));
    this.fingerLine.setAttribute('x2', r(ix));
    this.fingerLine.setAttribute('y2', r(iy));
  }

  setHint(text: string): void {
    this.hint.hidden = text === '';
    setText(this.hint, text);
  }

  /** Coloca el anillo de confirmación (px de pantalla) y actualiza su avance 0..1. */
  setConfirm(x: number, y: number, radius: number, progress: number): void {
    const box = `${Math.round(x)}|${Math.round(y)}|${Math.round(radius)}`;
    if (box !== this.lastConfirmBox) {
      this.lastConfirmBox = box;
      const style = this.confirm.style;
      style.left = `${x - radius}px`;
      style.top = `${y - radius}px`;
      style.width = `${radius * 2}px`;
      style.height = `${radius * 2}px`;
      // Con el núcleo cerca del borde inferior, la etiqueta va encima del anillo (abajo está la ayuda).
      this.confirm.classList.toggle('confirm-above', y + radius > this.root.clientHeight - CONFIRM_LABEL_ROOM);
    }
    const rounded = Math.round(progress * 100) / 100;
    if (rounded !== this.lastProgress) {
      this.lastProgress = rounded;
      this.confirmArc.setAttribute('stroke-dashoffset', String(RING_LENGTH * (1 - rounded)));
      this.confirm.classList.toggle('confirm-active', rounded > 0);
    }
  }

  showResult(title: string, rows: ResultRow[], outcome: 'won' | 'lost'): void {
    this.result.dataset.outcome = outcome;
    this.resultTitle.textContent = title;
    this.resultList.replaceChildren();
    for (const row of rows) {
      this.resultList.append(el('dt', '', row.label), el('dd', '', row.value));
    }
  }

  private buildCalibration(): HTMLElement {
    const s = this.settings;
    // Plegado por defecto: la calibración inicial suele servir y así no tapa la arena.
    const panel = el('details', 'calibration');
    panel.append(el('summary', '', 'Ajustar arena'));
    const sliders = el('div', 'calibration-sliders');
    const size = this.slider('Tamaño', ARENA_LIMITS.scale, s.arenaScale, (v) => (s.arenaScale = v));
    const position = this.slider('Posición', ARENA_LIMITS.offsetY, s.arenaOffsetY, (v) => (s.arenaOffsetY = v));
    const tilt = this.slider('Inclinación', ARENA_LIMITS.tiltDeg, s.arenaTiltDeg, (v) => (s.arenaTiltDeg = v));
    const rescan = this.action('Buscar la hoja otra vez', () => this.callbacks.onRescan());
    const manual = this.action('Marcar esquinas a mano', () => this.callbacks.onManualCorners());
    const toSurface = this.action('Jugar sin hoja', () => this.callbacks.onUseSurface());
    const move = this.action('Mover la arena', () => this.callbacks.onMoveArena());
    const toTable = this.action('Usar una hoja', () => this.callbacks.onUseTable());
    // Sin hoja, tamaño e inclinación se ajustan en la tarjeta de colocación (con la arena moviéndose).
    this.modeOnly.set(size, ['table', 'overlay']);
    this.modeOnly.set(position, ['overlay']);
    this.modeOnly.set(tilt, ['overlay']);
    this.modeOnly.set(rescan, ['table']);
    this.modeOnly.set(manual, ['table']);
    this.modeOnly.set(toSurface, ['table']);
    this.modeOnly.set(move, ['surface']);
    this.modeOnly.set(toTable, ['surface']);
    sliders.append(size, position, tilt, rescan, manual, toSurface, move, toTable);
    panel.append(sliders);
    return panel;
  }

  /** Muestra en el panel de ajuste solo los controles del modo de anclaje activo. */
  setAnchorMode(mode: AnchorMode): void {
    for (const [node, modes] of this.modeOnly) node.hidden = !modes.includes(mode);
  }

  /** Oculta el panel de ajuste mientras se busca la hoja (la tarjeta de búsqueda ocupa su sitio). */
  setCalibrationVisible(visible: boolean): void {
    this.calibrationAllowed = visible;
    this.calibration.hidden = !visible || this.root.dataset.mode !== 'prepare';
  }

  private calibrationAllowed = true;
  private confirmAllowed = true;

  /** El anillo de "palma aquí" solo tiene sentido cuando la arena (y su núcleo) está colocada. */
  setConfirmVisible(visible: boolean): void {
    if (visible === this.confirmAllowed) return;
    this.confirmAllowed = visible;
    const mode = this.root.dataset.mode;
    this.confirm.hidden = (mode !== 'prepare' && mode !== 'result') || !visible;
  }

  private action(label: string, onClick: () => void): HTMLButtonElement {
    const b = el('button', 'button-small', label);
    b.type = 'button';
    b.addEventListener('click', () => {
      (this.calibration as HTMLDetailsElement).open = false;
      onClick();
    });
    return b;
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
      this.callbacks.onCalibrationChange();
    });
    row.append(text, input);
    return row;
  }
}
