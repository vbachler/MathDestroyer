import Phaser from 'phaser';
import { numeralStyle } from '../ui/TextStyles';
import { COLORS, CSS, LINE_WIDTH, SIZES } from '../ui/theme';
import { hasImage } from './assets';
import type { BossLook } from './assets';
import type { Point } from './battleLayout';
import { TEX } from './textures';

/** Screen centre of the boss. */
export const BOSS_SCREEN_X = 640;
export const BOSS_SCREEN_Y = 130;
/** Width of a boss drawn from its own (wide) art. */
const OWN_WIDTH = 560;
const OWN_HEIGHT = 340;
/** Gap between the top of the screen and the top of the boss art. */
const TOP_MARGIN = 6;
/** Composite fallback: centre hull and two flank hulls (frame px), squashed as if seen at an angle. */
const CENTRE_FRAME = 300;
const FLANK_FRAME = 220;
const FLANK_X = 165;
const FLANK_Y = -20;
const FLANK_TILT = 0.14;
const SQUASH = 0.8;
/** Where the tags of the generators and the core sit (relative y). */
const TAG_Y = 84;
/** Barrage nose (relative). */
const NOSE: Point = { x: 0, y: 118 };
const CORE_Y = 22;
/** The aim lines show in the last part of the charge. */
const AIM_FROM = 0.55;
const PIP_W = 7;
const PIP_H = 3;
const PIP_GAP = 3;

/** Problem tag of a boss target: dark plate, problem numerals, hp pips under it. Origin = tag centre. */
class TargetTag extends Phaser.GameObjects.Container {
  private readonly plate: Phaser.GameObjects.Graphics;
  private readonly text: Phaser.GameObjects.Text;
  private readonly color: number;
  private hp: number;
  private readonly maxHp: number;

  constructor(scene: Phaser.Scene, x: number, y: number, problem: string, hp: number, maxHp: number, color: number) {
    super(scene, x, y);
    this.color = color;
    this.hp = hp;
    this.maxHp = maxHp;
    this.plate = scene.add.graphics();
    this.text = scene.add.text(0, 0, problem, numeralStyle({ fontSize: `${SIZES.problem}px`, color: CSS.text })).setOrigin(0.5);
    this.add([this.plate, this.text]);
    this.draw();
  }

  setHp(hp: number): this {
    this.hp = hp;
    this.draw();
    return this;
  }

  swapProblem(problem: string): this {
    const scene = this.scene;
    scene.tweens.killTweensOf(this.text);
    scene.tweens.add({
      targets: this.text, scaleY: 0, duration: 90, ease: 'Quad.easeIn',
      onComplete: () => {
        if (!this.active || !this.text.active) return;
        this.text.setText(problem);
        this.draw();
        scene.tweens.add({ targets: this.text, scaleY: 1, duration: 120, ease: 'Quad.easeOut' });
      },
    });
    return this;
  }

  private draw(): void {
    const w = Math.ceil(this.text.width) + 18;
    const h = Math.ceil(this.text.height) + 6;
    const p = this.plate;
    p.clear();
    p.fillStyle(COLORS.plate, 0.9);
    p.fillRect(-w / 2, -h / 2, w, h);
    p.lineStyle(LINE_WIDTH, COLORS.primary, 0.85);
    p.strokeRect(-w / 2 + 0.5, -h / 2 + 0.5, w - 1, h - 1);
    if (this.maxHp <= 1) return;
    const total = this.maxHp * PIP_W + (this.maxHp - 1) * PIP_GAP;
    const x0 = -total / 2;
    const y0 = h / 2 + 4;
    p.fillStyle(COLORS.plate, 0.85);
    p.fillRect(x0 - 2, y0 - 2, total + 4, PIP_H + 4);
    for (let i = 0; i < this.maxHp; i++) {
      const x = x0 + i * (PIP_W + PIP_GAP);
      if (i < this.hp) {
        p.fillStyle(this.color, 1);
        p.fillRect(x, y0, PIP_W, PIP_H);
      } else {
        p.lineStyle(1, this.color, 0.6);
        p.strokeRect(x + 0.5, y0 + 0.5, PIP_W - 1, PIP_H - 1);
      }
    }
  }
}

interface Generator {
  x: number;
  y: number;
  halo: Phaser.GameObjects.Image;
  node: Phaser.GameObjects.Image;
  tag: TargetTag | null;
  alive: boolean;
}

/**
 * The boss: its own wide art, or (until that exists) a composite of three tinted carrier hulls.
 * Engine glows in the boss colour and a slow hover bob; shield generators as glowing nodes on the
 * hull with problem tags and a translucent dome over the ship while they live; the core glow and
 * its tag after the shields drop; the barrage charge at the nose with aim lines; an enrage pulse.
 * Container origin = boss centre.
 */
export class BossShip extends Phaser.GameObjects.Container {
  private readonly color: number;
  private readonly baseTint: number | null;
  private readonly hullParts: Phaser.GameObjects.Image[] = [];
  private readonly engines: Phaser.GameObjects.Image[] = [];
  private readonly hullBox: Phaser.GameObjects.Container;
  private readonly dome: Phaser.GameObjects.Graphics;
  private readonly scars: Phaser.GameObjects.Graphics;
  private readonly links: Phaser.GameObjects.Graphics;
  private readonly noseGlow: Phaser.GameObjects.Image;
  private readonly aim: Phaser.GameObjects.Graphics;
  private gens: Generator[] = [];
  private coreGlow: Phaser.GameObjects.Image | null = null;
  private coreTag: TargetTag | null = null;
  private clock = Math.random() * 1000;
  private bobY = 0;
  private enraged = false;
  private domeAlpha = 0;
  private charge: number | null = null;
  private cockpit: Point = { x: 0, y: 0 };
  private dying = false;

  constructor(scene: Phaser.Scene, look: BossLook, color: number) {
    super(scene, BOSS_SCREEN_X, BOSS_SCREEN_Y);
    this.color = color;
    this.baseTint = look.tint;
    this.hullBox = scene.add.container(0, 0);

    const engineAt = (x: number, y: number, w: number): void => {
      const e = scene.add.image(x, y, TEX.glow).setTint(color).setBlendMode(Phaser.BlendModes.ADD)
        .setScale(w / 128, (w * 0.7) / 128).setAlpha(0.5);
      this.engines.push(e);
    };
    if (look.own && hasImage(scene, look.texture)) {
      engineAt(-90, -100, 120);
      engineAt(90, -100, 120);
      engineAt(0, -115, 150);
      const hull = scene.add.image(0, 0, look.texture);
      // Fit the art in OWN_WIDTH x OWN_HEIGHT and keep its top edge on screen.
      hull.setScale(Math.min(OWN_WIDTH / hull.width, OWN_HEIGHT / hull.height));
      hull.y = Math.max(0, hull.displayHeight / 2 - BOSS_SCREEN_Y + TOP_MARGIN);
      this.hullParts.push(hull);
    } else {
      const key = hasImage(scene, look.texture) ? look.texture : TEX.enemy;
      engineAt(-FLANK_X, FLANK_Y - 80, 110);
      engineAt(FLANK_X, FLANK_Y - 80, 110);
      engineAt(-45, -112, 120);
      engineAt(45, -112, 120);
      // A spine across the three hulls (the same hull art lying sideways, flattened) makes them one ship.
      const spine = scene.add.image(0, -42, key).setRotation(Math.PI / 2);
      spine.setScale(0.34 * (256 / spine.width), 1.62 * (256 / spine.height));
      this.hullParts.push(spine);
      for (const side of [-1, 1]) {
        const flank = scene.add.image(side * FLANK_X, FLANK_Y, key);
        const k = FLANK_FRAME / flank.width;
        flank.setScale(k, k * SQUASH).setRotation(-side * FLANK_TILT);
        this.hullParts.push(flank);
      }
      const centre = scene.add.image(0, 0, key);
      const k = CENTRE_FRAME / centre.width;
      centre.setScale(k, k * SQUASH);
      this.hullParts.push(centre);
    }
    this.tintHull(this.baseTint);
    this.scars = scene.add.graphics();
    this.dome = scene.add.graphics().setBlendMode(Phaser.BlendModes.ADD);
    this.links = scene.add.graphics();
    this.noseGlow = scene.add.image(NOSE.x, NOSE.y, TEX.glow).setTint(COLORS.danger).setBlendMode(Phaser.BlendModes.ADD)
      .setVisible(false);
    this.aim = scene.add.graphics().setVisible(false);
    this.hullBox.add([...this.engines, ...this.hullParts, this.scars]);
    this.add([this.aim, this.hullBox, this.dome, this.links, this.noseGlow]);
    scene.add.existing(this);
    this.once(Phaser.GameObjects.Events.DESTROY, () => {
      scene.tweens.killTweensOf(this);
      for (const child of [...this.list, ...this.hullBox.list]) scene.tweens.killTweensOf(child);
    });
  }

  /**
   * A flat copy of the hull (no engines, glows or tags) tinted `tint`, additive, at the boss
   * position and scale; the caller owns it (arrival motion trail and white-hot flash).
   */
  silhouette(tint: number): Phaser.GameObjects.Container {
    const scene = this.scene;
    const c = scene.add.container(this.x, this.y + this.bobY).setScale(this.scaleX, this.scaleY);
    for (const h of this.hullParts) {
      c.add(scene.add.image(h.x, h.y, h.texture.key, h.frame.name)
        .setScale(h.scaleX, h.scaleY).setRotation(h.rotation).setTint(tint).setBlendMode(Phaser.BlendModes.ADD));
    }
    return c;
  }

  /** Generators at sim x (screen x = sim x), with their problems; the dome rises. */
  setGenerators(items: ReadonlyArray<{ x: number; problem: string; hp: number; maxHp: number }>): this {
    const scene = this.scene;
    for (const g of this.gens) {
      g.halo.destroy();
      g.node.destroy();
      g.tag?.destroy();
    }
    this.gens = items.map((it) => {
      const x = it.x - BOSS_SCREEN_X;
      const y = 14 - Math.abs(x) * 0.12;
      const halo = scene.add.image(x, y, TEX.glow).setTint(this.color).setBlendMode(Phaser.BlendModes.ADD)
        .setScale(56 / 128).setAlpha(0.7);
      const node = scene.add.image(x, y, TEX.glow).setTint(COLORS.white).setBlendMode(Phaser.BlendModes.ADD)
        .setScale(16 / 128);
      const tag = new TargetTag(scene, x, TAG_Y, it.problem, it.hp, it.maxHp, this.color);
      this.hullBox.add([halo, node]);
      this.add(tag);
      tag.setAlpha(0);
      scene.tweens.add({ targets: tag, alpha: 1, duration: 300 });
      return { x, y, halo, node, tag, alive: true };
    });
    this.domeAlpha = 0;
    scene.tweens.add({ targets: this, domeAlpha: 1, duration: 600, ease: 'Quad.easeOut' });
    return this;
  }

  /** Screen point of generator `i` (for beams and flashes). */
  generatorPoint(i: number): Point {
    const g = this.gens[i];
    return g ? { x: this.x + g.x, y: this.y + this.bobY + g.y } : { x: this.x, y: this.y };
  }

  corePoint(): Point {
    return { x: this.x, y: this.y + this.bobY + CORE_Y };
  }

  get nosePoint(): Point {
    return { x: this.x + NOSE.x, y: this.y + this.bobY + NOSE.y };
  }

  /** A problem of generator `i` was solved: ring flash, pips, tag flips to the next problem. */
  generatorHit(i: number, problem: string, hp: number): void {
    const g = this.gens[i];
    if (!g) return;
    g.tag?.setHp(hp).swapProblem(problem);
    this.flashRing(g.x, g.y, 30);
    this.domeFlicker();
  }

  /** Generator `i` destroyed: its glow dies and leaves a dark scar; the tag goes. */
  generatorDown(i: number): void {
    const g = this.gens[i];
    if (!g || !g.alive) return;
    g.alive = false;
    const scene = this.scene;
    scene.tweens.add({ targets: [g.halo, g.node], alpha: 0, duration: 250, onComplete: () => { g.halo.destroy(); g.node.destroy(); } });
    if (g.tag) {
      const tag = g.tag;
      g.tag = null;
      scene.tweens.add({ targets: tag, alpha: 0, duration: 200, onComplete: () => tag.destroy() });
    }
    const s = this.scars;
    s.fillStyle(0x050505, 0.85);
    s.fillCircle(g.x, g.y, 11);
    s.fillStyle(0x1a0d08, 0.6);
    s.fillCircle(g.x + 4, g.y + 3, 15);
    s.lineStyle(1, 0xff7a3a, 0.5);
    s.strokeCircle(g.x, g.y, 6);
    this.domeFlicker();
  }

  /** The shield dome collapses (last generator down). */
  dropShield(): void {
    this.scene.tweens.add({ targets: this, domeAlpha: 0, duration: 450, ease: 'Quad.easeIn' });
    this.flashRing(0, -5, 260);
  }

  /** The core opens: a pulsing glow at the centre with its tag. */
  showCore(problem: string, hp: number, maxHp: number): void {
    const scene = this.scene;
    this.coreGlow = scene.add.image(0, CORE_Y, TEX.glow).setTint(this.color).setBlendMode(Phaser.BlendModes.ADD)
      .setScale(0.2).setAlpha(0);
    this.hullBox.add(this.coreGlow);
    scene.tweens.add({ targets: this.coreGlow, alpha: 0.95, scale: 0.9, duration: 500, ease: 'Back.easeOut' });
    this.coreTag = new TargetTag(scene, 0, TAG_Y, problem, hp, maxHp, this.color).setAlpha(0);
    this.add(this.coreTag);
    scene.tweens.add({ targets: this.coreTag, alpha: 1, duration: 300 });
  }

  coreHit(problem: string | null, hp: number): void {
    this.coreTag?.setHp(hp);
    if (problem !== null) this.coreTag?.swapProblem(problem);
    this.flashRing(0, CORE_Y, 46);
    if (this.coreGlow) {
      this.scene.tweens.add({ targets: this.coreGlow, scale: 1.25, duration: 90, yoyo: true });
    }
  }

  /** Barrage charge 0..1 (null = not charging); `cockpit` in screen coordinates. */
  setCharge(charge: number | null, cockpit: Point): this {
    this.charge = charge;
    this.cockpit = cockpit;
    return this;
  }

  setEnraged(on: boolean): this {
    this.enraged = on;
    if (!on) this.tintHull(this.baseTint);
    return this;
  }

  /** Death: hides tags and glows (the scene plays the explosions). */
  startDeath(): void {
    this.dying = true;
    this.charge = null;
    this.coreTag?.destroy();
    this.coreTag = null;
    for (const g of this.gens) g.tag?.destroy();
    this.domeAlpha = 0;
  }

  /** Random point on the hull, screen coordinates (for the death explosions). */
  randomHullPoint(): Point {
    return { x: this.x + (Math.random() - 0.5) * 420, y: this.y + this.bobY + (Math.random() - 0.5) * 170 };
  }

  /** Death: a fire that stays burning at screen point `p`, and the hull darkens by `k` (0..1). */
  burn(p: Point, k: number): void {
    const scene = this.scene;
    const fire = scene.add.image(p.x - this.x, p.y - this.y - this.bobY, TEX.glow).setTint(0xff7a2a)
      .setBlendMode(Phaser.BlendModes.ADD).setScale(0.5).setAlpha(0.9);
    this.hullBox.add(fire);
    scene.tweens.add({ targets: fire, scale: 0.75, alpha: 0.55, duration: 110 + Math.random() * 80, yoyo: true, repeat: -1 });
    this.tintHull(lerpColor(this.baseTint ?? COLORS.white, 0x2a1810, Math.min(1, k) * 0.75));
  }


  tick(dtMs: number): void {
    this.clock += dtMs;
    const t = this.clock;
    const fast = this.enraged ? 2.6 : 1;
    this.bobY = Math.sin((t / 1500) * fast) * (this.enraged ? 7 : 5);
    this.hullBox.y = this.bobY;
    for (const g of this.gens) {
      g.halo.y = g.y;
      g.node.setAlpha(0.75 + 0.25 * Math.sin(t / 140 + g.x));
    }
    for (const [i, e] of this.engines.entries()) e.setAlpha(0.42 + 0.12 * Math.sin(t / 90 + i * 1.7));
    if (this.coreGlow && !this.dying) this.coreGlow.setAlpha(0.7 + 0.3 * Math.sin(t / 160));
    if (this.enraged && !this.dying) {
      const k = 0.5 + 0.5 * Math.sin(t / 130);
      this.tintHull(lerpColor(this.baseTint ?? COLORS.white, 0xff3a2a, 0.25 + 0.45 * k));
    }
    this.drawDome(t);
    this.drawCharge(t);
  }

  private drawDome(t: number): void {
    const d = this.dome;
    d.clear();
    if (this.domeAlpha <= 0.01) return;
    const a = this.domeAlpha * (0.85 + 0.15 * Math.sin(t / 300));
    const cy = -6 + this.bobY;
    d.fillStyle(this.color, 0.07 * a);
    d.fillEllipse(0, cy, 600, 300);
    d.lineStyle(1.5, this.color, 0.55 * a);
    d.strokeEllipse(0, cy, 600, 300);
    d.lineStyle(1, this.color, 0.22 * a);
    d.strokeEllipse(0, cy, 560, 262);
    // A shimmer band sweeping across the dome.
    const sx = ((t / 6) % 700) - 350;
    d.lineStyle(2, COLORS.white, 0.12 * a);
    d.lineBetween(sx - 30, cy - 120, sx + 30, cy + 120);
  }

  private drawCharge(t: number): void {
    const l = this.links;
    l.clear();
    // Hairlines from each live generator to its tag.
    for (const g of this.gens) {
      if (!g.alive || !g.tag) continue;
      l.lineStyle(LINE_WIDTH, COLORS.primary, 0.55);
      l.lineBetween(g.x, g.y + this.bobY + 8, g.x, TAG_Y - 16);
    }
    if (this.coreTag) {
      l.lineStyle(LINE_WIDTH, COLORS.primary, 0.55);
      l.lineBetween(0, CORE_Y + this.bobY + 14, 0, TAG_Y - 16);
    }
    const c = this.charge;
    if (c === null) {
      this.noseGlow.setVisible(false);
      this.aim.setVisible(false);
      return;
    }
    const flicker = 0.85 + 0.15 * Math.sin(t / 25);
    this.noseGlow.setVisible(true).setPosition(NOSE.x, NOSE.y + this.bobY)
      .setScale((40 + 150 * c) / 128).setAlpha((0.45 + 0.5 * c) * flicker)
      .setTint(c > 0.85 && Math.sin(t / 30) > 0 ? 0xffd0c0 : COLORS.danger);
    const g = this.aim;
    if (c < AIM_FROM) {
      g.setVisible(false);
      return;
    }
    const k = (c - AIM_FROM) / (1 - AIM_FROM);
    g.clear().setVisible(true);
    const tx = this.cockpit.x - this.x;
    const ty = this.cockpit.y - this.y;
    g.lineStyle(1 + k, COLORS.danger, (0.25 + 0.6 * k) * flicker);
    for (const dx of [-70, 0, 70]) g.lineBetween(NOSE.x, NOSE.y + this.bobY, tx + dx * (1 - k), ty);
  }

  private flashRing(x: number, y: number, r: number): void {
    const scene = this.scene;
    const glow = scene.add.image(x, y + this.bobY, TEX.glow).setTint(this.color).setBlendMode(Phaser.BlendModes.ADD)
      .setScale((r * 2.4) / 128).setAlpha(0.8);
    const ring = scene.add.graphics();
    ring.lineStyle(2, this.color, 1);
    ring.strokeCircle(0, 0, r);
    ring.lineStyle(1, COLORS.white, 0.7);
    ring.strokeCircle(0, 0, r - 3);
    ring.setPosition(x, y + this.bobY);
    this.add([glow, ring]);
    scene.tweens.add({ targets: glow, alpha: 0, duration: 380, ease: 'Quad.easeOut', onComplete: () => glow.destroy() });
    scene.tweens.add({ targets: ring, scale: 1.2, alpha: 0, duration: 420, ease: 'Cubic.easeOut', onComplete: () => ring.destroy() });
  }

  private domeFlicker(): void {
    if (this.domeAlpha <= 0.01) return;
    const scene = this.scene;
    scene.tweens.add({ targets: this, domeAlpha: { from: 1.8, to: 1 }, duration: 260, ease: 'Quad.easeOut' });
  }

  private tintHull(tint: number | null): void {
    for (const h of this.hullParts) {
      if (tint === null) h.clearTint();
      else h.setTint(tint);
    }
  }
}

function lerpColor(a: number, b: number, k: number): number {
  const ch = (c: number, s: number): number => (c >> s) & 0xff;
  const mix = (s: number): number => Math.round(ch(a, s) + (ch(b, s) - ch(a, s)) * k);
  return (mix(16) << 16) | (mix(8) << 8) | mix(0);
}
