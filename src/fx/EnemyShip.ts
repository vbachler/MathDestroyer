import Phaser from 'phaser';
import { numeralStyle } from '../ui/TextStyles';
import { COLORS, CSS, LINE_WIDTH, SIZES } from '../ui/theme';
import { hasImage, IMG } from './assets';
import type { EnemyLook } from './assets';
import { TAG_GAP } from './battleLayout';
import type { Point, TagSide } from './battleLayout';
import { TEX } from './textures';

/** 0 = far, 1 = approaching, 2 = about to hit. */
export type ThreatLevel = 0 | 1 | 2;

const TAG_PAD_X = 9;
const TAG_PAD_Y = 3;
/** The aiming line shows in the last quarter of the charge. */
const AIM_FROM_CHARGE = 0.75;
/** Nose of the hull below the centre, as a fraction of the ship size (the nose points down). */
const NOSE = 0.42;
/** hp pips under the tag (multi-hp enemies). */
const PIP_W = 7;
const PIP_H = 3;
const PIP_GAP = 3;
const PIP_DY = 4;

/** Optional look of a v10 enemy: tint, glow colour and hp. */
export interface EnemyShipOptions {
  /** Hull tint (fallback art of a faction without its own image); null = none. */
  tint?: number | null;
  /** Engine glow and shield-flash colour (default COLORS.danger). */
  glow?: number;
  hp?: number;
  maxHp?: number;
  /** Tag frame colour while not critical (default COLORS.primary): pods teal, the ace gold (v13). */
  tagColor?: number;
  /** Hull spin in radians per second (mines). */
  spin?: number;
  /** The glow sits on the centre and pulses (a mine's core) instead of trailing from the engines. */
  coreGlow?: boolean;
}

/** Visible hull width as a fraction of the 256 px frame (measured from the alpha of each image). */
const HULL_WIDTH: Readonly<Record<string, number>> = {
  [IMG.ships.enemyA]: 0.62,
  [IMG.ships.enemyB]: 0.56,
  [IMG.ships.enemyC]: 0.41,
};

/**
 * Hostile ship: image sprite (nose down) with a faint engine glow, scaled by depth, and its
 * problem on a compact dark tag beside it, joined by a hairline. The container origin is the
 * ship centre. The tag keeps its size (numerals SIZES.problem, never smaller) while the ship
 * grows; the scene picks the tag side (`setTagSide`) with layoutTags().
 */
export class EnemyShip extends Phaser.GameObjects.Container {
  tagWidth: number;
  readonly tagHeight: number;

  private readonly hull: Phaser.GameObjects.Image;
  private readonly engine: Phaser.GameObjects.Image;
  private readonly noseGlow: Phaser.GameObjects.Image;
  private readonly aim: Phaser.GameObjects.Graphics;
  private charge: number | null = null;
  private readonly hairline: Phaser.GameObjects.Graphics;
  private readonly plate: Phaser.GameObjects.Graphics;
  private readonly text: Phaser.GameObjects.Text;
  private readonly hullFrac: number;
  private size = 0;
  private side: TagSide | null = null;
  private threat: ThreatLevel | -1 = -1;
  private glowPhase = Math.random() * Math.PI * 2;
  private readonly glowColor: number;
  private hp: number;
  private readonly maxHp: number;
  private readonly pips: Phaser.GameObjects.Graphics;
  private readonly tagColor: number;
  private readonly spin: number;
  private readonly coreGlow: boolean;

  /** `texture` is enemyLookFor(...).texture; a missing image falls back to the procedural hull. */
  constructor(scene: Phaser.Scene, x: number, y: number, problem: string, texture: string | EnemyLook, size: number,
    opts: EnemyShipOptions = {}) {
    super(scene, x, y);
    const look: EnemyLook = typeof texture === 'string' ? { texture, tint: null } : texture;
    const key = hasImage(scene, look.texture) ? look.texture : TEX.enemy;
    this.hullFrac = HULL_WIDTH[key] ?? 0.9;
    this.glowColor = opts.glow ?? COLORS.danger;
    this.tagColor = opts.tagColor ?? COLORS.primary;
    this.spin = opts.spin ?? 0;
    this.coreGlow = opts.coreGlow === true;
    this.maxHp = Math.max(1, opts.maxHp ?? 1);
    this.hp = Math.min(this.maxHp, Math.max(0, opts.hp ?? this.maxHp));

    this.engine = scene.add.image(0, 0, TEX.glow)
      .setTint(this.glowColor)
      .setBlendMode(Phaser.BlendModes.ADD);
    this.hull = scene.add.image(0, 0, key);
    const tint = opts.tint ?? look.tint;
    if (tint !== null && tint !== undefined) this.hull.setTint(tint);
    this.noseGlow = scene.add.image(0, 0, TEX.glow)
      .setTint(COLORS.danger)
      .setBlendMode(Phaser.BlendModes.ADD)
      .setVisible(false);
    this.aim = scene.add.graphics().setVisible(false);

    this.text = scene.add.text(0, 0, problem, numeralStyle({ fontSize: `${SIZES.problem}px`, color: CSS.text })).setOrigin(0.5);
    this.tagWidth = Math.ceil(this.text.width) + TAG_PAD_X * 2;
    this.tagHeight = Math.ceil(this.text.height) + TAG_PAD_Y * 2;
    this.hairline = scene.add.graphics();
    this.plate = scene.add.graphics();
    this.pips = scene.add.graphics();

    this.add([this.aim, this.engine, this.hull, this.noseGlow, this.hairline, this.plate, this.text, this.pips]);
    // A mine's core lights blink over the hull (additive), not behind it.
    if (this.coreGlow) this.moveAbove(this.engine, this.hull);
    this.setShipSize(size);
    this.setTagSide('right');
    this.setThreat(0);
    scene.add.existing(this);
    // The tag flip and shield flash tween children: stop them with the ship.
    this.once(Phaser.GameObjects.Events.DESTROY, () => {
      scene.tweens.killTweensOf(this.text);
      for (const child of this.list) scene.tweens.killTweensOf(child);
    });
  }

  /** Half the visible hull width at the current size. */
  get shipHalfWidth(): number {
    return (this.size * this.hullFrac) / 2;
  }

  get shipHalfHeight(): number {
    return this.size / 2;
  }

  get shipSize(): number {
    return this.size;
  }

  /** Ship length in px (the 256 px frame scaled to it). */
  setShipSize(size: number): this {
    if (Math.abs(size - this.size) < 0.25) return this;
    this.size = size;
    this.hull.setScale(size / this.hull.width);
    // Engines are at the top of the hull (the nose points down); a mine glows from its core.
    if (this.coreGlow) this.engine.setPosition(0, 0).setScale((size * 1.1) / 128);
    else this.engine.setPosition(0, -size * 0.42).setScale((size * 0.9) / 128, (size * 0.55) / 128);
    if (this.side) this.layoutTag(this.side, true);
    return this;
  }

  setTagSide(side: TagSide): this {
    if (side === this.side) return this;
    this.layoutTag(side, false);
    return this;
  }

  setThreat(level: ThreatLevel): this {
    if (level === this.threat) return this;
    this.threat = level;
    this.drawTag();
    return this;
  }

  /** Nose of the hull in view coordinates (where an armed ship's shot leaves). */
  get nose(): Point {
    return { x: this.x, y: this.y + this.size * NOSE };
  }

  /**
   * Armed ship: `charge` 0..1 (null = unarmed). A red glow at the nose grows with the charge;
   * in the last quarter a hairline red aiming line runs to `target` (the cockpit, view coords).
   */
  setCharge(charge: number | null, target: Point): this {
    this.charge = charge;
    if (charge === null) {
      this.noseGlow.setVisible(false);
      this.aim.setVisible(false);
      return this;
    }
    const c = Math.min(1, Math.max(0, charge));
    const flicker = 0.85 + 0.15 * Math.sin(this.glowPhase * 3.1);
    // Charging starts high on the screen where ships are small (v9): the glow has a visible
    // floor from the first moment and grows over the whole charge.
    this.noseGlow.setVisible(true)
      .setPosition(0, this.size * NOSE)
      .setScale((this.size * (0.6 + 1.0 * c)) / 128)
      .setAlpha((0.5 + 0.45 * c) * flicker);
    const g = this.aim;
    if (c < AIM_FROM_CHARGE) {
      g.setVisible(false);
      return this;
    }
    const k = (c - AIM_FROM_CHARGE) / (1 - AIM_FROM_CHARGE);
    g.clear().setVisible(true);
    g.lineStyle(LINE_WIDTH, COLORS.danger, (0.25 + 0.55 * k) * flicker);
    g.lineBetween(0, this.size * NOSE, target.x - this.x, target.y - this.y);
    return this;
  }

  /** hp left (multi-hp enemies show it as pips under the tag). */
  setHp(hp: number): this {
    const v = Math.min(this.maxHp, Math.max(0, hp));
    if (v === this.hp) return this;
    this.hp = v;
    this.drawTag();
    return this;
  }

  /** Armour hit: a ring in the glow colour flashes round the hull. */
  shieldFlash(): this {
    const scene = this.scene;
    const r = Math.max(this.shipHalfWidth, this.size * 0.42) + 6;
    const glow = scene.add.image(0, 0, TEX.glow).setTint(this.glowColor).setBlendMode(Phaser.BlendModes.ADD)
      .setScale((r * 2.4) / 128).setAlpha(0.75);
    const ring = scene.add.graphics();
    ring.lineStyle(2, this.glowColor, 1);
    ring.strokeCircle(0, 0, r);
    ring.lineStyle(1, COLORS.white, 0.7);
    ring.strokeCircle(0, 0, r - 3);
    this.addAt([glow, ring], this.getIndex(this.noseGlow) + 1);
    scene.tweens.add({ targets: glow, alpha: 0, duration: 380, ease: 'Quad.easeOut', onComplete: () => glow.destroy() });
    scene.tweens.add({
      targets: ring, scale: 1.18, alpha: 0, duration: 420, ease: 'Cubic.easeOut', onComplete: () => ring.destroy(),
    });
    return this;
  }

  /** Hides the problem tag (a rescued pod being pulled in). */
  hideTag(): this {
    for (const part of [this.hairline, this.plate, this.text, this.pips]) part.setVisible(false);
    return this;
  }

  /** Swaps the tag to the next problem with a quick vertical flip. */
  swapProblem(problem: string): this {
    const scene = this.scene;
    scene.tweens.killTweensOf(this.text);
    scene.tweens.add({
      targets: this.text, scaleY: 0, duration: 90, ease: 'Quad.easeIn',
      onComplete: () => {
        if (!this.active || !this.text.active) return;   // destroyed during the flip
        this.text.setText(problem);
        this.tagWidth = Math.ceil(this.text.width) + TAG_PAD_X * 2;
        if (this.side) this.layoutTag(this.side, true);
        scene.tweens.add({ targets: this.text, scaleY: 1, duration: 120, ease: 'Quad.easeOut' });
      },
    });
    return this;
  }

  /** Engine glow shimmer; call every frame. */
  tick(dtMs: number): void {
    this.glowPhase += dtMs * 0.012;
    if (this.spin !== 0) this.hull.rotation += (this.spin * dtMs) / 1000;
    if (this.coreGlow) {
      // A mine's core blinks red, faster as it closes in (threat).
      const rate = this.threat === 2 ? 3.2 : this.threat === 1 ? 1.8 : 1;
      this.engine.setAlpha(Math.sin(this.glowPhase * rate) > 0.2 ? 0.7 : 0.1);
    } else {
      this.engine.setAlpha(0.32 + 0.1 * Math.sin(this.glowPhase) + 0.05 * Math.sin(this.glowPhase * 2.7));
    }
    if (this.charge !== null) {
      // A hot white core flickers in once the shot is close.
      const c = this.charge;
      this.noseGlow.setTint(c > 0.85 && Math.sin(this.glowPhase * 7) > 0 ? 0xffb0a0 : COLORS.danger);
    }
  }

  /** Arrival: fades in while the hull drops into place. */
  playEntry(durationMs = 500): this {
    this.setAlpha(0);
    this.scene.tweens.add({ targets: this, alpha: 1, duration: durationMs, ease: 'Quad.easeOut' });
    for (const part of [this.hull, this.engine]) {
      const y = part.y;
      part.y = y - 18;
      this.scene.tweens.add({ targets: part, y, duration: durationMs, ease: 'Cubic.easeOut' });
    }
    return this;
  }

  private layoutTag(side: TagSide, force: boolean): void {
    if (!force && side === this.side) return;
    this.side = side;
    const dir = side === 'right' ? 1 : -1;
    const near = dir * (this.shipHalfWidth + TAG_GAP);
    this.text.setPosition(near + dir * (this.tagWidth / 2), 0);
    this.drawTag();
  }

  private drawTag(): void {
    if (!this.side) return;
    const dir = this.side === 'right' ? 1 : -1;
    const w = this.tagWidth;
    const h = this.tagHeight;
    const near = dir * (this.shipHalfWidth + TAG_GAP);
    const left = dir > 0 ? near : near - w;
    const critical = this.threat === 2;
    const frame = critical ? COLORS.danger : this.tagColor;

    const p = this.plate;
    p.clear();
    // Opaque enough to stay legible over the bright planet.
    p.fillStyle(COLORS.plate, 0.9);
    p.fillRect(left, -h / 2, w, h);
    p.lineStyle(LINE_WIDTH, frame, this.threat === 0 ? 0.75 : 1);
    p.strokeRect(left + 0.5, -h / 2 + 0.5, w - 1, h - 1);
    if (this.threat >= 1) {
      // Short bar on the outer edge: a shape cue that does not depend on colour.
      p.fillStyle(frame, 1);
      p.fillRect(dir > 0 ? left + w - 3 : left, -h / 2, 3, h);
    }

    const g = this.hairline;
    g.clear();
    const from = dir * (this.shipHalfWidth + 2);
    g.lineStyle(LINE_WIDTH, frame, 0.7);
    g.lineBetween(from, 0.5, near, 0.5);
    if (critical) {
      // Downward chevron on the hairline: about to hit.
      const mx = (from + near) / 2;
      g.fillStyle(frame, 1);
      g.fillTriangle(mx - 4, -3, mx + 4, -3, mx, 3);
    }

    const pg = this.pips;
    pg.clear();
    if (this.maxHp <= 1) return;
    // hp pips centred under the tag: filled = hp left, outlined = armour already broken.
    const total = this.maxHp * PIP_W + (this.maxHp - 1) * PIP_GAP;
    const x0 = left + (w - total) / 2;
    const y0 = h / 2 + PIP_DY;
    pg.fillStyle(COLORS.plate, 0.85);
    pg.fillRect(x0 - 2, y0 - 2, total + 4, PIP_H + 4);
    for (let i = 0; i < this.maxHp; i++) {
      const x = x0 + i * (PIP_W + PIP_GAP);
      if (i < this.hp) {
        pg.fillStyle(this.glowColor, 1);
        pg.fillRect(x, y0, PIP_W, PIP_H);
      } else {
        pg.lineStyle(1, this.glowColor, 0.6);
        pg.strokeRect(x + 0.5, y0 + 0.5, PIP_W - 1, PIP_H - 1);
      }
    }
  }
}
