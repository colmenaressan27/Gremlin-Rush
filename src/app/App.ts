import { AnchorRouter } from '../ar/AnchorRouter';
import type { AnchorMode } from '../ar/ArenaAnchor';
import { MotionWatch } from '../ar/MotionWatch';
import { OverlayAnchor } from '../ar/OverlayAnchor';
import { SheetScanner } from '../ar/SheetScanner';
import { SurfaceAnchor } from '../ar/SurfaceAnchor';
import { SHEET_SIZES, TableAnchor } from '../ar/TableAnchor';
import { screenToVideo, videoToScreen } from '../ar/viewportMapping';
import { Music, type MusicMood } from '../audio/Music';
import { Sfx } from '../audio/Sfx';
import { CameraError, CameraFeed } from '../camera/CameraFeed';
import { CONFIG } from '../config/gameConfig';
import { loadBestScore, submitScore } from '../config/records';
import { loadSettings, saveSettings, type Settings } from '../config/settings';
import type { Vec2 } from '../core/math';
import { GameSession } from '../game/GameSession';
import type { Gremlin } from '../game/Gremlin';
import { World, type WorldListener } from '../game/World';
import { GestureInterpreter, type HandSample } from '../input/GestureInterpreter';
import { HoldConfirm } from '../input/HoldConfirm';
import { SimulatedHand } from '../input/SimulatedHand';
import { GrabController, type DropReason, type GrabListener } from '../interaction/GrabController';
import { Metrics } from '../qa/Metrics';
import { ArenaView } from '../render/ArenaView';
import { CursorView } from '../render/CursorView';
import { Effects } from '../render/Effects';
import { GremlinView } from '../render/GremlinView';
import { HandOccluder } from '../render/HandOccluder';
import { SceneRenderer } from '../render/SceneRenderer';
import { DiagnosticsPanel } from '../ui/DiagnosticsPanel';
import { Hud, type ResultRow } from '../ui/Hud';
import { Screens } from '../ui/Screens';
import { TableSetupView } from '../ui/TableSetupView';
import { createHandFeatures, extractHandFeatures } from '../vision/handFeatures';
import { HandTracker } from '../vision/HandTracker';
import { VisionLoop, type VisionResult } from '../vision/VisionLoop';

type AppState = 'welcome' | 'loading' | 'error' | 'prepare' | 'playing' | 'result';
/** Progreso del tutorial contextual: qué le falta aprender al jugador. */
type TutorialStep = 'grab' | 'throw' | 'hit' | 'done';

const MAX_FRAME_MS = 100;
const FINISH_DELAY_SECONDS = 0.9;
const COMBAT_HINT_MS = 3500;
/** Tiempo que se muestra la pista de un tipo de enemigo la primera vez que aparece en la partida. */
const KIND_HINT_MS = 5000;
const KIND_HINTS = {
  bomb: 'Bomb naranja: atrápalo y lánzalo, explota al chocar',
  tank: 'Tank morado: no se levanta. Usa un Bomb o dale 3 golpes',
} as const;
const TUTORIAL_STEPS = 3;
/** Desplazamiento (unidades de arena) entre dos textos que nacen en el mismo punto. */
const POPUP_OFFSET = 0.2;
const HAPTIC_BLAST_MS = 45;
/** La silueta de la mano solo se usa si la detección es reciente. */
const HAND_MASK_MAX_AGE_MS = 160;
/** Engrosamiento de la silueta para cubrir el retraso de la detección respecto al vídeo. */
const HAND_MASK_DILATE = 1.3;
/** Tras el final suena la fanfarria; la música vuelve después. */
const RESULT_MUSIC_DELAY_MS = 2500;
/** Si tras moverse el móvil no se recupera el anclaje en este tiempo, la partida sigue como está. */
const ANCHOR_RECOVERY_MS = 8000;
/** El móvil "volvió a su sitio" si la imagen se parece así de bien a la del anclaje varias veces seguidas. */
const RETURN_CORRELATION = 0.8;
const RETURN_CHECKS = 3;
/** Margen (px) que se deja a los puntos de esquina al colocarlos en pantalla. */
const HANDLE_MARGIN = 28;
const LANDMARKS = 21;
/** Últimos segundos de partida: el cronómetro se marca como urgente. */
const URGENT_SECONDS = 10;
const HAPTIC_CORE_MS = 80;
/** Si la marca de tiempo del fotograma se aleja tanto del reloj local, no es fiable. */
const MAX_FRAME_AGE_MS = 500;
const CONFIRM_ZONE_TOLERANCE = 1.15;
const HAPTIC_GRAB_MS = 12;
const HAPTIC_HIT_MS = 25;

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Falta el elemento #${id} en index.html`);
  return node as T;
}

/**
 * Orquesta el flujo de la aplicación: bienvenida → cámara → preparación → partida → resultado.
 * No contiene reglas de visión, gestos ni física: solo conecta los módulos.
 */
export class App {
  private readonly settings: Settings = loadSettings();
  private readonly query = new URLSearchParams(location.search);
  private readonly simulated = this.query.has('sim');

  private readonly camera = new CameraFeed(byId<HTMLVideoElement>('camera'));
  private readonly tracker = new HandTracker();
  private readonly visionLoop = new VisionLoop(this.camera.video, this.tracker);
  private readonly features = createHandFeatures();
  private readonly gestures = new GestureInterpreter();
  private readonly confirm = new HoldConfirm();
  private readonly simHand = this.simulated ? new SimulatedHand(document.body) : null;

  private readonly overlayAnchor = new OverlayAnchor();
  private readonly tableAnchor = new TableAnchor();
  private readonly surfaceAnchor = new SurfaceAnchor();
  /** Sin hoja: la arena se está colocando (todavía no se ha pulsado «Fijar aquí»). */
  private placing = true;
  /** Comprobaciones seguidas en las que la imagen vuelve a parecerse a la del anclaje. */
  private returnStreak = 0;
  private readonly stage = byId('stage');
  /** Anclaje activo (mesa o superpuesto): gestos, efectos y HUD trabajan siempre con este. */
  private readonly anchor = new AnchorRouter(this.overlayAnchor);
  private readonly scanner = this.simulated ? null : new SheetScanner();
  /** Detecta si el móvil se movió después de fijar la arena (F16: pérdida de anclaje). */
  private readonly motion = this.simulated ? null : new MotionWatch();
  /** La arena se perdió en plena partida: pausa mientras se vuelve a buscar la hoja. */
  private anchorLost = false;
  private anchorLostAt = 0;
  /** Caja de la mano en el fotograma normalizado [u0, v0, u1, v1] (se excluye al vigilar el movimiento). */
  private readonly handBox = new Float64Array(4);
  private readonly world = new World(CONFIG.match.maxGremlins);
  private readonly session = new GameSession(this.world);
  private readonly grab = new GrabController(this.world, this.anchor, this.gestures);

  private readonly renderer = new SceneRenderer(byId<HTMLCanvasElement>('scene'));
  private readonly arenaView = new ArenaView();
  private readonly cursorView = new CursorView();
  private readonly gremlinViews: GremlinView[] = [];
  private readonly effects = new Effects(this.renderer.root, this.anchor, byId('popups'));
  private readonly sfx = new Sfx();
  private readonly music = new Music();
  private readonly occluder = new HandOccluder();
  private readonly metrics = new Metrics();

  private readonly screens: Screens;
  private readonly hud: Hud;
  private readonly diagnostics: DiagnosticsPanel;
  private readonly tableSetup: TableSetupView;
  /** Landmarks de la última detección en píxeles de pantalla (x0, y0, …) y cuándo llegaron. */
  private readonly handPoints = new Float32Array(LANDMARKS * 2);
  private readonly maskPoints = new Float32Array(LANDMARKS * 2);
  private handPointsAt = Number.NEGATIVE_INFINITY;
  private readonly quad = new Float64Array(8);
  private resultAt = 0;
  private bannerText = '';
  private bannerUntil = 0;

  private state: AppState = 'welcome';
  private tutorial: TutorialStep = 'grab';
  private viewWidth = 1;
  private viewHeight = 1;
  private mirrored = false;
  private cameraDown = false;
  private recovering = false;
  private lastFrameMs = 0;
  private lastSeq = 0;
  private wasTracking = false;
  private finishTimer = 0;
  /** La práctica solo se ofrece hasta que el jugador consigue su primer golpe. */
  private practiceDone = false;
  private paused = false;
  private combatHintUntil = 0;
  /** Última oleada anunciada en pantalla (-1 = ninguna todavía). */
  private shownWave = -1;
  private kindHint = '';
  private kindHintUntil = 0;
  private seenBomb = false;
  private seenTank = false;
  /** El último intento del tutorial acabó en "soltar sin impulso": se explica cómo lanzar. */
  private droppedSlow = false;
  private qualityTier = 0;
  private lowFpsMs = 0;
  private wakeLock: WakeLockSentinel | null = null;

  private readonly sample: HandSample = {
    t: 0,
    x: 0,
    y: 0,
    palmX: 0,
    palmY: 0,
    knuckleX: 0,
    knuckleY: 0,
    pinchRatio: 1,
    extendedFingers: 0,
    viewportHeight: 1,
  };
  private readonly tmp: Vec2 = { x: 0, y: 0 };
  private readonly corePx: Vec2 = { x: 0, y: 0 };

  constructor() {
    const hudRoot = byId('hud');
    this.screens = new Screens(byId('screens'), this.settings, {
      onStart: () => void this.start(),
      onRetry: () => void this.start(),
      onSettingsChange: () => this.applySettings(),
    });
    this.hud = new Hud(hudRoot, this.settings, {
      onCalibrationChange: () => {
        saveSettings(this.settings);
        this.layout();
      },
      onOpenSettings: () => this.openSettings(),
      onRescan: () => this.rescanSheet(),
      onManualCorners: () => this.beginManualCorners(),
      onUseSurface: () => this.useAnchor('surface'),
      onMoveArena: () => this.moveArena(),
      onUseTable: () => this.useAnchor('table'),
    });
    this.tableSetup = new TableSetupView(this.settings, {
      onManual: () => this.beginManualCorners(),
      onConfirmManual: () => this.confirmManualCorners(),
      onCancelManual: () => this.rescanSheet(),
      onUseSurface: () => this.useAnchor('surface'),
      onUseSheet: () => this.useAnchor('table'),
      onDrag: (x, y) => this.dragArena(x, y),
      onSurfaceChange: () => {
        saveSettings(this.settings);
        this.layout();
        this.updateDragPoint();
      },
      onConfirmSurface: () => this.confirmSurface(),
    });
    hudRoot.append(this.tableSetup.root);
    this.diagnostics = new DiagnosticsPanel(hudRoot, byId<HTMLCanvasElement>('debug'));

    this.renderer.root.add(this.arenaView.group, this.cursorView.group);
    this.renderer.addFixed(this.occluder.mesh);
    for (let i = 0; i < this.world.gremlins.length; i++) {
      const view = new GremlinView();
      this.gremlinViews.push(view);
      this.renderer.root.add(view.group);
    }

    this.world.listener = this.worldListener;
    this.grab.listener = this.grabListener;
    this.visionLoop.onResult = (result) => this.onVision(result);
    this.camera.onLost = () => this.onCameraLost();

    window.addEventListener('resize', () => this.layout());
    window.addEventListener('orientationchange', () => this.layout());
    window.visualViewport?.addEventListener('resize', () => this.layout());
    // Si el vídeo cambia de tamaño (otra resolución, giro de la imagen), el encuadre se recalcula:
    // la mano, la hoja y la arena se proyectan con el tamaño real del vídeo que se está viendo.
    this.camera.video.addEventListener('resize', () => this.layout());
    document.addEventListener('visibilitychange', () => this.onVisibilityChange());

    this.surfaceAnchor.setCenter(this.settings.surfaceX, this.settings.surfaceY);
    this.selectAnchor();
    this.applySettings();
    this.layout();
    this.screens.show('welcome');
    this.exposeDebugHandle();
    requestAnimationFrame(this.frame);
  }

  // ───────────────────────── Flujo de pantallas ─────────────────────────

  /** Se ejecuta tras el toque inicial: único punto donde el navegador pide permiso de cámara. */
  private async start(): Promise<void> {
    if (this.state === 'loading') return;
    this.state = 'loading';
    this.sfx.unlock();
    this.music.attach(this.sfx.context);
    this.screens.setLoading('Abriendo la cámara…');
    this.screens.show('loading');

    if (!this.simulated) {
      try {
        await this.camera.start(this.settings.cameraFacing);
      } catch (err) {
        this.state = 'error';
        this.screens.showCameraError(err instanceof CameraError ? err.kind : 'unknown');
        return;
      }
      try {
        this.screens.setLoading('Cargando el detector de mano…');
        if (!this.tracker.ready) {
          await this.tracker.init(this.query.get('delegate') === 'cpu');
          this.tracker.warmUp(this.camera.video);
        }
      } catch (err) {
        console.error('[app] No se pudo iniciar el detector de mano:', err);
        this.camera.stop();
        this.state = 'error';
        this.screens.showVisionError();
        return;
      }
      this.visionLoop.start();
    }

    this.cameraDown = false;
    // La cámara acaba de (re)abrirse: el móvil pudo moverse, así que se vuelve a buscar la hoja
    // o a confirmar dónde va la arena sin hoja (parte del último sitio donde se fijó).
    this.tableAnchor.clear();
    this.scanner?.reset();
    this.placing = true;
    this.anchorLost = false;
    this.applySettings();
    this.layout();
    void this.requestWakeLock();
    this.enterPrepare();
  }

  private enterPrepare(): void {
    this.state = 'prepare';
    this.screens.show('none');
    this.hud.setMode('prepare');
    // Unos gremlins deambulando sirven de referencia mientras se coloca la arena.
    this.session.start(true);
    this.confirm.arm(performance.now());
    this.syncTableSetup();
    if (this.anchor.ready) this.arenaView.appear();
  }

  // ───────────────────────── Anclaje: con hoja, sin hoja o superpuesto ─────────────────────────

  /** Activa el anclaje guardado en los ajustes. Sin cámara real (simulación) solo hay superposición. */
  private selectAnchor(): void {
    const mode: AnchorMode = this.simulated ? 'overlay' : this.settings.anchorMode;
    this.anchor.use(
      mode === 'table' ? this.tableAnchor : mode === 'surface' ? this.surfaceAnchor : this.overlayAnchor,
    );
    this.arenaView.setTableMode(mode !== 'overlay');
    this.hud.setAnchorMode(mode);
  }

  private useAnchor(mode: 'table' | 'surface'): void {
    if (this.simulated) return;
    this.settings.anchorMode = mode;
    saveSettings(this.settings);
    this.selectAnchor();
    if (mode === 'table') {
      this.tableAnchor.clear();
      this.scanner?.reset();
    } else {
      // Sin hoja siempre se empieza colocando (parte del último sitio donde se fijó).
      this.placing = true;
    }
    this.motion?.reset();
    this.anchorLost = false;
    this.bannerUntil = 0;
    this.tableSetup.setState('hidden');
    this.layout();
    this.syncTableSetup();
    if (this.anchor.ready) this.arenaView.appear();
  }

  /** La arena está colocada y fijada: se puede empezar a jugar. */
  private get arenaFixed(): boolean {
    return this.anchor.ready && !(this.anchor.mode === 'surface' && this.placing);
  }

  /** Tarjeta de preparación según el modo: buscar la hoja, marcar esquinas o colocar sin hoja. */
  private syncTableSetup(): void {
    const prepare = this.state === 'prepare';
    const mode = this.anchor.mode;
    const surfacePlacing = prepare && mode === 'surface' && this.placing;
    this.arenaView.setPlacementGrid(surfacePlacing);
    if (prepare && mode === 'table' && !this.anchor.ready) {
      const current = this.tableSetup.current;
      if (current !== 'searching' && current !== 'manual') this.tableSetup.setState('searching');
    } else if (surfacePlacing) {
      if (this.tableSetup.current !== 'surface') this.tableSetup.setState('surface');
      this.updateDragPoint();
    } else {
      this.tableSetup.setState('hidden');
    }
  }

  /** Sin hoja: la arena sigue al dedo mientras se coloca. */
  private dragArena(x: number, y: number): void {
    if (this.anchor.mode !== 'surface' || !this.placing) return;
    if (this.surfaceAnchor.moveTo(x, y)) this.updateDragPoint();
  }

  private updateDragPoint(): void {
    this.tableSetup.setDragPoint(this.surfaceAnchor.centerX * this.viewWidth, this.surfaceAnchor.centerY * this.viewHeight);
  }

  private confirmSurface(): void {
    this.placing = false;
    this.settings.surfaceX = this.surfaceAnchor.centerX;
    this.settings.surfaceY = this.surfaceAnchor.centerY;
    saveSettings(this.settings);
    this.syncTableSetup();
    this.arenaView.appear();
    this.sfx.confirm();
    this.confirm.arm(performance.now());
    this.motion?.capture(this.camera.video);
    this.flashBanner('¡Arena fijada a la mesa! No muevas el móvil');
  }

  /** Sin hoja: volver a colocar la arena. */
  private moveArena(): void {
    if (this.anchor.mode !== 'surface') {
      this.useAnchor('surface');
      return;
    }
    this.placing = true;
    this.motion?.reset();
    this.syncTableSetup();
  }

  /** Vuelve a buscar la hoja desde cero (también sirve para cancelar el marcado a mano). */
  private rescanSheet(): void {
    this.useAnchor('table');
  }

  /** Puntos arrastrables: parten de la última hoja vista o, si no hay, de un trapecio centrado. */
  private beginManualCorners(): void {
    if (this.simulated) return;
    if (this.anchor.mode !== 'table') {
      this.settings.anchorMode = 'table';
      saveSettings(this.settings);
      this.selectAnchor();
    }
    const W = this.viewWidth;
    const H = this.viewHeight;
    const source = this.scanner?.found
      ? this.scanner.corners
      : this.tableAnchor.hasSheetCorners
        ? this.tableAnchor.sheetCorners(new Float64Array(8))
        : null;
    if (source && this.camera.width > 0) {
      this.toScreenQuad(source, this.quad);
    } else {
      this.quad.set([W * 0.38, H * 0.42, W * 0.62, H * 0.42, W * 0.7, H * 0.8, W * 0.3, H * 0.8]);
    }
    // Los puntos tienen que poder tocarse: nunca fuera de la pantalla (la hoja puede verse recortada).
    for (let i = 0; i < 4; i++) {
      this.quad[i * 2] = Math.min(W - HANDLE_MARGIN, Math.max(HANDLE_MARGIN, this.quad[i * 2]!));
      this.quad[i * 2 + 1] = Math.min(H - HANDLE_MARGIN, Math.max(HANDLE_MARGIN, this.quad[i * 2 + 1]!));
    }
    this.bannerUntil = 0;
    this.motion?.reset();
    this.tableAnchor.clear();
    this.layout();
    this.tableSetup.setManualCorners(this.quad);
    this.tableSetup.setState('manual');
  }

  private confirmManualCorners(): void {
    const vw = this.camera.width;
    const vh = this.camera.height;
    if (!vw || !vh) return;
    const uv = new Float64Array(8);
    for (let i = 0; i < 4; i++) {
      const m = this.tableSetup.manual;
      screenToVideo(m[i * 2]!, m[i * 2 + 1]!, vw, vh, this.viewWidth, this.viewHeight, this.mirrored, this.tmp);
      uv[i * 2] = this.tmp.x;
      uv[i * 2 + 1] = this.tmp.y;
    }
    if (!this.lockSheet(uv)) this.flashBanner('Con esos puntos no encaja una hoja: ponlos en sus 4 esquinas');
  }

  /** Fija la arena sobre la hoja. Devuelve false si con esas esquinas no se puede calcular la pose. */
  private lockSheet(uv: ArrayLike<number>): boolean {
    this.tableAnchor.setSheet(uv, this.camera.width, this.camera.height, SHEET_SIZES[this.settings.sheetSize]);
    this.layout();
    if (!this.tableAnchor.ready) {
      this.tableAnchor.clear();
      this.layout();
      return false;
    }
    this.tableSetup.setState('hidden');
    this.arenaView.appear();
    this.sfx.confirm();
    this.confirm.arm(performance.now());
    this.motion?.capture(this.camera.video);
    this.flashBanner('¡Arena pegada a la mesa! Deja la hoja y el móvil quietos');
    return true;
  }

  /**
   * El móvil se movió: la arena ya no coincide con la mesa.
   *  - En partida: pausa sin tocar nada. Se conserva la colocación: si el móvil vuelve a su sitio la
   *    partida sigue tal cual; con hoja, además, se busca la hoja y se recoloca la arena sobre ella.
   *  - Fuera de la partida: se vuelve a buscar la hoja o a colocar la arena.
   */
  private onAnchorLost(now: number): void {
    this.sfx.trackingLost();
    const table = this.anchor.mode === 'table';
    if (this.state === 'playing' && !this.session.finished) {
      this.grab.cancel();
      this.anchorLost = true;
      this.anchorLostAt = now;
      this.returnStreak = 0;
      this.scanner?.reset();
      this.flashBanner(table ? 'El móvil se movió: buscando la hoja' : 'El móvil se movió: vuelve a ponerlo como estaba');
      return;
    }
    this.motion?.reset();
    if (table) {
      this.tableAnchor.clear();
      this.scanner?.reset();
    } else {
      this.placing = true;
    }
    this.layout();
    if (this.state === 'result') this.enterPrepare();
    else this.syncTableSetup();
    this.flashBanner(table ? 'El móvil se movió: vuelvo a buscar la hoja' : 'El móvil se movió: vuelve a colocar la arena');
  }

  /**
   * En partida, con la arena perdida: ¿volvió el móvil a su sitio? ¿(con hoja) se ve la hoja otra vez?
   * Si nada de eso ocurre en unos segundos, la partida sigue con la arena donde estaba en pantalla.
   */
  private recoverAnchor(now: number): void {
    const recentHand = now - this.handPointsAt < 300;
    const correlation = this.motion?.measure(this.camera.video, now, recentHand ? this.handBox : null) ?? null;
    if (correlation !== null) this.returnStreak = correlation >= RETURN_CORRELATION ? this.returnStreak + 1 : 0;
    if (this.returnStreak >= RETURN_CHECKS) {
      this.resumeAnchor('El móvil volvió a su sitio: ¡seguimos!');
      return;
    }
    if (this.anchor.mode === 'table') {
      const scanner = this.scanner;
      if (scanner?.update(this.camera.video, now) && scanner.stable && this.lockSheet(scanner.corners)) {
        this.anchorLost = false;
        return;
      }
    }
    if (now - this.anchorLostAt > ANCHOR_RECOVERY_MS) {
      this.resumeAnchor('La partida sigue: la arena se queda donde estaba en la pantalla');
    }
  }

  private resumeAnchor(message: string): void {
    this.anchorLost = false;
    // Lo que ve ahora la cámara pasa a ser la nueva referencia de "móvil quieto".
    this.motion?.capture(this.camera.video);
    this.flashBanner(message);
  }

  /** Vigilancia del anclaje: con la arena fijada sobre la mesa (con o sin hoja). */
  private watchAnchor(now: number): void {
    if (!this.motion || this.cameraDown || this.anchorLost) return;
    if (this.anchor.mode === 'overlay' || !this.arenaFixed) return;
    const recentHand = now - this.handPointsAt < 300;
    if (this.motion.update(this.camera.video, now, recentHand ? this.handBox : null)) this.onAnchorLost(now);
  }

  private flashBanner(text: string): void {
    this.bannerText = text;
    this.bannerUntil = performance.now() + 3500;
  }

  /** Esquinas normalizadas del fotograma → píxeles de pantalla tal como se ven (con espejo si lo hay). */
  private toScreenQuad(uv: ArrayLike<number>, out: Float64Array): void {
    for (let i = 0; i < 4; i++) {
      videoToScreen(uv[i * 2]!, uv[i * 2 + 1]!, this.camera.width, this.camera.height, this.viewWidth, this.viewHeight, this.mirrored, this.tmp);
      out[i * 2] = this.tmp.x;
      out[i * 2 + 1] = this.tmp.y;
    }
  }

  /** Mientras se busca la hoja: analiza el vídeo, dibuja lo que ve y fija la arena cuando es estable. */
  private updateScan(now: number): void {
    const scanner = this.scanner;
    if (!scanner || this.tableSetup.current !== 'searching' || this.cameraDown) return;
    if (!scanner.update(this.camera.video, now)) return;
    if (scanner.found) this.toScreenQuad(scanner.corners, this.quad);
    this.tableSetup.setCandidate(scanner.found ? this.quad : null, scanner.found);
    if (scanner.stable && !this.lockSheet(scanner.corners)) scanner.reset();
  }

  private startSession(): void {
    this.state = 'playing';
    this.tutorial = this.practiceDone ? 'done' : 'grab';
    this.finishTimer = 0;
    this.paused = false;
    this.anchorLost = false;
    this.qualityTier = 0;
    this.lowFpsMs = 0;
    this.applyQuality();
    this.metrics.resetSession();
    this.shownWave = -1;
    this.kindHint = '';
    this.seenBomb = false;
    this.seenTank = false;
    this.droppedSlow = false;
    this.session.start(!this.practiceDone, {
      durationSeconds: this.testParam('duracion') ?? CONFIG.match.durationSeconds,
      startAtSeconds: this.testParam('inicio') ?? 0,
      assisted: this.settings.assisted,
    });
    if (this.practiceDone) this.combatHintUntil = performance.now() + COMBAT_HINT_MS;
    this.hud.setMode('playing');
    this.sfx.confirm();
  }

  /**
   * Parámetros de dirección para las pruebas automáticas (?duracion=N acorta la partida,
   * ?inicio=N la empieza con N segundos ya transcurridos). Solo en desarrollo o simulación.
   */
  private testParam(name: string): number | null {
    const requested = Number(this.query.get(name));
    const allowed = (import.meta.env.DEV || this.simulated) && requested > 0;
    return allowed ? requested : null;
  }

  private finishSession(): void {
    const won = this.session.phase === 'won';
    this.state = 'result';
    this.grab.cancel();
    this.hud.setPaused(false);
    this.hud.showResult(
      won ? '¡Núcleo a salvo!' : 'Núcleo destruido',
      this.buildResultRows(won),
      won ? 'won' : 'lost',
    );
    this.hud.setMode('result');
    this.resultAt = performance.now();
    this.confirm.arm(performance.now());
    if (won) this.sfx.win();
    else this.sfx.lose();
  }

  private openSettings(): void {
    this.state = 'welcome';
    this.anchorLost = false;
    this.motion?.reset();
    this.grab.cancel();
    this.visionLoop.stop();
    this.camera.stop();
    this.releaseWakeLock();
    this.hud.setMode('hidden');
    this.tableSetup.setState('hidden');
    this.music.setMood('off');
    this.screens.show('welcome');
  }

  private buildResultRows(won: boolean): ResultRow[] {
    const s = this.session;
    const m = this.metrics;
    const c = m.counters;
    const previousBest = loadBestScore();
    const isRecord = submitScore(s.score);
    const points = (n: number): string => n.toLocaleString('es');

    const rows: ResultRow[] = [
      { label: 'Puntuación', value: points(s.score) },
      {
        label: 'Récord',
        value: isRecord ? `¡Nuevo! (antes ${points(previousBest)})` : points(previousBest),
      },
      {
        label: 'Combo máximo',
        value: s.bestCombo >= 2 ? `x${Math.min(s.bestCombo, CONFIG.score.maxMultiplier)} (${s.bestCombo} golpes)` : '—',
      },
      { label: 'Derrotados', value: `${s.defeated}` },
      {
        label: 'Runner · Bomb · Tank',
        value: `${s.defeatedByKind.runner} · ${s.defeatedByKind.bomb} · ${s.defeatedByKind.tank}`,
      },
      won
        ? { label: 'Vidas', value: `${s.lives} (+${points(s.lifeBonus)})` }
        : { label: 'Aguantaste', value: `${Math.round(s.progress * 100)} % del tiempo` },
    ];
    // Los datos técnicos solo aparecen con el diagnóstico activado.
    if (this.diagnostics.active) {
      rows.push(
        { label: 'Agarres', value: `${c.grabs}/${c.pinches} (${m.grabRate().toFixed(0)} %)` },
        { label: 'Lanzados', value: `${c.throws} · soltados ${c.dropsSlow}` },
        { label: 'FPS', value: `${m.sessionFpsAvg.toFixed(0)} (mín ${m.sessionFpsMin.toFixed(0)})` },
      );
    }
    return rows;
  }

  // ───────────────────────── Ajustes y disposición ─────────────────────────

  private applySettings(): void {
    const s = this.settings;
    saveSettings(s);
    this.gestures.setSensitivity(s.sensitivity);
    this.effects.setReduced(s.reduceEffects);
    this.sfx.setEnabled(s.sound);
    this.diagnostics.setEnabled(s.diagnostics || this.query.has('diag'));
    if (s.largeText) document.documentElement.dataset.text = 'large';
    else delete document.documentElement.dataset.text;
    this.music.setEnabled(s.music);
    this.mirrored = !this.simulated && this.camera.mirroredByDefault !== s.flipMirror;
    this.camera.video.classList.toggle('mirrored', this.mirrored);
  }

  private applyQuality(): void {
    const Q = CONFIG.quality;
    this.renderer.setPixelRatioCap(Q.pixelRatioTiers[this.qualityTier] ?? 1);
    this.effects.setParticleScale(Q.particleScaleTiers[this.qualityTier] ?? 1);
  }

  /** Si el FPS se mantiene bajo, se degradan los efectos visuales; nunca la detección de la mano. */
  private watchQuality(dtMs: number): void {
    const Q = CONFIG.quality;
    if (this.metrics.fps === 0 || this.metrics.fps >= Q.minFps) {
      this.lowFpsMs = 0;
      return;
    }
    this.lowFpsMs += dtMs;
    if (this.lowFpsMs >= Q.windowMs && this.qualityTier < Q.pixelRatioTiers.length - 1) {
      this.qualityTier++;
      this.lowFpsMs = 0;
      this.applyQuality();
    }
  }

  private layout(): void {
    // Tamaño real del escenario (no de la ventana): si el navegador hace zoom o cambia sus barras,
    // la ventana "visual" cambia pero el escenario fijo no, y la arena no debe encogerse.
    this.viewWidth = this.stage.clientWidth || window.innerWidth;
    this.viewHeight = this.stage.clientHeight || window.innerHeight;
    this.surfaceAnchor.setVideo(this.camera.width, this.camera.height);
    this.renderer.resize(this.viewWidth, this.viewHeight);
    this.diagnostics.resize(this.viewWidth, this.viewHeight);
    this.tableAnchor.setMirrored(this.mirrored);
    // Pegada a la mesa, la escena 3D se calcula sin espejo y el lienzo se invierte igual que el vídeo.
    this.renderer.setMirrored(this.anchor.mode === 'table' && this.mirrored);
    this.anchor.layout(this.viewWidth, this.viewHeight, {
      scale: this.settings.arenaScale,
      offsetY: this.settings.arenaOffsetY,
      tiltDeg: this.settings.arenaTiltDeg,
    });
  }

  // ───────────────────────── Cámara y visibilidad ─────────────────────────

  private onCameraLost(): void {
    if (this.state === 'welcome' || this.state === 'error') return;
    this.cameraDown = true;
    this.visionLoop.stop();
    this.grab.cancel();
    if (document.visibilityState === 'visible') void this.recoverCamera();
  }

  private async recoverCamera(): Promise<void> {
    if (this.recovering || this.simulated) return;
    this.recovering = true;
    try {
      await this.camera.start(this.settings.cameraFacing);
      this.cameraDown = false;
      this.applySettings();
      this.visionLoop.start();
    } catch (err) {
      this.state = 'error';
      this.hud.setMode('hidden');
      this.screens.showCameraError(err instanceof CameraError ? err.kind : 'unknown');
    } finally {
      this.recovering = false;
    }
  }

  private onVisibilityChange(): void {
    if (document.visibilityState === 'hidden') {
      // Al salir de la página no se lanza nada: lo que haya en la mano simplemente cae,
      // y el combate queda en pausa hasta que la mano vuelva a verse.
      this.grab.cancel();
      if (this.state === 'playing' && this.session.phase === 'combat') this.paused = true;
      this.music.setHidden(true);
      return;
    }
    this.lastFrameMs = performance.now();
    this.sfx.resume();
    this.music.setHidden(false);
    const running = this.state === 'prepare' || this.state === 'playing' || this.state === 'result';
    if (!running) return;
    void this.requestWakeLock();
    if (!this.simulated && !this.camera.active) {
      this.cameraDown = true;
      this.visionLoop.stop();
      void this.recoverCamera();
    } else if (!this.simulated) {
      void this.camera.video.play().catch(() => undefined);
    }
  }

  private async requestWakeLock(): Promise<void> {
    try {
      this.wakeLock = (await navigator.wakeLock?.request('screen')) ?? null;
    } catch {
      this.wakeLock = null;
    }
  }

  private releaseWakeLock(): void {
    void this.wakeLock?.release().catch(() => undefined);
    this.wakeLock = null;
  }

  // ───────────────────────── Visión → gestos ─────────────────────────

  private onVision(result: VisionResult): void {
    this.metrics.vision(result);
    const frame = result.frame;
    if (!frame) {
      this.diagnostics.hasPoints = false;
      return;
    }
    const vw = this.camera.width;
    const vh = this.camera.height;
    if (vw === 0 || vh === 0) return;

    const G = CONFIG.gesture;
    const f = extractHandFeatures(frame.image, frame.world, vw / vh, G.worldWeight, G.fingerExtendedRatio, this.features);
    const s = this.sample;
    const W = this.viewWidth;
    const H = this.viewHeight;
    videoToScreen(f.cursorU, f.cursorV, vw, vh, W, H, this.mirrored, this.tmp);
    s.x = this.tmp.x;
    s.y = this.tmp.y;
    videoToScreen(f.palmU, f.palmV, vw, vh, W, H, this.mirrored, this.tmp);
    s.palmX = this.tmp.x;
    s.palmY = this.tmp.y;
    videoToScreen(f.knuckleU, f.knuckleV, vw, vh, W, H, this.mirrored, this.tmp);
    s.knuckleX = this.tmp.x;
    s.knuckleY = this.tmp.y;
    s.pinchRatio = f.pinchRatio;
    s.extendedFingers = f.extendedFingers;
    s.viewportHeight = H;
    const age = result.doneMs - result.frameTimeMs;
    s.t = age >= 0 && age <= MAX_FRAME_AGE_MS ? result.frameTimeMs : result.doneMs;
    this.gestures.pushSample(s);

    // Los 21 puntos en pantalla: silueta de la mano (oclusión) y, si está activo, el diagnóstico.
    const points = this.handPoints;
    const box = this.handBox;
    box[0] = box[1] = 1;
    box[2] = box[3] = 0;
    for (let i = 0; i < frame.image.length && i < LANDMARKS; i++) {
      const p = frame.image[i]!;
      box[0] = Math.min(box[0]!, p.x);
      box[1] = Math.min(box[1]!, p.y);
      box[2] = Math.max(box[2]!, p.x);
      box[3] = Math.max(box[3]!, p.y);
      videoToScreen(p.x, p.y, vw, vh, W, H, this.mirrored, this.tmp);
      points[i * 2] = this.tmp.x;
      points[i * 2 + 1] = this.tmp.y;
    }
    this.handPointsAt = performance.now();
    if (this.diagnostics.active) {
      this.diagnostics.points.set(points);
      this.diagnostics.hasPoints = true;
    }
  }

  /** Silueta invisible de la mano: lo virtual que queda detrás no se dibuja y se ve la mano real. */
  private updateOccluder(now: number): void {
    const hand = this.gestures.state;
    const visible =
      this.settings.handOcclusion &&
      !this.simulated &&
      this.anchor.ready &&
      hand.tracking !== 'lost' &&
      now - this.handPointsAt < HAND_MASK_MAX_AGE_MS;
    if (visible) {
      // El lienzo 3D puede estar invertido (mesa + espejo): la silueta se expresa en sus coordenadas.
      const flip = this.anchor.mode === 'table' && this.mirrored;
      for (let i = 0; i < LANDMARKS; i++) {
        const x = this.handPoints[i * 2]!;
        this.maskPoints[i * 2] = flip ? this.viewWidth - x : x;
        this.maskPoints[i * 2 + 1] = this.handPoints[i * 2 + 1]!;
      }
    }
    this.occluder.update(this.maskPoints, visible, this.anchor.camera, this.viewWidth, this.viewHeight, HAND_MASK_DILATE);
  }

  /** Puntas de pulgar e índice en pantalla: el jugador ve en todo momento si sus dedos se detectan. */
  private updateFingers(now: number): void {
    const hand = this.gestures.state;
    const p = this.handPoints;
    const visible =
      !this.simulated &&
      !this.diagnostics.active &&
      hand.tracking !== 'lost' &&
      now - this.handPointsAt < HAND_MASK_MAX_AGE_MS * 2;
    // Landmark 4 = punta del pulgar, 8 = punta del índice.
    this.hud.setFingers(visible, p[8]!, p[9]!, p[16]!, p[17]!, hand.pinching);
  }

  private updateMusic(now: number): void {
    let mood: MusicMood = 'menu';
    if (this.state === 'playing') {
      const s = this.session;
      if (s.phase === 'practice' || s.phase === 'intro') mood = 'calm';
      else if (s.phase !== 'combat') mood = 'off';
      else if (s.timeLeft <= URGENT_SECONDS) mood = 'last';
      else mood = s.wave === 0 ? 'wave1' : s.wave === 1 ? 'wave2' : 'final';
    } else if (this.state === 'result') {
      mood = now - this.resultAt > RESULT_MUSIC_DELAY_MS ? 'menu' : 'off';
    }
    this.music.setMood(mood);
    this.music.setPaused(this.paused);
  }

  // ───────────────────────── Bucle principal ─────────────────────────

  private readonly frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    const dtMs = Math.min(now - this.lastFrameMs, MAX_FRAME_MS);
    this.lastFrameMs = now;
    if (this.state !== 'prepare' && this.state !== 'playing' && this.state !== 'result') return;
    const dt = dtMs / 1000;
    this.metrics.frame(now, dtMs);

    if (this.simHand) {
      const simulated = this.simHand.poll(now, this.viewHeight);
      if (simulated) this.gestures.pushSample(simulated);
    }
    this.gestures.tick(now);
    const hand = this.gestures.state;
    if (hand.seq !== this.lastSeq) {
      this.lastSeq = hand.seq;
      if (!this.simulated) this.metrics.latency(now - hand.sampleT);
    }
    const tracking = hand.tracking !== 'lost';
    if (this.wasTracking && !tracking) {
      this.metrics.counters.trackingLosses++;
      if (this.state === 'playing') this.sfx.trackingLost();
    }
    this.wasTracking = tracking;

    // Con la cámara caída el juego se congela: ni cronómetro ni enemigos avanzan.
    const frozen = this.cameraDown;
    if (this.state === 'playing') {
      if (!frozen) this.updatePlaying(dt, dtMs, now);
    } else {
      this.grab.update(dt, now, false);
      if (!frozen) {
        this.world.update(dt);
        this.updateConfirm(dtMs, now);
      }
      if (this.state === 'prepare') this.updateScan(now);
    }
    if (!frozen) this.watchAnchor(now);
    this.gestures.clearEvents();
    this.updateMusic(now);
    // Sin sitio donde colocarla (buscando la hoja, o el móvil se movió), la arena no se dibuja.
    this.renderer.root.visible = this.anchor.ready && !this.anchorLost;
    this.updateOccluder(now);
    this.updateFingers(now);

    this.arenaView.setLives(this.session.lives);
    this.arenaView.update(dt);
    this.effects.update(dt);
    const gremlins = this.world.gremlins;
    for (let i = 0; i < gremlins.length; i++) {
      const g = gremlins[i]!;
      this.gremlinViews[i]!.sync(
        g,
        dt,
        this.grab.hovered === g,
        this.grab.aimTarget === g,
        this.grab.lift,
        this.grab.cursorValid,
        this.grab.cursor.x,
        this.grab.cursor.y,
      );
    }
    this.cursorView.sync(hand, this.grab, dt);
    this.renderer.render(this.anchor.camera);

    this.updateHud();
    if (this.diagnostics.active) {
      this.diagnostics.update(now, this.metrics, this.gestures, {
        camera: this.simulated
          ? 'simulada'
          : `${this.camera.width}×${this.camera.height} ${this.camera.facing}${this.mirrored ? ' espejo' : ''}`,
        delegate: this.simulated ? '—' : this.tracker.delegate,
        qualityTier: this.qualityTier,
        anchorMode: this.describeAnchor(),
        extendedFingers: this.features.extendedFingers,
      });
    }
  };

  /** Ayuda cuando la cámara no puede ver bien la mano: poca luz o mano demasiado pequeña en la imagen. */
  private visionHint(): string {
    if (this.simulated) return '';
    const hand = this.gestures.state;
    const G = CONFIG.gesture;
    if (hand.tracking === 'lost') {
      const light = this.motion?.brightness(this.camera.video, performance.now()) ?? 255;
      return light < G.darkScene ? 'Falta luz: enciende una lámpara para que se vean bien los dedos' : '';
    }
    const size = this.features.handSize;
    if (hand.tracking === 'ok' && !this.grab.held && size > 0 && size < G.smallHandSize) {
      return 'Acerca la mano a la cámara: se ve muy pequeña';
    }
    return '';
  }

  private describeAnchor(): string {
    if (this.anchor.mode === 'overlay') return 'superpuesta';
    if (this.anchor.mode === 'surface') {
      const still = this.motion ? ` · quieto ${this.motion.correlation.toFixed(2)}` : '';
      return `sin hoja · ${this.placing ? 'colocando' : 'fijada'} · incl ${this.settings.arenaTiltDeg}°${still}`;
    }
    const t = this.tableAnchor;
    if (!t.ready) return 'mesa · buscando hoja';
    const still = this.motion ? ` · quieto ${this.motion.correlation.toFixed(2)}` : '';
    return `mesa · r ${(t.radiusMeters * 100).toFixed(0)} cm · alt ${(t.heightMeters * 100).toFixed(0)} cm · f ${t.focalPx.toFixed(0)} px · err ${t.poseErrorPx.toFixed(1)} px${still}`;
  }

  private updatePlaying(dt: number, dtMs: number, now: number): void {
    this.watchQuality(dtMs);
    if (this.anchorLost) this.recoverAnchor(now);
    this.updatePause();
    if (this.paused) {
      // En pausa nada avanza: ni cronómetro, ni enemigos, ni puntuación.
      this.grab.update(dt, now, false);
      return;
    }
    this.grab.update(dt, now, !this.session.finished);
    if (now >= this.effects.hitStopUntil) {
      this.world.update(dt);
      this.session.update(dt, this.grab.cursor.x, this.grab.cursor.y, this.grab.cursorValid);
    }
    const s = this.session;
    if (s.phase === 'combat' && s.wave !== this.shownWave) {
      this.shownWave = s.wave;
      const wave = CONFIG.waves[s.wave]!;
      this.hud.showWave(wave.title, wave.subtitle);
      if (s.wave === 0) this.sfx.alert();
      else this.sfx.wave();
    }
    if (this.session.finished) {
      this.finishTimer += dt;
      if (this.finishTimer >= FINISH_DELAY_SECONDS) this.finishSession();
    }
  }

  /**
   * Pausa de recuperación: solo si la mano falta varios segundos en pleno combate.
   * Las ausencias breves no pausan, y se reanuda en cuanto la mano vuelve a verse estable.
   */
  private updatePause(): void {
    const hand = this.gestures.state;
    if (this.anchorLost) {
      // Sin arena no se juega, sea cual sea la fase: nada avanza hasta recolocarla.
      this.paused = true;
      this.hud.setPaused(true, this.anchor.mode === 'table' ? 'anchor' : 'surface');
      return;
    }
    if (this.session.phase !== 'combat') {
      this.paused = false;
    } else if (!this.paused) {
      if (hand.tracking === 'lost' && hand.absentMs > CONFIG.match.pauseAfterMs) {
        this.paused = true;
        this.grab.cancel();
      }
    } else if (hand.tracking === 'ok' && hand.stable) {
      this.paused = false;
    }
    this.hud.setPaused(this.paused, 'hand');
  }

  /** Menús: palma abierta mantenida sobre el núcleo = empezar / repetir. */
  private updateConfirm(dtMs: number, now: number): void {
    const hand = this.gestures.state;
    this.anchor.arenaToScreen(0, 0, 0, this.corePx);
    const radius = CONFIG.gesture.confirmZoneFraction * Math.min(this.viewWidth, this.viewHeight);
    const inZone =
      Math.hypot(hand.palmX - this.corePx.x, hand.palmY - this.corePx.y) <= radius * CONFIRM_ZONE_TOLERANCE;
    // Sin arena colocada y fijada no hay núcleo sobre el que poner la palma.
    const ready = this.arenaFixed;
    const active = ready && hand.tracking === 'ok' && hand.stable && hand.openPalm && inZone;
    const fired = this.confirm.update(dtMs, now, active);
    this.hud.setConfirmVisible(ready);
    this.hud.setConfirm(this.corePx.x, this.corePx.y, radius, this.confirm.progress);
    if (fired) this.startSession();
  }

  private updateHud(): void {
    const hand = this.gestures.state;
    const lost = hand.tracking === 'lost';
    this.hud.setHand(hand.tracking);
    const ready = this.arenaFixed;
    this.hud.setAnchorLabel(ready || this.anchor.mode === 'overlay' ? this.anchor.label : 'Colocando la arena…');
    this.hud.setCalibrationVisible(ready);

    let banner = '';
    if (this.cameraDown) banner = 'Cámara interrumpida · reconectando…';
    else if (this.simulated) banner = 'Simulación con ratón · solo desarrollo';
    else if (performance.now() < this.bannerUntil) banner = this.bannerText;
    else if (this.state !== 'result' && this.viewHeight > this.viewWidth) {
      banner = 'Mejor en horizontal: gira el móvil';
    }
    this.hud.setBanner(banner);

    let hint = '';
    let tutorialStep = 0;
    let tutorialIcon = '';
    let tutorialText = '';
    if (this.state === 'playing') {
      const s = this.session;
      const handMissing = lost && hand.absentMs > CONFIG.gesture.absentHintMs;
      this.hud.setCombo(s.combo, s.multiplier, s.comboFraction);
      if (s.phase === 'practice' || s.phase === 'intro') {
        this.hud.setMatchInfo('Práctica', null, CONFIG.match.lives, '', false);
        // Sin mano, la ayuda de "acerca la mano" sustituye a la tarjeta del tutorial.
        if (handMissing) {
          tutorialStep = 0;
        } else if (s.phase === 'intro') {
          tutorialStep = 3;
          tutorialIcon = '🛡️';
          tutorialText = '¡Defiende el núcleo! Que ningún gremlin lo toque';
        } else if (this.tutorial === 'grab') {
          tutorialStep = 1;
          tutorialIcon = '🤏';
          tutorialText = 'Atrapa un gremlin: junta pulgar e índice sobre él';
        } else {
          tutorialStep = 2;
          tutorialIcon = '💥';
          if (this.grab.held) tutorialText = 'Mueve la mano hacia otro gremlin y abre los dedos';
          else if (this.droppedSlow) tutorialText = 'Atrápalo otra vez y abre los dedos con la mano en movimiento';
          else if (this.tutorial === 'hit') tutorialText = '¡Casi! Atrapa uno y lánzalo contra otro gremlin';
          else tutorialText = 'Lánzalo contra otro gremlin';
        }
      } else {
        const seconds = Math.ceil(s.timeLeft);
        const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
        this.hud.setMatchInfo(
          s.score.toLocaleString('es'),
          s.lives,
          CONFIG.match.lives,
          clock,
          seconds <= URGENT_SECONDS,
        );
      }
      const now = performance.now();
      const vision = this.visionHint();
      if (this.paused) hint = '';
      else if (handMissing) hint = vision || 'Acerca la mano a la arena';
      else if (vision) hint = vision;
      else if (tutorialStep > 0) hint = '';
      else if (now < this.kindHintUntil) hint = this.kindHint;
      else if (now < this.combatHintUntil) hint = '¡Defiende el núcleo!';
    } else if (ready) {
      const vision = this.visionHint();
      if (vision) hint = vision;
      else if (lost) hint = 'Mete una mano en la imagen';
      else if (this.state === 'prepare') hint = 'Para empezar: palma abierta sobre el núcleo';
    }
    this.hud.setTutorial(tutorialStep, TUTORIAL_STEPS, tutorialIcon, tutorialText);
    this.hud.setHint(hint);
  }

  // ───────────────────────── Reacciones a eventos de juego ─────────────────────────

  private readonly grabListener: GrabListener = {
    onHoverChange: (g: Gremlin | null) => {
      if (g) this.sfx.hover();
    },
    onGrab: (g: Gremlin) => {
      const c = this.metrics.counters;
      c.pinches++;
      c.grabs++;
      this.effects.grab(g.x, g.y);
      this.sfx.grab();
      this.vibrate(HAPTIC_GRAB_MS);
      if (this.tutorial === 'grab') {
        this.tutorial = 'throw';
        this.sfx.stepDone();
      }
    },
    onMiss: () => {
      const c = this.metrics.counters;
      c.pinches++;
      c.misses++;
      this.sfx.miss();
    },
    // No cuenta como agarre fallido: el pellizco fue correcto, el enemigo no se puede levantar.
    onTooHeavy: (g: Gremlin) => {
      this.world.rattle(g);
      this.effects.tooHeavy(g.x, g.y);
      this.sfx.tooHeavy();
    },
    onChargeFull: () => this.sfx.chargeFull(),
    onThrow: (g: Gremlin, handSpeed: number, launchSpeed: number) => {
      this.metrics.counters.throws++;
      this.metrics.lastRelease = `mano ${handSpeed.toFixed(1)} u/s → lanzado a ${launchSpeed.toFixed(1)} u/s`;
      this.effects.throwTrail(g.x, g.y);
      this.sfx.throwWhoosh(g.charge);
      if (g.kind === 'bomb') this.sfx.fuse();
      this.droppedSlow = false;
      if (this.tutorial === 'throw') this.tutorial = 'hit';
    },
    onDrop: (_g: Gremlin, reason: DropReason, handSpeed: number) => {
      const c = this.metrics.counters;
      if (reason === 'slow') {
        c.dropsSlow++;
        this.droppedSlow = true;
        this.metrics.lastRelease = `mano ${handSpeed.toFixed(1)} u/s → soltado (mínimo ${CONFIG.throwing.minSpeed})`;
        this.sfx.drop();
      } else if (reason === 'lost') {
        c.dropsLost++;
        this.metrics.lastRelease = 'mano perdida → soltado sin impulso';
        this.sfx.drop();
      }
    },
  };

  private readonly worldListener: WorldListener = {
    onSpawn: (g: Gremlin) => {
      this.arenaView.portalPulseAt(g.x, g.y);
      // La primera vez que aparece un tipo nuevo en la partida se explica qué hacer con él.
      if (this.state !== 'playing' || g.behavior !== 'attack') return;
      if (g.kind === 'bomb' && !this.seenBomb) {
        this.seenBomb = true;
        this.showKindHint(KIND_HINTS.bomb);
      } else if (g.kind === 'tank' && !this.seenTank) {
        this.seenTank = true;
        this.showKindHint(KIND_HINTS.tank);
      }
    },
    onImpact: (_projectile: Gremlin, victim: Gremlin, _speed: number, killed: boolean) => {
      if (this.state !== 'playing') return;
      this.metrics.counters.hits++;
      const wasPractice = this.session.phase === 'practice';
      this.scoreHit(victim, killed);
      this.sfx.hit(Math.max(1, this.session.combo));
      this.vibrate(HAPTIC_HIT_MS);
      this.tutorial = 'done';
      if (wasPractice) {
        // Primer golpe conseguido: termina la práctica y se anuncia la partida de verdad.
        this.practiceDone = true;
        this.sfx.stepDone();
      }
    },
    onExplosion: (bomb: Gremlin, hits: number, thrown: boolean) => {
      this.metrics.counters.explosions++;
      this.effects.explosion(bomb.x, bomb.y, CONFIG.bomb.blastRadius + bomb.radius, performance.now());
      this.sfx.explosion();
      this.vibrate(HAPTIC_BLAST_MS);
      // Un Bomb lanzado que alcanza a alguien es munición gastada: puntúa sin multiplicador.
      if (this.state === 'playing' && thrown && hits > 0) {
        const points = this.session.registerSpent('bomb');
        if (points > 0) this.effects.popup(`+${points}`, bomb.x, bomb.y + POPUP_OFFSET, '');
      }
    },
    onBlast: (_bomb: Gremlin, victim: Gremlin, killed: boolean) => {
      if (this.state !== 'playing') return;
      this.scoreHit(victim, killed);
    },
    onWallBounce: (g: Gremlin) => {
      this.effects.wall(g.x, g.y);
      this.sfx.wall();
    },
    onSettle: () => undefined,
    onSpent: (g: Gremlin) => {
      if (this.state !== 'playing') return;
      this.effects.spent(g.x, g.y, g.kind, this.session.registerSpent(g.kind));
    },
    onCoreReached: () => {
      if (this.state !== 'playing' || !this.session.registerCoreHit()) return;
      this.arenaView.hit();
      this.effects.coreHit();
      this.sfx.coreHit();
      this.vibrate(HAPTIC_CORE_MS);
    },
    onDefeated: () => undefined,
  };

  /** Puntúa un impacto del jugador (golpe o explosión) y lanza su respuesta visual y sonora. */
  private scoreHit(victim: Gremlin, killed: boolean): void {
    const points = this.session.registerHit(victim.kind, killed);
    const now = performance.now();
    if (!killed) {
      this.effects.armorHit(victim.x, victim.y, now);
      this.sfx.armorHit();
      return;
    }
    // El texto de puntos de un Bomb se desplaza para no quedar bajo el "¡BUM!" de su explosión.
    const z = victim.kind === 'bomb' ? victim.y + POPUP_OFFSET : victim.y;
    this.effects.defeat(victim.x, z, victim.kind, this.session.multiplier, points, now);
    if (victim.kind === 'tank') this.sfx.tankBreak();
  }

  private showKindHint(text: string): void {
    this.kindHint = text;
    this.kindHintUntil = performance.now() + KIND_HINT_MS;
  }

  private vibrate(ms: number): void {
    if (this.settings.reduceEffects) return;
    try {
      navigator.vibrate?.(ms);
    } catch {
      // Vibración no disponible (iOS): se ignora.
    }
  }

  /** Acceso de solo lectura para las pruebas automáticas y la depuración en consola. */
  private exposeDebugHandle(): void {
    if (!import.meta.env.DEV && !this.simulated && !this.query.has('diag')) return;
    const screen: Vec2 = { x: 0, y: 0 };
    (window as unknown as Record<string, unknown>).__gremlinRush = {
      state: () => this.state,
      metrics: this.metrics,
      session: this.session,
      hand: this.gestures.state,
      delegate: () => this.tracker.delegate,
      core: () => ({ ...this.anchor.arenaToScreen(0, 0, 0, screen) }),
      anchor: () => ({
        mode: this.anchor.mode,
        ready: this.anchor.ready,
        fixed: this.arenaFixed,
        placing: this.placing,
        lost: this.anchorLost,
        surface: { x: this.surfaceAnchor.centerX, y: this.surfaceAnchor.centerY },
        radiusCm: this.tableAnchor.radiusMeters * 100,
        heightCm: this.tableAnchor.heightMeters * 100,
        focalPx: this.tableAnchor.focalPx,
        errorPx: this.tableAnchor.poseErrorPx,
        mirrored: this.mirrored,
        view: { width: this.viewWidth, height: this.viewHeight },
        video: { width: this.camera.width, height: this.camera.height },
      }),
      scan: () => ({
        state: this.tableSetup.current,
        found: this.scanner?.found ?? false,
        stable: this.scanner?.stable ?? false,
        corners: this.scanner ? Array.from(this.scanner.corners) : [],
      }),
      setup: this.tableSetup,
      useAnchor: (mode: 'table' | 'surface') => this.useAnchor(mode),
      /** Simula que el móvil se movió (la vigilancia real compara la imagen con la del anclaje). */
      loseAnchor: () => this.onAnchorLost(performance.now()),
      /** Solo pruebas sin mano simulada: empieza la partida como si se hubiera hecho el gesto. */
      startMatch: () => this.startSession(),
      motion: () => this.motion?.correlation ?? 1,
      gremlins: () =>
        this.world.gremlins
          .filter((g) => g.state !== 'inactive')
          .map((g) => ({
            id: g.id,
            kind: g.kind,
            hp: g.hp,
            state: g.state,
            ...this.anchor.arenaToScreen(g.x, CONFIG.arena.cursorPlaneY, g.y, screen),
          })),
    };
  }
}
