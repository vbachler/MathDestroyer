import { CORE_SECTOR_ID, SECTORS, sectorById } from './content';
import type { Rng } from './rng';
import type { SkillId } from './types';

/**
 * Enemy factions and classes (ARCHITECTURE.md "v10: progression"). Later sectors bring bigger,
 * tougher ships from new factions. Pure data and rules; the battle sim applies them.
 */

export type Faction = 'raider' | 'hive' | 'machine' | 'void';
export type EnemyClass = 'scout' | 'gunship' | 'frigate' | 'drone' | 'carrier';

export const FACTIONS: readonly Faction[] = ['raider', 'hive', 'machine', 'void'];
export const ENEMY_CLASSES: readonly EnemyClass[] = ['scout', 'gunship', 'frigate', 'drone', 'carrier'];

/** How a class decides whether a ship is armed: by the wave's armed chance, always, or never. */
export type ArmedRule = 'wave' | 'always' | 'never';

export interface ClassDef {
  /** Problems needed to destroy it. */
  hp: number;
  /** Scale of the ship sprite. */
  size: number;
  /** Speed multiplier. */
  speed: number;
  armed: ArmedRule;
  /** Points multiplier of the destroying hit (at least 1 point). */
  points: number;
  /** First sector (galaxy order) where the class appears; null = always. */
  unlock: string | null;
}

export const CLASS_DEFS: Readonly<Record<EnemyClass, ClassDef>> = {
  scout: { hp: 1, size: 1, speed: 1, armed: 'wave', points: 1, unlock: null },
  gunship: { hp: 1, size: 1.35, speed: 0.85, armed: 'always', points: 2, unlock: 'add-10' },
  frigate: { hp: 2, size: 1.7, speed: 0.7, armed: 'wave', points: 3, unlock: 'sub-5' },
  drone: { hp: 1, size: 0.6, speed: 1.45, armed: 'never', points: 0.5, unlock: 'mul-a' },
  carrier: { hp: 3, size: 2.1, speed: 0.55, armed: 'never', points: 5, unlock: 'div-a' },
};

/** Drones spawn as a swarm of this many, in the same lane, SWARM_GAP_MS apart. */
export const SWARM_SIZE = 3;
export const SWARM_GAP_MS = 450;
/** Lanes (indices into LANE_X) of the big hulls, so they fit on screen: the two centre lanes. */
export const HEAVY_LANES: readonly number[] = [2, 3];
/** Classes limited to one alive at a time. */
export const SINGLE_ALIVE: readonly EnemyClass[] = ['frigate', 'carrier'];
/** Share of scouts by wave (index 0 = wave 1); later waves use the last value. */
export const SCOUT_SHARE: readonly number[] = [0.8, 0.6, 0.45];

const FACTION_BY_SKILL: Readonly<Record<SkillId, Faction>> = {
  typing: 'raider', addition: 'raider',
  subtraction: 'hive', negatives: 'hive',
  multiplication: 'machine', missing: 'machine',
  division: 'void', mixed: 'void',
};

export function factionForSkill(skill: SkillId): Faction {
  return FACTION_BY_SKILL[skill] ?? 'raider';
}

/** Faction of a sector by its skill ('raider' for an unknown id). */
export function factionForSector(sectorId: string): Faction {
  const s = sectorById(sectorId);
  return s ? factionForSkill(s.skill) : 'raider';
}

const sectorOrder = (id: string): number => SECTORS.findIndex((s) => s.id === id);

/** Classes that can appear in a sector, in ENEMY_CLASSES order: typing sectors scouts only, the
 *  core everything, else every class whose unlock sector is not later in galaxy order. */
export function unlockedClasses(sectorId: string): EnemyClass[] {
  const sector = sectorById(sectorId);
  if (!sector || sector.skill === 'typing') return ['scout'];
  if (sector.id === CORE_SECTOR_ID) return [...ENEMY_CLASSES];
  const idx = sectorOrder(sector.id);
  return ENEMY_CLASSES.filter((c) => {
    const u = CLASS_DEFS[c].unlock;
    return u === null || sectorOrder(u) <= idx;
  });
}

export function scoutShare(wave: number): number {
  return SCOUT_SHARE[Math.min(Math.max(1, wave), SCOUT_SHARE.length) - 1];
}

/**
 * Class of the next spawn: scouts with scoutShare(wave), the rest split evenly over the unlocked
 * non-scout classes. Draws nothing from the Rng when only scouts are unlocked (so typing and early
 * addition missions keep their old random sequence). The sim applies the alive limits.
 */
export function classForSpawn(rng: Rng, wave: number, unlocked: readonly EnemyClass[]): EnemyClass {
  const others = unlocked.filter((c) => c !== 'scout');
  if (others.length === 0) return 'scout';
  const share = scoutShare(wave);
  const r = rng.next();
  if (r < share) return 'scout';
  const i = Math.floor(((r - share) / (1 - share)) * others.length);
  return others[Math.min(others.length - 1, i)];
}

/** Points of the destroying hit: base points times the class multiplier, at least 1. */
export function classPoints(cls: EnemyClass, base: number): number {
  return Math.max(1, Math.round(base * CLASS_DEFS[cls].points));
}

/** Save key of a met enemy type, e.g. `hive:frigate`. */
export function contactKey(faction: Faction, cls: EnemyClass): string {
  return `${faction}:${cls}`;
}

/** Contacts every player has already met (today's raider scouts). */
export const INITIAL_CONTACTS: readonly string[] = ['raider:scout'];
