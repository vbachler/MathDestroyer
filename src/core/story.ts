import { bossFor, bossPlanetOfSector } from './bosses';
import { CORE_PLANET_ID, SECTORS, planetById, planetsOfSector, sectorById, sectorsOfSkill, systemById } from './content';
import { FACTIONS } from './enemies';
import type { Faction } from './enemies';
import { planetHold, underAttack } from './galaxy';
import { planetMastery, planetProgress } from './mastery';
import { stableHash } from './names';
import type { SaveData } from './save';
import type { SkillId } from './types';

export { stableHash } from './names';

/** Story senders; `story.sender.<id>` holds the display name. */
export type SenderId = 'tarrow' | 'kito' | 'abacus';

/** Sender of each skill intro; mirrors `story.system.<id>.from` in story.json (a test checks this). */
export const SYSTEM_SENDERS: Record<SkillId, SenderId> = {
  typing: 'tarrow',
  addition: 'tarrow',
  subtraction: 'kito',
  multiplication: 'tarrow',
  division: 'abacus',
  negatives: 'abacus',
  missing: 'tarrow',
  mixed: 'tarrow',
};

/** Sender of ordinary calls; mirrors `story.call.from` in story.json (a test checks this). */
export const CALL_SENDER: SenderId = 'abacus';
/** Variants per call kind: `story.call.<kind>.1..3`. */
export const CALL_VARIANTS = 3;

export type CallKind = 'defend' | 'liberate' | 'patrol';

export interface Call {
  planetId: string;
  kind: CallKind;
  storyKey: string;                  // i18n key of the message (in story.json)
  sender: SenderId;
  params: Record<string, string>;    // i18n params of the message: { planet: <planet name> }
}

function makeCall(planetId: string, kind: CallKind): Call {
  const planet = planetById(planetId);
  if (!planet) throw new Error(`unknown planet ${planetId}`);
  const params = { planet: planet.name };
  const variant = 1 + (stableHash(planetId) % CALL_VARIANTS);
  return { planetId, kind, storyKey: `story.call.${kind}.${variant}`, sender: CALL_SENDER, params };
}

/** defend when under attack, liberate when hostile, else patrol. */
function kindOf(planetId: string, save: SaveData, now: number): CallKind {
  if (underAttack(planetId, save, now)) return 'defend';
  return planetHold(planetId, save) === 'hostile' ? 'liberate' : 'patrol';
}

/**
 * Up to `max` calls for the sector the player is in: every planet under attack (defend, the
 * longest overdue first, i.e. earliest dueAt), then the next hostile planet in sector order (liberate), then the weakest
 * non-hostile planet not called yet (patrol). Ties keep sector order. (v12: skill intros moved
 * to the chapter cutscene; calls always carry their usual line.) Unknown sector -> [].
 */
export function sectorCalls(sectorId: string, save: SaveData, now: number, max: number): Call[] {
  const planets = planetsOfSector(sectorId).map((p, order) => ({ id: p.id, order }));
  const picked: Array<{ id: string; kind: CallKind }> = [];

  planets
    .filter((p) => underAttack(p.id, save, now))
    .map((p) => ({ ...p, dueAt: planetProgress(save, p.id).dueAt }))
    .sort((a, b) => a.dueAt - b.dueAt || a.order - b.order)
    .forEach((p) => picked.push({ id: p.id, kind: 'defend' }));

  const taken = (id: string): boolean => picked.some((c) => c.id === id);
  const hostile = planets.find((p) => !taken(p.id) && planetHold(p.id, save) === 'hostile');
  if (hostile) picked.push({ id: hostile.id, kind: 'liberate' });

  const patrol = planets
    .filter((p) => !taken(p.id) && planetHold(p.id, save) !== 'hostile')
    .map((p) => ({ ...p, m: planetMastery(p.id, save) }))
    .sort((a, b) => a.m - b.m || a.order - b.order)[0];
  if (patrol) picked.push({ id: patrol.id, kind: 'patrol' });

  return picked.slice(0, Math.max(0, max)).map((c) => makeCall(c.id, c.kind));
}

/** A call for one specific planet (used when the player clicks a planet): defend if under
 *  attack, liberate if hostile, else patrol.
 *  Throws for an unknown planet id. */
export function callFor(planetId: string, save: SaveData, now: number): Call {
  return makeCall(planetId, kindOf(planetId, save, now));
}

/** Records that the intro of `skillId` has been shown. Returns a new SaveData (the same one if already seen). */
export function markSeen(save: SaveData, skillId: SkillId): SaveData {
  if (save.story.seen.includes(skillId)) return save;
  return { ...save, story: { seen: [...save.story.seen, skillId] } };
}

// ====================================================================== v12: the story

/** Who speaks a story line: a crew member or NULA, the voice of the Static (no portrait). */
export type LineSender = SenderId | 'nula';

export const PROLOGUE_LINES = 6;
export const CHAPTER_LINES = 3;
export const ENDING_LINES = 5;
/** Radio drip n (1..3) plays after this many won planets of the skill. */
export const DRIP_THRESHOLDS: readonly number[] = [1, 3, 6];
/** Every skill in chapter order (typing is the training chapter). */
export const CHAPTER_SKILLS: readonly SkillId[] =
  ['typing', 'addition', 'subtraction', 'multiplication', 'division', 'negatives', 'missing', 'mixed'];
/** Skills with radio drip lines (`story.drip.<skill>.1..3`). */
export const DRIP_SKILLS: readonly SkillId[] = CHAPTER_SKILLS.filter((s) => s !== 'typing');

/** Sender of every story line key (STORY.md tables). Locale texts can change; senders live here. */
export const LINE_SENDERS: Readonly<Record<string, LineSender>> = {
  'story.prologue.1': 'tarrow',
  'story.prologue.2': 'tarrow',
  'story.prologue.3': 'tarrow',
  'story.prologue.4': 'tarrow',
  'story.prologue.5': 'tarrow',
  'story.prologue.6': 'tarrow',
  'story.chapter.typing.1': 'kito',
  'story.chapter.typing.2': 'kito',
  'story.chapter.typing.3': 'kito',
  'story.chapter.addition.1': 'tarrow',
  'story.chapter.addition.2': 'tarrow',
  'story.chapter.addition.3': 'tarrow',
  'story.chapter.subtraction.1': 'kito',
  'story.chapter.subtraction.2': 'kito',
  'story.chapter.subtraction.3': 'kito',
  'story.chapter.multiplication.1': 'abacus',
  'story.chapter.multiplication.2': 'abacus',
  'story.chapter.multiplication.3': 'abacus',
  'story.chapter.division.1': 'tarrow',
  'story.chapter.division.2': 'tarrow',
  'story.chapter.division.3': 'tarrow',
  'story.chapter.negatives.1': 'abacus',
  'story.chapter.negatives.2': 'abacus',
  'story.chapter.negatives.3': 'nula',
  'story.chapter.missing.1': 'abacus',
  'story.chapter.missing.2': 'abacus',
  'story.chapter.missing.3': 'abacus',
  'story.chapter.mixed.1': 'tarrow',
  'story.chapter.mixed.2': 'tarrow',
  'story.chapter.mixed.3': 'tarrow',
  'story.drip.addition.1': 'kito',
  'story.drip.addition.2': 'tarrow',
  'story.drip.addition.3': 'abacus',
  'story.drip.subtraction.1': 'kito',
  'story.drip.subtraction.2': 'abacus',
  'story.drip.subtraction.3': 'tarrow',
  'story.drip.multiplication.1': 'abacus',
  'story.drip.multiplication.2': 'kito',
  'story.drip.multiplication.3': 'tarrow',
  'story.drip.division.1': 'tarrow',
  'story.drip.division.2': 'kito',
  'story.drip.division.3': 'abacus',
  'story.drip.negatives.1': 'abacus',
  'story.drip.negatives.2': 'tarrow',
  'story.drip.negatives.3': 'kito',
  'story.drip.missing.1': 'abacus',
  'story.drip.missing.2': 'tarrow',
  'story.drip.missing.3': 'kito',
  'story.drip.mixed.1': 'tarrow',
  'story.drip.mixed.2': 'abacus',
  'story.drip.mixed.3': 'kito',
  'story.ending.1': 'tarrow',
  'story.ending.2': 'abacus',
  'story.ending.3': 'kito',
  'story.ending.4': 'tarrow',
  'story.ending.5': 'tarrow',
};

export const lineSender = (key: string): LineSender => LINE_SENDERS[key] ?? 'tarrow';

const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1);
export const prologueKeys = (): string[] => range(PROLOGUE_LINES).map((i) => `story.prologue.${i}`);
export const chapterKeys = (skill: SkillId): string[] => range(CHAPTER_LINES).map((i) => `story.chapter.${skill}.${i}`);
export const chapterTitleKey = (skill: SkillId): string => `story.chapter.${skill}.title`;
export const dripKey = (skill: SkillId, n: number): string => `story.drip.${skill}.${n}`;
export const endingKeys = (): string[] => range(ENDING_LINES).map((i) => `story.ending.${i}`);

/** Every story line key (for locale and voice checks). */
export const ALL_LINE_KEYS: readonly string[] = Object.keys(LINE_SENDERS);

/** Story images (`art-src/story_<name>.png` -> `assets/story/<name>.jpg`), all optional. */
export const STORY_IMAGES: readonly string[] = [
  ...range(PROLOGUE_LINES).map((i) => `prologue_${i}`),
  ...CHAPTER_SKILLS.map((s) => `ch_${s}`),
  ...range(ENDING_LINES).map((i) => `ending_${i}`),
];

/** Keys in `save.story.seen`. Older saves hold bare skill ids (the old intros) = chapter seen. */
export const SEEN_PROLOGUE = 'prologue';
export const SEEN_ENDING = 'ending';
export const seenChapterKey = (skill: SkillId): string => `chapter:${skill}`;
export const seenDripKey = (skill: SkillId, n: number): string => `drip:${skill}.${n}`;

export const hasSeen = (save: SaveData, key: string): boolean => save.story.seen.includes(key);

/** The save with `keys` added to story.seen (the same object when nothing is new). */
export function markStorySeen(save: SaveData, ...keys: string[]): SaveData {
  const fresh = keys.filter((k, i) => !save.story.seen.includes(k) && keys.indexOf(k) === i);
  if (fresh.length === 0) return save;
  return { ...save, story: { seen: [...save.story.seen, ...fresh] } };
}

/** One cutscene panel: image name (STORY_IMAGES), sender and line key. */
export interface StoryPanel { image: string; sender: LineSender; key: string; }

/** A cutscene to play: panels, an optional title key, and the story.seen keys it marks when done. */
export interface Cutscene { id: string; panels: StoryPanel[]; titleKey: string | null; seen: string[]; }

export function prologueCutscene(): Cutscene {
  return {
    id: 'prologue', titleKey: null, seen: [SEEN_PROLOGUE],
    panels: prologueKeys().map((key, i) => ({ image: `prologue_${i + 1}`, sender: lineSender(key), key })),
  };
}

export function chapterCutscene(skill: SkillId): Cutscene {
  return {
    id: `chapter:${skill}`, titleKey: chapterTitleKey(skill), seen: [seenChapterKey(skill)],
    panels: chapterKeys(skill).map((key) => ({ image: `ch_${skill}`, sender: lineSender(key), key })),
  };
}

export function endingCutscene(): Cutscene {
  return {
    id: 'ending', titleKey: null, seen: [SEEN_ENDING],
    panels: endingKeys().map((key, i) => ({ image: `ending_${i + 1}`, sender: lineSender(key), key })),
  };
}

/** True until the prologue has been seen (the menu's Start plays it). */
export const prologueDue = (save: SaveData): boolean => !hasSeen(save, SEEN_PROLOGUE);

/** True when the chapter of `skill` has not been seen (neither `chapter:<skill>` nor a legacy bare id). */
export const chapterDue = (save: SaveData, skill: SkillId): boolean =>
  !hasSeen(save, seenChapterKey(skill)) && !hasSeen(save, skill);

/** Save id of the final boss (the core). */
export const FINAL_BOSS_ID: string = bossFor(CORE_PLANET_ID)?.id ?? 'boss:core';

/** True after the final boss is beaten until the ending has been seen. */
export const endingDue = (save: SaveData): boolean =>
  save.bossesDefeated.includes(FINAL_BOSS_ID) && !hasSeen(save, SEEN_ENDING);

/** Skill of the sector the player is in (null for an unknown location). */
export const locationSkill = (save: SaveData): SkillId | null => sectorById(save.location.sectorId)?.skill ?? null;

/** The cutscene the star map plays before it shows: the ending, else the chapter of the
 *  location's skill. Null = none. (The menu's Start plays the prologue.) */
export function nextCutscene(save: SaveData): Cutscene | null {
  if (endingDue(save)) return endingCutscene();
  const skill = locationSkill(save);
  if (skill && chapterDue(save, skill)) return chapterCutscene(skill);
  return null;
}

/** Won planets of a skill: planets of its sectors with at least one mission won. */
export const wonPlanetsOfSkill = (save: SaveData, skill: SkillId): number =>
  sectorsOfSkill(skill).flatMap((s) => planetsOfSector(s.id)).filter((p) => planetProgress(save, p.id).wins > 0).length;

/** The radio drip due for `skill`: the lowest unseen n whose threshold is reached (null = none). */
export function pendingDrip(save: SaveData, skill: SkillId): { n: number; key: string; seen: string } | null {
  if (!DRIP_SKILLS.includes(skill)) return null;
  const won = wonPlanetsOfSkill(save, skill);
  for (let i = 0; i < DRIP_THRESHOLDS.length; i++) {
    const n = i + 1;
    if (won >= DRIP_THRESHOLDS[i] && !hasSeen(save, seenDripKey(skill, n))) {
      return { n, key: dripKey(skill, n), seen: seenDripKey(skill, n) };
    }
  }
  return null;
}

// ---------------------------------------------------------------------- codex

export type CodexId = 'lattice' | 'static' | 'dawn' | 'tarrow' | 'kito' | 'abacus' | Faction | 'nula';
export const CODEX_IDS: readonly CodexId[] =
  ['lattice', 'static', 'dawn', 'tarrow', 'kito', 'abacus', ...FACTIONS, 'nula'];

const isFaction = (id: string): id is Faction => (FACTIONS as readonly string[]).includes(id);

/** Unlocked codex entries, in CODEX_IDS order: world and crew after the prologue, a faction on
 *  first contact (any `save.contacts` entry of it), NULA once chapter 5 (negatives) is seen. */
export function codexUnlocked(save: SaveData): CodexId[] {
  const prologue = hasSeen(save, SEEN_PROLOGUE);
  return CODEX_IDS.filter((id) => {
    if (isFaction(id)) return save.contacts.some((c) => c.startsWith(`${id}:`));
    if (id === 'nula') return !chapterDue(save, 'negatives');
    return prologue;
  });
}

/** Every story line the player has heard, in the order seen (no duplicates). */
export function seenLines(save: SaveData): string[] {
  const out: string[] = [];
  const add = (keys: string[]): void => { for (const k of keys) if (!out.includes(k)) out.push(k); };
  for (const s of save.story.seen) {
    if (s === SEEN_PROLOGUE) add(prologueKeys());
    else if (s === SEEN_ENDING) add(endingKeys());
    else if (s.startsWith('chapter:')) {
      const skill = CHAPTER_SKILLS.find((k) => s === seenChapterKey(k));
      if (skill) add(chapterKeys(skill));
    } else if (s.startsWith('drip:')) {
      for (const skill of DRIP_SKILLS) {
        for (let n = 1; n <= DRIP_THRESHOLDS.length; n++) if (s === seenDripKey(skill, n)) add([dripKey(skill, n)]);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------- liberation (v13)

/** Every boss sector (each has a warlord); freeing all of them is the campaign. */
export const BOSS_SECTORS: readonly string[] = SECTORS.filter((s) => bossPlanetOfSector(s.id) !== null).map((s) => s.id);
export const FREE_TOTAL = BOSS_SECTORS.length;

/** A sector is free once its warlord is defeated; typing sectors are free from the start (unknown ids: false). */
export function isSectorFree(sectorId: string, save: { readonly bossesDefeated: readonly string[] }): boolean {
  const sector = sectorById(sectorId);
  if (!sector) return false;
  if (sector.skill === 'typing') return true;
  const planet = bossPlanetOfSector(sectorId);
  const boss = planet ? bossFor(planet) : null;
  return !!boss && save.bossesDefeated.includes(boss.id);
}

/** Boss sectors freed so far ("Freed 3 / 25"). */
export const freedCount = (save: { readonly bossesDefeated: readonly string[] }): number =>
  BOSS_SECTORS.filter((id) => isSectorFree(id, save)).length;

/** The sector a won warlord mission frees (null for other planets). */
export function sectorFreedBy(planetId: string): string | null {
  const boss = bossFor(planetId);
  return boss ? boss.id.slice('boss:'.length) : null;
}

/** Sender of each `story.freed.<faction>` line (STORY.md "Sector freed"). */
export const FREED_SENDERS: Readonly<Record<Faction, SenderId>> = {
  raider: 'tarrow', hive: 'kito', machine: 'abacus', void: 'tarrow',
};
export const freedKey = (faction: Faction): string => `story.freed.${faction}`;

// ---------------------------------------------------------------------- star map objective

/** The objective line: an i18n key with params; `keyParams` values are i18n keys translated first. */
export interface Objective { key: string; params: Record<string, string>; keyParams: Record<string, string>; }

/**
 * The one goal shown under the freed counter; the only place it is decided, so it is easy to change.
 * 1. a planet of the current system (other than the warlord's) not won yet -> free this system;
 * 2. the sector's warlord not beaten -> defeat it; 3. sector free -> fly on (null after the final boss).
 * Typing sectors are free from the start: free the current system, then fly on.
 */
export function objectiveFor(save: SaveData): Objective | null {
  const sector = sectorById(save.location.sectorId);
  const system = systemById(save.location.systemId);
  if (!sector || !system) return null;
  const bossPlanet = bossPlanetOfSector(sector.id);
  const unwon = (planetId: string): boolean => planetId !== bossPlanet && planetProgress(save, planetId).wins === 0;
  if (system.planets.some((p) => unwon(p.id))) {
    return { key: 'meta.objective.freeSystem', params: { system: system.name }, keyParams: {} };
  }
  const boss = bossPlanet ? bossFor(bossPlanet) : null;
  if (boss && !save.bossesDefeated.includes(boss.id)) {
    return { key: 'meta.objective.boss', params: {}, keyParams: { boss: boss.nameKey } };
  }
  if (boss?.id === FINAL_BOSS_ID) return null;
  return { key: 'meta.objective.nextSector', params: {}, keyParams: {} };
}
