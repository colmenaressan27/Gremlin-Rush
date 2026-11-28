import { CONFIG } from '../config/gameConfig';

export type CameraErrorKind = 'insecure' | 'unsupported' | 'denied' | 'notfound' | 'busy' | 'unknown';

export class CameraError extends Error {
  constructor(
    readonly kind: CameraErrorKind,
    detail?: string,
  ) {
    super(detail ?? kind);
    this.name = 'CameraError';
  }
}

/** Nombres de cámara trasera (iOS y Android, en inglés y español). */
const BACK_CAMERA = /back|rear|trasera|posterior|environment|facing back/i;
/** Lentes secundarias o "virtuales" que combinan varias y cambian de zoom solas. */
const SECONDARY_LENS = /ultra|tele|dual|triple|doble|wide|gran angular|macro|desk|depth|profundidad/i;

function classify(err: unknown): CameraError {
  const name = err instanceof DOMException ? err.name : '';
  const detail = err instanceof Error ? err.message : String(err);
  if (name === 'NotAllowedError' || name === 'SecurityError') return new CameraError('denied', detail);
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return new CameraError('notfound', detail);
  if (name === 'NotReadableError' || name === 'AbortError') return new CameraError('busy', detail);
  return new CameraError('unknown', detail);
}

/**
 * Ciclo de vida de la cámara: un único flujo a la vez, procesado solo en este dispositivo.
 * No graba ni envía nada; al cerrar u ocultar la página se liberan las pistas.
 */
export class CameraFeed {
  /** Se invoca si el sistema corta la cámara (permiso revocado, otra app la toma, etc.). */
  onLost: (() => void) | null = null;

  private stream: MediaStream | null = null;
  private starting: Promise<void> | null = null;
  private autoMirror = false;
  private facingLabel = 'desconocida';
  private preferredDeviceId: string | null = null;
  private preferredFacing: 'environment' | 'user' | null = null;

  /**
   * Si la cámara trasera elegida es una combinación de lentes o una lente secundaria (por su nombre),
   * devuelve el id de la cámara trasera principal; si no, null. Solo cambia cuando el nombre lo deja claro.
   */
  private async mainBackCamera(track: MediaStreamTrack | undefined): Promise<string | null> {
    if (!track || !navigator.mediaDevices.enumerateDevices) return null;
    if (!SECONDARY_LENS.test(track.label)) return null;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const candidates = devices.filter(
        (d) => d.kind === 'videoinput' && BACK_CAMERA.test(d.label) && !SECONDARY_LENS.test(d.label),
      );
      // El nombre más corto suele ser la principal: «Back Camera» / «Cámara trasera».
      candidates.sort((a, b) => a.label.length - b.label.length);
      const main = candidates[0];
      return main && main.deviceId !== track.getSettings().deviceId ? main.deviceId : null;
    } catch {
      return null;
    }
  }

  constructor(readonly video: HTMLVideoElement) {
    video.playsInline = true;
    video.muted = true;
    window.addEventListener('pagehide', () => this.stop());
  }

  /** Arranca la cámara. Llamadas simultáneas comparten el mismo intento (nunca dos flujos). */
  start(facing: 'environment' | 'user'): Promise<void> {
    this.starting ??= this.open(facing).finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  /** Pide un flujo: con la cámara exacta de la vez anterior si se conoce, o por orientación. */
  private async request(facing: 'environment' | 'user', deviceId: string | null): Promise<MediaStream> {
    const base: MediaTrackConstraints = {
      width: { ideal: CONFIG.camera.idealWidth },
      height: { ideal: CONFIG.camera.idealHeight },
      frameRate: { ideal: CONFIG.camera.idealFps },
    };
    const video: MediaTrackConstraints = deviceId
      ? { ...base, deviceId: { exact: deviceId } }
      : { ...base, facingMode: { ideal: facing } };
    return navigator.mediaDevices.getUserMedia({ audio: false, video });
  }

  private async open(facing: 'environment' | 'user'): Promise<void> {
    this.stop();
    if (!window.isSecureContext) throw new CameraError('insecure');
    if (!navigator.mediaDevices?.getUserMedia) throw new CameraError('unsupported');

    // Misma cámara física que la vez anterior: al volver a activar la cámara la imagen no cambia
    // de lente ni de encuadre (en iPhone con varias cámaras traseras podía elegirse otra).
    const remembered = this.preferredFacing === facing ? this.preferredDeviceId : null;
    let stream: MediaStream;
    try {
      stream = await this.request(facing, remembered);
    } catch (err) {
      if (!remembered) throw classify(err);
      this.preferredDeviceId = null;
      try {
        stream = await this.request(facing, null);
      } catch (retryErr) {
        throw classify(retryErr);
      }
    }

    // La primera vez, si el sistema eligió una cámara "virtual" de varias lentes (cambia sola de
    // zoom, p. ej. a gran angular de cerca) o una secundaria, se cambia a la principal.
    if (!remembered && facing === 'environment') {
      const better = await this.mainBackCamera(stream.getVideoTracks()[0]);
      if (better) {
        for (const track of stream.getTracks()) track.stop();
        try {
          stream = await this.request(facing, better);
        } catch {
          stream = await this.request(facing, null).catch((e: unknown) => {
            throw classify(e);
          });
        }
      }
    }

    this.stream = stream;
    const track = stream.getVideoTracks()[0];
    if (!track) {
      this.stop();
      throw new CameraError('notfound');
    }
    track.addEventListener('ended', () => {
      if (this.stream === stream) {
        this.stop();
        this.onLost?.();
      }
    });

    const settings = track.getSettings();
    if (settings.deviceId) {
      this.preferredDeviceId = settings.deviceId;
      this.preferredFacing = facing;
    }
    const reported = settings.facingMode;
    // Una cámara que no declara ser trasera (webcam de PC, cámara frontal) se muestra en espejo.
    this.autoMirror = reported !== 'environment';
    this.facingLabel = reported ?? 'sin declarar';

    this.video.srcObject = stream;
    try {
      await this.video.play();
      if (this.video.videoWidth === 0) {
        await new Promise<void>((resolve) =>
          this.video.addEventListener('loadedmetadata', () => resolve(), { once: true }),
        );
      }
    } catch (err) {
      this.stop();
      throw classify(err);
    }
  }

  stop(): void {
    if (!this.stream) return;
    for (const track of this.stream.getTracks()) track.stop();
    this.stream = null;
    this.video.srcObject = null;
  }

  get active(): boolean {
    const track = this.stream?.getVideoTracks()[0];
    return !!track && track.readyState === 'live';
  }

  get mirroredByDefault(): boolean {
    return this.autoMirror;
  }

  get facing(): string {
    return this.facingLabel;
  }

  get width(): number {
    return this.video.videoWidth;
  }

  get height(): number {
    return this.video.videoHeight;
  }
}
