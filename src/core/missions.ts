import { isBossPlanet } from './bosses';
import { SECTORS, sectorOfPlanet } from './content';
import { nameFromSeed, stableHash } from './names';
import type { Fact } from './types';

/**
 * Mission types (ARCHITECTURE.md "v13: liberated sectors and mission types"). Every planet is one
 * distinct mission, chosen deterministically from its id; the battle sim runs the rules with the
 * constants below. Pure.
 */

export type MissionType = 'defend' | 'convoy' | 'rescue' | 'minefield' | 'ace' | 'warlord';
export const MISSION_TYPES: readonly MissionType[] = ['defend', 'convoy', 'rescue', 'minefield', 'ace', 'warlord'];
/** Types a normal (non-boss) planet can get; typing sectors only TYPING_MISSIONS. */
export const PLANET_MISSIONS: readonly MissionType[] = ['defend', 'convoy', 'rescue', 'minefield', 'ace'];
export const TYPING_MISSIONS: readonly MissionType[] = ['defend', 'minefield'];
/** At most this share of a sector's planets is `defend`. */
export const DEFEND_MAX_SHARE = 0.4;

const assignments = new Map<string, MissionType>();

/** Assigns every planet of a sector (in sector order) once and caches the result. */
function assignSector(sectorId: string): void {
  const sector = SECTORS.find((s) => s.id === sectorId);
  if (!sector) return;
  const planets = sector.systems.flatMap((s) => s.planets);
  const typing = sector.skill === 'typing';
  const maxDefend = Math.floor(DEFEND_MAX_SHARE * planets.length);   // typing: see below
  let defends = 0;
  sector.systems.forEach((system, si) => {
    let prev: MissionType | null = null;
    system.planets.forEach((p, pi) => {
      let type: MissionType;
      if (isBossPlanet(p.id)) {
        type = 'warlord';
      } else if (typing) {
        // Only two types and no neighbour repeats: they alternate, mines first. The no-repeat rule wins over
        // the 40 % defend cap here (a system of 4 is half defend), so typing sectors stay at most half defend.
        type = prev === 'minefield' ? 'defend' : 'minefield';
      } else if (si === 0 && pi === 0) {
        // The first planet of a sector is the classic defence: a gentle start in a new chapter.
        type = 'defend';
      } else {
        const ranked = [...PLANET_MISSIONS].sort((a, b) => stableHash(`${p.id}:${a}`) - stableHash(`${p.id}:${b}`));
        type = ranked.find((t) => t !== prev && (t !== 'defend' || defends < maxDefend)) ?? 'ace';
      }
      if (type === 'defend') defends++;
      assignments.set(p.id, type);
      prev = type;
    });
  });
}

/** The mission of a planet: `warlord` on the boss planet, else deterministic from the id ('defend' for unknown ids). */
export function missionFor(planetId: string): MissionType {
  const known = assignments.get(planetId);
  if (known) return known;
  const sector = sectorOfPlanet(planetId);
  if (!sector) return 'defend';
  assignSector(sector.id);
  return assignments.get(planetId) ?? 'defend';
}

/** Domes stand on the planet (defend, rescue, ace, warlord); convoy and minefield have none. */
export const hasDomes = (type: MissionType): boolean => type !== 'convoy' && type !== 'minefield';

// ---------------------------------------------------------------------- convoy
export const FREIGHTER_HP = 5;
/** Sim y of the freighter; enemies at or below CONVOY_SHOT_Y shoot it (instead of a dome). */
export const FREIGHTER_Y = 560;
export const CONVOY_SHOT_Y = 520;
export const FREIGHTER_START_X = 165;
/** Furthest x before wave 3 is cleared; then it speeds up and leaves past FREIGHTER_EXIT_X (won). */
export const FREIGHTER_HOLD_X = 1040;
export const FREIGHTER_EXIT_X = 1480;
/** Crawl speed (px/s at speedScale 1) and departure speed. */
export const FREIGHTER_SPEED = 30;
export const FREIGHTER_EXIT_SPEED = 300;
/** Bonus per freighter hp left when it arrives. */
export const CONVOY_HP_POINTS = 40;

/** Where the freighter should be at a mission progress 0..1 (waves done plus the share of the current wave). */
export const freighterTargetX = (progress: number): number =>
  FREIGHTER_START_X + (FREIGHTER_HOLD_X - FREIGHTER_START_X) * Math.min(1, Math.max(0, progress));

// ---------------------------------------------------------------------- rescue
export const PODS_PER_WAVE = 2;
/** Pods drift across the middle band (sim y) from one edge to the other in POD_CROSS_MS / speedScale. */
export const POD_Y_MIN = 300;
export const POD_Y_MAX = 400;
export const POD_X_FROM = 40;
export const POD_X_TO = 1240;
export const POD_CROSS_MS = 17000;
export const POD_POINTS = 40;
/** Pods needed to win: half of them, rounded up. */
export const podsNeeded = (total: number): number => Math.ceil(total / 2);
/** Pod k (0-based) of a wave spawns once this share of the wave's queue has spawned. */
export const podSpawnShare = (k: number): number => (k + 1) / (PODS_PER_WAVE + 1.5);

// ---------------------------------------------------------------------- minefield
/** Chance that a mine is a chain mine (2 problems), by wave (index 0 = wave 1). */
export const CHAIN_MINE_CHANCE: readonly number[] = [0.15, 0.25, 0.35];
export const MINE_SPEED = 0.8;
export const MINE_SIZE = 1.25;
export const CHAIN_MINE_SIZE = 1.55;
export const chainMineChance = (wave: number): number =>
  CHAIN_MINE_CHANCE[Math.min(Math.max(1, wave), CHAIN_MINE_CHANCE.length) - 1];

// ---------------------------------------------------------------------- ace
export const ACE_HP = 3;
/** One appearance per wave; it charges for ACE_STAY_MS / speedScale (its shot is armed like a gunship's: the
 *  charge time is the stay), fires a parting shot and warps out. */
export const ACE_APPEARANCES = 3;
export const ACE_STAY_MS = 6000;
/** After its stay (when its parting shot fires) it lingers this long, then warps out. */
export const ACE_LINGER_MS = 400;
/** It arrives once this share of the wave's queue has spawned. */
export const ACE_ARRIVE_SHARE = 0.35;
export const ACE_SIZE = 1.3;
export const ACE_Y_MIN = 150;
export const ACE_Y_MAX = 300;
/** Each ace problem scores this many times a kill; shooting it down adds ACE_BONUS. */
export const ACE_POINTS_MULT = 2;
export const ACE_BONUS = 300;

/** Rough difficulty of a problem (bigger numbers, an unknown operand): the ace takes the hardest. */
export function factDifficulty(f: Fact): number {
  return Math.abs(f.result) + Math.abs(f.a) + Math.abs(f.b) + (f.unknown === 'result' ? 0 : 20) + (f.op === 'mul' || f.op === 'div' ? 10 : 0);
}

/** The ace's call sign, stable for a planet. */
export function aceNameFor(planetId: string): string {
  for (let i = 0; i < 20; i++) {
    const name = nameFromSeed(stableHash(`ace:${planetId}#${i}`));
    if (name) return name;
  }
  return 'Vex';
}
