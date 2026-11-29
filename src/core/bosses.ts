import { CORE_PLANET_ID, CORE_SECTOR_ID, SECTORS, sectorById, sectorOfPlanet } from './content';
import { FACTIONS, factionForSector } from './enemies';
import type { Faction } from './enemies';

/**
 * Bosses (ARCHITECTURE.md "v11: bosses"). Every non-typing sector has one boss planet: the last
 * planet of its last system; the core sector's only planet hosts the final boss. Pure data and
 * rules; the battle sim runs the fight.
 */

export type BossFaction = Faction | 'final';
export const BOSS_FACTIONS: readonly BossFaction[] = [...FACTIONS, 'final'];

export interface BossDef {
  /** Save id (`save.bossesDefeated`), e.g. `boss:add-5`. */
  id: string;
  faction: BossFaction;
  /** 1-based index of the sector within its faction; the final boss is FINAL_BOSS_TIER. */
  tier: number;
  nameKey: string;
  /** Shield generators (phase 1). */
  generators: number;
  /** Problems per generator. */
  chain: number;
  /** Problems of the core (phase 2). */
  coreHp: number;
  /** Phase 3 at half core hp. */
  enrage: boolean;
  /** Time between barrages (before the charge), already divided by speedScale. */
  barrageMs: number;
}

export const FINAL_BOSS_TIER = 6;
/** Charge time of a barrage at speedScale 1. */
export const BOSS_CHARGE_MS = 2500;
/** Escort spawn interval = spawnIntervalMs(wave) times this. */
export const BOSS_ESCORT_INTERVAL = 1.6;
/** Enrage: barrage and escort intervals times this. */
export const ENRAGE_FACTOR = 0.6;
/** Score: bonus for a destroyed generator, core hit multiplier, defeat bonus per tier. */
export const GENERATOR_DOWN_POINTS = 50;
export const CORE_HIT_MULT = 2;
export const BOSS_DEFEAT_POINTS_PER_TIER = 200;
/** Credits of a boss win: this many times a normal win. */
export const BOSS_CREDITS_MULT = 3;

export const bossGenerators = (tier: number): number => Math.min(2 + Math.floor(tier / 2), 4);
export const bossChain = (tier: number): number => (tier >= 4 ? 3 : 2);
export const bossCoreHp = (tier: number): number => 3 + tier;
export const bossBarrageMs = (tier: number, speedScale = 1): number => Math.max(4500, 9000 - 900 * tier) / speedScale;
export const bossChargeMs = (speedScale = 1): number => BOSS_CHARGE_MS / speedScale;

/** Boss planet of a sector (null for typing sectors and unknown ids). */
export function bossPlanetOfSector(sectorId: string): string | null {
  const sector = sectorById(sectorId);
  if (!sector || sector.skill === 'typing') return null;
  if (sector.id === CORE_SECTOR_ID) return CORE_PLANET_ID;
  const last = sector.systems[sector.systems.length - 1];
  return last?.planets[last.planets.length - 1]?.id ?? null;
}

export function isBossPlanet(planetId: string): boolean {
  const sector = sectorOfPlanet(planetId);
  return !!sector && bossPlanetOfSector(sector.id) === planetId;
}

/** Tier of a sector's boss: its index among the faction's boss sectors (galaxy order), 1-based. */
function tierOf(sectorId: string): number {
  if (sectorId === CORE_SECTOR_ID) return FINAL_BOSS_TIER;
  const faction = factionForSector(sectorId);
  const own = SECTORS.filter((s) => s.id !== CORE_SECTOR_ID && s.skill !== 'typing' && factionForSector(s.id) === faction);
  return own.findIndex((s) => s.id === sectorId) + 1;
}

/** The boss of a boss planet (null for any other planet). */
export function bossFor(planetId: string, speedScale = 1): BossDef | null {
  if (!isBossPlanet(planetId)) return null;
  const sector = sectorOfPlanet(planetId);
  if (!sector) return null;
  const scale = Number.isFinite(speedScale) && speedScale > 0 ? speedScale : 1;
  const faction: BossFaction = sector.id === CORE_SECTOR_ID ? 'final' : factionForSector(sector.id);
  const tier = tierOf(sector.id);
  return {
    id: `boss:${sector.id}`,
    faction,
    tier,
    nameKey: `battle.boss.${faction}.name`,
    generators: bossGenerators(tier),
    chain: bossChain(tier),
    coreHp: bossCoreHp(tier),
    enrage: tier >= 2,
    barrageMs: bossBarrageMs(tier, scale),
  };
}

/** Every boss planet, in galaxy order. */
export function bossPlanets(): string[] {
  return SECTORS.map((s) => bossPlanetOfSector(s.id)).filter((id): id is string => id !== null);
}
