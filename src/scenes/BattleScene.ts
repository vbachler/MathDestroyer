import Phaser from 'phaser';
import { app } from '../app';
import { RIFT_EMERGE_LEAD } from '../audio/Sfx';
import { BattleSim, DOME_X, FIRE_LINE_Y, IMPACT_Y, SPAWN_Y } from '../core/battle';
import type { BattleEvent, BoardingResult, BossState, BossTarget, Enemy, Pod } from '../core/battle';
import { bossChargeMs } from '../core/bosses';
import { tierSpeedFactor } from '../core/content';
import { missionCredits } from '../core/economy';
import { formatProblem } from '../core/facts';
import { MINUS } from '../core/i18n';
import { planetMastery } from '../core/mastery';
import { CLASS_DEFS } from '../core/enemies';
import { ACE_STAY_MS, hasDomes, missionFor } from '../core/missions';
import type { MissionType } from '../core/missions';
import { addContact, applyMission } from '../core/save';
import { sectorFreedBy } from '../core/story';
import type { Fact } from '../core/types';
import {
  battleBgFor, BOSS_COLOR, bossLookFor, bossVoiceUrlFor, enemyLookFor, FACTION_COLOR, hasImage, IMG, portraitFor, voiceUrlFor,
} from '../fx/assets';
import type { EnemyLook } from '../fx/assets';
import { FreighterShip } from '../fx/Freighter';
import { ARRIVAL, BossArrival, prepareArrivalTextures } from '../fx/BossArrival';
import { BOSS_SCREEN_X, BOSS_SCREEN_Y, BossShip } from '../fx/BossShip';
import { explode } from '../fx/Explosion';

import { RADIO_H, RadioLine } from '../fx/RadioLine';

import { ContactCard } from '../fx/ContactCard';
import { VoiceLine } from '../fx/VoiceLine';
import { beam, debris, flash, hexShield, ring, shipExplosion, sparks } from '../fx/BattleFx';
import {
  COCKPIT, GUN_LEFT, GUN_RIGHT, KEY_GAP, KEYPAD_DIGITS, KEYPAD_FIRE, layoutTags, missPoint, PAUSE_RECT, shipScreenY,
  shipSize, STATION_Y,
} from '../fx/battleLayout';
import type { Point, TagItem, TagSide } from '../fx/battleLayout';
import { Dashboard } from '../fx/Dashboard';
import { EnemyShip } from '../fx/EnemyShip';
import type { EnemyShipOptions, ThreatLevel } from '../fx/EnemyShip';
import { ExplanationCard } from '../fx/ExplanationCard';
import { Starfield } from '../fx/Starfield';
import { Station } from '../fx/Station';
import { TEX } from '../fx/textures';
import { Button } from '../ui/Button';
import { addHitZone } from '../ui/hitZone';
import { Keypad } from '../ui/Keypad';
import { isGameKey, keyAction } from '../ui/keymap';
import { MISSION_COLOR, drawMissionGlyph } from '../ui/mapGlyphs';
import { drawBrackets } from '../ui/Panel';
import { capsStyle, numeralStyle } from '../ui/TextStyles';
import { COLORS, CSS, DEPTH, GAME_HEIGHT, GAME_WIDTH, LETTER_SPACING, LINE_WIDTH, SIZES } from '../ui/theme';
import type { BoardingSceneData } from './BoardingScene';
import type { ResultsSceneData } from './ResultsScene';
import type { UpgradeSceneData } from './UpgradeScene';

/** `mission` overrides missionFor(planetId) (DEV hook `__mission.play` and Results' retry). */
export interface BattleSceneData { planetId: string; mission?: MissionType; }

/** Event name UpgradeScene uses to hand the events returned by sim.pickUpgrade() / sim.nextWave() back to Battle. */
export const SIM_EVENTS = 'sim-events';

const TOTAL_WAVES = 3;
const MAX_FRAME_MS = 100;
const CX = GAME_WIDTH / 2;

// Threat cue thresholds (sim y).
const WARN_Y = IMPACT_Y - 180;
const CRIT_Y = IMPACT_Y - 85;

/** Background drift: the image is overscanned by BG_OVERSCAN and wanders slowly inside it. */
const BG_OVERSCAN = 1.08;
const BG_DRIFT_X = 22;
const BG_DRIFT_Y = 9;
const BG_PERIOD_X_MS = 90_000;
const BG_PERIOD_Y_MS = 130_000;

const BANNER_Y = 236;
const WAVE_CLEARED_BANNER_MS = 900;
const END_BANNER_MS = 1500;
const WAVE_BANNER_MS = 1100;
/** The wrong-answer stab lands just after the loud part of the missed shot. */
const WRONG_SOUND_DELAY_MS = 200;
/** Ship hit: shake, then the hull clang just after the zap. */
const HIT_SHAKE_MS = 250;
const HULL_SOUND_DELAY_MS = 70;
/** Breach: alarm, long shake and flashes, then the boarding scene. */
const BREACH_MS = 1500;
/** NEW CONTACT card: input closes it only after this long; it closes itself after CONTACT_AUTO_MS. */
const CONTACT_MIN_MS = 600;
const CONTACT_AUTO_MS = 6000;
/** A carrier's drone slides out of the bay sideways over this long. */
const LAUNCH_SLIDE_MS = 420;
/** Name of banner containers (the contact card clears them). */
const BANNER_NAME = 'banner';
/** Boss intro (v14 rift arrival, timings in fx/BossArrival ARRIVAL): Tarrow's intro line and the boss music after the banner. */
const BOSS_INTRO_LINE_MS = 1500;
const BOSS_MUSIC_MS = 400;
/** Boss death sequence before the mission ends. */
const BOSS_DEATH_MS = 3000;
const BOSS_EXPLOSIONS_MS = 2500;
/** Boss hp bar at the top of the screen. */
const BOSS_BAR_Y = 24;
const BOSS_BAR_W = 420;
const BOSS_BAR_H = 7;
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
/** Mission banner (v13): name and goal under the wave banner at the start. */
const MISSION_BANNER_MS = 3400;
/** Screen y of the convoy's freighter (above the console). */
const FREIGHTER_SCREEN_Y = 522;
/** Rescue: a tractored pod is pulled into the ship over this long. */
const TRACTOR_MS = 750;
/** Minefield proximity beeps start below this sim y; fastest and slowest interval. */
const BEEP_FROM_Y = 300;
const BEEP_SLOW_MS = 760;
const BEEP_FAST_MS = 150;
/** Mission HUD (top-left): icon + name, then the rescue counter or the ace's hp. */
const MHUD_X = 18;
const MHUD_Y = 22;
const css = (c: number): string => `#${c.toString(16).padStart(6, '0')}`;

function threatOf(y: number): ThreatLevel {
  if (y >= CRIT_Y) return 2;
  if (y >= WARN_Y) return 1;
  return 0;
}

const randomFrom = (a: number, b: number): number => a + Math.random() * (b - a);

export class BattleScene extends Phaser.Scene {
  private planetId = '';
  private sim!: BattleSim;
  private bg: Phaser.GameObjects.Image | null = null;
  private starfield: Starfield | null = null;
  private driftMs = 0;
  private ships = new Map<number, EnemyShip>();
  private tagSides = new Map<number, TagSide>();
  private stations: Station[] = [];
  private dash!: Dashboard;

  private explainDim: Phaser.GameObjects.Rectangle | null = null;
  private explainCard: ExplanationCard | null = null;
  private pauseOverlay: Phaser.GameObjects.Container | null = null;
  private contactCard: Phaser.GameObjects.Container | null = null;
  private readonly contactVoice = new VoiceLine();
  private contactDim: Phaser.GameObjects.Rectangle | null = null;
  private contactOpenedAt = 0;
  private contactTimer: Phaser.Time.TimerEvent | null = null;
  /** Launched drones sliding out of their carrier: id -> start x and start time (scene ms). */
  private slides = new Map<number, { fromX: number; at: number }>();

  private paused = false;
  private ending = false;
  /** Between `breach` and the end of the boarding. */
  private breaching = false;
  /** Set when resuming from Boarding (no wave banner then). */
  private quietResume = false;
  private speedScale = 1;
  private breachFx: Phaser.GameObjects.GameObject[] = [];
  /** Boss fight (v11). */
  private boss: BossShip | null = null;
  private arrival: BossArrival | null = null;
  private bossBar: { root: Phaser.GameObjects.Container; fill: Phaser.GameObjects.Graphics; maxHp: number } | null = null;
  private radio: RadioLine | null = null;
  private bossDying = false;
  private lowHullSaid = false;
  /** Mission types (v13). */
  private mission: MissionType = 'defend';
  private forcedMission: MissionType | undefined;
  private freighter: FreighterShip | null = null;
  private podShips = new Map<number, EnemyShip>();
  private missionHud: { root: Phaser.GameObjects.Container; text: Phaser.GameObjects.Text; pips: Phaser.GameObjects.Graphics } | null = null;
  private missionGfx: Phaser.GameObjects.Graphics | null = null;
  private beepClock = 0;

  constructor() {
    super('Battle');
  }

  create(data: BattleSceneData): void {
    this.planetId = data.planetId;
    this.bg = null;
    this.starfield = null;
    this.driftMs = 0;
    this.ships = new Map();
    this.tagSides = new Map();
    this.stations = [];
    this.explainDim = null;
    this.explainCard = null;
    this.pauseOverlay = null;
    this.contactCard = null;
    this.contactDim = null;
    this.contactTimer = null;
    this.slides = new Map();
    this.paused = false;
    this.ending = false;
    this.breaching = false;
    this.quietResume = false;
    this.breachFx = [];
    this.boss = null;
    this.arrival = null;
    this.bossBar = null;
    this.bossDying = false;
    this.lowHullSaid = false;
    this.forcedMission = data.mission;
    this.mission = data.mission ?? missionFor(this.planetId);
    this.freighter = null;
    this.podShips = new Map();
    this.missionHud = null;
    this.missionGfx = null;
    this.beepClock = 0;
    // Boss radio subtitles: bottom-left corner beside the console (top-left when the touch keypad is there).
    const keypad = app.save.settings.keypadAlwaysVisible || this.sys.game.device.input.touch;
    this.radio = new RadioLine(this, 10, keypad ? 52 : GAME_HEIGHT - RADIO_H - 8, DEPTH.overlay - 15);

    const save = app.save;
    const now = app.now();
    // Later systems of a sector are harder: their tier speeds the enemies up.
    this.speedScale = save.settings.gameSpeed * tierSpeedFactor(this.planetId);
    this.sim = new BattleSim({
      planetId: this.planetId,
      totalWaves: TOTAL_WAVES,
      stats: { ...save.stats },
      planets: { ...save.planets },
      modules: { ...save.modules },
      now,
      seed: now % 0x7fffffff,
      speedScale: this.speedScale,
      density: save.settings.density,
      contacts: [...save.contacts],
      mission: this.mission,
    });
    this.mission = this.sim.state.mission;

    this.cameras.main.setBackgroundColor(COLORS.bg);
    this.buildBackground();
    if (this.sim.bossDefinition()) prepareArrivalTextures(this);
    this.stations = hasDomes(this.mission) ? DOME_X.map((x) => new Station(this, x)) : [];
    const { t } = app.i18n;
    const rightScreen = this.mission === 'convoy' ? 'battle.hud.freighter' : this.mission === 'minefield' ? 'battle.hud.mines' : 'battle.hud.stations';
    this.dash = new Dashboard(this, {
      wave: t('battle.hud.wave'), score: t('battle.hud.score'), streak: t('battle.hud.streak'), stations: t(rightScreen),
      hull: t('battle.hud.hull'),
    });
    this.buildMission();
    this.buildPauseGlyph();
    this.buildKeypad();

    // Plain DOM listener: Phaser's keyboard queue can re-emit earlier events within one frame.
    window.removeEventListener('keydown', this.onKeyDown);
    window.addEventListener('keydown', this.onKeyDown);
    this.events.once(Phaser.Scenes.Events.DESTROY, this.onShutdown, this);
    this.events.on(SIM_EVENTS, this.handleEvents, this);
    this.events.on(Phaser.Scenes.Events.RESUME, this.onResume, this);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.onShutdown, this);

    if (import.meta.env.DEV) this.installDevHooks();

    app.sfx.startAmbience('battle');
    this.showWaveBanner();
    this.showMissionBanner();
    this.renderState();
  }

  /**
   * DEV only: `window.__forceBreach()` puts the hull at 1 and makes the lowest enemy an armed
   * ship about to fire (moved down to the fire line if needed), so the next step plays the real
   * shipHit, breach and Boarding path. Returns false when no enemy is on screen yet.
   */
  private installDevHooks(): void {
    // `window.__bossNow()`: clears the field and jumps to the boss wave (boss planets only).
    (window as unknown as { __bossNow?: () => boolean }).__bossNow = (): boolean => {
      if (!this.sim.bossDefinition() || this.ending || this.breaching) return false;
      this.hideExplanation();
      this.closeContact(false);
      for (const id of [...this.ships.keys()]) this.removeShip(id);
      this.sim.skipToWave(this.sim.state.totalWaves);
      return true;
    };
    (window as unknown as { __forceBreach?: () => boolean }).__forceBreach = (): boolean => {
      const s = this.sim.state;
      let target: Enemy | undefined;
      for (const e of s.enemies) if (!target || e.y > target.y) target = e;
      if (!target || s.phase !== 'spawning') return false;
      s.hull = 1;
      target.armed = true;
      target.charge = 0.999;
      target.y = Math.max(target.y, FIRE_LINE_Y);
      return true;
    };
  }

  update(_time: number, delta: number): void {
    const dt = Math.min(delta, MAX_FRAME_MS);
    this.drift(dt);
    if (!this.paused) this.handleEvents(this.sim.update(dt));
    if (!this.paused) for (const st of this.stations) st.update(dt);
    for (const ship of this.ships.values()) ship.tick(dt);
    for (const ship of this.podShips.values()) ship.tick(dt);
    this.freighter?.tick(dt);
    this.boss?.tick(dt);
    if (!this.paused) this.proximityBeeps(dt);
    this.renderState();
    app.sfx.setTension(this.tensionLevel());
  }

  /** Dread for the music: 0 until the lowest enemy passes ~1/3 of the way down, 1 at the impact line. */
  private tensionLevel(): number {
    const s = this.sim.state;
    // Boss music: 1 adds the enrage layer.
    if (s.boss) return s.boss.enraged && !this.bossDying ? 1 : 0;
    if (this.paused || this.ending || s.phase !== 'spawning' || s.enemies.length === 0) return 0;
    let lowest = -Infinity;
    for (const e of s.enemies) lowest = Math.max(lowest, e.y);
    const yNorm = (lowest - SPAWN_Y) / (IMPACT_Y - SPAWN_Y);
    return Phaser.Math.Clamp((yNorm - 0.35) / 0.65, 0, 1);
  }

  // ------------------------------------------------------------------ scene building

  private buildBackground(): void {
    const key = battleBgFor(this.planetId);
    if (hasImage(this, key)) {
      const img = this.add.image(CX, GAME_HEIGHT / 2, key).setDepth(DEPTH.background);
      img.setScale(Math.max(GAME_WIDTH / img.width, GAME_HEIGHT / img.height) * BG_OVERSCAN);
      this.bg = img;
    } else {
      this.starfield = new Starfield(this, { speed: 0.15 });
    }
  }

  /** Very slow wander of the background (a few px per second at most). */
  private drift(dt: number): void {
    this.driftMs += dt;
    if (this.bg) {
      this.bg.setPosition(
        CX + BG_DRIFT_X * Math.sin((this.driftMs / BG_PERIOD_X_MS) * Math.PI * 2),
        GAME_HEIGHT / 2 + BG_DRIFT_Y * Math.sin((this.driftMs / BG_PERIOD_Y_MS) * Math.PI * 2),
      );
    }
    this.starfield?.update(dt);
  }

  private buildPauseGlyph(): void {
    const r = PAUSE_RECT;
    const g = this.add.graphics().setDepth(DEPTH.hud);
    g.fillStyle(COLORS.bg, 0.35);
    g.fillRect(r.x, r.y, r.w, r.h);
    drawBrackets(g, r.x, r.y, r.w, r.h, COLORS.primary, 0.75, 7);
    g.fillStyle(COLORS.primary, 0.9);
    g.fillRect(r.x + r.w / 2 - 6, r.y + 11, 4, r.h - 22);
    g.fillRect(r.x + r.w / 2 + 2, r.y + 11, 4, r.h - 22);
    addHitZone(this, r.x + r.w / 2, r.y + r.h / 2, r.w + 12, r.h + 12, () => this.togglePause()).setDepth(DEPTH.hud);
  }

  private buildKeypad(): void {
    const show = app.save.settings.keypadAlwaysVisible || this.sys.game.device.input.touch;
    if (!show) return;
    new Keypad(this, {
      onDigit: (d) => { if (this.acceptsInput()) this.sim.typeDigit(d); },
      onSign: () => { if (this.acceptsInput()) this.sim.toggleSign(); },
      onBackspace: () => { if (this.acceptsInput()) this.sim.backspace(); },
      onFire: () => this.fire(),
    }, { fireLabel: app.i18n.t('battle.keypad.fire'), digits: KEYPAD_DIGITS, fire: KEYPAD_FIRE, gap: KEY_GAP })
      // Above the console's bottom shade; ships and tags never reach the corners (battleLayout test).
      .setDepth(DEPTH.hud);
  }

  // ------------------------------------------------------------------ input

  private acceptsInput(): boolean {
    return !this.paused && !this.ending && !this.breaching && !this.contactCard;
  }

  private fire(): void {
    if (!this.acceptsInput()) return;
    this.handleEvents(this.sim.submit());
  }

  /** Bound once; exactly one sim call per DOM keydown. Inactive while paused under Upgrade or asleep. */
  private readonly onKeyDown = (ev: KeyboardEvent): void => {
    if (!this.scene.isActive()) return;
    if (isGameKey(ev)) ev.preventDefault();
    if (this.contactCard) {
      this.tryCloseContact();
      return;
    }
    const action = keyAction(ev);
    if (!action) return;
    if (action.type === 'pause') {
      this.togglePause();
      return;
    }
    if (!this.acceptsInput()) return;
    switch (action.type) {
      case 'digit': this.sim.typeDigit(action.d); break;
      case 'sign': this.sim.toggleSign(); break;
      case 'backspace': this.sim.backspace(); break;
      case 'submit': this.fire(); break;
    }
  };

  // ------------------------------------------------------------------ events

  private handleEvents(events: BattleEvent[]): void {
    for (const ev of events) {
      switch (ev.type) {
        case 'spawn': this.onSpawn(ev.enemy, ev.launchedBy); break;
        case 'armorHit': this.onArmorHit(ev.enemy, ev.byTurret, ev.points); break;
        case 'contactStart': this.showContact(ev.enemy, ev.key); break;
        case 'contactEnd': break;
        case 'kill': this.onKill(ev.enemy, ev.byTurret, ev.points); break;
        case 'wrong': this.onWrong(); break;
        case 'impact': this.onImpact(ev.enemy, ev.domeIndex, ev.destroyed); break;
        case 'shieldBlock': this.onShieldBlock(ev.enemy, ev.domeIndex); break;
        case 'repair': this.onRepair(ev.domeIndex); break;
        case 'waveCleared': this.onWaveCleared(); break;
        case 'explainStart': this.showExplanation(ev.fact); break;
        case 'explainEnd': this.hideExplanation(); break;
        case 'shipHit': this.onShipHit(ev.enemy); break;
        case 'breach': this.onBreach(); break;
        case 'bossIntro': this.onBossIntro(ev.boss); break;
        case 'bossIntroEnd': this.onBossIntroEnd(); break;
        case 'generatorHit': this.onGeneratorHit(ev.target, ev.points); break;
        case 'generatorDown': this.onGeneratorDown(ev.target, ev.points); break;
        case 'bossCore': this.onBossCore(ev.target); break;
        case 'bossHit': this.onBossHit(ev.target, ev.points); break;
        case 'bossEnrage': this.onBossEnrage(); break;
        case 'bossCharge': app.sfx.bossCharge(bossChargeMs(this.speedScale) / 1000); break;
        case 'bossBarrage': this.onBossBarrage(ev.hull); break;
        case 'bossDefeated': this.onBossDefeated(ev.points); break;
        case 'freighterHit': this.onFreighterHit(ev.enemy, ev.hp); break;
        case 'freighterRepair': this.onFreighterRepair(ev.hp); break;
        case 'convoyLeaving': this.onConvoyLeaving(ev.points); break;
        case 'podSpawn': this.onPodSpawn(ev.pod); break;
        case 'podRescued': this.onPodRescued(ev.pod, ev.points); break;
        case 'podLost': this.onPodLost(ev.pod); break;
        case 'mineBlast': this.onMineBlast(ev.enemy, ev.hull); break;
        case 'aceArrive': this.onAceArrive(ev.enemy, ev.appearance); break;
        case 'aceHit': this.onAceHit(ev.enemy, ev.points); break;
        case 'aceDown': this.onAceDown(ev.enemy, ev.points); break;
        case 'aceEscape': this.onAceEscape(ev.enemy); break;
        case 'won': this.onMissionEnd(true); break;
        case 'lost': this.onMissionEnd(false); break;
      }
    }
  }

  private ensureShip(e: Enemy, entryMs = 500): EnemyShip {
    let ship = this.ships.get(e.id);
    if (!ship) {
      const has = (k: string): boolean => hasImage(this, k);
      let look: EnemyLook = enemyLookFor(e.faction, e.cls, e.id, has);
      let opts: EnemyShipOptions = { glow: FACTION_COLOR[e.faction], hp: e.hp, maxHp: e.maxHp };
      if (e.role === 'mine') {
        look = has(IMG.missions.mine) ? { texture: IMG.missions.mine, tint: null } : { texture: look.texture, tint: MISSION_COLOR.minefield };
        opts = { ...opts, glow: COLORS.danger, spin: (e.id % 2 ? 1 : -1) * 0.5, coreGlow: true };
      } else if (e.role === 'ace') {
        look = has(IMG.missions.ace) ? { texture: IMG.missions.ace, tint: null } : { texture: look.texture, tint: MISSION_COLOR.ace };
        opts = { ...opts, glow: MISSION_COLOR.ace, tagColor: MISSION_COLOR.ace };
      }
      ship = new EnemyShip(this, e.x, shipScreenY(e.y), formatProblem(e.fact, app.i18n.locale), look, shipSize(e.y) * e.size, opts);
      ship.playEntry(entryMs);
      this.ships.set(e.id, ship);
    }
    return ship;
  }

  /** A launched drone starts at its carrier and slides out sideways, with a flash at the bay. */
  private onSpawn(e: Enemy, launchedBy: number | null): void {
    const carrier = launchedBy === null ? undefined : this.ships.get(launchedBy);
    if (carrier) {
      this.slides.set(e.id, { fromX: carrier.x, at: this.time.now });
      const bayX = carrier.x + Math.sign(e.x - carrier.x) * carrier.shipHalfWidth * 0.6;
      flash(this, bayX, carrier.y, FACTION_COLOR[e.faction], 26, 260);
    }
    this.ensureShip(e, carrier ? 200 : 500);
  }

  /** A multi-hp enemy lost one hp: shield ring, metallic clang, pips, tag flips to the next problem. */
  private onArmorHit(e: Enemy, byTurret: boolean, points: number): void {
    const ship = this.ensureShip(e);
    const p = { x: ship.x, y: ship.y };
    if (byTurret) {
      const i = this.nearestStation(p.x);
      beam(this, { x: DOME_X[i], y: this.stations[i].top }, p, COLORS.accent, { width: 0.32 });
    } else {
      beam(this, GUN_LEFT, p, COLORS.primary);
      beam(this, GUN_RIGHT, p, COLORS.primary);
    }
    ship.shieldFlash().setHp(e.hp).swapProblem(formatProblem(e.fact, app.i18n.locale));
    sparks(this, p.x, p.y, FACTION_COLOR[e.faction], 8, 80);
    this.floatNumber(p.x, p.y - ship.shipSize * 0.6, `+${points}`);
    app.sfx.laser();
    this.time.delayedCall(60, () => app.sfx.shieldBlock());
  }

  // ------------------------------------------------------------------ boss (v11)

  /** Radio subtitle from the crew (`sender`) or, with sender null, a boss taunt in its colour. */
  private radioSay(key: string, sender: 'tarrow' | 'kito' | null): void {
    const b = this.sim.state.boss;
    const { t } = app.i18n;
    const color = b ? BOSS_COLOR[b.def.faction] : COLORS.danger;
    this.radio?.say({
      sender: sender ? t(`story.sender.${sender}`) : (b ? t(b.def.nameKey) : ''),
      line: t(key),
      portrait: sender ? portraitFor(sender) : null,
      color: sender ? COLORS.primary : color,
      // Only the boss lines have (optional) clips; mission lines are subtitles.
      voiceUrls: key.startsWith('battle.boss.') ? bossVoiceUrlFor(key, app.i18n.locale) : [],
      volume: app.save.settings.sfxVolume,
      onShow: sender ? () => app.sfx.radioChirp() : () => app.sfx.alienChatter(1.8),
    });
  }

  private bossName(b: BossState): string {
    const name = app.i18n.t(b.def.nameKey);
    return b.def.faction === 'final' ? name : `${name} ${ROMAN[b.def.tier] ?? b.def.tier}`;
  }

  /**
   * v14 rift arrival: the music drops to the rift's drone, Kito calls the anomaly, the rift grows and
   * the warlord tears out of it (fx/BossArrival + Sfx.riftOpen/riftEmerge). After the emerge: alarm,
   * WARNING + name banner, the taunt, Tarrow's intro line, the boss music; then endBossIntro().
   */
  private onBossIntro(b: BossState): void {
    this.hideExplanation();
    for (const obj of this.children.list.filter((o) => o.name === BANNER_NAME)) {
      this.tweens.killTweensOf(obj);
      obj.destroy();
    }
    const color = BOSS_COLOR[b.def.faction];
    this.boss?.destroy();
    this.boss = new BossShip(this, bossLookFor(b.def.faction, (k) => hasImage(this, k)), color)
      .setDepth(DEPTH.enemies - 1);
    this.arrival?.destroy();
    const arrival = new BossArrival(this, BOSS_SCREEN_X, BOSS_SCREEN_Y, this.boss, {
      color,
      final: b.def.faction === 'final',
      backdrop: this.bg,
      leadSec: RIFT_EMERGE_LEAD,
      onEmergeLead: () => app.sfx.riftEmerge(),
      onEmerge: () => this.afterEmerge(b),
      onDone: () => { this.arrival = null; },
    });
    this.arrival = arrival;
    app.sfx.stopAmbience(1.2);
    app.sfx.riftOpen(arrival.emergeSec, arrival.strikes);
    this.radioSay('battle.boss.anomaly', 'kito');
  }

  /** The warlord is out: alarm, banner and taunt, the boss music, Tarrow's intro line, then the fight. */
  private afterEmerge(b: BossState): void {
    const color = BOSS_COLOR[b.def.faction];
    const bannerMs = ARRIVAL.bannerAfterSec * 1000;
    const endMs = ARRIVAL.endAfterSec * 1000;
    this.time.delayedCall(bannerMs, () => {
      if (this.ending) return;
      app.sfx.alarm();
      this.time.delayedCall(1150, () => app.sfx.alarm());
      this.showWarning(this.bossName(b), color, endMs - bannerMs);
      this.radioSay(`battle.boss.${b.def.faction}.taunt`, null);
    });
    this.time.delayedCall(bannerMs + BOSS_MUSIC_MS, () => {
      if (!this.ending) app.sfx.startAmbience('boss');
    });
    this.time.delayedCall(bannerMs + BOSS_INTRO_LINE_MS, () => this.radioSay('battle.boss.intro', 'tarrow'));
    this.time.delayedCall(endMs, () => {
      if (!this.ending) this.handleEvents(this.sim.endBossIntro());
    });
  }

  /** "WARNING" in red over the boss name in its colour, between hairlines. */
  private showWarning(name: string, color: number, holdMs: number): void {
    const banner = this.add.container(CX, BANNER_Y + 10).setDepth(DEPTH.overlay - 5).setAlpha(0);
    banner.setName(BANNER_NAME);
    const warn = this.add.text(0, -16, app.i18n.t('battle.boss.warning').toUpperCase(), capsStyle({
      fontSize: `${SIZES.title}px`, color: CSS.danger, letterSpacing: LETTER_SPACING.wide + 4,
    })).setOrigin(0.5);
    const title = this.add.text(0, 20, name.toUpperCase(), capsStyle({
      fontSize: `${SIZES.heading}px`, color: `#${color.toString(16).padStart(6, '0')}`, letterSpacing: LETTER_SPACING.wide,
    })).setOrigin(0.5);
    const half = Math.max(warn.width, title.width) / 2 + 24;
    const g = this.add.graphics();
    g.lineStyle(LINE_WIDTH, COLORS.danger, 0.85);
    g.lineBetween(-half - 90, 0.5, -half, 0.5);
    g.lineBetween(half, 0.5, half + 90, 0.5);
    banner.add([g, warn, title]);
    this.tweens.add({ targets: banner, alpha: 1, duration: 200 });
    this.tweens.add({ targets: warn, alpha: 0.35, duration: 260, yoyo: true, repeat: 4 });
    this.tweens.add({ targets: banner, alpha: 0, delay: Math.max(0, holdMs - 400), duration: 300, onComplete: () => banner.destroy() });
  }

  private onBossIntroEnd(): void {
    const b = this.sim.state.boss;
    if (!b || !this.boss) return;
    this.boss.setGenerators(b.generators.map((g) => ({
      x: g.x, problem: formatProblem(g.fact, app.i18n.locale), hp: g.hp, maxHp: g.maxHp,
    })));
    app.sfx.shieldBlock();
  }

  private gunsAt(p: Point): void {
    beam(this, GUN_LEFT, p, COLORS.primary);
    beam(this, GUN_RIGHT, p, COLORS.primary);
    app.sfx.laser();
  }

  private onGeneratorHit(t: BossTarget, points: number): void {
    if (!this.boss) return;
    const p = this.boss.generatorPoint(t.index);
    this.gunsAt(p);
    this.boss.generatorHit(t.index, formatProblem(t.fact, app.i18n.locale), t.hp);
    sparks(this, p.x, p.y, this.bossColor(), 8, 80);
    this.floatNumber(p.x, p.y - 26, `+${points}`);
    this.time.delayedCall(60, () => app.sfx.shieldBlock());
  }

  private onGeneratorDown(t: BossTarget, points: number): void {
    if (!this.boss) return;
    const p = this.boss.generatorPoint(t.index);
    this.gunsAt(p);
    this.boss.generatorDown(t.index);
    shipExplosion(this, p.x, p.y, 70, this.bossColor());
    this.cameras.main.shake(180, 0.004);
    this.floatNumber(p.x, p.y - 30, `+${points}`);
    this.time.delayedCall(70, () => app.sfx.hit());
  }

  /** Shields down: the dome collapses, the core opens, the hp bar appears. */
  private onBossCore(t: BossTarget): void {
    const b = this.sim.state.boss;
    if (!this.boss || !b) return;
    this.boss.dropShield();
    this.boss.showCore(formatProblem(t.fact, app.i18n.locale), t.hp, t.maxHp);
    this.buildBossBar(b);
    this.radioSay('battle.boss.shieldsDown', 'kito');
  }

  private buildBossBar(b: BossState): void {
    this.bossBar?.root.destroy();
    const color = BOSS_COLOR[b.def.faction];
    const root = this.add.container(CX, BOSS_BAR_Y).setDepth(DEPTH.hud).setAlpha(0);
    const name = this.add.text(0, -6, this.bossName(b).toUpperCase(), capsStyle({
      fontSize: `${SIZES.small}px`, color: `#${color.toString(16).padStart(6, '0')}`, letterSpacing: LETTER_SPACING.wide,
    })).setOrigin(0.5, 1);
    const frame = this.add.graphics();
    frame.fillStyle(COLORS.bg, 0.75);
    frame.fillRect(-BOSS_BAR_W / 2 - 3, -2, BOSS_BAR_W + 6, BOSS_BAR_H + 4);
    drawBrackets(frame, -BOSS_BAR_W / 2 - 3, -2, BOSS_BAR_W + 6, BOSS_BAR_H + 4, color, 0.8, 5);
    const fill = this.add.graphics();
    root.add([frame, fill, name]);
    this.bossBar = { root, fill, maxHp: b.def.coreHp };
    this.setBossBar(b.def.coreHp);
    this.tweens.add({ targets: root, alpha: 1, duration: 400 });
  }

  private setBossBar(hp: number): void {
    const bar = this.bossBar;
    const b = this.sim.state.boss;
    if (!bar || !b) return;
    const color = b.enraged ? COLORS.danger : BOSS_COLOR[b.def.faction];
    const f = bar.fill;
    f.clear();
    const w = (BOSS_BAR_W * Math.max(0, hp)) / bar.maxHp;
    f.fillStyle(color, 0.95);
    f.fillRect(-BOSS_BAR_W / 2, 0, w, BOSS_BAR_H);
    // Segment ticks: one per core problem.
    f.fillStyle(COLORS.bg, 0.9);
    for (let i = 1; i < bar.maxHp; i++) f.fillRect(-BOSS_BAR_W / 2 + (BOSS_BAR_W * i) / bar.maxHp - 1, 0, 2, BOSS_BAR_H);
  }

  private onBossHit(t: BossTarget, points: number): void {
    if (!this.boss) return;
    const p = this.boss.corePoint();
    this.gunsAt(p);
    this.boss.coreHit(t.hp > 0 ? formatProblem(t.fact, app.i18n.locale) : null, t.hp);
    this.setBossBar(t.hp);
    sparks(this, p.x, p.y, this.bossColor(), 14, 140);
    flash(this, p.x, p.y, COLORS.white, 60, 200);
    this.cameras.main.shake(160, 0.004);
    this.floatNumber(p.x, p.y - 40, `+${points}`);
    this.time.delayedCall(70, () => app.sfx.hit());
  }

  private onBossEnrage(): void {
    this.boss?.setEnraged(true);
    const core = this.sim.state.boss?.core;
    if (core) this.setBossBar(core.hp);
    this.vignette(COLORS.danger, 0.7, 900);
    app.sfx.alarm();
    this.radioSay('battle.boss.enrage', 'tarrow');
  }

  /** The barrage: a thick beam from the boss nose into the cockpit, heavy shake. */
  private onBossBarrage(hull: number): void {
    const from = this.boss ? this.boss.nosePoint : { x: CX, y: 240 };
    const to = { x: COCKPIT.x + randomFrom(-30, 30), y: COCKPIT.y };
    beam(this, from, to, COLORS.danger, { width: 4.2, durationMs: 520 });
    beam(this, from, to, COLORS.white, { width: 1.2, durationMs: 340 });
    flash(this, from.x, from.y, COLORS.white, 90, 300);
    const impact = this.add.image(to.x, to.y, TEX.glow).setTint(COLORS.danger).setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(DEPTH.hud + 3).setScale(1);
    this.tweens.add({ targets: impact, scale: 4, alpha: 0, duration: 600, ease: 'Cubic.easeOut', onComplete: () => impact.destroy() });
    sparks(this, to.x, to.y - 6, COLORS.danger, 24, 220);
    this.cameras.main.shake(520, 0.016);
    this.vignette(COLORS.danger, 0.9, 800);
    this.dash.flicker(600);
    app.sfx.enemyLaser();
    this.time.delayedCall(HULL_SOUND_DELAY_MS, () => app.sfx.hullHit());
    if (hull === 1) this.sayLowHull();
  }

  private sayLowHull(): void {
    if (this.lowHullSaid || !this.sim.state.boss) return;
    this.lowHullSaid = true;
    this.radioSay('battle.boss.lowHull', 'kito');
  }

  /** Death: escorts burst, a chain of explosions over the hull, white flash, debris, the big boom. */
  private onBossDefeated(_points: number): void {
    this.bossDying = true;
    for (const [id, ship] of [...this.ships]) {
      shipExplosion(this, ship.x, ship.y, ship.shipSize, COLORS.primary);
      this.removeShip(id);
    }
    const ship = this.boss;
    if (this.bossBar) this.tweens.add({ targets: this.bossBar.root, alpha: 0, delay: 600, duration: 500 });
    if (!ship) return;
    const core = ship.corePoint();
    this.gunsAt(core);
    ship.startDeath();
    const color = this.bossColor();
    const count = 12;
    for (let i = 0; i < count; i++) {
      this.time.delayedCall((BOSS_EXPLOSIONS_MS * i) / count + randomFrom(0, 120), () => {
        if (!ship.active) return;
        const p = ship.randomHullPoint();
        const tint = i % 2 ? color : COLORS.primary;
        shipExplosion(this, p.x, p.y, randomFrom(90, 170), tint);
        explode(this, p.x, p.y, tint, randomFrom(0.9, 1.5));
        ship.burn(p, (i + 1) / count);
        this.cameras.main.shake(160, 0.006);
        if (i % 3 === 0) app.sfx.hit();
      });
    }
    this.time.delayedCall(BOSS_EXPLOSIONS_MS, () => {
      const white = this.add.rectangle(CX, GAME_HEIGHT / 2, GAME_WIDTH, GAME_HEIGHT, COLORS.white, 0.95).setDepth(DEPTH.overlay - 4);
      this.tweens.add({ targets: white, alpha: 0, duration: 700, ease: 'Quad.easeOut', onComplete: () => white.destroy() });
      shipExplosion(this, ship.x, ship.y, 420, color);
      explode(this, ship.x, ship.y, COLORS.white, 3);
      explode(this, ship.x - 140, ship.y, color, 2);
      explode(this, ship.x + 140, ship.y, color, 2);
      for (let k = 0; k < 4; k++) debris(this, ship.x + randomFrom(-160, 160), ship.y + randomFrom(-50, 50), 14, 90);
      this.cameras.main.shake(700, 0.018);
      app.sfx.bossExplosion();
      ship.destroy();
      if (this.boss === ship) this.boss = null;
      app.sfx.startAmbience('battle');
    });
    this.time.delayedCall(BOSS_EXPLOSIONS_MS + 200, () => this.radioSay('battle.boss.victory', 'tarrow'));
  }

  private bossColor(): number {
    const b = this.sim.state.boss;
    return b ? BOSS_COLOR[b.def.faction] : COLORS.danger;
  }

  // ------------------------------------------------------------------ mission types (v13)

  /** Builds what the mission puts on the field: the freighter, the HUD line, the overlay graphics. */
  private buildMission(): void {
    this.missionGfx = this.add.graphics().setDepth(DEPTH.enemies + 2);
    const f = this.sim.state.freighter;
    if (f) this.freighter = new FreighterShip(this, f.x, FREIGHTER_SCREEN_Y, f.maxHp).setDepth(DEPTH.enemies - 2);
    const color = MISSION_COLOR[this.mission];
    const root = this.add.container(MHUD_X, MHUD_Y).setDepth(DEPTH.hud);
    const icon = this.add.graphics();
    drawMissionGlyph(icon, this.mission, 8, 0, 16, color, 1);
    const name = this.add.text(24, 0, app.i18n.t(`mission.${this.mission}.name`).toUpperCase(), capsStyle({
      fontSize: `${SIZES.small}px`, color: css(color), letterSpacing: LETTER_SPACING.caps,
    })).setOrigin(0, 0.5);
    const text = this.add.text(name.x + name.width + 14, 0, '', numeralStyle({ fontSize: `${SIZES.label}px`, color: css(color) }))
      .setOrigin(0, 0.5);
    const pips = this.add.graphics();
    pips.x = name.x + name.width + 14;
    root.add([icon, name, text, pips]);
    this.missionHud = { root, text, pips };
  }

  /** Per-frame mission HUD: the rescue counter, the ace's hp and its stay timer ring. */
  private renderMission(): void {
    const s = this.sim.state;
    const hud = this.missionHud;
    if (hud && s.rescue) {
      const v = app.i18n.t('mission.hud.pods', { saved: s.rescue.saved, total: s.rescue.total });
      if (hud.text.text !== v) hud.text.setText(v);
      hud.text.setColor(s.rescue.lost > s.rescue.total - s.rescue.needed ? CSS.danger : css(MISSION_COLOR.rescue));
    }
    if (hud && s.ace) {
      const g = hud.pips;
      g.clear();
      for (let i = 0; i < s.ace.maxHp; i++) {
        if (s.ace.down || i >= s.ace.hp) {
          g.lineStyle(1, MISSION_COLOR.ace, 0.6);
          g.strokeRect(i * 14 + 0.5, -2.5, 10, 5);
        } else {
          g.fillStyle(MISSION_COLOR.ace, 1);
          g.fillRect(i * 14, -3, 10, 6);
        }
      }
    }
    const mg = this.missionGfx;
    if (!mg) return;
    mg.clear();
    const ace = s.enemies.find((e) => e.role === 'ace');
    const ship = ace ? this.ships.get(ace.id) : undefined;
    if (ace && ship) {
      // Gold timer ring: the share of its stay left before it fires and warps out.
      const stay = ACE_STAY_MS / this.speedScale;
      const left = Phaser.Math.Clamp(1 - (s.timeMs - ace.spawnedAt) / stay, 0, 1);
      const r = ship.shipSize * 0.62 + 6;
      mg.lineStyle(2, MISSION_COLOR.ace, 0.85);
      mg.beginPath();
      mg.arc(ship.x, ship.y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * left, false);
      mg.strokePath();
      mg.lineStyle(1, MISSION_COLOR.ace, 0.25);
      mg.strokeCircle(ship.x, ship.y, r + 4);
    }
  }

  /** Start of the mission: its icon, name and goal under the wave banner, and the mission's own sound. */
  private showMissionBanner(): void {
    const color = MISSION_COLOR[this.mission];
    const { t } = app.i18n;
    const banner = this.add.container(CX, BANNER_Y + 58).setDepth(DEPTH.overlay - 5).setAlpha(0);
    banner.setName(BANNER_NAME);
    const name = this.add.text(14, 0, t(`mission.${this.mission}.name`).toUpperCase(), capsStyle({
      fontSize: `${SIZES.title}px`, color: css(color), letterSpacing: LETTER_SPACING.wide,
    })).setOrigin(0.5);
    const goal = this.add.text(0, 34, t(`mission.${this.mission}.goal`), capsStyle({
      fontSize: `${SIZES.label}px`, color: CSS.text, letterSpacing: LETTER_SPACING.caps,
    })).setOrigin(0.5);
    const g = this.add.graphics();
    drawMissionGlyph(g, this.mission, name.x - name.width / 2 - 22, 0, 26, color, 1);
    const half = Math.max(name.width / 2 + 40, goal.width / 2 + 10);
    g.lineStyle(LINE_WIDTH, color, 0.7);
    g.lineBetween(-half - 60, 18.5, -half, 18.5);
    g.lineBetween(half, 18.5, half + 60, 18.5);
    const plate = this.add.rectangle(0, 16, half * 2 + 40, 84, COLORS.bg, 0.45);
    banner.add([plate, g, name, goal]);
    this.tweens.add({ targets: banner, alpha: 1, y: BANNER_Y + 52, duration: 320, delay: 150, ease: 'Cubic.easeOut' });
    this.tweens.add({ targets: banner, alpha: 0, delay: MISSION_BANNER_MS - 350, duration: 350, onComplete: () => banner.destroy() });
    switch (this.mission) {
      case 'convoy': this.time.delayedCall(300, () => app.sfx.convoyHorn()); break;
      case 'rescue': this.time.delayedCall(300, () => app.sfx.radioChirp()); break;
      case 'minefield':
        for (let i = 0; i < 3; i++) this.time.delayedCall(300 + i * 160, () => app.sfx.proximityBeep(0.3));
        break;
      case 'ace': this.time.delayedCall(500, () => app.sfx.alienChatter(1.2)); break;
      default: break;
    }
  }

  /** Minefield: a parking-sensor beep, faster and higher as the lowest mine closes in. */
  private proximityBeeps(dt: number): void {
    if (this.mission !== 'minefield' || this.ending || this.sim.state.phase !== 'spawning') return;
    let lowest = -Infinity;
    for (const e of this.sim.state.enemies) lowest = Math.max(lowest, e.y);
    if (lowest < BEEP_FROM_Y) {
      this.beepClock = 0;
      return;
    }
    const k = Phaser.Math.Clamp((lowest - BEEP_FROM_Y) / (IMPACT_Y - BEEP_FROM_Y), 0, 1);
    this.beepClock -= dt;
    if (this.beepClock > 0) return;
    this.beepClock = BEEP_SLOW_MS + (BEEP_FAST_MS - BEEP_SLOW_MS) * k;
    app.sfx.proximityBeep(k);
  }

  // ---- convoy

  private onFreighterHit(e: Enemy, hp: number): void {
    const from = this.shipPoint(e);
    this.removeShip(e.id);
    const fr = this.freighter;
    const to = fr ? fr.hitPoint(from.x) : { x: from.x, y: FREIGHTER_SCREEN_Y };
    beam(this, from, to, COLORS.danger, { width: 1.4, durationMs: 300 });
    beam(this, from, to, COLORS.white, { width: 0.35, durationMs: 200 });
    shipExplosion(this, from.x, from.y, 30, COLORS.danger);
    this.time.delayedCall(90, () => {
      shipExplosion(this, to.x, to.y, 52, 0xff7a2a);
      sparks(this, to.x, to.y, 0xffb347, 14, 120);
      debris(this, to.x, to.y, 6, 50);
    });
    fr?.setHp(hp);
    this.cameras.main.shake(hp === 0 ? 420 : 200, hp === 0 ? 0.008 : 0.0035);
    app.sfx.enemyLaser();
    this.time.delayedCall(90, () => (hp === 0 ? app.sfx.stationDestroyed() : app.sfx.miss()));
    if (hp === 0 && fr) {
      for (let i = 0; i < 6; i++) {
        this.time.delayedCall(i * 140, () => {
          const p = fr.hitPoint(fr.x + randomFrom(-140, 140));
          shipExplosion(this, p.x, p.y, randomFrom(50, 90), 0xff7a2a);
          explode(this, p.x, p.y, 0xff7a2a, 1);
        });
      }
      this.tweens.add({ targets: fr, alpha: 0.25, delay: 700, duration: 600 });
    }
  }

  private onFreighterRepair(hp: number): void {
    const fr = this.freighter;
    if (!fr) return;
    fr.setHp(hp);
    flash(this, fr.x, fr.y, COLORS.ok, 120, 600);
    ring(this, fr.x, fr.y, 60, COLORS.ok);
    app.sfx.repair();
  }

  private onConvoyLeaving(points: number): void {
    const fr = this.freighter;
    this.showBanner(app.i18n.t('mission.banner.convoyLeaving'), 1600, MISSION_COLOR.convoy);
    app.sfx.convoyHorn();
    if (!fr) return;
    fr.setLeaving();
    flash(this, fr.x - 160, fr.y, MISSION_COLOR.convoy, 90, 500);
    if (points > 0) this.floatNumber(fr.x, fr.y - 50, `+${points}`);
  }

  // ---- rescue

  private ensurePod(p: Pod): EnemyShip {
    let pod = this.podShips.get(p.id);
    if (!pod) {
      const has = hasImage(this, IMG.missions.pod);
      const look: EnemyLook = has ? { texture: IMG.missions.pod, tint: null } : { texture: IMG.ships.enemyC, tint: MISSION_COLOR.rescue };
      pod = new EnemyShip(this, p.x, shipScreenY(p.y), formatProblem(p.fact, app.i18n.locale), look, 78,
        { glow: MISSION_COLOR.rescue, tagColor: MISSION_COLOR.rescue });
      pod.playEntry(400);
      this.podShips.set(p.id, pod);
    }
    return pod;
  }

  private onPodSpawn(p: Pod): void {
    this.ensurePod(p);
    app.sfx.radioChirp();
  }

  /** Tractor beam: a teal cone from the ship to the pod, which is pulled in and lands with a flash. */
  private onPodRescued(p: Pod, points: number): void {
    const pod = this.podShips.get(p.id);
    this.podShips.delete(p.id);
    this.tagSides.delete(p.id);
    const from = { x: pod?.x ?? p.x, y: pod?.y ?? shipScreenY(p.y) };
    const to = { x: COCKPIT.x, y: COCKPIT.y - 30 };
    const cone = this.add.graphics().setDepth(DEPTH.enemies - 1).setBlendMode(Phaser.BlendModes.ADD);
    const beamState = { k: 0 };
    const drawCone = (): void => {
      const x = from.x + (to.x - from.x) * beamState.k;
      const y = from.y + (to.y - from.y) * beamState.k;
      cone.clear();
      cone.fillStyle(MISSION_COLOR.rescue, 0.16);
      cone.fillTriangle(to.x - 34, to.y, to.x + 34, to.y, x, y);
      cone.lineStyle(1, MISSION_COLOR.rescue, 0.7);
      cone.lineBetween(to.x - 34, to.y, x - 6, y);
      cone.lineBetween(to.x + 34, to.y, x + 6, y);
      for (let i = 1; i < 5; i++) {
        const q = ((this.time.now / 300 + i / 5) % 1);
        cone.lineStyle(1, MISSION_COLOR.rescue, 0.5 * (1 - q));
        const cx = x + (to.x - x) * q;
        const cy = y + (to.y - y) * q;
        cone.strokeEllipse(cx, cy, 12 + 50 * q, 5 + 14 * q);
      }
    };
    drawCone();
    pod?.hideTag();
    this.tweens.add({
      targets: beamState, k: 1, duration: TRACTOR_MS, ease: 'Cubic.easeIn',
      onUpdate: () => {
        drawCone();
        if (pod?.active) {
          pod.setPosition(from.x + (to.x - from.x) * beamState.k, from.y + (to.y - from.y) * beamState.k)
            .setScale(1 - 0.7 * beamState.k);
        }
      },
      onComplete: () => {
        pod?.destroy();
        flash(this, to.x, to.y, MISSION_COLOR.rescue, 70, 400);
        ring(this, to.x, to.y, 30, MISSION_COLOR.rescue);
        this.tweens.add({ targets: cone, alpha: 0, duration: 200, onComplete: () => cone.destroy() });
        if (this.missionHud) {
          this.tweens.add({ targets: this.missionHud.text, scale: { from: 1.35, to: 1 }, duration: 300, ease: 'Back.easeOut' });
        }
      },
    });
    this.floatNumber(from.x, from.y - 30, `+${points}`);
    app.sfx.tractorBeam(TRACTOR_MS / 1000);
  }

  /** A pod reached the far edge: the enemy picks it off with two shots from above. */
  private onPodLost(p: Pod): void {
    const pod = this.podShips.get(p.id);
    this.podShips.delete(p.id);
    this.tagSides.delete(p.id);
    const at = { x: pod?.x ?? p.x, y: pod?.y ?? shipScreenY(p.y) };
    for (const dx of [-160, 120]) {
      beam(this, { x: at.x + dx, y: -10 }, at, COLORS.danger, { width: 1.2, durationMs: 260 });
    }
    this.time.delayedCall(80, () => {
      shipExplosion(this, at.x, at.y, 60, COLORS.danger);
      debris(this, at.x, at.y, 8, 60);
    });
    pod?.destroy();
    app.sfx.enemyLaser();
    this.time.delayedCall(90, () => app.sfx.hit());
    this.vignette(COLORS.danger, 0.35, 400);
  }

  // ---- minefield

  private onMineBlast(e: Enemy, hull: number): void {
    const p = this.shipPoint(e);
    this.removeShip(e.id);
    const at = { x: p.x, y: Math.max(p.y, COCKPIT.y - 70) };
    shipExplosion(this, at.x, at.y, 120, MISSION_COLOR.minefield);
    explode(this, at.x, at.y, MISSION_COLOR.minefield, 1.6);
    ring(this, at.x, at.y, 90, MISSION_COLOR.minefield);
    flash(this, at.x, at.y, COLORS.white, 140, 260);
    sparks(this, at.x, at.y, COLORS.danger, 20, 200);
    this.cameras.main.shake(460, 0.014);
    this.vignette(COLORS.danger, 0.85, 700);
    this.dash.flicker(500);
    app.sfx.stationDestroyed();
    this.time.delayedCall(HULL_SOUND_DELAY_MS, () => app.sfx.hullHit());
    if (hull === 1) this.time.delayedCall(400, () => this.radioSay('battle.boss.lowHull', 'kito'));
  }

  // ---- ace

  private aceName(): string {
    return this.sim.state.ace?.name ?? '';
  }

  /** The ace warps in: a white streak, a gold ring; the first time a gold "ACE: name" banner and its taunt. */
  private onAceArrive(e: Enemy, appearance: number): void {
    const ship = this.ensureShip(e, 260);
    const p = { x: ship.x, y: ship.y };
    const streak = this.add.rectangle(p.x, p.y - 200, 6, 420, COLORS.white, 0.9).setDepth(DEPTH.fx)
      .setBlendMode(Phaser.BlendModes.ADD);
    this.tweens.add({ targets: streak, scaleX: 0.1, alpha: 0, duration: 380, ease: 'Quad.easeOut', onComplete: () => streak.destroy() });
    flash(this, p.x, p.y, MISSION_COLOR.ace, 110, 420);
    ring(this, p.x, p.y, 70, MISSION_COLOR.ace);
    app.sfx.warp(false);
    if (appearance === 1) {
      this.showBanner(app.i18n.t('mission.ace.banner', { name: this.aceName() }), 2200, MISSION_COLOR.ace);
    }
    this.time.delayedCall(350, () => this.aceSay(`mission.ace.taunt.${Math.min(3, appearance)}`));
  }

  /** The ace's radio taunt: alien chatter with a gold subtitle. */
  private aceSay(key: string): void {
    const { t } = app.i18n;
    this.radio?.say({
      sender: t('mission.ace.banner', { name: this.aceName() }),
      line: t(key, { name: this.aceName() }),
      portrait: null,
      color: MISSION_COLOR.ace,
      voiceUrls: [],
      volume: app.save.settings.sfxVolume,
      onShow: () => app.sfx.alienChatter(1.4),
    });
  }

  private onAceHit(e: Enemy, points: number): void {
    const ship = this.ensureShip(e);
    const p = { x: ship.x, y: ship.y };
    this.gunsAt(p);
    ship.shieldFlash().setHp(e.hp).swapProblem(formatProblem(e.fact, app.i18n.locale));
    sparks(this, p.x, p.y, MISSION_COLOR.ace, 12, 110);
    this.floatNumber(p.x, p.y - ship.shipSize * 0.6, `+${points}`);
    this.time.delayedCall(60, () => app.sfx.shieldBlock());
  }

  private onAceDown(e: Enemy, points: number): void {
    const p = this.shipPoint(e);
    const size = this.ships.get(e.id)?.shipSize ?? 70;
    this.removeShip(e.id);
    this.gunsAt(p);
    shipExplosion(this, p.x, p.y, size * 2, MISSION_COLOR.ace);
    explode(this, p.x, p.y, MISSION_COLOR.ace, 1.8);
    ring(this, p.x, p.y, size * 1.4, MISSION_COLOR.ace);
    for (let i = 0; i < 3; i++) {
      this.time.delayedCall(120 + i * 130, () => shipExplosion(this, p.x + randomFrom(-30, 30), p.y + randomFrom(-20, 20), size, COLORS.primary));
    }
    debris(this, p.x, p.y, 14, 90);
    this.cameras.main.shake(380, 0.009);
    this.floatNumber(p.x, p.y - 40, `+${points}`);
    this.showBanner(app.i18n.t('mission.banner.aceDown'), 1600, MISSION_COLOR.ace);
    app.sfx.laser();
    this.time.delayedCall(70, () => app.sfx.stationDestroyed());
    this.time.delayedCall(700, () => this.radioSay('mission.ace.down', 'tarrow'));
  }

  /** It warps out: a streak shoots upward and the ship is gone. */
  private onAceEscape(e: Enemy): void {
    const p = this.shipPoint(e);
    this.removeShip(e.id);
    const streak = this.add.rectangle(p.x, p.y - 200, 8, 420, MISSION_COLOR.ace, 0.8).setDepth(DEPTH.fx)
      .setBlendMode(Phaser.BlendModes.ADD).setOrigin(0.5, 1).setPosition(p.x, p.y);
    this.tweens.add({ targets: streak, scaleY: 1.6, scaleX: 0.1, alpha: 0, duration: 420, ease: 'Quad.easeIn', onComplete: () => streak.destroy() });
    flash(this, p.x, p.y, COLORS.white, 70, 260);
    app.sfx.warp(true);
  }

  // ------------------------------------------------------------------ new contact

  private showContact(e: Enemy, key: string): void {
    this.closeContact(false);
    // A wave banner still fading would sit across the card.
    for (const obj of this.children.list.filter((o) => o.name === BANNER_NAME)) {
      this.tweens.killTweensOf(obj);
      obj.destroy();
    }
    app.save = addContact(app.save, key);
    app.persist();
    const { t } = app.i18n;
    const base = `battle.contact.${e.faction}.${e.cls}`;
    this.contactDim = this.add.rectangle(CX, GAME_HEIGHT / 2, GAME_WIDTH, GAME_HEIGHT, COLORS.bg, 0.55)
      .setDepth(DEPTH.overlay - 20).setAlpha(0).setInteractive();
    this.contactDim.on('pointerdown', () => this.tryCloseContact());
    this.tweens.add({ targets: this.contactDim, alpha: 1, duration: 200 });
    this.contactCard = new ContactCard(this, CX, 290, {
      title: t('battle.contact.title'),
      name: t(`${base}.name`),
      line: t(`${base}.line`),
      sender: t('story.sender.tarrow'),
      portrait: portraitFor('tarrow'),
      hint: t(`battle.contact.hint.${e.cls}`),
      hp: CLASS_DEFS[e.cls].hp,
      look: enemyLookFor(e.faction, e.cls, e.id, (k) => hasImage(this, k)),
      color: FACTION_COLOR[e.faction],
    }).setDepth(DEPTH.overlay - 10).setScale(0.94).setAlpha(0);
    this.tweens.add({ targets: this.contactCard, alpha: 1, scale: 1, duration: 220, ease: 'Quad.easeOut' });
    this.contactOpenedAt = this.time.now;
    this.contactTimer = this.time.delayedCall(CONTACT_AUTO_MS, () => this.closeContact(true));
    app.sfx.radioChirp();
    this.time.delayedCall(250, () => app.sfx.alienChatter(1.6));
    this.contactVoice.play(voiceUrlFor(`${base}.line`, app.i18n.locale), app.save.settings.sfxVolume);
  }

  /** Any key or tap: closes the card once it has been open CONTACT_MIN_MS. */
  private tryCloseContact(): void {
    if (this.contactCard && this.time.now - this.contactOpenedAt >= CONTACT_MIN_MS) this.closeContact(true);
  }

  /** Removes the card; `resume` ends the sim's contact phase. */
  private closeContact(resume: boolean): void {
    this.contactTimer?.remove(false);
    this.contactTimer = null;
    this.contactVoice.stop();
    for (const obj of [this.contactDim, this.contactCard]) {
      if (!obj) continue;
      this.tweens.killTweensOf(obj);
      this.tweens.add({ targets: obj, alpha: 0, duration: 160, onComplete: () => obj.destroy() });
    }
    const was = this.contactCard !== null;
    this.contactDim = null;
    this.contactCard = null;
    if (resume && was) this.handleEvents(this.sim.endContact());
  }

  private removeShip(id: number): void {
    this.ships.get(id)?.destroy();
    this.ships.delete(id);
    this.tagSides.delete(id);
    this.slides.delete(id);
  }

  /** Where the enemy is drawn right now (the live ship if it exists). */
  private shipPoint(e: Enemy): Point {
    const ship = this.ships.get(e.id);
    return ship ? { x: ship.x, y: ship.y } : { x: e.x, y: shipScreenY(e.y) };
  }

  private onKill(e: Enemy, byTurret: boolean, points: number): void {
    const p = this.shipPoint(e);
    const size = this.ships.get(e.id)?.shipSize ?? shipSize(e.y);
    this.removeShip(e.id);
    if (byTurret) {
      const i = this.nearestStation(p.x);
      beam(this, { x: DOME_X[i], y: this.stations[i].top }, p, COLORS.accent, { width: 0.32 });
    } else {
      beam(this, GUN_LEFT, p, COLORS.primary);
      beam(this, GUN_RIGHT, p, COLORS.primary);
    }
    shipExplosion(this, p.x, p.y, size, byTurret ? COLORS.accent : COLORS.primary);
    if (e.role === 'mine') {
      // A mine goes off: an orange shock ring and a second flash.
      ring(this, p.x, p.y, size * 0.9, MISSION_COLOR.minefield);
      flash(this, p.x, p.y, MISSION_COLOR.minefield, size * 1.4, 260);
      explode(this, p.x, p.y, MISSION_COLOR.minefield, 0.8);
    }
    this.floatNumber(p.x, p.y - size * 0.6, `+${points}`);
    app.sfx.laser();
    this.time.delayedCall(70, () => app.sfx.hit());
  }

  /** The guns fire and miss: both beams converge beside the lowest enemy and carry on into space. */
  private onWrong(): void {
    let lowest: Enemy | undefined;
    for (const e of this.sim.state.enemies) if (!lowest || e.y > lowest.y) lowest = e;
    const aim = lowest
      ? missPoint(this.shipPoint(lowest), Math.random())
      : { x: CX + randomFrom(-220, 220), y: randomFrom(140, 300) };
    beam(this, GUN_LEFT, aim, COLORS.primary, { fadeInto: true });
    beam(this, GUN_RIGHT, aim, COLORS.primary, { fadeInto: true });
    flash(this, aim.x, aim.y, COLORS.primaryDim, 18, 180);
    app.sfx.laserMiss();
    this.time.delayedCall(WRONG_SOUND_DELAY_MS, () => app.sfx.wrong());
    this.dash.shakeInput();
  }

  /** `destroyed`: the station's last hp; it blows up into a debris field (Station.setHp) with its own sound. */
  private onImpact(e: Enemy, domeIndex: number, destroyed: boolean): void {
    const p = this.shipPoint(e);
    this.removeShip(e.id);
    const st = this.stations[domeIndex];
    shipExplosion(this, (p.x + st.x) / 2, st.top, 46, COLORS.danger);
    sparks(this, st.x, STATION_Y, COLORS.danger, 10, 90);
    if (destroyed) {
      this.cameras.main.shake(320, 0.0045);
      app.sfx.stationDestroyed();
      return;
    }
    this.cameras.main.shake(200, 0.003);
    app.sfx.miss();
  }

  /** The shield absorbed an impact: a teal hex flashes over the station and the ship bursts against it. */
  private onShieldBlock(e: Enemy, domeIndex: number): void {
    const size = this.ships.get(e.id)?.shipSize ?? shipSize(e.y);
    this.removeShip(e.id);
    const st = this.stations[domeIndex];
    hexShield(this, st.x, STATION_Y, 42);
    shipExplosion(this, st.x, STATION_Y - 40, size, COLORS.accent);
    app.sfx.shieldBlock();
  }

  private onRepair(domeIndex: number): void {
    const st = this.stations[domeIndex];
    flash(this, st.x, STATION_Y, COLORS.ok, 70, 600);
    ring(this, st.x, STATION_Y, 26, COLORS.ok);
    app.sfx.repair();
  }

  private onWaveCleared(): void {
    this.hideExplanation();
    this.showBanner(app.i18n.t('battle.banner.waveCleared'), WAVE_CLEARED_BANNER_MS, COLORS.ok);
    this.time.delayedCall(WAVE_CLEARED_BANNER_MS, () => {
      if (this.ending) return;
      if (this.sim.offers().length === 0) {
        // Everything is at max tier: no reward screen, straight into the next wave.
        this.handleEvents(this.sim.nextWave());
        this.showWaveBanner();
        return;
      }
      const data: UpgradeSceneData = { sim: this.sim };
      this.scene.pause();
      this.scene.launch('Upgrade', data);
    });
  }

  /** Back from the Upgrade overlay (sim.pickUpgrade() or sim.nextWave() has been called). */
  private onResume(): void {
    if (this.quietResume) {
      this.quietResume = false;
      return;
    }
    // The boss wave opens with the boss warning instead of the wave banner.
    if (this.sim.isBossWave()) return;
    this.showWaveBanner();
  }

  // ------------------------------------------------------------------ attack and boarding

  /** An armed ship fired: a thick red beam into the cockpit, shake, red vignette, console flicker. */
  private onShipHit(e: Enemy): void {
    const ship = this.ships.get(e.id);
    const from = ship ? ship.nose : { x: e.x, y: shipScreenY(e.y) + shipSize(e.y) * 0.42 };
    const to = { x: COCKPIT.x + randomFrom(-40, 40), y: COCKPIT.y };
    beam(this, from, to, COLORS.danger, { width: 1.6, durationMs: 320 });
    beam(this, from, to, COLORS.white, { width: 0.35, durationMs: 200 });
    flash(this, from.x, from.y, COLORS.white, 34, 220);
    const impact = this.add.image(to.x, to.y, TEX.glow).setTint(COLORS.danger).setBlendMode(Phaser.BlendModes.ADD)
      .setDepth(DEPTH.hud + 3).setScale(0.6);
    this.tweens.add({ targets: impact, scale: 2.2, alpha: 0, duration: 450, ease: 'Cubic.easeOut', onComplete: () => impact.destroy() });
    sparks(this, to.x, to.y - 6, COLORS.danger, 12, 140);
    this.cameras.main.shake(HIT_SHAKE_MS, 0.007);
    this.vignette(COLORS.danger, 0.65, 520);
    this.dash.flicker();
    app.sfx.enemyLaser();
    this.time.delayedCall(HULL_SOUND_DELAY_MS, () => app.sfx.hullHit());
    if (this.sim.state.hull === 1) this.sayLowHull();
  }

  /** Full-screen edge glow that fades from `peak` alpha. */
  private vignette(color: number, peak: number, durationMs: number): void {
    const v = this.add.image(CX, GAME_HEIGHT / 2, TEX.vignette).setDisplaySize(GAME_WIDTH, GAME_HEIGHT)
      .setTint(color).setDepth(DEPTH.overlay - 30).setAlpha(peak);
    this.tweens.add({ targets: v, alpha: 0, duration: durationMs, ease: 'Quad.easeIn', onComplete: () => v.destroy() });
  }

  /** Hull at 0: alarm, long shake, white-red flash, then the Boarding scene over the paused battle. */
  private onBreach(): void {
    if (this.breaching || this.ending) return;
    this.breaching = true;
    this.hideExplanation();
    this.closePause();
    app.sfx.breachAlarm();
    this.cameras.main.shake(BREACH_MS, 0.009);
    const white = this.add.rectangle(CX, GAME_HEIGHT / 2, GAME_WIDTH, GAME_HEIGHT, COLORS.white, 0.85).setDepth(DEPTH.overlay - 4);
    const red = this.add.rectangle(CX, GAME_HEIGHT / 2, GAME_WIDTH, GAME_HEIGHT, COLORS.danger, 0).setDepth(DEPTH.overlay - 5);
    const edge = this.add.image(CX, GAME_HEIGHT / 2, TEX.vignette).setDisplaySize(GAME_WIDTH, GAME_HEIGHT)
      .setTint(COLORS.danger).setDepth(DEPTH.overlay - 6).setAlpha(0);
    this.breachFx = [white, red, edge];
    this.tweens.add({ targets: white, alpha: 0, duration: 260, ease: 'Quad.easeOut' });
    this.tweens.add({ targets: red, alpha: 0.35, duration: 300, yoyo: true, repeat: 2 });
    this.tweens.add({ targets: edge, alpha: 1, duration: 500 });
    this.dash.flicker(BREACH_MS);
    this.time.delayedCall(BREACH_MS, () => this.launchBoarding());
  }

  private launchBoarding(): void {
    if (this.ending || !this.scene.isActive()) return;
    for (const o of this.breachFx) o.destroy();
    this.breachFx = [];
    const s = this.sim.state;
    const data: BoardingSceneData = {
      facts: this.sim.boardingFacts(),
      seed: (this.sim.config.seed + 7919 * (s.boardings + 1)) % 0x7fffffff,
      speedScale: this.speedScale,
      density: this.sim.config.density,
      onDone: (r) => this.onBoardingDone(r),
    };
    this.scene.pause();
    this.scene.launch('Boarding', data);
  }

  /** Boarding finished: resolve it in the sim, resume, and end the mission if the ship was lost. */
  private onBoardingDone(result: BoardingResult): void {
    this.breaching = false;
    const events = this.sim.resolveBoarding(result);
    this.quietResume = true;
    this.scene.resume();
    this.handleEvents(events);
  }

  private onMissionEnd(won: boolean): void {
    if (this.ending) return;
    this.ending = true;
    this.hideExplanation();
    this.closePause();
    if (won && this.bossDying) {
      // The death sequence plays first.
      this.time.delayedCall(BOSS_DEATH_MS, () => {
        app.sfx.win();
        this.showBanner(app.i18n.t('battle.banner.won'), END_BANNER_MS, COLORS.ok);
        this.time.delayedCall(END_BANNER_MS, () => this.finishMission(true));
      });
      return;
    }
    if (won) app.sfx.win();
    else app.sfx.lose();
    this.showBanner(app.i18n.t(won ? 'battle.banner.won' : 'battle.banner.lost'), END_BANNER_MS, won ? COLORS.ok : COLORS.danger);
    this.time.delayedCall(END_BANNER_MS, () => this.finishMission(won));
  }

  private finishMission(won: boolean): void {
    const sim = this.sim;
    const s = sim.state;
    const bossWin = won && s.boss?.phase === 'dead';
    const credits = missionCredits({
      // Without domes (convoy, minefield) the dome bonus goes with the win.
      score: s.score, won, domesStanding: hasDomes(this.mission) ? sim.domesStanding() : won ? s.domes.length : 0,
      salvageTier: sim.upgradeEffects().salvageTier, bossWin,
    });
    const masteryBefore = planetMastery(this.planetId, app.save);
    app.save = applyMission(app.save, {
      planetId: this.planetId, records: sim.records, credits, score: s.score, won, accuracy: sim.accuracy(), now: app.now(),
      bossId: bossWin && s.boss ? s.boss.def.id : null,
    });
    app.persist();
    const masteryAfter = planetMastery(this.planetId, app.save);
    const freed = bossWin ? sectorFreedBy(this.planetId) : null;
    const results: ResultsSceneData = {
      planetId: this.planetId,
      mission: this.mission,
      forcedMission: this.forcedMission,
      missionLine: this.missionLine(won),
      freedSector: freed,
      won,
      score: s.score,
      credits,
      missed: [...s.missed],
      accuracy: sim.accuracy(),
      bestStreak: s.bestStreak,
      masteryBefore,
      masteryAfter,
      boss: bossWin && s.boss ? { faction: s.boss.def.faction, nameKey: s.boss.def.nameKey } : null,
    };
    this.scene.start('Results', results);
  }

  /** The Results line of this mission: an i18n key and its params (null: none, e.g. a warlord). */
  private missionLine(won: boolean): { key: string; params: Record<string, string | number> } | null {
    const s = this.sim.state;
    switch (this.mission) {
      case 'defend': return { key: `mission.result.defend.${won ? 'won' : 'lost'}`, params: {} };
      case 'convoy': return { key: `mission.result.convoy.${won ? 'won' : 'lost'}`, params: {} };
      case 'minefield': return { key: `mission.result.minefield.${won ? 'won' : 'lost'}`, params: {} };
      case 'rescue': return { key: 'mission.result.rescue', params: { saved: s.rescue?.saved ?? 0, total: s.rescue?.total ?? 0 } };
      case 'ace': return { key: s.ace?.down ? 'mission.result.ace.down' : 'mission.result.ace.escaped', params: {} };
      default: return null;
    }
  }

  private nearestStation(x: number): number {
    let best = 0;
    DOME_X.forEach((dx, i) => { if (Math.abs(dx - x) < Math.abs(DOME_X[best] - x)) best = i; });
    return best;
  }

  /** Small amber number that rises and fades (points for a kill). */
  private floatNumber(x: number, y: number, text: string): void {
    const label = this.add.text(x, y, text, numeralStyle({ fontSize: `${SIZES.label}px`, color: CSS.primary }))
      .setOrigin(0.5).setDepth(DEPTH.fx + 1);
    this.tweens.add({ targets: label, y: y - 26, alpha: 0, duration: 800, ease: 'Cubic.easeOut', onComplete: () => label.destroy() });
  }

  // ------------------------------------------------------------------ overlays

  private showExplanation(fact: Fact): void {
    this.hideExplanation();
    this.explainDim = this.add.rectangle(CX, GAME_HEIGHT / 2, GAME_WIDTH, GAME_HEIGHT, COLORS.bg, 0.4)
      .setDepth(DEPTH.overlay - 20).setAlpha(0);
    this.tweens.add({ targets: this.explainDim, alpha: 1, duration: 200 });
    this.explainCard = new ExplanationCard(this, CX, 300, fact, app.i18n).setDepth(DEPTH.overlay - 10).setScale(0.94).setAlpha(0);
    this.tweens.add({ targets: this.explainCard, alpha: 1, scale: 1, duration: 200, ease: 'Quad.easeOut' });
  }

  private hideExplanation(): void {
    for (const obj of [this.explainDim, this.explainCard]) {
      if (!obj) continue;
      this.tweens.killTweensOf(obj);
      this.tweens.add({ targets: obj, alpha: 0, duration: 180, onComplete: () => obj.destroy() });
    }
    this.explainDim = null;
    this.explainCard = null;
  }

  private showWaveBanner(): void {
    // Sometimes the enemy is heard talking as a wave begins.
    if (Math.random() < 0.4) this.time.delayedCall(randomFrom(1200, 2800), () => app.sfx.alienChatter());
    this.showBanner(app.i18n.t('battle.banner.wave', { wave: this.sim.state.wave }), WAVE_BANNER_MS, COLORS.primary);
  }

  /** One or two words in small caps between two hairlines (replacing any banner still showing). */
  private showBanner(text: string, durationMs: number, color: number): void {
    for (const obj of this.children.list.filter((o) => o.name === BANNER_NAME)) {
      this.tweens.killTweensOf(obj);
      obj.destroy();
    }
    const banner = this.add.container(CX, BANNER_Y).setDepth(DEPTH.overlay - 5).setAlpha(0);
    banner.setName(BANNER_NAME);
    const label = this.add.text(0, 0, text.toUpperCase(), capsStyle({
      fontSize: `${SIZES.heading}px`, color: `#${color.toString(16).padStart(6, '0')}`, letterSpacing: LETTER_SPACING.wide,
    })).setOrigin(0.5);
    const half = label.width / 2 + 18;
    const g = this.add.graphics();
    g.lineStyle(LINE_WIDTH, color, 0.8);
    g.lineBetween(-half - 70, 0.5, -half, 0.5);
    g.lineBetween(half, 0.5, half + 70, 0.5);
    banner.add([g, label]);
    const fade = Math.min(220, durationMs / 4);
    this.tweens.add({ targets: banner, alpha: 1, duration: fade });
    this.tweens.add({ targets: banner, alpha: 0, delay: durationMs - fade, duration: fade, onComplete: () => banner.destroy() });
  }

  private togglePause(): void {
    if (this.paused) {
      this.closePause();
      return;
    }
    const phase = this.sim.state.phase;
    if (this.ending || (phase !== 'spawning' && phase !== 'explaining')) return;
    this.paused = true;
    const { t } = app.i18n;
    const cy = GAME_HEIGHT / 2 - 40;
    const overlay = this.add.container(0, 0).setDepth(DEPTH.overlay);
    const dim = this.add.rectangle(CX, GAME_HEIGHT / 2, GAME_WIDTH, GAME_HEIGHT, COLORS.bg, 0.7).setInteractive();
    const title = this.add.text(CX, cy - 50, t('battle.pause.title').toUpperCase(),
      capsStyle({ fontSize: `${SIZES.heading}px`, letterSpacing: LETTER_SPACING.wide })).setOrigin(0.5);
    const resume = new Button(this, CX, cy + 6, t('battle.pause.resume'), () => this.closePause(), { width: 180, height: 36 });
    const abandon = new Button(this, CX, cy + 54, t('battle.pause.abandon'), () => this.scene.start('StarMap'), {
      width: 180, height: 36, variant: 'ghost',
    });
    overlay.add([dim, title, resume, abandon]);
    this.pauseOverlay = overlay;
  }

  private closePause(): void {
    this.paused = false;
    this.pauseOverlay?.destroy();
    this.pauseOverlay = null;
  }

  // ------------------------------------------------------------------ rendering

  private renderState(): void {
    const s = this.sim.state;
    const b = s.boss;
    if (this.boss && b) this.boss.setCharge(b.charging && !this.paused ? b.charge : null, COCKPIT);


    // Enemies follow the sim, mapped onto the stations and scaled with depth; the lowest draws on top.
    const alive = new Set<number>();
    const items: TagItem[] = [];
    for (const e of s.enemies) {
      alive.add(e.id);
      const ship = this.ensureShip(e);
      let x = e.x;
      const slide = this.slides.get(e.id);
      if (slide) {
        const k = Math.min(1, (this.time.now - slide.at) / LAUNCH_SLIDE_MS);
        x = slide.fromX + (e.x - slide.fromX) * (1 - (1 - k) * (1 - k));
        if (k >= 1) this.slides.delete(e.id);
      }
      ship.setShipSize(shipSize(e.y) * e.size)
        .setPosition(x, shipScreenY(e.y))
        .setThreat(threatOf(e.y))
        .setCharge(e.armed ? e.charge : null, COCKPIT)
        .setDepth(DEPTH.enemies + e.y / 1000);
      items.push({
        id: e.id, x: ship.x, y: ship.y, shipHalfW: ship.shipHalfWidth, shipHalfH: ship.shipHalfHeight,
        tagW: ship.tagWidth, tagH: ship.tagHeight,
      });
    }
    for (const id of [...this.ships.keys()]) if (!alive.has(id)) this.removeShip(id);
    for (const p of s.pods) {
      const pod = this.ensurePod(p);
      pod.setPosition(p.x, shipScreenY(p.y)).setDepth(DEPTH.enemies + p.y / 1000);
      items.push({
        id: p.id, x: pod.x, y: pod.y, shipHalfW: pod.shipHalfWidth, shipHalfH: pod.shipHalfHeight * 0.5,
        tagW: pod.tagWidth, tagH: pod.tagHeight,
      });
    }
    this.tagSides = layoutTags(items, this.tagSides);
    for (const [id, side] of this.tagSides) (this.ships.get(id) ?? this.podShips.get(id))?.setTagSide(side);

    if (this.stations.length > 0) s.domes.forEach((d, i) => this.stations[i].setHp(d.hp, d.maxHp));
    const f = s.freighter;
    if (f && this.freighter) this.freighter.setPosition(f.x, FREIGHTER_SCREEN_Y).setHp(f.hp);
    this.renderMission();

    this.dash.setWave(s.wave, s.totalWaves);
    this.dash.setScore(s.score);
    this.dash.setStreak(s.streak);
    if (f) this.dash.setStations([{ hp: f.hp, maxHp: f.maxHp }]);
    else if (this.mission === 'minefield') this.dash.setStationsText(String(this.sim.remainingToSpawn() + s.enemies.length));
    else this.dash.setStations(s.domes);
    this.dash.setHull(s.hull, s.hullMax);
    const shown = s.input.startsWith('-') ? `${MINUS}${s.input.slice(1)}` : s.input;
    const blinkOn = Math.floor(this.time.now / 500) % 2 === 0;
    this.dash.setInput(shown, blinkOn && s.phase === 'spawning' && !this.paused && !this.ending);
  }

  // ------------------------------------------------------------------ teardown

  private onShutdown(): void {
    app.sfx.stopAmbience(1.5);
    app.sfx.riftStop();
    this.arrival = null;
    window.removeEventListener('keydown', this.onKeyDown);
    this.events.off(Phaser.Scenes.Events.DESTROY, this.onShutdown, this);
    this.contactVoice.stop();
    this.events.off(Phaser.Scenes.Events.SHUTDOWN, this.onShutdown, this);
    this.events.off(SIM_EVENTS, this.handleEvents, this);
    this.events.off(Phaser.Scenes.Events.RESUME, this.onResume, this);
    this.starfield?.destroy();
    this.starfield = null;
    this.bg = null;
    this.ships.clear();
    this.tagSides.clear();
    for (const st of this.stations) st.destroy();
    this.stations = [];
    this.explainDim = null;
    this.explainCard = null;
    this.pauseOverlay = null;
    this.contactTimer?.remove(false);
    this.contactTimer = null;
    this.contactCard = null;
    this.contactDim = null;
    this.slides.clear();
    this.breachFx = [];
    this.radio?.clear();
    this.radio = null;
    this.boss = null;
    this.bossBar = null;
    this.freighter = null;
    this.podShips.clear();
    this.missionHud = null;
    this.missionGfx = null;
    if (import.meta.env.DEV) {
      delete (window as unknown as { __forceBreach?: unknown }).__forceBreach;
      delete (window as unknown as { __bossNow?: unknown }).__bossNow;
    }
    if (this.scene.isActive('Upgrade') || this.scene.isPaused('Upgrade')) this.scene.stop('Upgrade');
    if (this.scene.isActive('Boarding') || this.scene.isPaused('Boarding')) this.scene.stop('Boarding');
  }
}
