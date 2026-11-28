import { CONFIG } from '../config/gameConfig';

/**
 * Ambiente musical de la partida. Cada nivel suma capas sobre el anterior:
 *  menu   → acordes suaves y arpegio lento (preparación y resultados)
 *  calm   → + bajo (práctica)
 *  wave1  → + bombo y charles (oleada 1)
 *  wave2  → + caja y arpegio rápido (oleada 2)
 *  final  → + melodía, más tempo (oleada final)
 *  last   → + tensión y aún más tempo (últimos segundos)
 */
export type MusicMood = 'off' | 'menu' | 'calm' | 'wave1' | 'wave2' | 'final' | 'last';

const LEVEL: Record<MusicMood, number> = { off: -1, menu: 0, calm: 1, wave1: 2, wave2: 3, final: 4, last: 5 };
const TEMPO: Record<MusicMood, number> = { off: 100, menu: 96, calm: 104, wave1: 112, wave2: 120, final: 128, last: 138 };

const STEPS_PER_BAR = 16;
const BARS = 4;
const LOOKAHEAD_S = 0.12;
const TICK_MS = 25;
const NOISE_SECONDS = 1;
const PAUSED_CUTOFF = 650;
const OPEN_CUTOFF = 16000;

/** La menor: Am – F – C – G (i–VI–III–VII), un compás cada uno. Notas MIDI. */
const CHORDS = [
  [57, 60, 64],
  [53, 57, 60],
  [48, 52, 55],
  [55, 59, 62],
] as const;
const BASS_ROOTS = [45, 41, 48, 43] as const;
const BASS_STEPS = new Set([0, 3, 6, 8, 10, 11, 14]);
/** Melodía de 2 compases sobre la pentatónica (−1 = silencio), en corcheas. */
const LEAD = [69, -1, 72, 74, 76, -1, 74, 72, 69, -1, 67, 69, 72, -1, -1, -1] as const;
const ARP_PATTERN = [0, 1, 2, 1, 0, 2, 1, 2] as const;

const midiToHz = (m: number): number => 440 * 2 ** ((m - 69) / 12);

/**
 * Secuenciador con programación anticipada (patrón "lookahead"): un temporizador corto programa en el
 * reloj de audio las notas de los próximos ~120 ms, así el ritmo no depende de los fotogramas.
 * Todo se sintetiza con osciladores y ruido: sin archivos ni licencias.
 */
export class Music {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private noise: AudioBuffer | null = null;
  private mood: MusicMood = 'off';
  private enabled = true;
  private paused = false;
  private hidden = false;
  private timer: number | null = null;
  private step = 0;
  private nextTime = 0;

  /** Conecta la música al contexto de audio ya desbloqueado por un gesto del usuario. */
  attach(ctx: AudioContext | null): void {
    if (!ctx || this.ctx === ctx) return;
    this.ctx = ctx;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = OPEN_CUTOFF;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(this.filter).connect(ctx.destination);
    const length = Math.floor(ctx.sampleRate * NOISE_SECONDS);
    this.noise = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    this.refresh();
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.refresh();
  }

  setMood(mood: MusicMood): void {
    if (mood === this.mood) return;
    this.mood = mood;
    this.refresh();
  }

  /** En pausa la música sigue, pero apagada y filtrada, como "a lo lejos". */
  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    if (!this.ctx || !this.filter) return;
    const now = this.ctx.currentTime;
    this.filter.frequency.cancelScheduledValues(now);
    this.filter.frequency.setTargetAtTime(paused ? PAUSED_CUTOFF : OPEN_CUTOFF, now, 0.15);
    this.refreshVolume();
  }

  /** Con la pestaña oculta los temporizadores se ralentizan: se detiene y se retoma al volver. */
  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    this.refresh();
  }

  private get playing(): boolean {
    return this.enabled && !this.hidden && this.mood !== 'off' && !!this.ctx;
  }

  private refresh(): void {
    this.refreshVolume();
    if (this.playing && this.timer === null && this.ctx) {
      this.step = 0;
      this.nextTime = this.ctx.currentTime + 0.05;
      this.timer = window.setInterval(() => this.schedule(), TICK_MS);
    } else if (!this.playing && this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  private refreshVolume(): void {
    if (!this.ctx || !this.out) return;
    const target = this.playing ? CONFIG.audio.musicVolume * (this.paused ? 0.5 : 1) : 0;
    const now = this.ctx.currentTime;
    this.out.gain.cancelScheduledValues(now);
    this.out.gain.setTargetAtTime(target, now, this.playing ? 0.3 : 0.12);
  }

  private schedule(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    // Si el reloj se adelantó mucho (pestaña congelada), se recoloca en vez de disparar notas atrasadas.
    if (this.nextTime < ctx.currentTime - 0.2) this.nextTime = ctx.currentTime + 0.05;
    while (this.nextTime < ctx.currentTime + LOOKAHEAD_S) {
      this.playStep(this.step, this.nextTime);
      this.nextTime += 60 / TEMPO[this.mood] / 4;
      this.step = (this.step + 1) % (STEPS_PER_BAR * BARS);
    }
  }

  private playStep(step: number, t: number): void {
    const level = LEVEL[this.mood];
    const bar = Math.floor(step / STEPS_PER_BAR);
    const s = step % STEPS_PER_BAR;
    const chord = CHORDS[bar]!;
    const sixteenth = 60 / TEMPO[this.mood] / 4;

    if (level <= 1 && s === 0) {
      for (const note of chord) this.voice(midiToHz(note), t, sixteenth * 15, 'triangle', 0.05, 0.25);
    }
    if (level >= 0 && level <= 2 && s % 4 === 0) {
      const note = chord[(s / 4) % chord.length]! + 12;
      this.voice(midiToHz(note), t, sixteenth * 3, 'sine', 0.07, 0.01);
    }
    if (level >= 1) {
      const root = BASS_ROOTS[bar]!;
      if (level === 1 ? s === 0 || s === 8 : BASS_STEPS.has(s)) {
        const octave = level >= 4 && s % 2 === 0 ? 12 : 0;
        this.bass(midiToHz(root + octave), t, sixteenth * (level === 1 ? 7 : 1.6));
      }
    }
    if (level >= 2) {
      if (s % 4 === 0 || (level >= 4 && s === 14)) this.kick(t);
      const hat = level >= 3 ? true : s % 4 === 2;
      if (hat) this.hat(t, s % 2 === 0 ? 0.05 : 0.03);
    }
    if (level >= 3) {
      if (s === 4 || s === 12) this.snare(t);
      const note = chord[ARP_PATTERN[s % ARP_PATTERN.length]!]! + (s >= 8 ? 24 : 12);
      this.voice(midiToHz(note), t, sixteenth * 0.9, 'square', 0.028, 0.004, 2400);
    }
    if (level >= 4 && s % 2 === 0) {
      const index = (bar % 2) * 8 + s / 2;
      const note = LEAD[index]!;
      if (note > 0) this.voice(midiToHz(note), t, sixteenth * 1.8, 'sawtooth', 0.035, 0.01, 1800);
    }
    if (level >= 5 && s % 2 === 1) {
      // Tensión: nota repetida aguda que sube un tono cada compás.
      this.voice(midiToHz(81 + bar * 2), t, sixteenth * 0.7, 'square', 0.02, 0.002, 3000);
    }
  }

  private voice(
    freq: number,
    t: number,
    seconds: number,
    type: OscillatorType,
    volume: number,
    attack: number,
    cutoff = 0,
  ): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + Math.max(0.004, attack));
    gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    if (cutoff > 0) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = cutoff;
      osc.connect(filter).connect(gain);
    } else {
      osc.connect(gain);
    }
    gain.connect(this.out!);
    osc.start(t);
    osc.stop(t + seconds + 0.05);
  }

  private bass(freq: number, t: number, seconds: number): void {
    this.voice(freq, t, seconds, 'square', 0.09, 0.005, 700);
    this.voice(freq / 2, t, seconds, 'sine', 0.12, 0.005);
  }

  private kick(t: number): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.18);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.5, t + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
    osc.connect(gain).connect(this.out!);
    osc.start(t);
    osc.stop(t + 0.3);
  }

  private noiseHit(t: number, seconds: number, type: BiquadFilterType, freq: number, volume: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    src.connect(filter).connect(gain).connect(this.out!);
    src.start(t, Math.random() * (NOISE_SECONDS - seconds - 0.01));
    src.stop(t + seconds + 0.02);
  }

  private hat(t: number, volume: number): void {
    this.noiseHit(t, 0.045, 'highpass', 7000, volume);
  }

  private snare(t: number): void {
    this.noiseHit(t, 0.16, 'bandpass', 1900, 0.16);
    this.voice(190, t, 0.1, 'triangle', 0.08, 0.002);
  }
}
