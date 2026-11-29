import {
  BOSS_DEFEAT_POINTS_PER_TIER, BOSS_ESCORT_INTERVAL, CORE_HIT_MULT, ENRAGE_FACTOR, GENERATOR_DOWN_POINTS, bossChargeMs, bossFor,
} from './bosses';
import type { BossDef } from './bosses';
import { sectorOfPlanet } from './content';
import {
  CLASS_DEFS, HEAVY_LANES, INITIAL_CONTACTS, SINGLE_ALIVE, SWARM_GAP_MS, SWARM_SIZE, classForSpawn, classPoints, contactKey,
  factionForSector, unlockedClasses,
} from './enemies';
import type { EnemyClass, Faction } from './enemies';
import { headStartUpgradeCount, hullBonusHp, moduleTier, targetingMultiplier } from './economy';
import { classify, fastThresholdMs, isMastered } from './mastery';
import {
  ACE_APPEARANCES, ACE_ARRIVE_SHARE, ACE_BONUS, ACE_HP, ACE_LINGER_MS, ACE_POINTS_MULT, ACE_SIZE, ACE_STAY_MS, ACE_Y_MAX, ACE_Y_MIN,
  CHAIN_MINE_SIZE, CONVOY_HP_POINTS, CONVOY_SHOT_Y, FREIGHTER_EXIT_SPEED, FREIGHTER_EXIT_X, FREIGHTER_HP, FREIGHTER_SPEED,
  FREIGHTER_START_X, FREIGHTER_Y, MINE_SIZE, MINE_SPEED, PODS_PER_WAVE, POD_CROSS_MS, POD_POINTS, POD_X_FROM, POD_X_TO,
  POD_Y_MAX, POD_Y_MIN, aceNameFor, chainMineChance, factDifficulty, freighterTargetX, podSpawnShare, podsNeeded,
} from './missions';
import type { MissionType } from './missions';
import type { Outcome } from './mastery';
import { createRng } from './rng';
import type { Rng } from './rng';
import { createMissionScheduler } from './scheduler';
import type { MissionScheduler } from './scheduler';
import type { Fact, FactStats, PlanetProgress } from './types';
import { headStartUpgrades, offerFor, pickOfferIds, upgradeById, upgradeEffects } from './upgrades';
import type { UpgradeEffects, UpgradeOffer } from './upgrades';

// ---- Field geometry (logical pixels) ----
/** Waves of a campaign mission (callers pass it as BattleConfig.totalWaves). */
export const MISSION_WAVES = 3;
export const FIELD_WIDTH = 1280;
export const FIELD_HEIGHT = 720;
export const SPAWN_Y = 60;
export const IMPACT_Y = 600;
export const LANE_X = [140, 340, 540, 740, 940, 1140];
export const DOME_X = [240, 507, 773, 1040];
/** No spawn in a lane whose newest enemy is still above this y. */
export const LANE_CLEAR_Y = 200;

// ---- Rules ----
/** Enemies alive at once at the default density (1). */
export const MAX_ALIVE = 4;
/** Enemies alive at once for a density: 2 / 3 / 4 / 5 for 0.5 / 0.75 / 1 / 1.25. */
export const maxAlive = (density = 1): number => Math.max(1, Math.round(MAX_ALIVE * density));
export const EXPLAIN_MS = 2500;
export const BASE_DOME_HP = 2;
export const MAX_INPUT_DIGITS = 4;
/** Pause before the first enemy of each wave appears. */
export const WAVE_START_DELAY_MS = 1000;
/** update() advances the simulation in sub-steps of at most this length. */
export const MAX_STEP_MS = 50;
export const TURRET_POINTS = 5;
export const WRONG_PENALTY = 5;
export const REPAIR_STREAK = 10;

// ---- Attack and boarding (v6) ----
/** An armed enemy charges its laser while its y is at or below this line. */
export const FIRE_LINE_Y = 90;
/** Hull points of the player's ship; at 0 the ship is boarded. */
export const HULL_MAX = 2;
/** Charge time of an enemy laser at speedScale 1. */
export const CHARGE_MS = 6000;
/** Tolerance for the sum of sub-step charge increments (floating point). */
const CHARGE_EPSILON = 1e-9;
/** Points (and kills) per crawler destroyed in a boarding. */
export const BOARDING_KILL_POINTS = 10;
/** Crawlers per boarding (also exported by core/boarding). */
export const BOARDING_CRAWLERS = 8;
/** Chance that an enemy is armed, by wave (index 0 = wave 1); later waves use the last value. */
export const ARMED_CHANCE: readonly number[] = [0.4, 0.5, 0.6];

export const enemiesInWave = (w: number): number => 6 + 2 * w;
export const spawnIntervalMs = (w: number, speedScale = 1, density = 1): number =>
  Math.max(1800, 3600 - 250 * w) / speedScale / density;
export const baseSpeed = (w: number, speedScale = 1): number => (20 + 3 * w) * speedScale;
export const armedChance = (w: number): number => ARMED_CHANCE[Math.min(Math.max(1, w), ARMED_CHANCE.length) - 1];
/** Time an armed enemy needs from charge 0 to firing. */
export const chargeMs = (speedScale = 1): number => CHARGE_MS / speedScale;
/** What an enemy-like target is: a ship (v10 classes), a mine (minefield) or the ace (v13). */
export type EnemyRole = 'ship' | 'mine' | 'ace';

export interface Enemy {
  id: number; fact: Fact; lane: number; x: number; y: number;
  role: EnemyRole;
  speed: number;            // px per second, already including modifiers
  spawnedAt: number;        // sim time ms
  /** Sim time the current problem appeared (spawnedAt, later the time of the last armour hit). */
  factAt: number;
  armed: boolean;           // shoots at the ship once below FIRE_LINE_Y
  charge: number;           // 0..1; fires at 1
  cls: EnemyClass;
  faction: Faction;
  /** Problems left to destroy it (1 = the current one is the last). */
  hp: number;
  maxHp: number;
  /** Sprite scale of the class. */
  size: number;
}
export interface Dome { hp: number; maxHp: number; }   // hp 0 = destroyed
/** 'contact': a NEW CONTACT card is shown; the scene ends it with endContact().
 *  'bossIntro': the boss warning plays; the scene ends it with endBossIntro(). */
export type BattlePhase = 'spawning' | 'waveCleared' | 'explaining' | 'contact' | 'bossIntro' | 'boarding' | 'won' | 'lost';

// ---- Bosses (v11) ----
/** Sim y of the boss and its targets (the lowest-target rule treats them as this y). */
export const BOSS_Y = 130;
/** Centre x of the boss. */
export const BOSS_X = FIELD_WIDTH / 2;
/** Widest spread of the generators across the hull, and the largest gap between two. */
const GENERATOR_SPREAD = 440;
const GENERATOR_GAP = 150;

/** A boss target: a shield generator (phase 1) or the core (phase 2). Ids share the enemy id counter. */
export interface BossTarget {
  id: number;
  kind: 'generator' | 'core';
  /** Generator index (0 for the core). */
  index: number;
  x: number;
  y: number;
  fact: Fact;
  /** Sim time the current problem appeared. */
  factAt: number;
  /** Problems left (0 = destroyed). */
  hp: number;
  maxHp: number;
}

/** 'intro' until endBossIntro(); 'shields' while a generator lives; 'core'; 'dead' after the last core hit. */
export type BossPhase = 'intro' | 'shields' | 'core' | 'dead';

export interface BossState {
  def: BossDef;
  phase: BossPhase;
  generators: BossTarget[];
  core: BossTarget | null;
  enraged: boolean;
  /** A barrage is charging (charge 0..1, fires at 1). */
  charging: boolean;
  charge: number;
  /** Time until the next charge starts. */
  barrageTimerMs: number;
}

/** Generator x positions across the boss. */
export function generatorXs(n: number): number[] {
  if (n <= 1) return [BOSS_X];
  const gap = Math.min(GENERATOR_GAP, GENERATOR_SPREAD / (n - 1));
  return Array.from({ length: n }, (_, i) => BOSS_X + (i - (n - 1) / 2) * gap);
}

// ---- Mission types (v13) ----
/** The convoy's freighter: crawls left to right; enemies that reach CONVOY_SHOT_Y shoot it. */
export interface Freighter { x: number; y: number; hp: number; maxHp: number; leaving: boolean; }
/** An escape pod (rescue): drifts across the middle band; answering its problem tractors it in. */
export interface Pod { id: number; fact: Fact; factAt: number; spawnedAt: number; x: number; y: number; vx: number; }
/** Rescue counters. */
export interface RescueState { total: number; saved: number; lost: number; needed: number; }
/** The ace: hp shared over its appearances. */
export interface AceState { name: string; hp: number; maxHp: number; appearances: number; down: boolean; }

/** Result of a boarding fight, handed back by the boarding scene. */
export interface BoardingResult { repelled: boolean; records: AnswerRecord[]; kills: number; }

export interface BattleState {
  phase: BattlePhase;
  timeMs: number;
  wave: number;             // 1-based
  totalWaves: number;
  enemies: Enemy[];
  domes: Dome[];
  input: string;            // current typed answer, e.g. "-5", max 4 chars + sign
  score: number;
  streak: number;
  bestStreak: number;
  kills: number;
  wrongAnswers: number;
  ownedUpgrades: Record<string, number>;   // upgradeId -> tier
  missed: Fact[];           // problems that reached the planet (unique by id, in order)
  explaining: Fact | null;  // set while phase === 'explaining'
  autoTurretCooldownMs: number;
  /** Impacts the shield upgrade can still absorb in the current wave (refilled at each wave start). */
  shieldCharges: number;
  /** Ship hull; an enemy laser hit costs 1, at 0 the ship is boarded. */
  hull: number;
  hullMax: number;
  /** Boardings repelled this mission. */
  boardings: number;
  /** The newly met enemy while phase === 'contact' (key `faction:class`). */
  contact: { key: string; enemy: Enemy } | null;
  /** The boss of a boss mission's last wave (null before it and on other planets). */
  boss: BossState | null;
  /** The mission type (v13); 'warlord' only on a boss planet. */
  mission: MissionType;
  /** Convoy only. */
  freighter: Freighter | null;
  /** Rescue only: pods on the field and the counters. */
  pods: Pod[];
  rescue: RescueState | null;
  /** Ace mission only. */
  ace: AceState | null;
}

export type BattleEvent =
  /** `launchedBy`: id of the carrier that launched this drone (null for a normal spawn). */
  | { type: 'spawn'; enemy: Enemy; launchedBy: number | null }
  | { type: 'kill'; enemy: Enemy; fast: boolean; byTurret: boolean; points: number }
  /** A multi-hp enemy lost 1 hp; `enemy.fact` is already its next problem. */
  | { type: 'armorHit'; enemy: Enemy; hpLeft: number; points: number; byTurret: boolean }
  /** A never-met enemy type spawned: phase 'contact' until endContact(). */
  | { type: 'contactStart'; enemy: Enemy; key: string }
  | { type: 'contactEnd' }
  | { type: 'wrong'; typed: number }
  | { type: 'impact'; enemy: Enemy; domeIndex: number; destroyed: boolean }
  /** The shield absorbed an impact: the enemy is destroyed, the dome loses no hp, the streak stays. */
  | { type: 'shieldBlock'; enemy: Enemy; domeIndex: number }
  | { type: 'repair'; domeIndex: number }
  | { type: 'waveCleared'; wave: number }
  | { type: 'explainStart'; fact: Fact }
  | { type: 'explainEnd' }
  /** An armed enemy fired at the ship; `hull` is the hull left after the hit. */
  | { type: 'shipHit'; enemy: Enemy; hull: number }
  /** The hull reached 0: phase 'boarding' until resolveBoarding(). */
  | { type: 'breach' }
  /** Boss wave starts: phase 'bossIntro' until endBossIntro(). */
  | { type: 'bossIntro'; boss: BossState }
  | { type: 'bossIntroEnd' }
  /** A generator lost one problem; `target.fact` is already its next problem. */
  | { type: 'generatorHit'; target: BossTarget; hpLeft: number; points: number }
  | { type: 'generatorDown'; target: BossTarget; points: number }
  /** All generators down: the core is exposed. */
  | { type: 'bossCore'; target: BossTarget }
  | { type: 'bossHit'; target: BossTarget; hpLeft: number; points: number }
  | { type: 'bossEnrage' }
  /** The boss starts charging a barrage. */
  | { type: 'bossCharge' }
  /** The barrage hit the hull; `hull` is the hull left (0 is followed by `breach`). */
  | { type: 'bossBarrage'; hull: number }
  /** Core destroyed; `points` is the defeat bonus. Followed by `won`. */
  | { type: 'bossDefeated'; boss: BossState; points: number }
  /** Convoy: an enemy reached the shot line and hit the freighter (`hp` left; 0 is followed by `lost`). */
  | { type: 'freighterHit'; enemy: Enemy; hp: number }
  | { type: 'freighterRepair'; hp: number }
  /** Convoy: wave 3 cleared, the freighter speeds off; `won` follows when it is out. `points`: hp bonus. */
  | { type: 'convoyLeaving'; points: number }
  /** Rescue. */
  | { type: 'podSpawn'; pod: Pod }
  | { type: 'podRescued'; pod: Pod; points: number; saved: number }
  | { type: 'podLost'; pod: Pod; lost: number }
  /** Minefield: a mine reached the ship (`hull` left; 0 is followed by `breach`). */
  | { type: 'mineBlast'; enemy: Enemy; hull: number }
  /** Ace: it warps in (`appearance` 1..3), takes a hit, goes down, or warps out. */
  | { type: 'aceArrive'; enemy: Enemy; appearance: number }
  | { type: 'aceHit'; enemy: Enemy; hpLeft: number; points: number }
  | { type: 'aceDown'; enemy: Enemy; points: number }
  | { type: 'aceEscape'; enemy: Enemy }
  | { type: 'won' } | { type: 'lost' };

/** One recorded answer, applied to mastery by the caller after the mission. `factId` holds the
 *  problem's `statId` (the fact id when enumerated, `cat:<sectorId>:<category>` when generated). */
export interface AnswerRecord { factId: string; outcome: Outcome; responseMs: number; }

export interface BattleConfig {
  planetId: string;
  totalWaves: number;                         // campaign missions: MISSION_WAVES (3)
  stats: Record<string, FactStats>;           // read-only snapshot at mission start
  planets: Record<string, PlanetProgress>;    // read-only snapshot (the core draws from played sectors)
  modules: Record<string, number>;            // station modules owned: moduleId -> tier
  now: number;                                // epoch ms at mission start
  seed: number;
  /** settings.gameSpeed (0.5 | 0.75 | 1 | 1.25) times the planet's tier factor (tierSpeedFactor). */
  speedScale: number;
  /** settings.density (0.5 | 0.75 | 1 | 1.25), default 1: spawn interval / density, max alive maxAlive(density).
   *  Enemies per wave do not change. */
  density?: number;
  /** Enemy types met already (save.contacts, keys `faction:class`). A spawn of any other type
   *  opens phase 'contact'. Omitted: no contact cards. */
  contacts?: readonly string[];
  /** Mission type (v13, missionFor in the scene). Omitted: 'warlord' on a boss planet, else 'defend'.
   *  'warlord' on a planet without a boss plays as 'defend'; another type on a boss planet has no boss. */
  mission?: MissionType;
}

/** "Lowest" target = closest to the planet = greatest y (ties: oldest id). */
function lowest<T extends { id: number; y: number }>(targets: readonly T[]): T | undefined {
  let best: T | undefined;
  for (const e of targets) if (!best || e.y > best.y || (e.y === best.y && e.id < best.id)) best = e;
  return best;
}

const rescueState = (total: number): RescueState => ({ total, saved: 0, lost: 0, needed: podsNeeded(total) });

export class BattleSim {
  readonly state: BattleState;
  readonly records: AnswerRecord[] = [];
  readonly config: BattleConfig;

  private readonly rng: Rng;
  private readonly targetingMult: number;
  private readonly speedScale: number;
  private readonly density: number;
  private readonly maxAlive: number;
  private effects: UpgradeEffects;
  private readonly scheduler: MissionScheduler;
  private queue: Fact[] = [];
  private queueIndex = 0;
  /** Id of the problem spawned last (never spawned twice in a row). */
  private lastSpawnedId: string | null = null;
  private spawnTimerMs = WAVE_START_DELAY_MS;
  private nextEnemyId = 1;
  private explainRemainingMs = 0;
  private lastSubmitAt = 0;
  private correctAnswers = 0;
  private readonly wronged = new Set<number>();
  private offerIds: string[] = [];
  private readonly faction: Faction;
  private readonly unlocked: EnemyClass[];
  /** Met enemy types; null = contact cards off. */
  private readonly contacts: Set<string> | null;
  /** Drones of the current swarm still to come (same lane, SWARM_GAP_MS apart). */
  private swarm = { lane: 0, left: 0, timerMs: 0 };
  /** The boss of this planet (null: not a boss planet). Fought in the last wave. */
  private readonly bossDef: BossDef | null;
  /** Rescue: pods launched in the current wave. Ace: whether it came in the current wave. */
  private podsThisWave = 0;
  private aceThisWave = false;

  constructor(cfg: BattleConfig) {
    this.config = cfg;
    this.rng = createRng(cfg.seed);
    // Guard against a missing or nonsensical value; normal values are 0.5 / 0.75 / 1 / 1.25.
    this.speedScale = Number.isFinite(cfg.speedScale) && cfg.speedScale > 0 ? cfg.speedScale : 1;
    const d = cfg.density ?? 1;
    this.density = Number.isFinite(d) && d > 0 ? d : 1;
    this.maxAlive = maxAlive(this.density);
    const sectorId = sectorOfPlanet(cfg.planetId)?.id ?? '';
    this.faction = factionForSector(sectorId);
    this.unlocked = unlockedClasses(sectorId);
    this.contacts = cfg.contacts ? new Set([...INITIAL_CONTACTS, ...cfg.contacts]) : null;
    const boss = bossFor(cfg.planetId, this.speedScale);
    const asked = cfg.mission ?? (boss ? 'warlord' : 'defend');
    const mission: MissionType = asked === 'warlord' && !boss ? 'defend' : asked;
    this.bossDef = mission === 'warlord' ? boss : null;
    this.targetingMult = targetingMultiplier(moduleTier(cfg.modules, 'targeting'));
    const maxHp = BASE_DOME_HP + hullBonusHp(moduleTier(cfg.modules, 'hull'));
    this.state = {
      phase: 'spawning',
      timeMs: 0,
      wave: 1,
      totalWaves: Math.max(1, cfg.totalWaves),
      enemies: [],
      domes: DOME_X.map(() => ({ hp: maxHp, maxHp })),
      input: '',
      score: 0,
      streak: 0,
      bestStreak: 0,
      kills: 0,
      wrongAnswers: 0,
      ownedUpgrades: headStartUpgrades(headStartUpgradeCount(moduleTier(cfg.modules, 'headStart')), this.rng),
      missed: [],
      explaining: null,
      autoTurretCooldownMs: 0,
      shieldCharges: 0,
      hull: HULL_MAX,
      hullMax: HULL_MAX,
      boardings: 0,
      contact: null,
      boss: null,
      mission,
      freighter: mission === 'convoy'
        ? { x: FREIGHTER_START_X, y: FREIGHTER_Y, hp: FREIGHTER_HP, maxHp: FREIGHTER_HP, leaving: false } : null,
      pods: [],
      rescue: mission === 'rescue' ? rescueState(PODS_PER_WAVE * Math.max(1, cfg.totalWaves)) : null,
      ace: mission === 'ace' ? { name: aceNameFor(cfg.planetId), hp: ACE_HP, maxHp: ACE_HP, appearances: 0, down: false } : null,
    };
    this.effects = upgradeEffects(this.state.ownedUpgrades);
    if (this.effects.turretCooldownMs !== null) this.state.autoTurretCooldownMs = this.effects.turretCooldownMs;
    this.scheduler = createMissionScheduler({
      planetId: cfg.planetId, stats: cfg.stats, planets: cfg.planets, now: cfg.now, rng: this.rng,
    });
    this.startWaveQueue();
  }

  // ---------------------------------------------------------------- queries

  /** Domes with hp > 0. */
  domesStanding(): number {
    return this.state.domes.filter((d) => d.hp > 0).length;
  }

  /** Correct player answers / all player answers (1 when nothing was answered). Turret kills excluded. */
  accuracy(): number {
    const total = this.correctAnswers + this.state.wrongAnswers;
    return total === 0 ? 1 : this.correctAnswers / total;
  }

  /** Combined effects of the upgrades bought this mission (e.g. salvageTier for missionCredits). */
  upgradeEffects(): UpgradeEffects {
    return { ...this.effects };
  }

  /** The boss of this planet, or null (not a boss planet). */
  bossDefinition(): BossDef | null {
    return this.bossDef;
  }

  /** True during the boss wave (the last wave of a boss planet). */
  isBossWave(): boolean {
    return this.bossDef !== null && this.state.wave >= this.state.totalWaves;
  }

  /** Enemies of the current wave not yet spawned. */
  remainingToSpawn(): number {
    return this.queue.length - this.queueIndex;
  }

  // ---------------------------------------------------------------- simulation

  update(dtMs: number): BattleEvent[] {
    const events: BattleEvent[] = [];
    let left = Math.max(0, dtMs);
    while (left > 0) {
      const step = Math.min(MAX_STEP_MS, left);
      left -= step;
      this.step(step, events);
    }
    return events;
  }

  private step(dt: number, ev: BattleEvent[]): void {
    const s = this.state;
    if (s.phase === 'explaining') {
      this.explainRemainingMs -= dt;
      if (this.explainRemainingMs <= 0) {
        this.explainRemainingMs = 0;
        s.phase = 'spawning';
        s.explaining = null;
        ev.push({ type: 'explainEnd' });
        this.checkWaveEnd(ev);
      }
      return;
    }
    if (s.phase !== 'spawning') return;
    if (this.isBossWave() && !s.boss) {
      this.startBoss(ev);
      return;
    }
    s.timeMs += dt;
    this.stepTurret(dt, ev);
    if (s.phase === 'spawning') this.stepSpawn(dt, ev);
    if (s.phase !== 'spawning') return;   // a new contact pauses the field at once
    for (const e of s.enemies) e.y += (e.speed * dt) / 1000;
    for (const p of s.pods) p.x += (p.vx * dt) / 1000;
    this.stepImpacts(ev);
    if (s.phase === 'spawning') this.stepCharge(dt, ev);
    if (s.phase === 'spawning') this.stepBoss(dt, ev);
    if (s.phase === 'spawning') this.stepMission(dt, ev);
    if (s.phase === 'spawning') this.checkWaveEnd(ev);
  }

  // ---------------------------------------------------------------- boss

  private startBoss(ev: BattleEvent[]): void {
    const s = this.state;
    const def = this.bossDef;
    if (!def) return;
    s.boss = {
      def, phase: 'intro', generators: [], core: null, enraged: false, charging: false, charge: 0, barrageTimerMs: def.barrageMs,
    };
    s.phase = 'bossIntro';
    s.input = '';
    ev.push({ type: 'bossIntro', boss: s.boss });
  }

  /** Ends the boss intro (phase 'bossIntro' only; otherwise no-op, []): generators up, escorts and barrage start. */
  endBossIntro(): BattleEvent[] {
    const s = this.state;
    const b = s.boss;
    if (s.phase !== 'bossIntro' || !b) return [];
    s.phase = 'spawning';
    b.phase = 'shields';
    for (const [index, x] of generatorXs(b.def.generators).entries()) {
      const fact = this.bossFact();
      b.generators.push({
        id: this.nextEnemyId++, kind: 'generator', index, x, y: BOSS_Y, fact, factAt: s.timeMs, hp: b.def.chain, maxHp: b.def.chain,
      });
    }
    this.resetBarrage();
    this.spawnTimerMs = WAVE_START_DELAY_MS;
    return [{ type: 'bossIntroEnd' }];
  }

  /** Boss targets that can be answered now (live generators, or the core). */
  bossTargets(): BossTarget[] {
    const b = this.state.boss;
    if (!b) return [];
    if (b.phase === 'shields') return b.generators.filter((g) => g.hp > 0);
    if (b.phase === 'core' && b.core) return [b.core];
    return [];
  }

  private bossActive(): boolean {
    const b = this.state.boss;
    return b !== null && (b.phase === 'shields' || b.phase === 'core');
  }

  private bossFactor(): number {
    return this.state.boss?.enraged ? ENRAGE_FACTOR : 1;
  }

  /** Charge back to 0, the next barrage a full interval away. */
  private resetBarrage(): void {
    const b = this.state.boss;
    if (!b) return;
    b.charging = false;
    b.charge = 0;
    b.barrageTimerMs = b.def.barrageMs * this.bossFactor();
  }

  /** Barrage: every barrageMs the boss charges (bossChargeMs) and hits the hull; hull 0 -> breach. */
  private stepBoss(dt: number, ev: BattleEvent[]): void {
    const s = this.state;
    const b = s.boss;
    if (!b || !this.bossActive()) return;
    if (!b.charging) {
      b.barrageTimerMs -= dt;
      if (b.barrageTimerMs > CHARGE_EPSILON) return;
      b.charging = true;
      b.charge = 0;
      ev.push({ type: 'bossCharge' });
      return;
    }
    b.charge = Math.min(1, b.charge + dt / bossChargeMs(this.speedScale));
    if (b.charge < 1 - CHARGE_EPSILON) return;
    this.resetBarrage();
    s.hull = Math.max(0, s.hull - 1);
    ev.push({ type: 'bossBarrage', hull: s.hull });
    if (s.hull === 0) {
      s.phase = 'boarding';
      s.input = '';
      ev.push({ type: 'breach' });
    }
  }

  /** An extra problem for a boss target: a scheduler draw that is not on screen and not the last one drawn. */
  private bossFact(): Fact {
    const alive = this.aliveFactIds();
    const strict = new Set(alive);
    if (this.lastSpawnedId) strict.add(this.lastSpawnedId);
    const wave = this.state.wave - 1;
    const fact = this.scheduler.replacement(wave, strict) ?? this.scheduler.replacement(wave, alive)
      ?? this.scheduler.replacement(wave, new Set()) ?? this.scheduler.wave(wave, 1)[0];
    this.lastSpawnedId = fact.id;
    return fact;
  }

  /** A correct answer on a boss target (`base`: the normal kill points of the answer). */
  private hitBoss(t: BossTarget, base: number, ev: BattleEvent[]): void {
    const s = this.state;
    const b = s.boss;
    if (!b) return;
    if (t.kind === 'generator') {
      if (t.hp > 1) {
        t.hp--;
        t.fact = this.bossFact();
        t.factAt = s.timeMs;
        s.score += base;
        ev.push({ type: 'generatorHit', target: t, hpLeft: t.hp, points: base });
        return;
      }
      t.hp = 0;
      const points = base + GENERATOR_DOWN_POINTS;
      s.score += points;
      s.kills++;
      ev.push({ type: 'generatorDown', target: t, points });
      if (b.generators.some((g) => g.hp > 0)) return;
      b.phase = 'core';
      this.resetBarrage();
      b.core = {
        id: this.nextEnemyId++, kind: 'core', index: 0, x: BOSS_X, y: BOSS_Y, fact: this.bossFact(), factAt: s.timeMs,
        hp: b.def.coreHp, maxHp: b.def.coreHp,
      };
      ev.push({ type: 'bossCore', target: b.core });
      return;
    }
    const points = base * CORE_HIT_MULT;
    t.hp = Math.max(0, t.hp - 1);
    s.score += points;
    if (t.hp > 0) {
      t.fact = this.bossFact();
      t.factAt = s.timeMs;
    }
    ev.push({ type: 'bossHit', target: t, hpLeft: t.hp, points });
    if (t.hp > 0) {
      if (b.def.enrage && !b.enraged && t.hp <= t.maxHp / 2) {
        b.enraged = true;
        ev.push({ type: 'bossEnrage' });
      }
      this.resetBarrage();
      return;
    }
    // Defeated: the escorts break off and the mission is won (the scene plays the death sequence first).
    const bonus = BOSS_DEFEAT_POINTS_PER_TIER * b.def.tier;
    s.score += bonus;
    s.kills++;
    b.phase = 'dead';
    b.charging = false;
    b.charge = 0;
    s.enemies.length = 0;
    this.swarm.left = 0;
    s.phase = 'won';
    s.input = '';
    ev.push({ type: 'bossDefeated', boss: b, points: bonus });
    ev.push({ type: 'won' });
  }

  // ---------------------------------------------------------------- mission types (v13)

  /** Share of the current wave's queue already spawned (0..1). */
  private waveShare(): number {
    return this.queue.length === 0 ? 1 : this.queueIndex / this.queue.length;
  }

  /** Per-type rules each step: the freighter's crawl, pods launching and leaving, the ace coming and going. */
  private stepMission(dt: number, ev: BattleEvent[]): void {
    const s = this.state;
    if (s.freighter) this.stepFreighter(dt, ev);
    if (s.rescue) this.stepPods(ev);
    if (s.ace) this.stepAce(ev);
  }

  /** The freighter follows the mission's progress (never past FREIGHTER_HOLD_X before it leaves). */
  private stepFreighter(dt: number, ev: BattleEvent[]): void {
    const s = this.state;
    const f = s.freighter;
    if (!f) return;
    if (f.leaving) {
      f.x += (FREIGHTER_EXIT_SPEED * this.speedScale * dt) / 1000;
      if (f.x >= FREIGHTER_EXIT_X) {
        s.phase = 'won';
        s.input = '';
        ev.push({ type: 'won' });
      }
      return;
    }
    const target = freighterTargetX((s.wave - 1 + this.waveShare()) / s.totalWaves);
    const step = (FREIGHTER_SPEED * this.speedScale * dt) / 1000;
    if (f.x < target) f.x = Math.min(target, f.x + step);
  }

  /** Pods launch as the wave's queue spawns (alternating sides) and are lost past the far edge. */
  private stepPods(ev: BattleEvent[]): void {
    const s = this.state;
    const r = s.rescue;
    if (!r) return;
    for (const p of [...s.pods]) {
      if ((p.vx > 0 && p.x < POD_X_TO) || (p.vx < 0 && p.x > POD_X_FROM)) continue;
      s.pods.splice(s.pods.indexOf(p), 1);
      r.lost++;
      this.wronged.delete(p.id);
      this.records.push({ factId: p.fact.statId, outcome: 'missed', responseMs: s.timeMs - p.spawnedAt });
      if (!s.missed.some((f) => f.id === p.fact.id)) s.missed.push(p.fact);
      ev.push({ type: 'podLost', pod: p, lost: r.lost });
    }
    if (this.podsThisWave >= PODS_PER_WAVE || this.waveShare() < podSpawnShare(this.podsThisWave)) return;
    const fact = this.extraFact();
    const fromLeft = (r.saved + r.lost + s.pods.length) % 2 === 0;
    const speed = ((POD_X_TO - POD_X_FROM) / POD_CROSS_MS) * 1000 * this.speedScale;
    const pod: Pod = {
      id: this.nextEnemyId++, fact, factAt: s.timeMs, spawnedAt: s.timeMs,
      x: fromLeft ? POD_X_FROM : POD_X_TO, y: POD_Y_MIN + (POD_Y_MAX - POD_Y_MIN) * this.rng.next(),
      vx: fromLeft ? speed : -speed,
    };
    this.podsThisWave++;
    s.pods.push(pod);
    ev.push({ type: 'podSpawn', pod });
  }

  private rescuePod(pod: Pod, base: number, ev: BattleEvent[]): void {
    const s = this.state;
    const r = s.rescue;
    s.pods.splice(s.pods.indexOf(pod), 1);
    const points = base + POD_POINTS;
    s.score += points;
    if (r) r.saved++;
    ev.push({ type: 'podRescued', pod, points, saved: r?.saved ?? 0 });
  }

  /** The ace warps in once per wave (when ACE_ARRIVE_SHARE of the queue has spawned) and out after its stay. */
  private stepAce(ev: BattleEvent[]): void {
    const s = this.state;
    const a = s.ace;
    if (!a) return;
    const here = s.enemies.find((e) => e.role === 'ace');
    if (here) {
      if (s.timeMs - here.spawnedAt < ACE_STAY_MS / this.speedScale + ACE_LINGER_MS) return;
      this.removeEnemy(here);
      this.wronged.delete(here.id);
      ev.push({ type: 'aceEscape', enemy: here });
      return;
    }
    if (a.down || this.aceThisWave || a.appearances >= ACE_APPEARANCES || this.waveShare() < ACE_ARRIVE_SHARE) return;
    this.aceThisWave = true;
    a.appearances++;
    const lane = this.rng.int(0, LANE_X.length - 1);
    const y = ACE_Y_MIN + (ACE_Y_MAX - ACE_Y_MIN) * this.rng.next();
    const enemy: Enemy = {
      id: this.nextEnemyId++, fact: this.aceFact(), lane, x: LANE_X[lane], y,
      role: 'ace', speed: 0, spawnedAt: s.timeMs, factAt: s.timeMs, armed: true, charge: 0,
      cls: 'gunship', faction: this.faction, hp: a.hp, maxHp: a.maxHp, size: ACE_SIZE,
    };
    s.enemies.push(enemy);
    ev.push({ type: 'aceArrive', enemy, appearance: a.appearances });
  }

  /** The hardest of a few scheduler draws that is not on screen. */
  private aceFact(): Fact {
    const alive = this.aliveFactIds();
    const pool = this.scheduler.wave(this.state.totalWaves - 1, 5).filter((f) => !alive.has(f.id));
    if (pool.length === 0) return this.extraFact();
    const best = pool.reduce((a, b) => (factDifficulty(b) > factDifficulty(a) ? b : a));
    this.lastSpawnedId = best.id;
    return best;
  }

  /** A correct answer on the ace: ACE_POINTS_MULT x points, its next (hard) problem; the last hit adds ACE_BONUS. */
  private hitAce(ace: Enemy, base: number, ev: BattleEvent[]): void {
    const s = this.state;
    const a = s.ace;
    const points = base * ACE_POINTS_MULT;
    s.score += points;
    ace.hp = Math.max(0, ace.hp - 1);
    if (a) a.hp = ace.hp;
    if (ace.hp > 0) {
      ace.fact = this.aceFact();
      ace.factAt = s.timeMs;
      ev.push({ type: 'aceHit', enemy: ace, hpLeft: ace.hp, points });
      return;
    }
    this.removeEnemy(ace);
    if (a) a.down = true;
    s.score += ACE_BONUS;
    s.kills++;
    ev.push({ type: 'aceDown', enemy: ace, points: points + ACE_BONUS });
  }

  /** A new mine: a chain mine (2 problems) by the wave's chance; never armed. */
  private makeMine(fact: Fact, lane: number): Enemy {
    const e = this.makeEnemy(fact, 'scout', lane, SPAWN_Y);
    const chain = this.rng.next() < chainMineChance(this.state.wave);
    e.role = 'mine';
    e.armed = false;
    e.speed *= MINE_SPEED;
    e.hp = chain ? 2 : 1;
    e.maxHp = e.hp;
    e.size = chain ? CHAIN_MINE_SIZE : MINE_SIZE;
    return e;
  }

  /** An extra problem (pods, the ace): a scheduler draw that is not on screen and not the last one drawn. */
  private extraFact(): Fact {
    return this.bossFact();
  }

  /** Testing and DEV only: clears the field and jumps to the start of wave `w` (1..totalWaves). */
  skipToWave(w: number): void {
    const s = this.state;
    s.enemies.length = 0;
    this.swarm.left = 0;
    s.wave = Math.min(s.totalWaves, Math.max(1, Math.floor(w)));
    s.phase = 'spawning';
    s.input = '';
    s.explaining = null;
    s.contact = null;
    s.boss = null;
    s.pods.length = 0;
    this.offerIds = [];
    this.startWaveQueue();
  }

  /** Armed enemies below the fire line charge; at 1 they hit the hull. At hull 0: breach. */
  private stepCharge(dt: number, ev: BattleEvent[]): void {
    const s = this.state;
    const rate = dt / chargeMs(this.speedScale);
    for (const e of s.enemies) {
      if (!e.armed || e.y < FIRE_LINE_Y) continue;
      e.charge = Math.min(1, e.charge + rate);
      if (e.charge < 1 - CHARGE_EPSILON) continue;
      e.charge = 0;
      s.hull = Math.max(0, s.hull - 1);
      ev.push({ type: 'shipHit', enemy: e, hull: s.hull });
      if (s.hull === 0) {
        s.phase = 'boarding';
        s.input = '';
        ev.push({ type: 'breach' });
        return;
      }
    }
  }

  private stepTurret(dt: number, ev: BattleEvent[]): void {
    const cooldown = this.effects.turretCooldownMs;
    if (cooldown === null) return;
    const s = this.state;
    s.autoTurretCooldownMs = Math.max(0, s.autoTurretCooldownMs - dt);
    if (s.autoTurretCooldownMs > 0) return;
    const target = lowest(s.enemies.filter((e) => e.role !== 'ace' && isMastered(this.config.stats[e.fact.statId])));
    if (!target) return;   // stays ready until a mastered fact appears
    s.autoTurretCooldownMs = cooldown;
    this.wronged.delete(target.id);
    if (target.hp > 1 && this.armorHit(target, TURRET_POINTS, true, ev)) return;
    const points = classPoints(target.cls, TURRET_POINTS);
    this.removeEnemy(target);
    s.score += points;
    s.kills++;
    ev.push({ type: 'kill', enemy: target, fast: false, byTurret: true, points });
  }

  /**
   * A hit on a multi-hp enemy: hp - 1, its next problem (same draw rule as spawns), points added,
   * a carrier launches a drone. False (nothing changed) when no next problem can be drawn: the
   * caller then destroys it.
   */
  private armorHit(target: Enemy, points: number, byTurret: boolean, ev: BattleEvent[]): boolean {
    const next = this.nextFact();
    if (!next) return false;
    const s = this.state;
    target.hp--;
    target.fact = next;
    target.factAt = s.timeMs;
    s.score += points;
    ev.push({ type: 'armorHit', enemy: target, hpLeft: target.hp, points, byTurret });
    if (target.cls === 'carrier') this.launchDrone(target, ev);
    return true;
  }

  /** A carrier's drone: a neighbouring lane, starting at the carrier's height. */
  private launchDrone(carrier: Enemy, ev: BattleEvent[]): void {
    const near = [carrier.lane - 1, carrier.lane + 1].filter((l) => l >= 0 && l < LANE_X.length);
    // Prefer a side without the other big hull.
    const clear = near.filter((l) => !this.state.enemies.some((e) => e.lane === l && e.cls === 'frigate'));
    const lanes = clear.length > 0 ? clear : near;
    if (lanes.length === 0) return;
    const fact = this.nextFact();
    if (!fact) return;
    const lane = this.rng.pick(lanes);
    this.addEnemy(this.makeEnemy(fact, 'drone', lane, carrier.y), carrier.id, ev);
  }

  /** New enemy of the mission's faction; draws the speed factor and (by class) the armed roll. */
  private makeEnemy(fact: Fact, cls: EnemyClass, lane: number, y: number): Enemy {
    const s = this.state;
    const def = CLASS_DEFS[cls];
    const factor = 0.9 + 0.2 * this.rng.next();
    // The first enemy of a mission is never armed (and draws nothing for it).
    const armed = this.nextEnemyId > 1 && (def.armed === 'always'
      || (def.armed === 'wave' && this.rng.next() < armedChance(s.wave)));
    return {
      id: this.nextEnemyId++,
      fact,
      lane,
      x: LANE_X[lane],
      y,
      role: 'ship',
      speed: baseSpeed(s.wave, this.speedScale) * factor * this.effects.speedMult * def.speed,
      spawnedAt: s.timeMs,
      factAt: s.timeMs,
      armed,
      charge: 0,
      cls,
      faction: this.faction,
      hp: def.hp,
      maxHp: def.hp,
      size: def.size,
    };
  }

  /** Puts the enemy on the field; a never-met type opens the contact card. */
  private addEnemy(enemy: Enemy, launchedBy: number | null, ev: BattleEvent[]): void {
    const s = this.state;
    s.enemies.push(enemy);
    ev.push({ type: 'spawn', enemy, launchedBy });
    const key = contactKey(enemy.faction, enemy.cls);
    if (enemy.role !== 'ship' || !this.contacts || this.contacts.has(key) || s.phase !== 'spawning') return;
    this.contacts.add(key);
    s.phase = 'contact';
    s.contact = { key, enemy };
    ev.push({ type: 'contactStart', enemy, key });
  }

  /** Swarm drones after the first: same lane, SWARM_GAP_MS apart, not held back by the alive cap. */
  private stepSwarm(dt: number, ev: BattleEvent[]): void {
    const sw = this.swarm;
    if (sw.left <= 0) return;
    sw.timerMs = Math.max(0, sw.timerMs - dt);
    if (sw.timerMs > 0) return;
    const fact = this.nextFact();
    if (!fact) return;   // retried next step
    sw.left--;
    sw.timerMs = SWARM_GAP_MS;
    this.addEnemy(this.makeEnemy(fact, 'drone', sw.lane, SPAWN_Y), null, ev);
  }

  /** Whether a drawn class can spawn now (alive limits, a free centre lane for the big hulls). */
  private canSpawn(cls: EnemyClass, free: readonly number[]): boolean {
    if (SINGLE_ALIVE.includes(cls) && this.state.enemies.some((e) => e.cls === cls)) return false;
    if (cls === 'frigate' || cls === 'carrier') return free.some((l) => HEAVY_LANES.includes(l));
    return true;
  }

  private stepSpawn(dt: number, ev: BattleEvent[]): void {
    const s = this.state;
    this.stepSwarm(dt, ev);
    if (s.phase !== 'spawning' || this.queueIndex >= this.queue.length) return;
    this.spawnTimerMs = Math.max(0, this.spawnTimerMs - dt);
    // Boss escorts: one fewer alive at once.
    const cap = this.bossActive() ? Math.max(1, this.maxAlive - 1) : this.maxAlive;
    if (this.spawnTimerMs > 0 || s.enemies.length >= cap) return;
    const free = LANE_X.map((_, i) => i)
      // A slow big hull keeps its lane to itself: anything spawned behind it would catch up and overlap.
      .filter((lane) => !s.enemies.some((e) => e.lane === lane && (e.y <= LANE_CLEAR_Y || e.cls === 'frigate' || e.cls === 'carrier')));
    if (free.length === 0) return;
    const fact = this.nextFact();
    if (!fact) return;   // every candidate is on screen already: wait for one to go
    if (s.mission === 'minefield') {
      this.spawnTimerMs = spawnIntervalMs(s.wave, this.speedScale, this.density);
      this.addEnemy(this.makeMine(fact, this.rng.pick(free)), null, ev);
      return;
    }
    let cls = classForSpawn(this.rng, s.wave, this.unlocked);
    if (!this.canSpawn(cls, free)) cls = 'scout';
    const big = cls === 'frigate' || cls === 'carrier';
    const lane = this.rng.pick(big ? free.filter((l) => HEAVY_LANES.includes(l)) : free);
    const enemy = this.makeEnemy(fact, cls, lane, SPAWN_Y);
    this.spawnTimerMs = spawnIntervalMs(s.wave, this.speedScale, this.density)
      * (this.bossActive() ? BOSS_ESCORT_INTERVAL * this.bossFactor() : 1);
    if (cls === 'drone') this.swarm = { lane, left: SWARM_SIZE - 1, timerMs: SWARM_GAP_MS };
    this.addEnemy(enemy, null, ev);
  }

  /**
   * The next problem to spawn: the queued one unless the same problem is alive or was spawned
   * last; then the first later queued problem that fits is moved forward, else the scheduler
   * draws a replacement. Null (spawn waits) when nothing fits. Advances the queue.
   */
  private nextFact(): Fact | null {
    const alive = this.aliveFactIds();
    const strict = new Set(alive);
    if (this.lastSpawnedId) strict.add(this.lastSpawnedId);
    const q = this.queue;
    let j = this.queueIndex;
    while (j < q.length && strict.has(q[j].id)) j++;
    if (j < q.length) {
      [q[this.queueIndex], q[j]] = [q[j], q[this.queueIndex]];
    } else {
      const wave = this.state.wave - 1;
      const replacement = this.scheduler.replacement(wave, strict) ?? this.scheduler.replacement(wave, alive);
      if (!replacement) return null;
      q[this.queueIndex] = replacement;
    }
    const fact = q[this.queueIndex++];
    this.lastSpawnedId = fact.id;
    return fact;
  }

  /** Ids of the problems on screen (enemies and boss targets). */
  private aliveFactIds(): Set<string> {
    const ids = new Set(this.state.enemies.map((e) => e.fact.id));
    for (const t of this.bossTargets()) ids.add(t.fact.id);
    for (const p of this.state.pods) ids.add(p.fact.id);
    return ids;
  }

  /** Sim y at which an enemy hits: the convoy's shot line, else the impact line. */
  private impactY(): number {
    return this.state.mission === 'convoy' ? CONVOY_SHOT_Y : IMPACT_Y;
  }

  private stepImpacts(ev: BattleEvent[]): void {
    const s = this.state;
    const line = this.impactY();
    const hits = s.enemies.filter((e) => e.y >= line).sort((p, q) => q.y - p.y || p.id - q.id);
    if (hits.length === 0) return;
    let first: Fact | null = null;
    for (const enemy of hits) {
      this.removeEnemy(enemy);
      enemy.y = line;
      const domeIndex = this.domeToHit(enemy.x);
      this.wronged.delete(enemy.id);
      this.records.push({ factId: enemy.fact.statId, outcome: 'missed', responseMs: s.timeMs - enemy.spawnedAt });
      if (!s.missed.some((f) => f.id === enemy.fact.id)) s.missed.push(enemy.fact);
      if (first === null) first = enemy.fact;
      if (s.shieldCharges > 0) {
        s.shieldCharges--;
        ev.push({ type: 'shieldBlock', enemy, domeIndex });
        continue;
      }
      if (s.freighter) {
        // Convoy: the freighter takes the shot.
        const f = s.freighter;
        f.hp = Math.max(0, f.hp - 1);
        s.streak = 0;
        ev.push({ type: 'freighterHit', enemy, hp: f.hp });
        if (f.hp === 0) {
          s.phase = 'lost';
          s.input = '';
          ev.push({ type: 'lost' });
          return;
        }
        continue;
      }
      if (enemy.role === 'mine') {
        // Minefield: the mine reaches the ship and blasts the hull.
        s.hull = Math.max(0, s.hull - 1);
        s.streak = 0;
        ev.push({ type: 'mineBlast', enemy, hull: s.hull });
        if (s.hull === 0) {
          s.phase = 'boarding';
          s.input = '';
          ev.push({ type: 'breach' });
          return;
        }
        continue;
      }
      const dome = s.domes[domeIndex];
      dome.hp = Math.max(0, dome.hp - 1);
      s.streak = 0;
      ev.push({ type: 'impact', enemy, domeIndex, destroyed: dome.hp === 0 });
      if (this.domesStanding() === 0) {
        s.phase = 'lost';
        s.input = '';
        ev.push({ type: 'lost' });
        return;
      }
    }
    s.phase = 'explaining';
    s.explaining = first;
    s.input = '';
    this.explainRemainingMs = EXPLAIN_MS;
    if (first) ev.push({ type: 'explainStart', fact: first });
  }

  /** Nearest standing dome to x (the nearest one if it stands, else the next nearest standing). */
  private domeToHit(x: number): number {
    const order = DOME_X.map((dx, i) => ({ i, d: Math.abs(dx - x) })).sort((p, q) => p.d - q.d || p.i - q.i);
    const standing = order.find((o) => this.state.domes[o.i].hp > 0);
    return (standing ?? order[0]).i;
  }

  private checkWaveEnd(ev: BattleEvent[]): void {
    const s = this.state;
    // The boss wave ends with the boss (hitBoss), not with the queue.
    if (this.isBossWave()) return;
    if (s.phase !== 'spawning' || this.queueIndex < this.queue.length || s.enemies.length > 0 || this.swarm.left > 0) return;
    if (s.freighter?.leaving) return;
    // Rescue: every pod of the wave launched and gone; ace: it came this wave (unless it is down).
    if (s.rescue && (this.podsThisWave < PODS_PER_WAVE || s.pods.length > 0)) return;
    if (s.ace && !s.ace.down && !this.aceThisWave && s.ace.appearances < ACE_APPEARANCES) return;
    s.input = '';
    if (s.wave >= s.totalWaves) {
      if (s.freighter) {
        // The freighter speeds off; `won` when it is out (stepFreighter).
        const points = CONVOY_HP_POINTS * s.freighter.hp;
        s.freighter.leaving = true;
        s.score += points;
        ev.push({ type: 'convoyLeaving', points });
        return;
      }
      if (s.rescue && s.rescue.saved < s.rescue.needed) {
        s.phase = 'lost';
        ev.push({ type: 'lost' });
        return;
      }
      s.phase = 'won';
      ev.push({ type: 'won' });
      return;
    }
    s.phase = 'waveCleared';
    this.offerIds = pickOfferIds(s.ownedUpgrades, this.rng);
    ev.push({ type: 'waveCleared', wave: s.wave });
  }

  private removeEnemy(enemy: Enemy): void {
    const i = this.state.enemies.indexOf(enemy);
    if (i >= 0) this.state.enemies.splice(i, 1);
  }

  /** Most damaged dome gains 1 hp (destroyed domes can be rebuilt). Returns its index or -1. */
  private repairMostDamaged(): number {
    let best = -1;
    this.state.domes.forEach((d, i) => {
      if (d.hp >= d.maxHp) return;
      if (best < 0 || d.hp < this.state.domes[best].hp) best = i;
    });
    if (best >= 0) this.state.domes[best].hp++;
    return best;
  }

  private startWaveQueue(): void {
    const s = this.state;
    this.queue = this.scheduler.wave(s.wave - 1, enemiesInWave(s.wave));
    this.queueIndex = 0;
    this.spawnTimerMs = WAVE_START_DELAY_MS;
    s.shieldCharges = this.effects.shieldPerWave;
    this.podsThisWave = 0;
    this.aceThisWave = false;
  }

  // ---------------------------------------------------------------- input

  typeDigit(d: number): void {
    const s = this.state;
    if (s.phase !== 'spawning' || !Number.isInteger(d) || d < 0 || d > 9) return;
    const negative = s.input.startsWith('-');
    const digits = negative ? s.input.slice(1) : s.input;
    if (digits.length >= MAX_INPUT_DIGITS) return;
    const nextDigits = digits === '0' ? String(d) : digits + String(d);
    s.input = (negative ? '-' : '') + nextDigits;
  }

  toggleSign(): void {
    const s = this.state;
    if (s.phase !== 'spawning') return;
    if (![...s.enemies, ...this.bossTargets(), ...s.pods].some((e) => e.fact.answer < 0)) return;
    s.input = s.input.startsWith('-') ? s.input.slice(1) : `-${s.input}`;
  }

  backspace(): void {
    const s = this.state;
    if (s.phase !== 'spawning') return;
    s.input = s.input.slice(0, -1);
  }

  submit(): BattleEvent[] {
    const s = this.state;
    if (s.phase !== 'spawning') return [];
    const digits = s.input.startsWith('-') ? s.input.slice(1) : s.input;
    if (digits.length === 0) return [];
    const typed = Number(s.input);
    const ev: BattleEvent[] = [];
    const enemyTarget = lowest(s.enemies.filter((e) => e.fact.answer === typed));
    const bossTarget = lowest(this.bossTargets().filter((t) => t.fact.answer === typed));
    const podTarget = lowest(s.pods.filter((p) => p.fact.answer === typed));
    const target = lowest([enemyTarget, bossTarget, podTarget].filter((t): t is Enemy | BossTarget | Pod => t !== undefined));
    if (target) {
      const responseMs = s.timeMs - Math.max(target.factAt, this.lastSubmitAt);
      const wasWrong = this.wronged.has(target.id);
      const outcome: Outcome = wasWrong ? 'slow' : classify(target.fact, true, responseMs);
      const fast = !wasWrong && responseMs <= fastThresholdMs(target.fact, this.targetingMult);
      const base = Math.round((10 + (fast ? 5 : 0) + Math.min(s.streak, 20)) * this.effects.scoreMult);
      this.wronged.delete(target.id);
      s.streak++;
      s.bestStreak = Math.max(s.bestStreak, s.streak);
      this.correctAnswers++;
      this.records.push({ factId: target.fact.statId, outcome, responseMs });
      if (bossTarget && target === bossTarget) {
        this.hitBoss(bossTarget, base, ev);
      } else if (podTarget && target === podTarget) {
        this.rescuePod(podTarget, base, ev);
      } else if (enemyTarget && enemyTarget.role === 'ace') {
        this.hitAce(enemyTarget, base, ev);
      } else if (enemyTarget && !(enemyTarget.hp > 1 && this.armorHit(enemyTarget, base, false, ev))) {
        // Each problem of a multi-hp enemy scores like a normal kill; the destroying hit gets the class bonus.
        const points = classPoints(enemyTarget.cls, base);
        this.removeEnemy(enemyTarget);
        s.score += points;
        s.kills++;
        ev.push({ type: 'kill', enemy: enemyTarget, fast, byTurret: false, points });
      }
      if (s.streak % REPAIR_STREAK === 0 && s.phase === 'spawning') {
        const f = s.freighter;
        if (f) {
          // Convoy: the streak patches the freighter instead of a dome.
          if (f.hp < f.maxHp && f.hp > 0) {
            f.hp++;
            ev.push({ type: 'freighterRepair', hp: f.hp });
          }
        } else {
          const domeIndex = this.repairMostDamaged();
          if (domeIndex >= 0) ev.push({ type: 'repair', domeIndex });
        }
      }
      s.input = '';
      this.lastSubmitAt = s.timeMs;
      this.checkWaveEnd(ev);
      return ev;
    }
    s.streak = 0;
    s.score = Math.max(0, s.score - WRONG_PENALTY);
    s.wrongAnswers++;
    s.input = '';
    const victim = lowest<Enemy | BossTarget | Pod>([...s.enemies, ...this.bossTargets(), ...s.pods]);
    if (victim && !this.wronged.has(victim.id)) {
      this.wronged.add(victim.id);
      this.records.push({
        factId: victim.fact.statId,
        outcome: 'wrong',
        responseMs: s.timeMs - Math.max(victim.factAt, this.lastSubmitAt),
      });
    }
    this.lastSubmitAt = s.timeMs;
    ev.push({ type: 'wrong', typed });
    return ev;
  }

  // ---------------------------------------------------------------- contact

  /** Closes the NEW CONTACT card (phase 'contact' only; otherwise no-op, []). */
  endContact(): BattleEvent[] {
    const s = this.state;
    if (s.phase !== 'contact') return [];
    s.phase = 'spawning';
    s.contact = null;
    return [{ type: 'contactEnd' }];
  }

  // ---------------------------------------------------------------- boarding

  /** Problems for one boarding, drawn from the mission scheduler with the usual weighting.
   *  Consumes the sim Rng: call once per boarding. */
  boardingFacts(n: number = BOARDING_CRAWLERS): Fact[] {
    return this.scheduler.wave(this.state.wave - 1, Math.max(0, Math.floor(n)));
  }

  /** Applies the outcome of a boarding (phase 'boarding' only; otherwise no-op, []).
   *  Repelled: hull refilled, every charge reset, back to 'spawning'. Not repelled: 'lost'. */
  resolveBoarding(result: BoardingResult): BattleEvent[] {
    const s = this.state;
    if (s.phase !== 'boarding') return [];
    this.records.push(...result.records);
    const kills = Math.max(0, Math.floor(result.kills));
    s.score += BOARDING_KILL_POINTS * kills;
    s.kills += kills;
    s.input = '';
    if (!result.repelled) {
      s.phase = 'lost';
      return [{ type: 'lost' }];
    }
    s.hull = s.hullMax;
    for (const e of s.enemies) e.charge = 0;
    if (this.bossActive()) this.resetBarrage();

    s.boardings++;
    s.phase = 'spawning';
    return [];
  }

  // ---------------------------------------------------------------- between waves

  /** The three (or fewer) upgrades offered after a cleared wave; [] outside phase 'waveCleared'
   *  and when every upgrade is at max tier (then call nextWave()). */
  offers(): UpgradeOffer[] {
    if (this.state.phase !== 'waveCleared') return [];
    const out: UpgradeOffer[] = [];
    for (const id of this.offerIds) {
      const d = upgradeById(id);
      const o = d ? offerFor(d, this.state.ownedUpgrades) : null;
      if (o) out.push(o);
    }
    return out;
  }

  /** Takes one offered upgrade for free (one tier up) and starts the next wave.
   *  Returns the events of nextWave(); [] (and no change) when the id is not on offer. */
  pickUpgrade(upgradeId: string): BattleEvent[] {
    const offer = this.offers().find((o) => o.def.id === upgradeId);
    if (!offer) return [];
    const s = this.state;
    s.ownedUpgrades = { ...s.ownedUpgrades, [upgradeId]: offer.nextTier };
    this.effects = upgradeEffects(s.ownedUpgrades);
    if (upgradeId === 'autoTurret' && this.effects.turretCooldownMs !== null) {
      s.autoTurretCooldownMs = this.effects.turretCooldownMs;
    }
    return this.nextWave();
  }

  /** Leaves 'waveCleared' without an upgrade (used when nothing can be offered): starts the next
   *  wave; the repair drone repairs at wave start and the shield is refilled. */
  nextWave(): BattleEvent[] {
    const s = this.state;
    if (s.phase !== 'waveCleared') return [];
    const ev: BattleEvent[] = [];
    s.wave++;
    s.phase = 'spawning';
    s.input = '';
    this.offerIds = [];
    this.startWaveQueue();
    for (let i = 0; i < this.effects.repairPerWave; i++) {
      const domeIndex = this.repairMostDamaged();
      if (domeIndex < 0) break;
      ev.push({ type: 'repair', domeIndex });
    }
    return ev;
  }
}
