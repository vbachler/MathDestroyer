import { describe, expect, it } from 'vitest';
import { bossFor, bossPlanetOfSector } from '../src/core/bosses';
import { CORE_PLANET_ID, CORE_SECTOR_ID, SKILLS, planetsOfSector, sectorById, sectorsOfSkill } from '../src/core/content';
import { defaultSave, migrate } from '../src/core/save';
import type { SaveData } from '../src/core/save';
import {
  ALL_LINE_KEYS, CHAPTER_SKILLS, CODEX_IDS, DRIP_SKILLS, FINAL_BOSS_ID, LINE_SENDERS, chapterCutscene, chapterDue,
  codexUnlocked, endingCutscene, endingDue, markStorySeen, nextCutscene, objectiveFor, pendingDrip, prologueCutscene,
  prologueDue, seenLines, wonPlanetsOfSkill,
} from '../src/core/story';
import type { SkillId } from '../src/core/types';
import enStory from '../src/locales/en/story.json';
import hrStory from '../src/locales/hr/story.json';
import enMeta from '../src/locales/en/meta.json';
import hrMeta from '../src/locales/hr/meta.json';
import { progress } from './helpers';

const dicts: Record<string, Record<string, string>> = { hr: { ...hrStory, ...hrMeta }, en: { ...enStory, ...enMeta } };

/** A save located in the first system of a sector. */
const at = (sectorId: string, save: SaveData = defaultSave()): SaveData => {
  const s = sectorById(sectorId)!;
  return { ...save, location: { sectorId, systemId: s.systems[0].id } };
};

/** The save with `n` won planets of a skill. */
const withWins = (save: SaveData, skill: SkillId, n: number): SaveData => {
  const ids = sectorsOfSkill(skill).flatMap((s) => planetsOfSector(s.id)).slice(0, n).map((p) => p.id);
  return { ...save, planets: { ...save.planets, ...Object.fromEntries(ids.map((id) => [id, progress(1)])) } };
};

describe('story triggers', () => {
  it('the prologue is due once', () => {
    const fresh = defaultSave();
    expect(prologueDue(fresh)).toBe(true);
    const c = prologueCutscene();
    expect(c.panels.map((p) => p.image)).toEqual(['prologue_1', 'prologue_2', 'prologue_3', 'prologue_4', 'prologue_5', 'prologue_6']);
    const seen = markStorySeen(fresh, ...c.seen);
    expect(prologueDue(seen)).toBe(false);
    expect(markStorySeen(seen, ...c.seen)).toBe(seen);
  });

  it('one chapter per skill, on the star map of a sector of that skill', () => {
    const fresh = at('add-5');
    expect(nextCutscene(fresh)?.id).toBe('chapter:addition');
    const c = chapterCutscene('addition');
    expect(c.titleKey).toBe('story.chapter.addition.title');
    expect(c.panels.every((p) => p.image === 'ch_addition')).toBe(true);
    const seen = markStorySeen(fresh, ...c.seen);
    expect(nextCutscene(seen)).toBeNull();
    expect(nextCutscene(at('add-10', seen))).toBeNull();
    expect(nextCutscene(at('sub-15', seen))?.id).toBe('chapter:subtraction');
    for (const skill of SKILLS) expect(nextCutscene(at(sectorsOfSkill(skill)[0].id))?.id).toBe(`chapter:${skill}`);
  });

  it('old saves that saw a skill intro skip its chapter (also after migration)', () => {
    const legacy = { ...at('mul-c'), story: { seen: ['multiplication'] } };
    expect(chapterDue(legacy, 'multiplication')).toBe(false);
    const migrated = migrate(JSON.parse(JSON.stringify(legacy)));
    expect(migrated.story.seen).toContain('chapter:multiplication');
    expect(nextCutscene(migrated)).toBeNull();
  });

  it('radio drips after the 1st, 3rd and 6th won planet of a skill, each once', () => {
    let save = at('add-5');
    expect(pendingDrip(save, 'addition')).toBeNull();
    save = withWins(save, 'addition', 1);
    expect(wonPlanetsOfSkill(save, 'addition')).toBe(1);
    expect(pendingDrip(save, 'addition')).toEqual({ n: 1, key: 'story.drip.addition.1', seen: 'drip:addition.1' });
    save = markStorySeen(save, 'drip:addition.1');
    expect(pendingDrip(save, 'addition')).toBeNull();
    save = withWins(save, 'addition', 3);
    expect(pendingDrip(save, 'addition')?.n).toBe(2);
    save = markStorySeen(save, 'drip:addition.2');
    expect(pendingDrip(withWins(save, 'addition', 5), 'addition')).toBeNull();
    expect(pendingDrip(withWins(save, 'addition', 6), 'addition')?.n).toBe(3);
    expect(pendingDrip(withWins(save, 'typing', 6), 'typing')).toBeNull();
    // A lost-only planet (no wins) does not count.
    const lost = { ...at('add-5'), planets: { [planetsOfSector('add-5')[0].id]: progress(0, { wins: 0 }) } };
    expect(pendingDrip(lost, 'addition')).toBeNull();
  });

  it('the ending plays after the final boss, once', () => {
    const save = markStorySeen(at(CORE_SECTOR_ID), 'chapter:mixed');
    expect(FINAL_BOSS_ID).toBe(bossFor(CORE_PLANET_ID)!.id);
    expect(endingDue(save)).toBe(false);
    const won = { ...save, bossesDefeated: ['boss:add-5', FINAL_BOSS_ID] };
    expect(endingDue(won)).toBe(true);
    expect(nextCutscene(won)?.id).toBe('ending');
    expect(nextCutscene({ ...save, bossesDefeated: ['boss:add-5'] })).toBeNull();
    const done = markStorySeen(won, ...endingCutscene().seen);
    expect(endingDue(done)).toBe(false);
    expect(nextCutscene(done)).toBeNull();
    expect(endingCutscene().panels).toHaveLength(5);
  });

  it('seen lines are listed in the order they were seen', () => {
    const save = markStorySeen(defaultSave(), 'prologue', 'chapter:addition', 'drip:addition.1', 'addition', 'ending');
    const lines = seenLines(save);
    expect(lines.slice(0, 6)).toEqual([1, 2, 3, 4, 5, 6].map((i) => `story.prologue.${i}`));
    expect(lines.slice(6, 10)).toEqual(['story.chapter.addition.1', 'story.chapter.addition.2', 'story.chapter.addition.3',
      'story.drip.addition.1']);
    expect(lines.slice(10)).toEqual([1, 2, 3, 4, 5].map((i) => `story.ending.${i}`));
    expect(seenLines(defaultSave())).toEqual([]);
  });
});

describe('codex', () => {
  it('unlocks world and crew with the prologue, factions on first contact, NULA with chapter 5', () => {
    const fresh = defaultSave();
    expect(codexUnlocked(fresh)).toEqual(['raider']);   // raider scouts are the initial contact
    const prologue = markStorySeen(fresh, 'prologue');
    expect(codexUnlocked(prologue)).toEqual(['lattice', 'static', 'dawn', 'tarrow', 'kito', 'abacus', 'raider']);
    const met = { ...prologue, contacts: [...prologue.contacts, 'void:frigate'] };
    expect(codexUnlocked(met)).toContain('void');
    expect(codexUnlocked(met)).not.toContain('hive');
    expect(codexUnlocked(met)).not.toContain('nula');
    expect(codexUnlocked(markStorySeen(met, 'chapter:negatives'))).toContain('nula');
    expect(codexUnlocked({ ...prologue, story: { seen: ['prologue', 'negatives'] } })).toContain('nula');
  });
});

describe('objective line', () => {
  it('free the system, then the boss, then the next sector', () => {
    const sector = sectorById('add-5')!;
    const last = sector.systems[sector.systems.length - 1];
    const bossPlanet = bossPlanetOfSector('add-5')!;
    let save: SaveData = { ...defaultSave(), location: { sectorId: 'add-5', systemId: last.id } };
    expect(objectiveFor(save)).toEqual({ key: 'meta.objective.freeSystem', params: { system: last.name }, keyParams: {} });
    const others = last.planets.filter((p) => p.id !== bossPlanet).map((p) => p.id);
    save = { ...save, planets: Object.fromEntries(others.map((id) => [id, progress(2)])) };
    expect(objectiveFor(save)).toEqual({ key: 'meta.objective.boss', params: {}, keyParams: { boss: bossFor(bossPlanet)!.nameKey } });
    save = { ...save, bossesDefeated: [bossFor(bossPlanet)!.id] };
    expect(objectiveFor(save)?.key).toBe('meta.objective.nextSector');
  });

  it('typing sectors (free from the start) send the player on once the system is won; none after the final boss', () => {
    const typing = sectorsOfSkill('typing')[0];
    const [first] = typing.systems;
    const won = Object.fromEntries(first.planets.map((p) => [p.id, progress(1)]));
    const save: SaveData = { ...defaultSave(), planets: won, location: { sectorId: typing.id, systemId: first.id } };
    expect(objectiveFor({ ...save, planets: {} })).toEqual({ key: 'meta.objective.freeSystem', params: { system: first.name }, keyParams: {} });
    expect(objectiveFor(save)?.key).toBe('meta.objective.nextSector');
    const core: SaveData = { ...at(CORE_SECTOR_ID), bossesDefeated: [FINAL_BOSS_ID] };
    expect(objectiveFor(core)).toBeNull();
    expect(objectiveFor({ ...defaultSave(), location: { sectorId: 'nope', systemId: 'nope' } })).toBeNull();
  });
});

describe('story locale', () => {
  const required = [
    ...ALL_LINE_KEYS,
    ...CHAPTER_SKILLS.map((s) => `story.chapter.${s}.title`),
    ...CODEX_IDS.flatMap((id) => [`codex.${id}.title`, `codex.${id}.text`]),
    'story.sender.tarrow', 'story.sender.kito', 'story.sender.abacus', 'story.sender.nula',
    'meta.objective.label', 'meta.objective.freeSystem', 'meta.objective.boss', 'meta.objective.nextSector',
  ];

  it('every story, codex and objective key exists in hr and en', () => {
    for (const d of Object.values(dicts)) for (const k of required) expect(d[k], k).toBeTruthy();
  });

  it('has every prologue, chapter, drip and ending line, each with a known sender', () => {
    expect(ALL_LINE_KEYS).toHaveLength(6 + 3 * CHAPTER_SKILLS.length + 3 * DRIP_SKILLS.length + 5);
    for (const sender of Object.values(LINE_SENDERS)) expect(['tarrow', 'kito', 'abacus', 'nula']).toContain(sender);
    expect(LINE_SENDERS['story.chapter.negatives.3']).toBe('nula');
  });

  it('lines stay short: at most 100 characters (STORY.md aims for 90)', () => {
    // STORY.md's en prologue line 6 is 99 characters; the script is used as written.
    for (const d of Object.values(dicts)) {
      for (const k of required) expect(d[k].length, `${k}: ${d[k]}`).toBeLessThanOrEqual(100);
    }
  });

  it('the old skill intros no longer say the admiral is missing', () => {
    expect(dicts.en['story.system.division.text']).not.toMatch(/admiral|flagship/i);
    expect(dicts.en['story.system.missing.text']).not.toMatch(/found me/i);
    expect(dicts.en['story.sender.tarrow']).toBe('Admiral Mara Tarrow');
    expect(dicts.hr['story.sender.kito']).toBe('Glavni inženjer Kito Ren');
  });
});
