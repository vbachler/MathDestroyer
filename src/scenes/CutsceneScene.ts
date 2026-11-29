import Phaser from 'phaser';
import { app } from '../app';
import { markStorySeen } from '../core/story';
import type { Cutscene, StoryPanel } from '../core/story';
import { IMG, MANIFEST_URL, hasImage, linePortrait, storyImageKey, voiceUrlFor } from '../fx/assets';
import { coverScale } from '../fx/backdrop';
import { TEX } from '../fx/textures';
import { VoiceLine } from '../fx/VoiceLine';
import { Button } from '../ui/Button';
import { capsStyle, numeralStyle, titleStyle } from '../ui/TextStyles';
import { COLORS, CSS, DEPTH, GAME_HEIGHT, GAME_WIDTH, LETTER_SPACING, SIZES, SPACING } from '../ui/theme';

export interface CutsceneSceneData {
  panels: StoryPanel[];
  /** i18n key of the chapter title card shown first (null / omitted = none). */
  title?: string | null;
  /** story.seen keys marked when the cutscene ends (played through or skipped). */
  seen?: string[];
  /** Where to go afterwards. */
  onDone: { scene: string; data?: object };
}

/** Scene data for a core Cutscene. */
export function cutsceneData(c: Cutscene, onDone: CutsceneSceneData['onDone']): CutsceneSceneData {
  return { panels: c.panels, title: c.titleKey, seen: c.seen, onDone };
}

const CX = GAME_WIDTH / 2;
const TITLE_MS = 1600;
const FADE_MS = 400;
const CHARS_PER_S = 35;
const AFTER_VOICE_MS = 1200;
const MIN_SILENT_MS = 3500;
const MS_PER_CHAR_SILENT = 60;
const ZOOM_TO = 1.06;
const ZOOM_MS = 14000;
/** Clips already move, so they get only a hint of zoom. */
const CLIP_ZOOM_TO = 1.02;
/** Length of a story clip at normal speed (81 frames at 16 fps). */
const CLIP_SEC = 81 / 16;
/** Slowest playback, so motion never looks frozen. */
const CLIP_RATE_MIN = 0.3;
const CLIP_MANIFEST_KEY = 'cutscene-clip-manifest';
const clipKey = (name: string): string => `story_clip_${name}`;
const BAR_TOP = 586;
const PORTRAIT = 76;
const PORTRAIT_X = 96;
const TEXT_X = PORTRAIT_X + PORTRAIT / 2 + 22;
const TEXT_W = GAME_WIDTH - TEXT_X - 96;
const NULA_COLOR = 0xff3a3a;

/**
 * Story cutscene (ARCHITECTURE.md v12): an optional chapter title card, then one full-screen
 * image per line (slow Ken Burns zoom, vignette, 400 ms crossfade) with a subtitle bar (sender
 * portrait and name, the line typed out) and its voice clip. Click / Enter / Space finishes the
 * typing, then advances; panels advance by themselves after the clip (+1.2 s) or, silent, after
 * max(3.5 s, 60 ms per character). Skip ends it. Missing images fall back to bg_starmap.
 */
export class CutsceneScene extends Phaser.Scene {
  private data_!: CutsceneSceneData;
  private index = -1;
  private image: Phaser.GameObjects.Image | Phaser.GameObjects.Video | null = null;
  private portrait!: Phaser.GameObjects.Image;
  private portraitFrame!: Phaser.GameObjects.Graphics;
  private senderText!: Phaser.GameObjects.Text;
  private lineText!: Phaser.GameObjects.Text;
  private subtitle!: Phaser.GameObjects.Container;
  private readonly voice = new VoiceLine();
  /** Voice clip lengths by line key, from the asset manifest (empty when unknown). */
  private voiceMs: Record<string, number> = {};
  private typing: Phaser.Time.TimerEvent | null = null;
  private advanceTimer: Phaser.Time.TimerEvent | null = null;
  private fullLine = '';
  private inTitle = false;
  private titleObjs: Phaser.GameObjects.GameObject[] = [];
  private titleTween: Phaser.Tweens.Tween | null = null;
  private done = false;

  private readonly onKeyDown = (ev: KeyboardEvent): void => {
    if (ev.repeat) return;
    if (ev.key === 'Enter' || ev.key === ' ' || ev.code === 'Space' || ev.code === 'NumpadEnter') {
      ev.preventDefault();
      this.press();
    } else if (ev.key === 'Escape') {
      this.finish();
    }
  };

  constructor() {
    super('Cutscene');
  }

  init(data: CutsceneSceneData): void {
    this.data_ = data;
  }

  /** Queues the story clips of this cutscene that `npm run art` listed in the manifest. */
  preload(): void {
    const names = [...new Set(this.data_.panels.map((p) => p.image))];
    this.load.json(CLIP_MANIFEST_KEY, MANIFEST_URL);
    this.load.once(`filecomplete-json-${CLIP_MANIFEST_KEY}`, (_k: string, _t: string, data: unknown) => {
      const m = data as { videos?: unknown; voiceMs?: unknown } | null;
      if (m && typeof m.voiceMs === 'object' && m.voiceMs !== null) this.voiceMs = m.voiceMs as Record<string, number>;
      const videos = m?.videos;
      if (!Array.isArray(videos)) return;
      for (const n of names) {
        const url = `assets/story/${n}.mp4`;
        if (videos.includes(url) && !this.cache.video.exists(clipKey(n))) this.load.video(clipKey(n), url, true);
      }
    });
    this.load.once('complete', () => this.cache.json.remove(CLIP_MANIFEST_KEY));
  }

  create(data: CutsceneSceneData): void {
    this.data_ = data;
    this.index = -1;
    this.image = null;
    this.typing = null;
    this.advanceTimer = null;
    this.inTitle = false;
    this.titleObjs = [];
    this.titleTween = null;
    this.done = false;
    this.cameras.main.setBackgroundColor(COLORS.bg);
    app.sfx.startAmbience('menu');

    // Vignette and the dark band under the subtitles, above the images.
    this.add.image(CX, GAME_HEIGHT / 2, TEX.vignette).setDisplaySize(GAME_WIDTH, GAME_HEIGHT)
      .setTint(COLORS.bg).setAlpha(0.9).setDepth(DEPTH.world + 1);
    const shade = this.add.graphics().setDepth(DEPTH.world + 2);
    shade.fillGradientStyle(COLORS.bg, COLORS.bg, COLORS.bg, COLORS.bg, 0, 0, 0.92, 0.92);
    shade.fillRect(0, BAR_TOP - 90, GAME_WIDTH, GAME_HEIGHT - BAR_TOP + 90);

    this.buildSubtitle();
    new Button(this, GAME_WIDTH - SPACING.l - 60, SPACING.l + 16, app.i18n.t('common.skip'), () => this.finish(),
      { width: 120, height: 32, variant: 'ghost', fontSize: SIZES.small + 1 }).setDepth(DEPTH.overlay);

    this.input.on(Phaser.Input.Events.POINTER_UP, (_p: Phaser.Input.Pointer, over: Phaser.GameObjects.GameObject[]) => {
      if (over.length === 0) this.press();
    });
    window.addEventListener('keydown', this.onKeyDown);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      window.removeEventListener('keydown', this.onKeyDown);
      this.voice.stop();
    });

    this.cameras.main.fadeIn(FADE_MS);
    if (data.title) this.showTitle(app.i18n.t(data.title));
    else this.showPanel(0);
  }

  private buildSubtitle(): void {
    const y = BAR_TOP + (GAME_HEIGHT - BAR_TOP) / 2;
    this.portraitFrame = this.add.graphics();
    this.portrait = this.add.image(PORTRAIT_X, y, TEX.glow).setDisplaySize(PORTRAIT, PORTRAIT);
    this.senderText = this.add.text(TEXT_X, y - PORTRAIT / 2 + 2, '', capsStyle({
      fontSize: `${SIZES.label}px`, color: CSS.primary, letterSpacing: LETTER_SPACING.caps,
    }));
    this.lineText = this.add.text(TEXT_X, y - PORTRAIT / 2 + 24, '', numeralStyle({
      fontSize: '23px', color: CSS.text, lineSpacing: 6,
    }));
    this.subtitle = this.add.container(0, 0, [this.portraitFrame, this.portrait, this.senderText, this.lineText])
      .setDepth(DEPTH.hud).setAlpha(0);
  }

  /** Chapter title card: big caps title over black, 1.6 s, then the first panel. */
  private showTitle(title: string): void {
    this.inTitle = true;
    const text = this.add.text(CX, GAME_HEIGHT / 2, title.toUpperCase(), titleStyle({
      fontSize: `${SIZES.hero - 10}px`, color: CSS.text, letterSpacing: LETTER_SPACING.wide * 2, align: 'center',
    })).setOrigin(0.5).setDepth(DEPTH.overlay).setAlpha(0);
    const rule = this.add.rectangle(CX, GAME_HEIGHT / 2 + 40, 80, 1, COLORS.primary, 0.8).setDepth(DEPTH.overlay).setAlpha(0);
    app.sfx.radioChirp();
    this.titleObjs = [text, rule];
    this.titleTween = this.tweens.add({
      targets: [text, rule], alpha: 1, duration: FADE_MS, hold: TITLE_MS, yoyo: true,
      onComplete: () => {
        this.titleObjs.forEach((o) => o.destroy());
        this.titleObjs = [];
        this.endTitle();
      },
    });
  }

  private endTitle(): void {
    if (!this.inTitle) return;
    this.inTitle = false;
    if (!this.done) this.showPanel(0);
  }

  private showPanel(i: number): void {
    if (this.done) return;
    const panels = this.data_.panels;
    if (i >= panels.length) {
      this.finish();
      return;
    }
    this.index = i;
    const panel = panels[i];
    this.swapImage(panel.image, i > 0 && panels[i - 1].image === panel.image);
    this.showLine(panel);
  }

  /** Crossfades to the panel's picture (story image, else bg_starmap, else plain black). */
  private swapImage(name: string, same: boolean): void {
    if (same && this.image) return;
    if (this.cache.video.exists(clipKey(name))) {
      this.swapVisual(this.makeClip(name, this.clipSpanMs(name)));
      return;
    }
    const story = storyImageKey(name);
    const key = hasImage(this, story) ? story : hasImage(this, IMG.bg.starmap) ? IMG.bg.starmap : null;
    const old = this.image;
    this.image = null;
    if (key) {
      const img = this.add.image(CX, GAME_HEIGHT / 2, key).setDepth(DEPTH.world).setAlpha(0);
      const base = coverScale(img.width, img.height);
      img.setScale(base);
      this.tweens.add({ targets: img, alpha: 1, duration: FADE_MS });
      this.tweens.add({ targets: img, scale: base * ZOOM_TO, duration: ZOOM_MS, ease: 'Sine.easeOut' });
      this.image = img;
    }
    this.fadeOld(old);
  }

  /** A looping, muted story clip covering the screen, or null if it cannot play. */
  private makeClip(name: string, spanMs: number): Phaser.GameObjects.Video | null {
    try {
      const v = this.add.video(CX, GAME_HEIGHT / 2, clipKey(name)).setDepth(DEPTH.world).setAlpha(0);
      v.setMute(true);
      // Plays once, forward, slowed so it lasts as long as the lines spoken over it; it then holds
      // its last frame.
      v.play(false);
      v.setPlaybackRate(Phaser.Math.Clamp(CLIP_SEC * 1000 / Math.max(1, spanMs), CLIP_RATE_MIN, 1));
      // The video's size is known only once its texture exists: cover the screen then, and start
      // the slight zoom from that size.
      const fit = (): void => {
        if (!v.active) return;
        v.setDisplaySize(GAME_WIDTH, GAME_HEIGHT);
        this.tweens.add({ targets: v, scaleX: v.scaleX * CLIP_ZOOM_TO, scaleY: v.scaleY * CLIP_ZOOM_TO, duration: ZOOM_MS, ease: 'Sine.easeOut' });
      };
      // Wait until the game object has taken the real video size (its first frame), then fit once.
      const ready = (): boolean => !!v.video && v.video.videoWidth > 0 && v.width === v.video.videoWidth;
      if (ready()) fit();
      else {
        const poll = this.time.addEvent({ delay: 40, repeat: 100, callback: () => {
          if (!v.active) { poll.remove(false); return; }
          if (ready()) { poll.remove(false); fit(); }
        } });
      }
      return v;
    } catch {
      return null;
    }
  }

  /** How long the panels showing `name` (from the current one on) are expected to last. */
  private clipSpanMs(name: string): number {
    const panels = this.data_.panels;
    let ms = 0;
    for (let i = Math.max(0, this.index); i < panels.length && panels[i].image === name; i++) {
      const key = panels[i].key;
      const chars = app.i18n.t(key).length;
      ms += (this.voiceMs[key] ?? Math.max(MIN_SILENT_MS, MS_PER_CHAR_SILENT * chars)) + AFTER_VOICE_MS;
    }
    return ms;
  }

  /** Crossfades from the current visual to `next` (a clip); falls back to nothing when null. */
  private swapVisual(next: Phaser.GameObjects.Video | null): void {
    const old = this.image;
    this.image = next;
    if (next) {
      this.tweens.add({ targets: next, alpha: 1, duration: FADE_MS });
    }
    this.fadeOld(old);
  }

  private fadeOld(old: Phaser.GameObjects.Image | Phaser.GameObjects.Video | null): void {
    if (old) {
      old.setDepth(DEPTH.world - 1);
      this.tweens.add({ targets: old, alpha: 0, delay: FADE_MS / 2, duration: FADE_MS, onComplete: () => old.destroy() });
    }
  }

  private showLine(panel: StoryPanel): void {
    const { t } = app.i18n;
    const nula = panel.sender === 'nula';
    const color = nula ? NULA_COLOR : COLORS.primary;
    const css = `#${color.toString(16).padStart(6, '0')}`;
    const portrait = linePortrait(panel.sender);
    const g = this.portraitFrame;
    g.clear();
    g.lineStyle(1, color, 0.85);
    g.strokeRect(PORTRAIT_X - PORTRAIT / 2 - 1.5, this.portrait.y - PORTRAIT / 2 - 1.5, PORTRAIT + 3, PORTRAIT + 3);
    if (portrait && hasImage(this, portrait)) {
      this.portrait.setTexture(portrait).setDisplaySize(PORTRAIT, PORTRAIT).clearTint().setBlendMode(Phaser.BlendModes.NORMAL);
    } else {
      this.portrait.setTexture(TEX.glow).setDisplaySize(PORTRAIT * 1.2, PORTRAIT * 1.2)
        .setTint(nula ? NULA_COLOR : COLORS.primaryDim).setBlendMode(Phaser.BlendModes.ADD);
    }
    this.senderText.setText(t(`story.sender.${panel.sender}`).toUpperCase()).setColor(css);
    this.lineText.setColor(nula ? css : CSS.text);
    this.lineText.setWordWrapWidth(TEXT_W, true);
    this.fullLine = this.lineText.getWrappedText(t(panel.key)).join('\n');
    this.lineText.setWordWrapWidth(null);
    this.lineText.setText('');
    this.tweens.killTweensOf(this.subtitle);
    this.subtitle.setAlpha(0);
    this.tweens.add({ targets: this.subtitle, alpha: 1, duration: 260 });

    this.typing?.remove(false);
    let shown = 0;
    const total = this.fullLine.length;
    this.typing = this.time.addEvent({
      delay: 1000 / CHARS_PER_S,
      repeat: Math.max(0, total - 1),
      callback: () => {
        shown = Math.min(total, shown + 1);
        this.lineText.setText(this.fullLine.slice(0, shown));
      },
    });

    if (nula) app.sfx.alienChatter(1.6, 0.7);
    else app.sfx.radioChirp();
    const index = this.index;
    this.scheduleAdvance(Math.max(MIN_SILENT_MS, MS_PER_CHAR_SILENT * total));
    this.voice.play(voiceUrlFor(panel.key, app.i18n.locale), app.save.settings.sfxVolume, {
      // A real clip: wait for its end instead of the silent timer.
      onStart: () => { if (this.index === index) this.advanceTimer?.remove(false); },
      onEnd: () => { if (this.index === index) this.scheduleAdvance(AFTER_VOICE_MS); },
    });
  }

  private scheduleAdvance(ms: number): void {
    this.advanceTimer?.remove(false);
    const index = this.index;
    this.advanceTimer = this.time.delayedCall(ms, () => {
      if (this.index === index) this.next();
    });
  }

  /** Click / Enter / Space: finish the typing first, then the next panel. */
  private press(): void {
    if (this.done) return;
    if (this.inTitle) {
      this.titleTween?.stop();
      this.titleObjs.forEach((o) => o.destroy());
      this.titleObjs = [];
      this.endTitle();
      return;
    }
    if (this.typing && this.typing.getOverallProgress() < 1) {
      this.typing.remove(false);
      this.typing = null;
      this.lineText.setText(this.fullLine);
      return;
    }
    this.next();
  }

  private next(): void {
    this.advanceTimer?.remove(false);
    this.advanceTimer = null;
    this.voice.stop();
    this.showPanel(this.index + 1);
  }

  /** Marks the story keys seen and leaves (after the last panel or on Skip). */
  private finish(): void {
    if (this.done) return;
    this.done = true;
    this.voice.stop();
    this.typing?.remove(false);
    this.advanceTimer?.remove(false);
    const seen = this.data_.seen ?? [];
    if (seen.length > 0) {
      app.save = markStorySeen(app.save, ...seen);
      app.persist();
    }
    const { scene, data } = this.data_.onDone;
    this.cameras.main.fadeOut(FADE_MS, 0, 0, 0);
    this.cameras.main.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => this.scene.start(scene, data));
  }
}
