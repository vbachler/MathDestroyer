import Phaser from 'phaser';
import { COLORS, LINE_WIDTH } from '../ui/theme';
import { IMG, hasImage } from './assets';
import { TEX } from './textures';

/** Drawn length of the freighter (px) and its hull height as a share of that (the art is ~5.3 : 1). */
export const FREIGHTER_W = 300;
const HULL_H = FREIGHTER_W * 0.19;
/** Convoy running lights: green to starboard, white along the spine, red to port. */
const LIGHTS: ReadonlyArray<{ x: number; y: number; color: number; phase: number }> = [
  { x: -0.46, y: -0.32, color: 0x7fe08a, phase: 0 },
  { x: -0.2, y: -0.34, color: 0xffffff, phase: 0.25 },
  { x: 0.06, y: -0.34, color: 0xffffff, phase: 0.5 },
  { x: 0.3, y: -0.3, color: 0x7fe08a, phase: 0.75 },
  { x: -0.46, y: 0.32, color: 0xff5a4f, phase: 0.5 },
  { x: 0.3, y: 0.3, color: 0xff5a4f, phase: 0 },
];
const PIP_W = 16;
const PIP_H = 4;
const PIP_GAP = 4;

/**
 * The convoy's freighter (v13): the long hull (nose right) with blinking convoy lights, an engine
 * glow at the stern, hp pips above it and fires that grow with the damage. The container origin is
 * the hull centre.
 */
export class FreighterShip extends Phaser.GameObjects.Container {
  private readonly engine: Phaser.GameObjects.Image;
  private readonly lights: Phaser.GameObjects.Image[] = [];
  private readonly pips: Phaser.GameObjects.Graphics;
  private readonly fires: Phaser.GameObjects.Image[] = [];
  private readonly hull: Phaser.GameObjects.Image | Phaser.GameObjects.Graphics;
  private clock = 0;
  private hp: number;
  private readonly maxHp: number;
  private boost = 0;

  constructor(scene: Phaser.Scene, x: number, y: number, maxHp: number) {
    super(scene, x, y);
    this.maxHp = maxHp;
    this.hp = maxHp;
    this.engine = scene.add.image(-FREIGHTER_W * 0.5, 0, TEX.glow).setTint(0x7cc4ff)
      .setBlendMode(Phaser.BlendModes.ADD).setScale(70 / 128, 34 / 128).setAlpha(0.6);
    if (hasImage(scene, IMG.missions.freighter)) {
      const img = scene.add.image(0, 0, IMG.missions.freighter);
      img.setScale(FREIGHTER_W / img.width);
      this.hull = img;
    } else {
      // Stand-in: a grey hull with a pointed bow and cargo bays.
      const g = scene.add.graphics();
      g.fillStyle(0x59606b, 1);
      g.fillRect(-FREIGHTER_W / 2, -HULL_H / 2, FREIGHTER_W * 0.82, HULL_H);
      g.fillTriangle(FREIGHTER_W * 0.32, -HULL_H / 2, FREIGHTER_W / 2, 0, FREIGHTER_W * 0.32, HULL_H / 2);
      g.fillStyle(0xb06a3a, 1);
      for (let i = 0; i < 6; i++) g.fillRect(-FREIGHTER_W * 0.44 + i * 38, -HULL_H * 0.32, 30, HULL_H * 0.64);
      this.hull = g;
    }
    this.add([this.engine, this.hull]);
    for (const l of LIGHTS) {
      const img = scene.add.image(l.x * FREIGHTER_W, l.y * HULL_H * 1.6, TEX.glow).setTint(l.color)
        .setBlendMode(Phaser.BlendModes.ADD).setScale(14 / 128);
      this.lights.push(img);
    }
    this.add(this.lights);
    this.pips = scene.add.graphics();
    this.add(this.pips);
    this.drawPips();
    scene.add.existing(this);
  }

  setHp(hp: number): this {
    const v = Math.max(0, Math.min(this.maxHp, hp));
    if (v === this.hp) return this;
    const lost = v < this.hp;
    this.hp = v;
    this.drawPips();
    // One fire per lost hp, along the cargo deck; a repair puts the newest out.
    const want = this.maxHp - v;
    while (this.fires.length < want) {
      const fx = (-0.38 + 0.15 * this.fires.length + (Math.random() - 0.5) * 0.06) * FREIGHTER_W;
      const fire = this.scene.add.image(fx, (Math.random() - 0.5) * HULL_H * 0.5, TEX.glow).setTint(0xff7a2a)
        .setBlendMode(Phaser.BlendModes.ADD).setScale(26 / 128).setAlpha(0.8);
      this.addAt(fire, this.getIndex(this.pips));
      this.fires.push(fire);
    }
    while (this.fires.length > want) this.fires.pop()?.destroy();
    if (this.hull instanceof Phaser.GameObjects.Image) {
      const k = v / this.maxHp;
      const c = Math.round(150 + 105 * k);
      this.hull.setTint(Phaser.Display.Color.GetColor(255, c, c));
    }
    if (lost) this.scene.tweens.add({ targets: this, angle: { from: -1.2, to: 0 }, duration: 260, ease: 'Back.easeOut' });
    return this;
  }

  /** Departure: the engine flares and keeps burning bright. */
  setLeaving(): this {
    this.boost = 1;
    return this;
  }

  /** Where a shot at the freighter lands near `x` (view coords). */
  hitPoint(x: number): { x: number; y: number } {
    const local = Math.max(-FREIGHTER_W * 0.42, Math.min(FREIGHTER_W * 0.42, x - this.x));
    return { x: this.x + local, y: this.y + (Math.random() - 0.5) * HULL_H * 0.5 };
  }

  tick(dtMs: number): void {
    this.clock += dtMs;
    const t = this.clock / 1000;
    LIGHTS.forEach((l, i) => {
      const on = ((t * 0.9 + l.phase) % 1) < 0.18;
      this.lights[i].setAlpha(on ? 1 : 0.18);
    });
    const flare = 0.55 + 0.08 * Math.sin(t * 13) + 0.45 * this.boost;
    this.engine.setAlpha(Math.min(1, flare)).setScale((70 + 110 * this.boost) / 128, (34 + 20 * this.boost) / 128)
      .setX(-FREIGHTER_W * 0.5 - 20 * this.boost);
    for (const [i, f] of this.fires.entries()) {
      f.setAlpha(0.55 + 0.35 * Math.sin(t * 17 + i * 2.1)).setScale((22 + 8 * Math.sin(t * 11 + i)) / 128);
    }
  }

  private drawPips(): void {
    const g = this.pips;
    g.clear();
    const total = this.maxHp * PIP_W + (this.maxHp - 1) * PIP_GAP;
    const x0 = -total / 2;
    const y0 = -HULL_H / 2 - 16;
    g.fillStyle(COLORS.plate, 0.85);
    g.fillRect(x0 - 3, y0 - 3, total + 6, PIP_H + 6);
    for (let i = 0; i < this.maxHp; i++) {
      const x = x0 + i * (PIP_W + PIP_GAP);
      const low = this.hp <= 2;
      if (i < this.hp) {
        g.fillStyle(low ? COLORS.danger : 0x7cc4ff, 1);
        g.fillRect(x, y0, PIP_W, PIP_H);
      } else {
        g.lineStyle(LINE_WIDTH, 0x7cc4ff, 0.5);
        g.strokeRect(x + 0.5, y0 + 0.5, PIP_W - 1, PIP_H - 1);
      }
    }
  }
}
