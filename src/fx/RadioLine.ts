import Phaser from 'phaser';
import { drawBrackets } from '../ui/Panel';
import { capsStyle, numeralStyle } from '../ui/TextStyles';
import { COLORS, CSS, LETTER_SPACING, SIZES } from '../ui/theme';
import { hasImage } from './assets';
import { TEX } from './textures';
import { VoiceLine } from './VoiceLine';

/** One radio subtitle, already translated. `portrait` null = alien transmission (a glow in `color`). */
export interface RadioMessage {
  sender: string;
  line: string;
  portrait: string | null;
  color: number;
  voiceUrls: readonly string[];
  volume: number;
  /** Called when it appears (sounds). */
  onShow?: () => void;
  /** How long it stays, ms (default 3000). */
  showMs?: number;
}

const W = 232;
const H = 72;
/** Height of a subtitle box (callers place it). */
export const RADIO_H = H;
const PAD = 8;
const PORTRAIT = 40;
const SHOW_MS = 3000;
const FADE_MS = 180;
/** A line is shown at least this long before a newer one replaces it. */
const MIN_MS = 1400;


/**
 * Call-card style subtitles during the boss fight: portrait, sender and one line in a corner, each
 * shown for 3 s; lines queue. An optional voice clip plays with each (silent when missing).
 */
export class RadioLine {
  private readonly scene: Phaser.Scene;
  private readonly x: number;
  private readonly y: number;
  private readonly depth: number;
  private readonly queue: RadioMessage[] = [];
  private current: Phaser.GameObjects.Container | null = null;
  private timer: Phaser.Time.TimerEvent | null = null;
  private shownAt = 0;
  private readonly voice = new VoiceLine();

  constructor(scene: Phaser.Scene, x: number, y: number, depth: number) {
    this.scene = scene;
    this.x = x;
    this.y = y;
    this.depth = depth;
  }

  /** Shows `msg` now, or next: a newer line replaces one still waiting and cuts the shown one short
   *  (after MIN_MS), so the subtitles keep up with the fight. */
  say(msg: RadioMessage): void {
    this.queue.length = 0;
    this.queue.push(msg);
    const c = this.current;
    if (!c) {
      this.next();
      return;
    }
    this.timer?.remove(false);
    const left = Math.max(0, MIN_MS - (this.scene.time.now - this.shownAt));
    this.timer = this.scene.time.delayedCall(left, () => this.end(c));
  }

  /** Removes everything at once (scene shutdown). */
  clear(): void {
    this.queue.length = 0;
    this.timer?.remove(false);
    this.timer = null;
    this.current?.destroy();
    this.current = null;
    this.voice.stop();
  }

  private next(): void {
    const msg = this.queue.shift();
    if (!msg) return;
    const scene = this.scene;
    const c = scene.add.container(this.x - 24, this.y).setDepth(this.depth).setAlpha(0);
    const g = scene.add.graphics();
    g.fillStyle(COLORS.bg, 0.86);
    g.fillRect(0, 0, W, H);
    drawBrackets(g, 0, 0, W, H, msg.color, 0.85, 8);
    g.lineStyle(1, msg.color, 0.8);
    g.strokeRect(PAD - 1.5, PAD - 1.5, PORTRAIT + 3, PORTRAIT + 3);
    const px = PAD + PORTRAIT / 2;
    const py = PAD + PORTRAIT / 2;
    const portrait = msg.portrait && hasImage(scene, msg.portrait)
      ? scene.add.image(px, py, msg.portrait).setDisplaySize(PORTRAIT, PORTRAIT)
      : scene.add.image(px, py, TEX.glow).setDisplaySize(PORTRAIT * 1.3, PORTRAIT * 1.3).setTint(msg.color)
        .setBlendMode(Phaser.BlendModes.ADD);
    const colorCss = `#${msg.color.toString(16).padStart(6, '0')}`;
    const tx = PAD + PORTRAIT + 10;
    const sender = scene.add.text(tx, PAD - 2, msg.sender.toUpperCase(), capsStyle({
      fontSize: `${SIZES.small}px`, color: msg.portrait ? CSS.textDim : colorCss, letterSpacing: LETTER_SPACING.caps,
    }));
    const line = scene.add.text(tx, PAD + 14, msg.line, numeralStyle({
      fontSize: `${SIZES.label}px`, color: msg.portrait ? CSS.text : colorCss, lineSpacing: 2,
      wordWrap: { width: W - tx - PAD, useAdvancedWrap: true },
    }));
    c.add([g, portrait, sender, line]);
    this.current = c;
    scene.tweens.add({ targets: c, x: this.x, alpha: 1, duration: 220, ease: 'Cubic.easeOut' });
    msg.onShow?.();
    this.voice.play(msg.voiceUrls, msg.volume);
    this.shownAt = scene.time.now;
    this.timer = scene.time.delayedCall(msg.showMs ?? SHOW_MS, () => this.end(c));
  }

  /** Fades the shown line out, then the next one comes. */
  private end(c: Phaser.GameObjects.Container): void {
    this.timer = null;
    if (this.current !== c) return;
    this.current = null;
    this.scene.tweens.add({
      targets: c, alpha: 0, duration: FADE_MS,
      onComplete: () => {
        c.destroy();
        if (!this.current) this.next();
      },
    });
  }
}
