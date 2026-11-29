import Phaser from 'phaser';
import { COLORS, DEPTH, GAME_HEIGHT, GAME_WIDTH } from '../ui/theme';
import { sparks } from './BattleFx';
import type { BossShip } from './BossShip';
import { TEX } from './textures';

/**
 * v14 warlord arrival (rift jump): every tunable of the sequence. Times in seconds from the start
 * of the boss wave; "after" times count from the emerge.
 */
export const ARRIVAL = {
  /** The rift starts to grow (before: a flickering point of light). */
  growFromSec: 0.5,
  /** The ship bursts out (normal warlords / the final boss). */
  emergeSec: 7.5,
  emergeSecFinal: 9.2,
  /** WARNING banner + name, then taunt, intro line and boss music. */
  bannerAfterSec: 0.8,
  /** The scene ends the intro (endBossIntro) this long after the emerge. */
  endAfterSec: 3.5,
  /** Full rift radius (px) and its perspective squash (the rift is a disc seen at an angle). */
  radius: 300,
  radiusFinal: 360,
  squash: 0.58,
  /** Spiral arms per set. */
  arms: 5,
  /** Star/debris particles pulled in. */
  particles: 120,
  /** Emerge: flash, scale-in with overshoot, rift collapse, motion trail. */
  flashMs: 120,
  emergeMs: 700,
  emergeFrom: 0.15,
  overshoot: 1.9,
  collapseMs: 600,
  trailEveryMs: 40,
  trailCount: 11,
  /** Camera shake intensity at the end of the growth, and the emerge kick. */
  shakeMax: 0.005,
  shakeEmerge: 0.02,
  /** Barrel distortion swing (amount = 1 +- this) at the end of the growth. */
  barrelMax: 0.11,
} as const;

/** Emerge time of a warlord's arrival (s). */
export function arrivalEmergeSec(final: boolean): number {
  return final ? ARRIVAL.emergeSecFinal : ARRIVAL.emergeSec;
}

export interface BossArrivalOptions {
  color: number;
  final: boolean;
  /** Background image pulsed in scale when camera post FX are unavailable (null: camera zoom pulse). */
  backdrop: Phaser.GameObjects.Image | null;
  /** onEmergeLead fires this long before the emerge (the sound's lead-in rush). */
  leadSec: number;
  onEmergeLead?: () => void;
  onEmerge?: () => void;
  onDone?: () => void;
}

const ARM_TEX = 'rift_arm';
const SWIRL_TEX = 'rift_swirl';
const HOLE_TEX = 'rift_hole';
const STREAK_TEX = 'rift_streak';
/** Radius of the spiral in the arm/swirl textures (512 px, centre 256). */
const ARM_R = 250;
const TAU = Math.PI * 2;

interface Particle {
  img: Phaser.GameObjects.Image;
  a: number;
  r: number;
  r0: number;
  age: number;
  vr: number;
  alive: boolean;
}

interface Bolt {
  pts: number[];
  born: number;
  life: number;
  width: number;
}

const rnd = (a: number, b: number): number => a + Math.random() * (b - a);

/**
 * The warlord tears out of a rift: a flickering point grows into a swirling anomaly (layered
 * additive spiral arms in the faction colour with white cores, a faint accretion swirl, counter-
 * rotating dashed rings, an event-horizon rim around a deepening dark core, crackling lightning,
 * stars and debris pulled in and stretched), space bends (camera barrel FX, or a backdrop scale
 * pulse), the shake ramps and the red edge pulses faster. At the emerge: white flash, shockwaves,
 * speed lines, heavy shake, and the boss scales out of the rift with an overshoot and a motion
 * trail while the rift implodes into it. Drives itself from the scene's update; destroys itself
 * when done (or with the scene).
 */
export class BossArrival {
  readonly emergeSec: number;
  /** Big lightning strikes, seconds from the start (the rift sound crackles at the same times). */
  readonly strikes: readonly number[];
  private readonly scene: Phaser.Scene;
  private readonly x: number;
  private readonly y: number;
  private readonly boss: BossShip;
  private readonly opts: BossArrivalOptions;
  private readonly color: number;
  private readonly hot: number;
  private readonly R: number;
  private readonly root: Phaser.GameObjects.Container;
  private readonly disc: Phaser.GameObjects.Container;
  private readonly halo: Phaser.GameObjects.Image;
  private readonly swirl: Phaser.GameObjects.Image;
  private readonly bigArms: Phaser.GameObjects.Image[] = [];
  private readonly outerArms: Phaser.GameObjects.Image[] = [];
  private readonly innerArms: Phaser.GameObjects.Image[] = [];
  private readonly hole: Phaser.GameObjects.Image;
  private readonly rings: Phaser.GameObjects.Graphics;
  private readonly bolts: Phaser.GameObjects.Graphics;
  private readonly strikeGlows: Phaser.GameObjects.Image[] = [];
  private readonly point: Phaser.GameObjects.Image;
  private readonly parts: Particle[] = [];
  private readonly edge: Phaser.GameObjects.Image;
  private barrel: Phaser.FX.Barrel | null = null;
  private readonly backdropScale: number;
  private boltList: Bolt[] = [];
  private clock = 0;
  private rot = 0;
  private ringRot = 0;
  private pulsePhase = 0;
  private barrelPhase = 0;
  private shakeAcc = 0;
  private nextBolt = 0;
  private strikeIdx = 0;
  private strikeKick = 0;
  private leadFired = false;
  private phase: 'rift' | 'emerge' | 'done' = 'rift';
  /** Rift size multiplier while it collapses into the ship (1 -> 0). */
  private collapse = 1;
  /** Barrel amount during the emerge snap (null: driven by the growth). */
  private barrelSnap: number | null = null;

  constructor(scene: Phaser.Scene, x: number, y: number, boss: BossShip, opts: BossArrivalOptions) {
    this.scene = scene;
    this.x = x;
    this.y = y;
    this.boss = boss;
    this.opts = opts;
    this.color = opts.color;
    this.hot = lerpColor(opts.color, COLORS.white, 0.7);
    this.R = opts.final ? ARRIVAL.radiusFinal : ARRIVAL.radius;
    this.emergeSec = arrivalEmergeSec(opts.final);
    const strikes: number[] = [];
    for (let s = 1.4; s < this.emergeSec - 0.5; s += rnd(0.8, 1.5) * (1 - 0.6 * (s / this.emergeSec))) strikes.push(s);
    this.strikes = strikes;
    prepareArrivalTextures(scene);

    boss.setVisible(false);
    const add = Phaser.BlendModes.ADD;
    this.root = scene.add.container(x, y).setDepth(boss.depth - 1);
    this.disc = scene.add.container(0, 0).setScale(1, ARRIVAL.squash);
    this.halo = scene.add.image(0, 0, TEX.glow).setTint(this.color).setBlendMode(add).setAlpha(0);
    this.swirl = scene.add.image(0, 0, SWIRL_TEX).setTint(this.color).setBlendMode(add).setAlpha(0);
    const arms = (n: number, tint: number, list: Phaser.GameObjects.Image[], flip: boolean): void => {
      for (let i = 0; i < n; i++) {
        list.push(scene.add.image(0, 0, ARM_TEX).setTint(tint).setBlendMode(add).setAlpha(0).setFlipX(flip));
      }
    };
    if (opts.final) arms(3, 0x9a0a22, this.bigArms, true);
    arms(ARRIVAL.arms, this.color, this.outerArms, false);
    this.hole = scene.add.image(0, 0, HOLE_TEX).setAlpha(0);
    this.rings = scene.add.graphics().setBlendMode(add);
    arms(ARRIVAL.arms, this.hot, this.innerArms, false);
    this.bolts = scene.add.graphics().setBlendMode(add);
    for (let i = 0; i < 2; i++) {
      this.strikeGlows.push(scene.add.image(0, 0, TEX.glow).setTint(this.hot).setBlendMode(add).setAlpha(0));
    }
    this.point = scene.add.image(0, 0, TEX.glow).setBlendMode(add).setScale(0.1).setAlpha(0);
    this.disc.add([this.halo, this.swirl, ...this.bigArms, ...this.outerArms, ...this.innerArms, this.hole, this.rings,
      this.bolts, ...this.strikeGlows, this.point]);
    this.root.add(this.disc);

    for (let i = 0; i < ARRIVAL.particles; i++) {
      const img = scene.add.image(0, 0, STREAK_TEX).setBlendMode(add).setVisible(false)
        .setTint(Math.random() < 0.45 ? COLORS.white : this.hot);
      this.root.add(img);
      this.parts.push({ img, a: 0, r: 0, r0: 1, age: 0, vr: 0, alive: false });
    }

    this.edge = scene.add.image(GAME_WIDTH / 2, GAME_HEIGHT / 2, TEX.vignette).setDisplaySize(GAME_WIDTH, GAME_HEIGHT)
      .setTint(COLORS.danger).setDepth(DEPTH.overlay - 30).setAlpha(0);

    this.backdropScale = opts.backdrop?.scaleX ?? 1;
    const cam = scene.cameras.main;
    if (scene.game.renderer.type === Phaser.WEBGL && cam.postFX) {
      try {
        this.barrel = cam.postFX.addBarrel(1);
      } catch {
        this.barrel = null;
      }
    }

    scene.events.on(Phaser.Scenes.Events.UPDATE, this.onUpdate, this);
    scene.events.once(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
  }

  /** Removes everything (also on scene shutdown) and restores the camera and backdrop. */
  destroy(): void {
    if (this.phase === 'done') return;
    this.phase = 'done';
    const scene = this.scene;
    scene.events.off(Phaser.Scenes.Events.UPDATE, this.onUpdate, this);
    scene.events.off(Phaser.Scenes.Events.SHUTDOWN, this.destroy, this);
    const cam = scene.cameras.main;
    if (this.barrel) {
      try {
        cam.postFX.remove(this.barrel);
      } catch {
        // camera already gone
      }
      this.barrel = null;
    }
    if (cam) cam.setZoom(1);
    if (this.opts.backdrop?.active) this.opts.backdrop.setScale(this.backdropScale);
    scene.tweens.killTweensOf(this);
    scene.tweens.killTweensOf(this.edge);
    this.root.destroy();
    this.edge.destroy();
  }

  private onUpdate(_time: number, delta: number): void {
    if (this.phase === 'done') return;
    const dt = Math.min(delta, 100);
    const sec = dt / 1000;
    this.clock += dt;
    const t = this.clock / 1000;
    const p = Phaser.Math.Clamp((t - ARRIVAL.growFromSec) / (this.emergeSec - ARRIVAL.growFromSec), 0, 1);
    const g = Math.pow(p, 1.7);

    if (!this.leadFired && t >= this.emergeSec - this.opts.leadSec) {
      this.leadFired = true;
      this.opts.onEmergeLead?.();
    }
    if (this.phase === 'rift' && t >= this.emergeSec) this.emerge();
    while (this.phase === 'rift' && this.strikeIdx < this.strikes.length && t >= this.strikes[this.strikeIdx]) {
      this.strikeIdx++;
      this.strike(g);
    }

    const k = this.collapse;
    const size = this.R * (0.05 + 0.95 * g) * k;
    const spin = 0.5 + 4.5 * g * g + (this.phase === 'emerge' ? 6 : 0);
    this.rot -= spin * sec;
    this.ringRot += (0.4 + 2.2 * g) * sec;
    this.drawRift(t, g, size);
    this.stepParticles(sec, g, size);
    this.drawBolts(t, g, size);
    if (this.phase === 'rift') this.bend(sec, g, dt);
  }

  private drawRift(t: number, g: number, size: number): void {
    const k = this.collapse;
    const s = size / ARM_R;
    const flick = 0.85 + 0.15 * Math.sin(t * 37) * Math.sin(t * 23);
    this.halo.setScale((size * 4) / 128).setAlpha((0.18 + 0.47 * g) * k * flick);
    this.swirl.setScale(s * 1.15).setRotation(this.rot * 0.35).setAlpha((0.1 + 0.5 * g) * k);
    const n = this.outerArms.length;
    this.outerArms.forEach((a, i) => a.setScale(s).setRotation(this.rot + (i * TAU) / n).setAlpha((0.25 + 0.6 * g) * k));
    this.innerArms.forEach((a, i) => a.setScale(s * 0.62).setRotation(this.rot * 1.6 + (i * TAU) / n + 0.6)
      .setAlpha((0.2 + 0.7 * g) * k * flick));
    const nb = this.bigArms.length;
    this.bigArms.forEach((a, i) => a.setScale(s * 1.4 * Math.min(1, g * 1.6)).setRotation(-this.rot * 0.7 + (i * TAU) / nb)
      .setAlpha(0.55 * Math.min(1, g * 2) * k));
    const holeR = size * 0.27 * (0.55 + 0.45 * g);
    this.hole.setScale((holeR * 2 * 1.6) / 256).setAlpha((0.35 + 0.65 * g) * Math.min(1, k * 1.5));
    // The first flickering point of light; it fades as the dark core opens.
    const early = t < ARRIVAL.growFromSec ? Math.min(1, t / 0.25) : Math.max(0, 1 - g * 2.5);
    this.point.setScale((14 + Math.random() * 18 + size * 0.15) / 64).setAlpha(early * (0.5 + 0.5 * Math.random()))
      .setTint(Math.random() < 0.5 ? COLORS.white : this.hot);

    const r = this.rings;
    r.clear();
    if (k <= 0.02) return;
    const radii = [0.32, 0.55, 0.8, 1.04];
    const dashes = [9, 14, 20, 28];
    radii.forEach((f, i) => {
      const rad = size * f;
      const dir = i % 2 === 0 ? 1 : -1;
      const off = this.ringRot * dir * (1.4 - i * 0.22);
      const step = TAU / dashes[i];
      const a = (0.25 + 0.55 * g) * k * (i === 3 ? 0.6 : 1);
      for (let d = 0; d < dashes[i]; d++) {
        const s0 = off + d * step;
        const s1 = s0 + step * (0.35 + 0.25 * Math.sin(d * 1.7 + i));
        r.lineStyle(4, this.color, 0.16 * a);
        r.beginPath();
        r.arc(0, 0, rad, s0, s1);
        r.strokePath();
        r.lineStyle(1, this.hot, 0.65 * a);
        r.beginPath();
        r.arc(0, 0, rad, s0, s1);
        r.strokePath();
      }
    });
    // Event-horizon rim around the dark core.
    r.lineStyle(6, this.color, (0.2 + 0.3 * g) * k * flick);
    r.strokeCircle(0, 0, holeR * 0.92);
    r.lineStyle(1.5, COLORS.white, (0.3 + 0.6 * g) * k * flick);
    r.strokeCircle(0, 0, holeR * 0.9);
  }

  private stepParticles(sec: number, g: number, size: number): void {
    const sq = ARRIVAL.squash;
    const imploding = this.phase === 'emerge';
    const want = imploding ? 0 : Math.floor(ARRIVAL.particles * (0.12 + 0.88 * g));
    const coreR = Math.max(6, size * 0.16);
    let alive = 0;
    for (const pt of this.parts) {
      if (!pt.alive) {
        if (alive >= want || this.clock < ARRIVAL.growFromSec * 1000) continue;
        pt.alive = true;
        pt.a = Math.random() * TAU;
        pt.r = Math.min(680, size * 1.15 + 30 + rnd(0, 220 + 280 * g));
        pt.r0 = pt.r;
        pt.age = 0;
        pt.vr = rnd(10, 40) * (1 + 2 * g);
        pt.img.setVisible(true);
      }
      alive++;
      pt.age += sec;
      const accel = imploding ? 6000 : 40 + 900 * g;
      pt.vr += accel * sec;
      pt.r -= pt.vr * sec;
      const w = (0.6 + 3.2 * g) * (140 / Math.max(pt.r, 30));
      pt.a += w * sec;
      if (pt.r <= coreR || (imploding && pt.r <= 4)) {
        pt.alive = false;
        pt.img.setVisible(false);
        continue;
      }
      const ca = Math.cos(pt.a);
      const sa = Math.sin(pt.a);
      const vx = -ca * pt.vr - sa * pt.r * w;
      const vy = (-sa * pt.vr + ca * pt.r * w) * sq;
      const speed = Math.hypot(vx, vy);
      const len = Phaser.Math.Clamp(4 + speed * 0.07, 4, 90);
      const fadeIn = Math.min(1, pt.age / 0.35);
      const inward = 1 - pt.r / pt.r0;
      pt.img.setPosition(ca * pt.r, sa * pt.r * sq).setRotation(Math.atan2(vy, vx))
        .setScale(len / 64, 0.22 + 0.3 * g).setAlpha(fadeIn * (0.2 + 0.4 * g + 0.4 * inward));
    }
  }

  private drawBolts(t: number, g: number, size: number): void {
    const now = this.clock;
    if (this.phase === 'rift' && t > 1 && now >= this.nextBolt) {
      this.nextBolt = now + Phaser.Math.Linear(420, 55, g) * rnd(0.6, 1.4);
      this.boltList.push(this.makeBolt(size, false));
    }
    this.boltList = this.boltList.filter((b) => now - b.born < b.life);
    const gr = this.bolts;
    gr.clear();
    const k = this.collapse;
    for (const b of this.boltList) {
      const a = (1 - (now - b.born) / b.life) * (0.55 + 0.45 * Math.random()) * k;
      gr.lineStyle(b.width * 4, this.color, 0.22 * a);
      gr.strokePoints(toPoints(b.pts), false);
      gr.lineStyle(b.width, COLORS.white, 0.9 * a);
      gr.strokePoints(toPoints(b.pts), false);
    }
    this.strikeKick = Math.max(0, this.strikeKick - 0.05);
    for (const s of this.strikeGlows) s.setAlpha(s.alpha * 0.82);
  }

  /** A lightning arc between the arms: from the inner region outwards, midpoint-displaced, maybe forked. */
  private makeBolt(size: number, big: boolean): Bolt {
    const a1 = Math.random() * TAU;
    const r1 = size * rnd(0.22, 0.5);
    const a2 = a1 + rnd(-0.9, 0.9);
    const r2 = size * rnd(0.6, big ? 1.15 : 1.0);
    let pts = [Math.cos(a1) * r1, Math.sin(a1) * r1, Math.cos(a2) * r2, Math.sin(a2) * r2];
    for (let lvl = 0; lvl < 4; lvl++) {
      const next: number[] = [];
      for (let i = 0; i < pts.length - 2; i += 2) {
        const [x0, y0, x1, y1] = [pts[i], pts[i + 1], pts[i + 2], pts[i + 3]];
        const len = Math.hypot(x1 - x0, y1 - y0);
        const d = (Math.random() - 0.5) * len * 0.45;
        next.push(x0, y0, (x0 + x1) / 2 + ((y0 - y1) / (len || 1)) * d, (y0 + y1) / 2 + ((x1 - x0) / (len || 1)) * d);
      }
      next.push(pts[pts.length - 2], pts[pts.length - 1]);
      pts = next;
    }
    return { pts, born: this.clock, life: big ? rnd(160, 240) : rnd(60, 140), width: big ? 2.6 : rnd(1, 1.6) };
  }

  /** A big strike (the sound crackles at the same moment): forked bolts, glows at the ends, a kick. */
  private strike(g: number): void {
    const size = this.R * (0.05 + 0.95 * g);
    const n = 2 + Math.floor(g * 2);
    for (let i = 0; i < n; i++) {
      const b = this.makeBolt(size, true);
      this.boltList.push(b);
      const glow = this.strikeGlows[i];
      if (glow) {
        glow.setPosition(b.pts[b.pts.length - 2], b.pts[b.pts.length - 1]).setScale((30 + 50 * g) / 64).setAlpha(1);
      }
    }
    this.strikeKick = 1;
    this.scene.cameras.main.shake(140, 0.002 + 0.004 * g, true);
  }

  /** Space bends: barrel pulse (or backdrop/zoom pulse), ramping shake, faster red edge pulse. */
  private bend(sec: number, g: number, dt: number): void {
    const cam = this.scene.cameras.main;
    this.barrelPhase += sec * TAU * (0.35 + 1.6 * g);
    const swing = Math.sin(this.barrelPhase);
    if (this.barrel) {
      this.barrel.amount = 1 + (0.015 + ARRIVAL.barrelMax * g) * swing + 0.03 * this.strikeKick;
    } else if (this.opts.backdrop?.active) {
      this.opts.backdrop.setScale(this.backdropScale * (1 + (0.008 + 0.04 * g) * (0.5 + 0.5 * swing)));
    } else {
      cam.setZoom(1 + (0.004 + 0.016 * g) * (0.5 + 0.5 * swing));
    }
    this.shakeAcc += dt;
    if (this.shakeAcc >= 180) {
      this.shakeAcc = 0;
      if (g > 0.02) cam.shake(220, 0.0003 + ARRIVAL.shakeMax * g * g);
    }
    this.pulsePhase += sec * TAU * (0.5 + 2.2 * g);
    const pulse = 0.55 + 0.45 * Math.sin(this.pulsePhase);
    this.edge.setAlpha(Math.min(0.75, (0.05 + 0.33 * g) * pulse + 0.25 * this.strikeKick));
  }

  /** The ship bursts out: flash, shockwaves, speed lines, heavy shake, scale-in with trail, rift implodes. */
  private emerge(): void {
    this.phase = 'emerge';
    const scene = this.scene;
    const { x, y, color } = this;
    const cam = scene.cameras.main;
    const add = Phaser.BlendModes.ADD;

    const white = scene.add.rectangle(GAME_WIDTH / 2, GAME_HEIGHT / 2, GAME_WIDTH, GAME_HEIGHT, COLORS.white, 1)
      .setDepth(DEPTH.overlay - 4);
    scene.tweens.add({ targets: white, alpha: 0, duration: ARRIVAL.flashMs, ease: 'Quad.easeIn', onComplete: () => white.destroy() });
    cam.shake(650, ARRIVAL.shakeEmerge, true);

    // Shockwaves (a fat colour ring and a thin fast white one) and a burst of light.
    for (const [w, c, ms, to] of [[7, color, 950, 820], [2, COLORS.white, 650, 950]] as const) {
      const ring = scene.add.graphics().setPosition(x, y).setDepth(DEPTH.fx).setBlendMode(add);
      const wave = { r: 30, a: 1 };
      scene.tweens.add({
        targets: wave, r: to, a: 0, duration: ms, ease: 'Cubic.easeOut',
        onUpdate: () => {
          ring.clear();
          ring.lineStyle(w * 4, c, 0.18 * wave.a);
          ring.strokeEllipse(0, 0, wave.r * 2, wave.r * 1.5);
          ring.lineStyle(w, c, 0.9 * wave.a);
          ring.strokeEllipse(0, 0, wave.r * 2, wave.r * 1.5);
        },
        onComplete: () => ring.destroy(),
      });
    }
    for (const [tint, from, to, ms, a] of [[COLORS.white, 2, 9, 320, 1], [color, 3, 8, 700, 0.45]] as const) {
      const burst = scene.add.image(x, y, TEX.glow).setTint(tint).setBlendMode(add).setDepth(DEPTH.fx).setScale(from).setAlpha(a);
      scene.tweens.add({ targets: burst, scale: to, alpha: 0, duration: ms, ease: 'Quad.easeOut', onComplete: () => burst.destroy() });
    }
    // Speed lines flying out of the rift.
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * TAU + rnd(-0.1, 0.1);
      const line = scene.add.image(x, y, STREAK_TEX).setBlendMode(add).setDepth(DEPTH.fx).setRotation(a)
        .setTint(i % 3 === 0 ? color : COLORS.white).setScale(rnd(2, 4), rnd(0.6, 1.2));
      const dist = rnd(500, 900);
      scene.tweens.add({
        targets: line, x: x + Math.cos(a) * dist, y: y + Math.sin(a) * dist * 0.75, alpha: 0, scaleX: rnd(5, 8),
        duration: rnd(300, 450), ease: 'Quad.easeOut', onComplete: () => line.destroy(),
      });
    }
    sparks(scene, x, y + 20, color, 30, 320);

    // The ship: scale-in with an overshoot, a white-hot overlay, and a trail of fading copies.
    const boss = this.boss;
    boss.setVisible(true).setScale(ARRIVAL.emergeFrom);
    const ease = { duration: ARRIVAL.emergeMs, ease: 'Back.easeOut', easeParams: [ARRIVAL.overshoot] };
    scene.tweens.add({ targets: boss, scale: 1, ...ease });
    const hot = boss.silhouette(COLORS.white).setDepth(boss.depth + 0.5).setScale(ARRIVAL.emergeFrom);
    scene.tweens.add({ targets: hot, scale: 1, ...ease });
    scene.tweens.add({ targets: hot, alpha: 0, duration: 550, ease: 'Quad.easeIn', onComplete: () => hot.destroy() });
    scene.time.addEvent({
      delay: ARRIVAL.trailEveryMs,
      repeat: ARRIVAL.trailCount - 1,
      callback: () => {
        if (!boss.active) return;
        const ghost = boss.silhouette(color).setDepth(boss.depth - 0.5).setAlpha(0.5);
        scene.tweens.add({
          targets: ghost, alpha: 0, scale: boss.scale * 0.8, duration: 380, ease: 'Quad.easeOut', onComplete: () => ghost.destroy(),
        });
      },
    });

    // The rift implodes into the ship; space snaps back.
    scene.tweens.add({ targets: this, collapse: 0, duration: ARRIVAL.collapseMs, ease: 'Back.easeIn', easeParams: [2.2] });
    if (this.barrel) {
      this.barrelSnap = 1.22;
      scene.tweens.add({
        targets: this, barrelSnap: 1, duration: 520, ease: 'Elastic.easeOut',
        onUpdate: () => { if (this.barrel && this.barrelSnap !== null) this.barrel.amount = this.barrelSnap; },
      });
    } else {
      cam.setZoom(1);
      if (this.opts.backdrop?.active) this.opts.backdrop.setScale(this.backdropScale);
    }
    this.edge.setAlpha(0.7);
    scene.tweens.add({ targets: this.edge, alpha: 0, duration: 900, ease: 'Quad.easeIn' });
    this.opts.onEmerge?.();
    scene.time.delayedCall(Math.max(ARRIVAL.collapseMs, 900) + 100, () => {
      const done = this.opts.onDone;
      this.destroy();
      done?.();
    });
  }
}

function toPoints(pts: number[]): Phaser.Types.Math.Vector2Like[] {
  const out: Phaser.Types.Math.Vector2Like[] = [];
  for (let i = 0; i < pts.length; i += 2) out.push({ x: pts[i], y: pts[i + 1] });
  return out;
}

function lerpColor(a: number, b: number, k: number): number {
  const ch = (c: number, s: number): number => (c >> s) & 0xff;
  const mix = (s: number): number => Math.round(ch(a, s) + (ch(b, s) - ch(a, s)) * k);
  return (mix(16) << 16) | (mix(8) << 8) | mix(0);
}

// ------------------------------------------------------------------ textures (made once)

function canvasTex(scene: Phaser.Scene, key: string, w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): void {
  if (scene.textures.exists(key)) return;
  const tex = scene.textures.createCanvas(key, w, h);
  if (!tex) return;
  draw(tex.getContext());
  tex.refresh();
}

/** Soft dot stamped along a curve. */
function puff(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, a: number): void {
  const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
  grad.addColorStop(0, `rgba(255,255,255,${a})`);
  grad.addColorStop(0.4, `rgba(255,255,255,${a * 0.45})`);
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

/**
 * A logarithmic spiral strand from r0 to rMax around (256, 256): stamped soft dots whose width
 * and brightness follow `profile(u)` (u = 0 inner .. 1 outer), so the strand tapers at both ends.
 */
function strand(ctx: CanvasRenderingContext2D, phase: number, b: number, r0: number, rMax: number,
                width: (u: number) => number, alpha: (u: number) => number, wobble = 0): void {
  const thMax = Math.log(rMax / r0) / b;
  const steps = 900;
  let acc = 0;
  let px = 0;
  let py = 0;
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const th = u * thMax;
    const r = r0 * Math.exp(b * th) + (wobble ? Math.sin(th * 7 + phase * 3) * wobble * u : 0);
    const x = 256 + r * Math.cos(th + phase);
    const y = 256 + r * Math.sin(th + phase);
    if (i > 0) acc += Math.hypot(x - px, y - py);
    px = x;
    py = y;
    const w = width(u);
    const spacing = Math.max(1, w * 0.3);
    if (i === 0 || acc >= spacing) {
      acc = 0;
      puff(ctx, x, y, w / 2, Math.min(1, alpha(u) * (spacing / Math.max(w, 1)) * 2.2));
    }
  }
}

/** Draws the rift textures (once; ~0.1-0.2 s): call while the battle scene builds so the arrival never hitches. */
export function prepareArrivalTextures(scene: Phaser.Scene): void {
  const taper = (u: number): number => Math.pow(Math.sin(Math.PI * Math.min(1, u * 1.05)), 0.8);
  canvasTex(scene, ARM_TEX, 512, 512, (ctx) => {
    ctx.globalCompositeOperation = 'lighter';
    // Wide soft body, a brighter band, a hot core line and a few thin filaments beside it.
    strand(ctx, 0, 0.45, 12, ARM_R, (u) => 6 + 70 * taper(u), (u) => 0.18 * taper(u));
    strand(ctx, 0, 0.45, 12, ARM_R, (u) => 3 + 26 * taper(u), (u) => 0.38 * taper(u));
    strand(ctx, 0, 0.45, 12, ARM_R * 0.97, (u) => 1.5 + 6 * taper(u), (u) => 0.9 * taper(u));
    for (const [ph, bb, a] of [[0.18, 0.43, 0.35], [-0.16, 0.47, 0.3], [0.32, 0.41, 0.2]] as const) {
      strand(ctx, ph, bb, 16, ARM_R * 0.95, (u) => 1.2 + 2.5 * taper(u), (u) => a * taper(u), 4);
    }
  });
  canvasTex(scene, SWIRL_TEX, 512, 512, (ctx) => {
    ctx.globalCompositeOperation = 'lighter';
    const body = ctx.createRadialGradient(256, 256, 0, 256, 256, ARM_R);
    body.addColorStop(0, 'rgba(255,255,255,0.35)');
    body.addColorStop(0.35, 'rgba(255,255,255,0.12)');
    body.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = body;
    ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 70; i++) {
      const r0 = 10 + Math.random() * 60;
      const rMax = Math.min(ARM_R, r0 + 60 + Math.random() * 200);
      const a = 0.05 + Math.random() * 0.15;
      strand(ctx, Math.random() * TAU, 0.3 + Math.random() * 0.25, r0, rMax, (u) => 1 + 3 * Math.sin(Math.PI * u),
        (u) => a * Math.sin(Math.PI * u));
    }
  });
  canvasTex(scene, HOLE_TEX, 256, 256, (ctx) => {
    const grad = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    grad.addColorStop(0, 'rgba(0,0,0,1)');
    grad.addColorStop(0.5, 'rgba(0,0,0,0.96)');
    grad.addColorStop(0.72, 'rgba(0,0,0,0.55)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
  });
  canvasTex(scene, STREAK_TEX, 64, 8, (ctx) => {
    const along = ctx.createLinearGradient(0, 0, 64, 0);
    along.addColorStop(0, 'rgba(255,255,255,0)');
    along.addColorStop(0.8, 'rgba(255,255,255,0.7)');
    along.addColorStop(0.95, 'rgba(255,255,255,1)');
    along.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = along;
    ctx.fillRect(0, 2, 64, 4);
    ctx.globalAlpha = 0.35;
    ctx.fillRect(0, 1, 64, 6);
  });
}
