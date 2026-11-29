import Phaser from 'phaser';
import { drawBrackets } from '../ui/Panel';
import { capsStyle, numeralStyle } from '../ui/TextStyles';
import { COLORS, CSS, LETTER_SPACING, SIZES } from '../ui/theme';
import { hasImage } from './assets';
import type { EnemyLook } from './assets';
import { TEX } from './textures';

/** Everything the card shows, already translated. */
export interface ContactCardContent {
  title: string;          // "New contact"
  name: string;           // ship name
  line: string;           // one radio line
  sender: string;         // "Admiral Tarrow"
  portrait: string;       // texture key of the sender
  hint: string;           // "Takes 2 hits"
  hp: number;             // pips beside the hint
  look: EnemyLook;
  color: number;          // faction colour (frame, glow)
}

const CARD_W = 520;
const CARD_H = 230;
const SHIP_BOX = 190;
const PAD = 16;
const TEXT_X = -CARD_W / 2 + SHIP_BOX + PAD * 2;
const TEXT_W = CARD_W / 2 - TEXT_X - PAD;
const PORTRAIT = 34;

/**
 * NEW CONTACT: shown once when a never-met enemy type appears. The ship large on the left in its
 * faction glow, on the right the ship name, one radio line from the admiral and a short hint.
 * Same frame language as the call card (dark backing, corner brackets). (x, y) is the centre.
 */
export class ContactCard extends Phaser.GameObjects.Container {
  constructor(scene: Phaser.Scene, x: number, y: number, c: ContactCardContent) {
    super(scene, x, y);
    const top = -CARD_H / 2;
    const left = -CARD_W / 2;

    const g = scene.add.graphics();
    g.fillStyle(COLORS.bg, 0.9);
    g.fillRect(left, top, CARD_W, CARD_H);
    drawBrackets(g, left, top, CARD_W, CARD_H, c.color, 0.9, 14);
    g.lineStyle(1, c.color, 0.25);
    g.lineBetween(left + SHIP_BOX + PAD * 1.5, top + PAD, left + SHIP_BOX + PAD * 1.5, top + CARD_H - PAD);

    // The ship, large, over a soft glow in the faction colour.
    const sx = left + PAD + SHIP_BOX / 2;
    const glow = scene.add.image(sx, 0, TEX.glow).setTint(c.color).setBlendMode(Phaser.BlendModes.ADD)
      .setScale((SHIP_BOX * 1.3) / 128).setAlpha(0.35);
    const key = hasImage(scene, c.look.texture) ? c.look.texture : TEX.enemy;
    const ship = scene.add.image(sx, 0, key);
    ship.setScale((SHIP_BOX * 0.92) / Math.max(ship.width, ship.height));
    if (c.look.tint !== null) ship.setTint(c.look.tint);
    scene.tweens.add({ targets: ship, y: 5, duration: 1600, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' });

    const colorCss = `#${c.color.toString(16).padStart(6, '0')}`;
    const title = scene.add.text(TEXT_X, top + PAD, c.title.toUpperCase(), capsStyle({
      fontSize: `${SIZES.small}px`, color: colorCss, letterSpacing: LETTER_SPACING.wide,
    }));
    const name = scene.add.text(TEXT_X, top + PAD + 20, c.name.toUpperCase(), capsStyle({
      fontSize: `${SIZES.heading}px`, color: CSS.text, letterSpacing: LETTER_SPACING.caps,
      wordWrap: { width: TEXT_W, useAdvancedWrap: true },
    }));

    // Radio line: small portrait, sender, the line in the mono font.
    const ry = top + 104;
    const portrait = hasImage(scene, c.portrait)
      ? scene.add.image(TEXT_X + PORTRAIT / 2, ry + PORTRAIT / 2, c.portrait).setDisplaySize(PORTRAIT, PORTRAIT)
      : scene.add.image(TEXT_X + PORTRAIT / 2, ry + PORTRAIT / 2, TEX.glow).setDisplaySize(PORTRAIT, PORTRAIT).setTint(COLORS.primaryDim);
    g.lineStyle(1, COLORS.primary, 0.8);
    g.strokeRect(TEXT_X - 1.5, ry - 1.5, PORTRAIT + 3, PORTRAIT + 3);
    const sender = scene.add.text(TEXT_X + PORTRAIT + 10, ry - 1, c.sender.toUpperCase(), capsStyle({
      fontSize: `${SIZES.small - 1}px`, letterSpacing: LETTER_SPACING.caps,
    }));
    const line = scene.add.text(TEXT_X + PORTRAIT + 10, ry + 14, c.line, numeralStyle({
      fontSize: `${SIZES.label}px`, color: CSS.text, lineSpacing: 2,
      wordWrap: { width: TEXT_W - PORTRAIT - 10, useAdvancedWrap: true },
    }));

    // Hint with hp pips.
    const hy = top + CARD_H - PAD - 10;
    const pips = scene.add.graphics();
    for (let i = 0; i < c.hp; i++) {
      pips.fillStyle(c.color, 1);
      pips.fillRect(TEXT_X + i * 13, hy - 2, 9, 4);
    }
    const hint = scene.add.text(TEXT_X + c.hp * 13 + 6, hy, c.hint.toUpperCase(), capsStyle({
      fontSize: `${SIZES.small}px`, color: colorCss, letterSpacing: LETTER_SPACING.caps,
    })).setOrigin(0, 0.5);

    this.add([g, glow, ship, title, name, portrait, sender, line, pips, hint]);
    scene.add.existing(this);
  }
}
