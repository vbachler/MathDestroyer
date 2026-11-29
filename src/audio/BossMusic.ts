import { FLOOR, clamp01, driveCurve } from './dsp';
import type { Buffers } from './dsp';

/** Tempo of the boss fight, bpm; the grid is 16th notes. */
const BPM = 132;
const STEP = 60 / BPM / 4;
const TICK_MS = 25;
const LOOKAHEAD = 0.15;
/** Kick on the beats plus a push before the bar line; low tom on the backbeat. */
const KICK = new Set([0, 4, 8, 11, 12, 14]);
const TOM = new Set([4, 12]);
/** Bass ostinato in D phrygian, one note per 8th (two bars, Hz): D1 D1 D2 D1 Eb1 D1 F1 C1 ... */
const BASS = [36.71, 36.71, 73.42, 36.71, 38.89, 36.71, 43.65, 32.7, 36.71, 36.71, 73.42, 36.71, 38.89, 43.65, 38.89, 32.7];
/** Rising pad: D3 + A3 + Eb4 (a tense cluster), its low-pass climbing over 8 bars, then again. */
const PAD = [146.83, 220, 311.13];
const PAD_BARS = 8;

/**
 * Boss fight music for the 'boss' ambience: driving and darker than the battle bed. Pounding low
 * drums at 132 bpm, a distorted bass ostinato, an alarm pulse every two bars and rising tension
 * pads. `setTarget(level)` >= 0.5 (enrage) adds a fast hi-hat layer. Notes are placed ahead on
 * the AudioContext clock; one-shot nodes disconnect when they end.
 */
export class BossMusic {
  private readonly ctx: BaseAudioContext;
  private readonly out: GainNode;
  private readonly buffers: Buffers;
  private readonly bassOsc: OscillatorNode;
  private readonly bassEnv: GainNode;
  private readonly bassLp: BiquadFilterNode;
  private readonly padLp: BiquadFilterNode;
  private readonly padOscs: OscillatorNode[];
  private readonly hatGain: GainNode;
  private readonly nodes: AudioNode[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private nextStep: number;
  private step = 0;
  private target = 0;

  constructor(ctx: BaseAudioContext, dest: AudioNode, reverb: AudioNode, buffers: Buffers) {
    this.ctx = ctx;
    this.buffers = buffers;
    const keep = <T extends AudioNode>(n: T): T => { this.nodes.push(n); return n; };
    const t = ctx.currentTime + 0.05;

    this.out = keep(ctx.createGain());
    this.out.gain.setValueAtTime(0, t);
    this.out.gain.linearRampToValueAtTime(1, t + 1.5);
    this.out.connect(dest);
    const wet = keep(ctx.createGain());
    wet.gain.value = 0.18;
    this.out.connect(wet).connect(reverb);

    // Bass: saw -> drive -> low-pass -> per-note envelope.
    this.bassOsc = keep(ctx.createOscillator());
    this.bassOsc.type = 'sawtooth';
    this.bassOsc.frequency.value = BASS[0];
    const shaper = keep(ctx.createWaveShaper());
    shaper.curve = driveCurve(3.5);
    this.bassLp = keep(ctx.createBiquadFilter());
    this.bassLp.type = 'lowpass';
    this.bassLp.frequency.value = 420;
    this.bassLp.Q.value = 4;
    this.bassEnv = keep(ctx.createGain());
    this.bassEnv.gain.value = 0;
    const bassLevel = keep(ctx.createGain());
    bassLevel.gain.value = 0.11;
    this.bassOsc.connect(shaper).connect(this.bassLp).connect(this.bassEnv).connect(bassLevel).connect(this.out);

    // Pad: three detuned saws, low-pass rising over PAD_BARS.
    this.padLp = keep(ctx.createBiquadFilter());
    this.padLp.type = 'lowpass';
    this.padLp.frequency.value = 200;
    this.padLp.Q.value = 6;
    const padLevel = keep(ctx.createGain());
    padLevel.gain.value = 0.028;
    this.padLp.connect(padLevel).connect(this.out);
    this.padOscs = PAD.flatMap((f) => [-7, 7].map((cents) => {
      const o = keep(ctx.createOscillator());
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = cents;
      o.connect(this.padLp);
      return o;
    }));

    // Hi-hat level (enrage layer), smoothed.
    this.hatGain = keep(ctx.createGain());
    this.hatGain.gain.value = 0;
    this.hatGain.connect(this.out);

    for (const o of [this.bassOsc, ...this.padOscs]) o.start(t);
    this.nextStep = t + 0.05;
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  /** 0 = normal fight, 1 = enraged (hi-hat layer). */
  setTarget(level: number): void {
    this.target = Number.isFinite(level) ? clamp01(level) : 0;
  }

  stop(fade = 0.5): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    try {
      const now = this.ctx.currentTime;
      this.out.gain.cancelScheduledValues(now);
      this.out.gain.setValueAtTime(this.out.gain.value, now);
      this.out.gain.linearRampToValueAtTime(0, now + fade);
      for (const o of [this.bassOsc, ...this.padOscs]) o.stop(now + fade + 0.05);
      this.bassOsc.onended = () => {
        for (const n of this.nodes) {
          try { n.disconnect(); } catch { /* ignore */ }
        }
        this.nodes.length = 0;
      };
    } catch {
      // ignore
    }
  }

  private tick(): void {
    try {
      const now = this.ctx.currentTime;
      this.hatGain.gain.setTargetAtTime(this.target >= 0.5 ? 1 : 0, now, 0.3);
      if (this.nextStep < now) this.nextStep = now + 0.02;
      while (this.nextStep < now + LOOKAHEAD) {
        this.schedule(this.nextStep, this.step);
        this.step++;
        this.nextStep += STEP;
      }
    } catch {
      // ignore
    }
  }

  private schedule(t: number, n: number): void {
    const s = n % 16;
    const bar = Math.floor(n / 16);
    if (KICK.has(s)) this.kick(t, s % 4 === 0 ? 1 : 0.7);
    if (TOM.has(s)) this.tom(t);
    if (s % 2 === 0) this.bass(t, BASS[((bar % 2) * 8 + s / 2) % BASS.length]);
    if (s === 0 && bar % 2 === 0) this.alarm(t);
    if (s === 0 && bar % PAD_BARS === 0) {
      const f = this.padLp.frequency;
      f.cancelScheduledValues(t);
      f.setValueAtTime(200, t);
      f.exponentialRampToValueAtTime(2400, t + STEP * 16 * PAD_BARS - 0.05);
    }
    this.hat(t, s % 2 === 1 ? 1 : 0.55);
  }

  /** One-shot nodes into `dest`, released when the source ends. */
  private oneShot(src: AudioScheduledSourceNode, chain: AudioNode[], start: number, end: number, dest: AudioNode = this.out): void {
    let prev: AudioNode = src;
    for (const node of chain) prev = prev.connect(node);
    prev.connect(dest);
    src.onended = () => {
      for (const node of [src, ...chain]) {
        try { node.disconnect(); } catch { /* ignore */ }
      }
    };
    src.start(start);
    src.stop(end);
  }

  /** Low pounding kick: sine 120 -> 42 Hz with a short click. */
  private kick(t: number, accent: number): void {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.14);
    const g = ctx.createGain();
    g.gain.setValueAtTime(FLOOR, t);
    g.gain.linearRampToValueAtTime(0.55 * accent, t + 0.004);
    g.gain.exponentialRampToValueAtTime(FLOOR, t + 0.32);
    this.oneShot(o, [g], t, t + 0.34);
  }

  /** War-drum tom: band-passed brown noise thump plus a falling sine. */
  private tom(t: number): void {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(95, t);
    o.frequency.exponentialRampToValueAtTime(58, t + 0.2);
    const g = ctx.createGain();
    g.gain.setValueAtTime(FLOOR, t);
    g.gain.linearRampToValueAtTime(0.3, t + 0.006);
    g.gain.exponentialRampToValueAtTime(FLOOR, t + 0.36);
    this.oneShot(o, [g], t, t + 0.38);
    const nz = ctx.createBufferSource();
    nz.buffer = this.buffers.white;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 900;
    bp.Q.value = 0.9;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(FLOOR, t);
    ng.gain.linearRampToValueAtTime(0.09, t + 0.003);
    ng.gain.exponentialRampToValueAtTime(FLOOR, t + 0.16);
    this.oneShot(nz, [bp, ng], t, t + 0.18);
  }

  private bass(t: number, f: number): void {
    this.bassOsc.frequency.setValueAtTime(f, t);
    const g = this.bassEnv.gain;
    g.setValueAtTime(FLOOR, t);
    g.linearRampToValueAtTime(1, t + 0.008);
    g.exponentialRampToValueAtTime(0.25, t + STEP * 1.6);
    this.bassLp.frequency.setValueAtTime(900, t);
    this.bassLp.frequency.exponentialRampToValueAtTime(300, t + STEP * 1.8);
  }

  /** Quiet two-tone alarm pulse (square, band-passed), far away. */
  private alarm(t: number): void {
    const ctx = this.ctx;
    for (const [dt, f] of [[0, 880], [STEP * 2, 660]] as const) {
      const o = ctx.createOscillator();
      o.type = 'square';
      o.frequency.value = f;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = f;
      bp.Q.value = 3;
      const g = ctx.createGain();
      const s = t + dt;
      g.gain.setValueAtTime(FLOOR, s);
      g.gain.linearRampToValueAtTime(0.035, s + 0.02);
      g.gain.setValueAtTime(0.035, s + STEP * 1.5);
      g.gain.exponentialRampToValueAtTime(FLOOR, s + STEP * 1.9);
      this.oneShot(o, [bp, g], s, s + STEP * 2);
    }
  }

  /** Hi-hat tick into the enrage layer (silent until setTarget >= 0.5). */
  private hat(t: number, accent: number): void {
    if (this.target < 0.5 && this.hatGain.gain.value < 0.01) return;
    const ctx = this.ctx;
    const nz = ctx.createBufferSource();
    nz.buffer = this.buffers.white;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7000;
    const g = ctx.createGain();
    g.gain.setValueAtTime(FLOOR, t);
    g.gain.linearRampToValueAtTime(0.06 * accent, t + 0.002);
    g.gain.exponentialRampToValueAtTime(FLOOR, t + 0.05);
    this.oneShot(nz, [hp, g], t, t + 0.06, this.hatGain);
  }
}
