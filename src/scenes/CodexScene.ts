import Phaser from 'phaser';
import { app } from '../app';
import { FACTIONS } from '../core/enemies';
import type { Faction } from '../core/enemies';
import { CODEX_IDS, codexUnlocked, lineSender, seenLines } from '../core/story';
import type { CodexId } from '../core/story';
import { IMG, enemyLookFor, hasImage, linePortrait, storyImageKey, voiceUrlFor } from '../fx/assets';
import { addBackdrop, addShade } from '../fx/backdrop';
import { TEX } from '../fx/textures';
import { VoiceLine } from '../fx/VoiceLine';
import { Button } from '../ui/Button';
import { bodyStyle, capsStyle, numeralStyle } from '../ui/TextStyles';
import { COLORS, CSS, DEPTH, GAME_HEIGHT, GAME_WIDTH, LETTER_SPACING, SIZES, SPACING } from '../ui/theme';

type Tab = 'entries' | 'messages';

const LIST_X = 64;
const LIST_Y = 112;
const ROW_H = 40;
const LIST_W = 260;
const PANEL_X = 400;
const PANEL_W = GAME_WIDTH - PANEL_X - 64;
const IMAGE_Y = 112;
const IMAGE_W = 560;
const IMAGE_H = 315;
const MSG_TOP = 100;
const MSG_BOTTOM = GAME_HEIGHT - 28;
const MSG_ROW = 56;
const NULA_CSS = '#ff3a3a';

const isFaction = (id: string): id is Faction => (FACTIONS as readonly string[]).includes(id);

/** Picture of a codex entry: a story image, a crew portrait or the faction's scout. */
function entryImage(id: CodexId, has: (key: string) => boolean): { key: string; tint: number | null; kind: 'wide' | 'square' | 'ship' } {
  const story: Partial<Record<CodexId, string>> = { lattice: 'prologue_1', static: 'prologue_2', dawn: 'prologue_4', nula: 'ch_negatives' };
  const name = story[id];
  if (name) return { key: storyImageKey(name), tint: null, kind: 'wide' };
  if (isFaction(id)) {
    const look = enemyLookFor(id, 'scout', 0, has);
    return { key: look.texture, tint: look.tint, kind: 'ship' };
  }
  return { key: IMG.portraits[id as 'tarrow' | 'kito' | 'abacus'], tint: null, kind: 'square' };
}

/**
 * The log (Dnevnik): tab 1 lists the codex entries (locked ones show "???") with the selected
 * entry's picture and one or two sentences; tab 2 lists every story line heard so far, in order,
 * each with a replay button for its voice. Esc or Back returns to the menu.
 */
export class CodexScene extends Phaser.Scene {
  private tab: Tab = 'entries';
  private selected: CodexId = 'lattice';
  private content!: Phaser.GameObjects.Container;
  private readonly voice = new VoiceLine();
  private scroll = 0;
  private scrollMax = 0;
  private list: Phaser.GameObjects.Container | null = null;

  private readonly onKeyDown = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape') this.scene.start('Menu');
  };

  constructor() {
    super('Codex');
  }

  create(data?: { tab?: Tab }): void {
    const { t } = app.i18n;
    this.tab = data?.tab ?? 'entries';
    this.scroll = 0;
    this.list = null;
    const unlocked = codexUnlocked(app.save);
    this.selected = unlocked[0] ?? 'lattice';
    app.sfx.startAmbience('menu');
    this.cameras.main.setBackgroundColor(COLORS.bg);
    addBackdrop(this, IMG.bg.menu, { overscan: 1.03 });
    addShade(this, 0.78);

    const tabs: Array<[Tab, string]> = [['entries', t('meta.codex.entries')], ['messages', t('meta.codex.messages')]];
    tabs.forEach(([id, label], i) => {
      new Button(this, LIST_X + 70 + i * 152, 48, label, () => {
        if (this.tab !== id) this.scene.restart({ tab: id });
      }, { width: 140, height: 34, variant: this.tab === id ? 'primary' : 'ghost' }).setDepth(DEPTH.hud);
    });
    new Button(this, GAME_WIDTH - SPACING.l - 50, 48, t('common.back'), () => this.scene.start('Menu'),
      { width: 100, height: 32, variant: 'ghost' }).setDepth(DEPTH.hud);

    this.content = this.add.container(0, 0);
    if (this.tab === 'entries') this.buildEntries(unlocked);
    else this.buildMessages();

    window.addEventListener('keydown', this.onKeyDown);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      window.removeEventListener('keydown', this.onKeyDown);
      this.voice.stop();
    });
  }

  // ------------------------------------------------------------------ entries

  private buildEntries(unlocked: CodexId[]): void {
    const { t } = app.i18n;
    const marker = this.add.graphics();
    const rows: Phaser.GameObjects.Text[] = [];
    const drawMarker = (): void => {
      marker.clear();
      const i = CODEX_IDS.indexOf(this.selected);
      marker.fillStyle(COLORS.primary, 0.12);
      marker.fillRect(LIST_X - 8, LIST_Y + i * ROW_H - ROW_H / 2 + 3, LIST_W, ROW_H - 6);
      marker.fillStyle(COLORS.primary, 0.9);
      marker.fillRect(LIST_X - 8, LIST_Y + i * ROW_H - ROW_H / 2 + 3, 3, ROW_H - 6);
      rows.forEach((r, k) => {
        if (unlocked.includes(CODEX_IDS[k])) r.setColor(CODEX_IDS[k] === this.selected ? CSS.primary : CSS.text);
      });
    };
    this.content.add(marker);
    CODEX_IDS.forEach((id, i) => {
      const open = unlocked.includes(id);
      const row = this.add.text(LIST_X, LIST_Y + i * ROW_H, open ? t(`codex.${id}.title`).toUpperCase() : t('meta.codex.locked'),
        capsStyle({ fontSize: `${SIZES.body}px`, color: open ? CSS.text : CSS.disabled, letterSpacing: LETTER_SPACING.caps }))
        .setOrigin(0, 0.5);
      if (open) {
        row.setInteractive({ useHandCursor: true }).on(Phaser.Input.Events.POINTER_UP, () => {
          app.sfx.click();
          this.selected = id;
          drawMarker();
          this.showEntry(id);
        });
      }
      rows.push(row);
      this.content.add(row);
    });
    if (unlocked.length > 0) {
      drawMarker();
      this.showEntry(this.selected);
    }
  }

  private entry: Phaser.GameObjects.Container | null = null;

  private showEntry(id: CodexId): void {
    const { t } = app.i18n;
    this.entry?.destroy();
    const c = this.add.container(0, 0);
    this.entry = c;
    const pic = entryImage(id, (k) => hasImage(this, k));
    let key: string | null = hasImage(this, pic.key) ? pic.key : null;
    if (!key && pic.kind === 'wide' && hasImage(this, IMG.bg.starmap)) key = IMG.bg.starmap;
    const frame = this.add.graphics();
    const cx = PANEL_X + IMAGE_W / 2;
    const cy = IMAGE_Y + IMAGE_H / 2;
    frame.fillStyle(COLORS.bg, 0.7);
    frame.fillRect(PANEL_X, IMAGE_Y, IMAGE_W, IMAGE_H);
    c.add(frame);
    if (key) {
      const img = this.add.image(cx, cy, key);
      if (pic.kind === 'wide') img.setScale(Math.max(IMAGE_W / img.width, IMAGE_H / img.height));
      else img.setScale(Math.min((IMAGE_H - 24) / img.width, (IMAGE_H - 24) / img.height));
      if (pic.tint !== null) img.setTint(pic.tint);
      const mask = this.make.graphics({}, false).fillRect(PANEL_X, IMAGE_Y, IMAGE_W, IMAGE_H).createGeometryMask();
      img.setMask(mask);
      c.add(img);
    } else {
      c.add(this.add.image(cx, cy, TEX.glow).setTint(id === 'nula' ? 0xff3a3a : COLORS.primaryDim).setScale(2)
        .setBlendMode(Phaser.BlendModes.ADD));
    }
    frame.lineStyle(1, COLORS.primary, 0.5);
    frame.strokeRect(PANEL_X - 0.5, IMAGE_Y - 0.5, IMAGE_W + 1, IMAGE_H + 1);
    const title = this.add.text(PANEL_X, IMAGE_Y + IMAGE_H + 26, t(`codex.${id}.title`).toUpperCase(), capsStyle({
      fontSize: `${SIZES.title}px`, color: id === 'nula' ? NULA_CSS : CSS.primary, letterSpacing: LETTER_SPACING.wide,
    }));
    const text = this.add.text(PANEL_X, title.y + 50, t(`codex.${id}.text`), bodyStyle({
      fontSize: '20px', color: CSS.text, lineSpacing: 6, wordWrap: { width: PANEL_W, useAdvancedWrap: true },
    }));
    c.add([title, text]);
  }

  // ------------------------------------------------------------------ messages

  private buildMessages(): void {
    const { t } = app.i18n;
    const keys = seenLines(app.save);
    if (keys.length === 0) {
      this.content.add(this.add.text(GAME_WIDTH / 2, GAME_HEIGHT / 2, t('meta.codex.empty'), bodyStyle({ color: CSS.textDim }))
        .setOrigin(0.5));
      return;
    }
    const list = this.add.container(0, MSG_TOP);
    this.list = list;
    keys.forEach((key, i) => {
      const y = i * MSG_ROW + MSG_ROW / 2;
      const sender = lineSender(key);
      const nula = sender === 'nula';
      const play = new Button(this, LIST_X + 18, y, '▶', () => {
        this.voice.play(voiceUrlFor(key, app.i18n.locale), app.save.settings.sfxVolume);
      }, { width: 36, height: 30, variant: 'ghost', fontSize: SIZES.small + 1 });
      const portrait = linePortrait(sender);
      const face = portrait && hasImage(this, portrait)
        ? this.add.image(LIST_X + 66, y, portrait).setDisplaySize(40, 40)
        : this.add.image(LIST_X + 66, y, TEX.glow).setDisplaySize(44, 44).setTint(nula ? 0xff3a3a : COLORS.primaryDim)
          .setBlendMode(Phaser.BlendModes.ADD);
      const name = this.add.text(LIST_X + 100, y - 11, t(`story.sender.${sender}`).toUpperCase(), capsStyle({
        fontSize: `${SIZES.small}px`, color: nula ? NULA_CSS : CSS.textDim, letterSpacing: LETTER_SPACING.caps,
      })).setOrigin(0, 0.5);
      const line = this.add.text(LIST_X + 100, y + 9, t(key), numeralStyle({
        fontSize: `${SIZES.body}px`, color: nula ? NULA_CSS : CSS.text,
      })).setOrigin(0, 0.5);
      list.add([play, face, name, line]);
    });
    const viewH = MSG_BOTTOM - MSG_TOP;
    this.scrollMax = Math.max(0, keys.length * MSG_ROW - viewH);
    const mask = this.make.graphics({}, false).fillRect(0, MSG_TOP, GAME_WIDTH, viewH).createGeometryMask();
    list.setMask(mask);
    this.content.add(list);
    // Newest at the bottom: start scrolled to the end.
    this.setScroll(this.scrollMax);
    this.input.on(Phaser.Input.Events.POINTER_WHEEL,
      (_p: Phaser.Input.Pointer, _o: unknown, _dx: number, dy: number) => this.setScroll(this.scroll + dy * 0.6));
    let dragY: number | null = null;
    this.input.on(Phaser.Input.Events.POINTER_DOWN, (p: Phaser.Input.Pointer) => { dragY = p.y; });
    this.input.on(Phaser.Input.Events.POINTER_MOVE, (p: Phaser.Input.Pointer) => {
      if (dragY === null || !p.isDown) return;
      this.setScroll(this.scroll - (p.y - dragY));
      dragY = p.y;
    });
    this.input.on(Phaser.Input.Events.POINTER_UP, () => { dragY = null; });
  }

  private setScroll(v: number): void {
    this.scroll = Math.min(this.scrollMax, Math.max(0, v));
    this.list?.setY(MSG_TOP - this.scroll);
  }
}
