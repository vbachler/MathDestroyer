import { describe, expect, it } from 'vitest';
import { BattleSim, IMPACT_Y, MISSION_WAVES } from '../src/core/battle';
import type { BattleConfig, BattleEvent, Enemy, Pod } from '../src/core/battle';
import { bossFor, bossPlanetOfSector, isBossPlanet } from '../src/core/bosses';
import { PLANETS, SECTORS, sectorsOfSkill } from '../src/core/content';
import {
  ACE_APPEARANCES, ACE_BONUS, ACE_HP, CONVOY_SHOT_Y, DEFEND_MAX_SHARE, FREIGHTER_HP, FREIGHTER_START_X, MISSION_TYPES,
  PODS_PER_WAVE, POD_POINTS, TYPING_MISSIONS, aceNameFor, hasDomes, missionFor,
} from '../src/core/missions';
import type { MissionType } from '../src/core/missions';
import { defaultSave } from '../src/core/save';
import type { SaveData } from '../src/core/save';
import { FREE_TOTAL, FREED_SENDERS, freedCount, isSectorFree, objectiveFor, sectorFreedBy } from '../src/core/story';
import enBattle from '../src/locales/en/battle.json';
import enMeta from '../src/locales/en/meta.json';
import enStory from '../src/locales/en/story.json';
import hrBattle from '../src/locales/hr/battle.json';
import hrMeta from '../src/locales/hr/meta.json';
import hrStory from '../src/locales/hr/story.json';
import { NOW, planetIds, progress } from './helpers';

/** A planet of the digits sector (type-1: every mission draws from 0..9); not a boss planet. */
const DIGITS = planetIds('type-1')[1];

const cfg = (mission: MissionType | undefined, over: Partial<BattleConfig> = {}): BattleConfig => ({
  planetId: DIGITS, totalWaves: MISSION_WAVES, stats: {}, planets: {}, modules: {}, now: NOW, seed: 7, speedScale: 1,
  mission, ...over,
});

const types = (ev: BattleEvent[]): string[] => ev.map((e) => e.type);

function answer(sim: BattleSim, n: number): BattleEvent[] {
  for (const ch of String(Math.abs(n))) sim.typeDigit(Number(ch));
  if (n < 0) sim.toggleSign();
  return sim.submit();
}

type Target = Enemy | Pod;
/** Which targets the player answers at once (true) and which are left alone. */
type Policy = (t: Target, isPod: boolean) => boolean;
const ALL: Policy = () => true;

/**
 * Plays a whole mission with a policy, 16 ms steps: waves continue without an upgrade, boardings
 * are repelled, contact cards closed. Returns every event; stops at won / lost.
 */
function play(sim: BattleSim, policy: Policy, maxMs = 900_000): BattleEvent[] {
  const all: BattleEvent[] = [];
  for (let t = 0; t < maxMs; t += 16) {
    const s = sim.state;
    if (s.phase === 'won' || s.phase === 'lost') return all;
    if (s.phase === 'waveCleared') all.push(...sim.nextWave());
    else if (s.phase === 'boarding') all.push(...sim.resolveBoarding({ repelled: true, records: [], kills: 0 }));
    else if (s.phase === 'contact') all.push(...sim.endContact());
    else if (s.phase === 'bossIntro') all.push(...sim.endBossIntro());
    all.push(...sim.update(16));
    for (let k = 0; k < 8 && sim.state.phase === 'spawning'; k++) {
      const pick = [...sim.state.enemies.map((e) => [e, false] as const), ...sim.state.pods.map((p) => [p, true] as const)]
        .find(([x, pod]) => policy(x, pod));
      if (!pick) break;
      all.push(...answer(sim, pick[0].fact.answer));
    }
  }
  throw new Error(`mission did not end (phase ${sim.state.phase})`);
}

describe('missionFor', () => {
  it('is deterministic and gives the warlord to every boss planet', () => {
    for (const p of PLANETS) {
      expect(missionFor(p.id)).toBe(missionFor(p.id));
      expect(missionFor(p.id) === 'warlord').toBe(isBossPlanet(p.id));
    }
    expect(missionFor('nope')).toBe('defend');
  });

  it('typing sectors only defend and minefield; every type appears in the galaxy', () => {
    for (const s of sectorsOfSkill('typing')) {
      for (const sys of s.systems) for (const p of sys.planets) expect(TYPING_MISSIONS).toContain(missionFor(p.id));
    }
    const seen = new Set(PLANETS.map((p) => missionFor(p.id)));
    for (const t of MISSION_TYPES) expect(seen.has(t), t).toBe(true);
  });

  it('no two neighbouring planets of a system share a type; defend is at most 40 % of a sector', () => {
    for (const sector of SECTORS) {
      const all = sector.systems.flatMap((s) => s.planets);
      for (const sys of sector.systems) {
        for (let i = 1; i < sys.planets.length; i++) {
          expect(missionFor(sys.planets[i].id), sys.planets[i].id).not.toBe(missionFor(sys.planets[i - 1].id));
        }
      }
      const defends = all.filter((p) => missionFor(p.id) === 'defend').length;
      // Typing sectors alternate their two types (no repeats wins), so they are at most half defend.
      const share = sector.skill === 'typing' ? 0.5 : DEFEND_MAX_SHARE;
      expect(defends, sector.id).toBeLessThanOrEqual(Math.floor(share * all.length));
    }
  });

  it('domes only where the type has them; the ace has a stable name', () => {
    expect(hasDomes('defend') && hasDomes('rescue') && hasDomes('ace') && hasDomes('warlord')).toBe(true);
    expect(hasDomes('convoy') || hasDomes('minefield')).toBe(false);
    expect(aceNameFor(DIGITS)).toBe(aceNameFor(DIGITS));
    expect(aceNameFor(DIGITS).length).toBeGreaterThan(1);
  });
});

describe('mission config', () => {
  it('defaults: defend on a normal planet, warlord on a boss planet; a forced type on a boss planet has no boss', () => {
    expect(new BattleSim(cfg(undefined)).state.mission).toBe('defend');
    const bossPlanet = bossPlanetOfSector('add-5') as string;
    const boss = new BattleSim(cfg(undefined, { planetId: bossPlanet }));
    expect(boss.state.mission).toBe('warlord');
    expect(boss.bossDefinition()).not.toBeNull();
    const forced = new BattleSim(cfg('convoy', { planetId: bossPlanet }));
    expect(forced.bossDefinition()).toBeNull();
    expect(new BattleSim(cfg('warlord')).state.mission).toBe('defend');
  });
});

describe('convoy', () => {
  it('the freighter crawls right, speeds off after wave 3 and the mission is won', () => {
    const sim = new BattleSim(cfg('convoy'));
    expect(sim.state.freighter).toMatchObject({ x: FREIGHTER_START_X, hp: FREIGHTER_HP });
    const ev = play(sim, ALL);
    expect(types(ev)).toContain('convoyLeaving');
    expect(types(ev).at(-1)).toBe('won');
    expect(types(ev).indexOf('convoyLeaving')).toBeLessThan(types(ev).lastIndexOf('won'));
    const leaving = ev.find((e) => e.type === 'convoyLeaving');
    expect(leaving && leaving.type === 'convoyLeaving' && leaving.points).toBeGreaterThan(0);
    expect(sim.state.domes.every((d) => d.hp === d.maxHp)).toBe(true);
  });

  it('enemies at the shot line hit the freighter (not a dome); at hp 0 the mission is lost', () => {
    const sim = new BattleSim(cfg('convoy'));
    const ev = play(sim, () => false);
    const hits = ev.filter((e) => e.type === 'freighterHit');
    expect(hits).toHaveLength(FREIGHTER_HP);
    for (const h of hits) if (h.type === 'freighterHit') expect(h.enemy.y).toBe(CONVOY_SHOT_Y);
    expect(types(ev)).not.toContain('impact');
    expect(types(ev).at(-1)).toBe('lost');
    expect(sim.state.freighter?.hp).toBe(0);
  });
});

describe('rescue', () => {
  it('answering pods tractors them in (+points); all saved and survived = won', () => {
    const sim = new BattleSim(cfg('rescue'));
    const ev = play(sim, ALL);
    const saved = ev.filter((e) => e.type === 'podRescued');
    expect(saved).toHaveLength(PODS_PER_WAVE * MISSION_WAVES);
    for (const r of saved) if (r.type === 'podRescued') expect(r.points).toBeGreaterThanOrEqual(POD_POINTS + 10);
    expect(sim.state.rescue).toMatchObject({ saved: 6, lost: 0, total: 6, needed: 3 });
    expect(types(ev).at(-1)).toBe('won');
  });

  it('pods left alone reach the far edge and are lost; under half saved = lost at the end', () => {
    const sim = new BattleSim(cfg('rescue'));
    const ev = play(sim, (_t, pod) => !pod);
    expect(ev.filter((e) => e.type === 'podLost')).toHaveLength(6);
    expect(sim.state.rescue?.lost).toBe(6);
    expect(sim.domesStanding()).toBe(4);
    expect(types(ev).at(-1)).toBe('lost');
  });

  it('half the pods is enough', () => {
    let rescued = 0;
    const sim = new BattleSim(cfg('rescue'));
    const ev = play(sim, (_t, pod) => {
      if (!pod) return true;
      if (rescued >= 3) return false;
      rescued++;
      return true;
    });
    expect(sim.state.rescue?.saved).toBe(3);
    expect(types(ev).at(-1)).toBe('won');
  });
});

describe('minefield', () => {
  it('only mines spawn, never armed; some are chain mines (2 problems); all cleared = won', () => {
    const sim = new BattleSim(cfg('minefield'));
    const ev = play(sim, ALL);
    const spawns = ev.flatMap((e) => (e.type === 'spawn' ? [e.enemy] : []));
    expect(spawns.length).toBeGreaterThan(20);
    for (const e of spawns) expect(e).toMatchObject({ role: 'mine', armed: false });
    expect(spawns.some((e) => e.maxHp === 2)).toBe(true);
    expect(types(ev)).not.toContain('shipHit');
    expect(types(ev).at(-1)).toBe('won');
  });

  it('a mine reaching the bottom blasts the hull (no dome); hull 0 is a boarding', () => {
    const sim = new BattleSim(cfg('minefield'));
    const ev: BattleEvent[] = [];
    for (let t = 0; t < 300_000 && !ev.some((e) => e.type === 'breach'); t += 16) {
      ev.push(...sim.update(16));
    }
    const blasts = ev.filter((e) => e.type === 'mineBlast');
    expect(blasts.length).toBe(2);
    for (const b of blasts) if (b.type === 'mineBlast') expect(b.enemy.y).toBe(IMPACT_Y);
    expect(types(ev)).not.toContain('impact');
    expect(sim.state.phase).toBe('boarding');
    expect(sim.domesStanding()).toBe(4);
  });
});

describe('ace', () => {
  it('appears once per wave, each hit costs it 1 of 3 hp, shot down = bonus', () => {
    const sim = new BattleSim(cfg('ace'));
    const ev = play(sim, ALL);
    const arrivals = ev.filter((e) => e.type === 'aceArrive');
    expect(arrivals.length).toBeGreaterThanOrEqual(1);
    expect(ev.filter((e) => e.type === 'aceHit')).toHaveLength(ACE_HP - 1);
    const down = ev.find((e) => e.type === 'aceDown');
    expect(down && down.type === 'aceDown' && down.points).toBeGreaterThan(ACE_BONUS);
    expect(sim.state.ace?.down).toBe(true);
    expect(types(ev).at(-1)).toBe('won');
  });

  it('left alone it comes 3 times, fires a parting shot and warps out; the waves still win', () => {
    const sim = new BattleSim(cfg('ace'));
    const ev = play(sim, (t) => !('role' in t) || t.role !== 'ace');
    expect(ev.filter((e) => e.type === 'aceArrive')).toHaveLength(ACE_APPEARANCES);
    expect(ev.filter((e) => e.type === 'aceEscape')).toHaveLength(ACE_APPEARANCES);
    expect(ev.filter((e) => e.type === 'shipHit' && e.enemy.role === 'ace').length).toBeGreaterThanOrEqual(1);
    expect(sim.state.ace).toMatchObject({ hp: ACE_HP, down: false, appearances: ACE_APPEARANCES });
    expect(types(ev).at(-1)).toBe('won');
  });
});

describe('liberation', () => {
  it('25 boss sectors; typing is free from the start; a defeated warlord frees its sector', () => {
    expect(FREE_TOTAL).toBe(25);
    const save = defaultSave();
    expect(freedCount(save)).toBe(0);
    expect(isSectorFree('type-1', save)).toBe(true);
    expect(isSectorFree('add-5', save)).toBe(false);
    const won: SaveData = { ...save, bossesDefeated: [bossFor(bossPlanetOfSector('add-5') as string)!.id] };
    expect(isSectorFree('add-5', won)).toBe(true);
    expect(freedCount(won)).toBe(1);
    expect(sectorFreedBy(bossPlanetOfSector('add-5') as string)).toBe('add-5');
    expect(sectorFreedBy(DIGITS)).toBeNull();
    expect(isSectorFree('nope', won)).toBe(false);
  });

  it('objective: typing sectors fly on once the current system is won', () => {
    const typing = sectorsOfSkill('typing')[0];
    const first = typing.systems[0];
    const save: SaveData = {
      ...defaultSave(), planets: Object.fromEntries(first.planets.map((p) => [p.id, progress(1)])),
      location: { sectorId: typing.id, systemId: first.id },
    };
    expect(objectiveFor(save)?.key).toBe('meta.objective.nextSector');
  });
});

describe('mission locale', () => {
  const dicts = { hr: { ...hrBattle, ...hrMeta, ...hrStory } as Record<string, string>,
    en: { ...enBattle, ...enMeta, ...enStory } as Record<string, string> };

  it('every mission has a name and a goal (<= 50 characters) and its result lines', () => {
    for (const d of Object.values(dicts)) {
      for (const t of MISSION_TYPES) {
        for (const k of [`mission.${t}.name`, `mission.${t}.goal`]) {
          expect(d[k], k).toBeTruthy();
          expect(d[k].length, k).toBeLessThanOrEqual(50);
        }
      }
      for (const k of ['mission.result.defend.won', 'mission.result.defend.lost', 'mission.result.convoy.won',
        'mission.result.convoy.lost', 'mission.result.rescue', 'mission.result.minefield.won', 'mission.result.minefield.lost',
        'mission.result.ace.down', 'mission.result.ace.escaped', 'mission.ace.banner', 'mission.hud.pods',
        'battle.results.freed', 'meta.liberation.freed', 'battle.hud.freighter', 'battle.hud.mines']) {
        expect(d[k], k).toBeTruthy();
      }
    }
  });

  it('the sector-freed lines are STORY.md\'s, with their senders', () => {
    expect(dicts.hr['story.freed.raider']).toBe('Drednot je pao. Sektor je slobodan.');
    expect(dicts.en['story.freed.void']).toBe("The colossus is shattered. The fleet's signal is whole again.");
    expect(FREED_SENDERS).toEqual({ raider: 'tarrow', hive: 'kito', machine: 'abacus', void: 'tarrow' });
    expect(dicts.hr['meta.objective.boss']).toContain('gospodara rata');
    expect(dicts.en['meta.objective.boss']).toContain('warlord');
  });
});
