import { describe, expect, it } from 'vitest';
import { BattleSim, LANE_X, MISSION_WAVES, SPAWN_Y } from '../src/core/battle';
import type { BattleConfig, BattleEvent, Enemy } from '../src/core/battle';
import { CORE_PLANET_ID } from '../src/core/content';
import {
  CLASS_DEFS, ENEMY_CLASSES, HEAVY_LANES, SWARM_GAP_MS, classForSpawn, classPoints, contactKey, factionForSector,
  unlockedClasses,
} from '../src/core/enemies';
import type { EnemyClass } from '../src/core/enemies';
import { createRng } from '../src/core/rng';
import { addContact, defaultSave, migrate } from '../src/core/save';
import { ASSET_URLS, FACTION_SHIP_KEYS, IMG, enemyLookFor } from '../src/fx/assets';
import { NOW, planetIds } from './helpers';

const cfg = (planetId: string, over: Partial<BattleConfig> = {}): BattleConfig => ({
  planetId, totalWaves: MISSION_WAVES, stats: {}, planets: {}, modules: { hull: 3 }, now: NOW, seed: 1, speedScale: 1, ...over,
});

/** Makes `e` the lowest enemy, so an answer shared with another enemy goes to it. */
function lowest(sim: BattleSim, e: Enemy): void {
  e.y = Math.max(e.y, ...sim.state.enemies.filter((o) => o !== e).map((o) => o.y + 1));
}

function answer(sim: BattleSim, n: number): BattleEvent[] {
  for (const ch of String(Math.abs(n))) sim.typeDigit(Number(ch));
  if (n < 0) sim.toggleSign();
  return sim.submit();
}

/**
 * Plays until an enemy of `cls` spawns (answering every other enemy so the domes hold) and
 * returns it; tries seeds until one shows the class.
 */
function simWith(planetId: string, cls: EnemyClass, over: Partial<BattleConfig> = {}): { sim: BattleSim; enemy: Enemy } {
  for (let seed = 1; seed < 40; seed++) {
    const sim = new BattleSim(cfg(planetId, { seed, ...over }));
    for (let i = 0; i < 6000; i++) {
      const p = sim.state.phase;
      if (p === 'waveCleared') { sim.nextWave(); continue; }
      if (p === 'won' || p === 'lost') break;
      if (p === 'contact') { sim.endContact(); continue; }
      for (const ev of sim.update(16)) {
        if (ev.type === 'spawn' && ev.enemy.cls === cls && ev.launchedBy === null) return { sim, enemy: ev.enemy };
      }
      if (sim.state.phase !== 'spawning') continue;
      const other = sim.state.enemies.find((e) => e.y > 300 && e.cls !== cls);
      if (other) answer(sim, other.fact.answer);
    }
  }
  throw new Error(`no ${cls} in ${planetId}`);
}

describe('enemy factions and classes (v10)', () => {
  it('factions by skill', () => {
    expect(factionForSector('type-1')).toBe('raider');
    expect(factionForSector('add-50')).toBe('raider');
    expect(factionForSector('sub-10')).toBe('hive');
    expect(factionForSector('neg-20')).toBe('hive');
    expect(factionForSector('mul-b')).toBe('machine');
    expect(factionForSector('miss-div')).toBe('machine');
    expect(factionForSector('div-c')).toBe('void');
    expect(factionForSector('core')).toBe('void');
  });

  it('unlock order follows the galaxy order; typing is scouts only; the core has everything', () => {
    expect(unlockedClasses('type-3')).toEqual(['scout']);
    expect(unlockedClasses('add-5')).toEqual(['scout']);
    expect(unlockedClasses('add-10')).toEqual(['scout', 'gunship']);
    expect(unlockedClasses('add-100')).toEqual(['scout', 'gunship']);
    expect(unlockedClasses('sub-5')).toEqual(['scout', 'gunship', 'frigate']);
    expect(unlockedClasses('mul-a')).toEqual(['scout', 'gunship', 'frigate', 'drone']);
    expect(unlockedClasses('div-a')).toEqual([...ENEMY_CLASSES]);
    expect(unlockedClasses('neg-10')).toEqual([...ENEMY_CLASSES]);
    expect(unlockedClasses('core')).toEqual([...ENEMY_CLASSES]);
    expect(unlockedClasses('nope')).toEqual(['scout']);
  });

  it('wave composition: 80 / 60 / 45 % scouts, the rest even; no draw when only scouts', () => {
    const all = [...ENEMY_CLASSES];
    for (const [wave, share] of [[1, 0.8], [2, 0.6], [3, 0.45], [5, 0.45]] as const) {
      const rng = createRng(wave * 7);
      const counts: Record<string, number> = {};
      const n = 20000;
      for (let i = 0; i < n; i++) {
        const c = classForSpawn(rng, wave, all);
        counts[c] = (counts[c] ?? 0) + 1;
      }
      expect(counts.scout / n).toBeCloseTo(share, 1);
      for (const c of all.slice(1)) expect(counts[c] / n).toBeCloseTo((1 - share) / 4, 1);
    }
    const a = createRng(5);
    const b = createRng(5);
    expect(classForSpawn(a, 3, ['scout'])).toBe('scout');
    expect(a.next()).toBe(b.next());
    // Seeded: the same sequence for the same seed.
    const seq = (seed: number): string[] => { const r = createRng(seed); return Array.from({ length: 30 }, () => classForSpawn(r, 2, all)); };
    expect(seq(9)).toEqual(seq(9));
  });

  it('points: class multiplier, at least 1', () => {
    expect(classPoints('scout', 12)).toBe(12);
    expect(classPoints('gunship', 12)).toBe(24);
    expect(classPoints('carrier', 10)).toBe(50);
    expect(classPoints('drone', 1)).toBe(1);
    expect(classPoints('drone', 15)).toBe(8);
  });

  it('enemies carry class, faction, hp and size; early sectors stay raider scouts', () => {
    const sim = new BattleSim(cfg(planetIds('add-5')[0]));
    const spawns: Enemy[] = [];
    for (let i = 0; i < 3000 && spawns.length < 8; i++) {
      for (const ev of sim.update(16)) if (ev.type === 'spawn') spawns.push(ev.enemy);
      const low = sim.state.enemies.find((e) => e.y > 200);
      if (low) answer(sim, low.fact.answer);
    }
    expect(spawns.length).toBe(8);
    for (const e of spawns) expect(e).toMatchObject({ cls: 'scout', faction: 'raider', hp: 1, maxHp: 1, size: 1 });
  });

  it('gunships are always armed (except a first enemy) and use 1.35 size', () => {
    const { enemy } = simWith(planetIds('add-10')[0], 'gunship');
    expect(enemy.faction).toBe('raider');
    expect(enemy.size).toBe(CLASS_DEFS.gunship.size);
    if (enemy.id > 1) expect(enemy.armed).toBe(true);
  });

  it('multi-hp: armorHit with the next problem, records and score per problem, class bonus on the kill', () => {
    const { sim, enemy } = simWith(planetIds('sub-5')[2], 'frigate');
    expect(enemy).toMatchObject({ faction: 'hive', hp: 2, maxHp: 2, size: 1.7 });
    expect(HEAVY_LANES).toContain(enemy.lane);
    const first = enemy.fact;
    const records = sim.records.length;
    const score = sim.state.score;
    const streak = sim.state.streak;
    const kills = sim.state.kills;
    lowest(sim, enemy);
    const hit = answer(sim, first.answer).find((e) => e.type === 'armorHit' && e.enemy.id === enemy.id);
    if (!hit || hit.type !== 'armorHit') throw new Error('no armorHit');
    expect(hit.hpLeft).toBe(1);
    expect(hit.byTurret).toBe(false);
    expect(enemy.hp).toBe(1);
    expect(enemy.fact.id).not.toBe(first.id);
    expect(sim.state.enemies).toContain(enemy);
    expect(sim.records.length).toBe(records + 1);
    expect(sim.records.at(-1)?.factId).toBe(first.statId);
    expect(sim.state.score).toBe(score + hit.points);
    expect(sim.state.streak).toBe(streak + 1);
    expect(sim.state.kills).toBe(kills);
    // No other alive enemy shares the new problem.
    expect(sim.state.enemies.filter((e) => e.fact.id === enemy.fact.id)).toHaveLength(1);

    const second = enemy.fact;
    lowest(sim, enemy);
    const kill = answer(sim, second.answer).find((e) => e.type === 'kill' && e.enemy.id === enemy.id);
    if (!kill || kill.type !== 'kill') throw new Error('no kill');
    expect(sim.state.enemies).not.toContain(enemy);
    expect(sim.records.length).toBe(records + 2);
    expect(sim.records.at(-1)?.factId).toBe(second.statId);
    expect(sim.state.kills).toBe(kills + 1);
    expect(kill.points % 3).toBe(0);
  });

  it('at most one frigate and one carrier alive', () => {
    for (const pid of [CORE_PLANET_ID, planetIds('div-a')[0]]) {
      for (let seed = 1; seed <= 3; seed++) {
        const sim = new BattleSim(cfg(pid, { seed, density: 1.25 }));
        for (let i = 0; i < 8000; i++) {
          const p = sim.state.phase;
          if (p === 'waveCleared') { sim.nextWave(); continue; }
          if (p === 'won' || p === 'lost') break;
          for (const ev of sim.update(20)) {
            if (ev.type !== 'spawn' || ev.launchedBy !== null) continue;
            // Nothing spawns into the lane of a living big hull (it would catch up and overlap).
            const big = sim.state.enemies.filter((e) => e !== ev.enemy && e.lane === ev.enemy.lane
              && (e.cls === 'frigate' || e.cls === 'carrier'));
            expect(big).toEqual([]);
          }
          for (const c of ['frigate', 'carrier'] as const) {
            expect(sim.state.enemies.filter((e) => e.cls === c && e.hp > 0).length).toBeLessThanOrEqual(1);
          }
          const low = sim.state.enemies.find((e) => e.y > 420);
          if (low && sim.state.phase === 'spawning') answer(sim, low.fact.answer);
        }
      }
    }
  });

  it('drones spawn as a swarm of 3 in one lane, 450 ms apart', () => {
    const { sim, enemy } = simWith(planetIds('mul-a')[0], 'drone');
    expect(enemy).toMatchObject({ faction: 'machine', hp: 1, size: 0.6, armed: false });
    const swarm: Enemy[] = [enemy];
    for (let t = 0; t < 1200; t += 10) {
      for (const ev of sim.update(10)) if (ev.type === 'spawn' && ev.enemy.cls === 'drone') swarm.push(ev.enemy);
    }
    expect(swarm.length).toBeGreaterThanOrEqual(3);
    const three = swarm.slice(0, 3);
    expect(new Set(three.map((e) => e.lane)).size).toBe(1);
    expect(three[1].spawnedAt - three[0].spawnedAt).toBeGreaterThanOrEqual(SWARM_GAP_MS);
    expect(three[1].spawnedAt - three[0].spawnedAt).toBeLessThanOrEqual(SWARM_GAP_MS + 20);
    expect(three[2].spawnedAt - three[1].spawnedAt).toBeGreaterThanOrEqual(SWARM_GAP_MS);
    expect(new Set(three.map((e) => e.fact.id)).size).toBe(3);
  });

  it('a carrier launches a drone in a neighbouring lane on every non-final hit', () => {
    const { sim, enemy } = simWith(planetIds('div-a')[0], 'carrier');
    expect(enemy).toMatchObject({ faction: 'void', hp: 3, maxHp: 3, size: 2.1, armed: false });
    for (const hpLeft of [2, 1]) {
      lowest(sim, enemy);
      const ev = answer(sim, enemy.fact.answer);
      const hit = ev.find((e) => e.type === 'armorHit');
      expect(hit && hit.type === 'armorHit' && hit.hpLeft).toBe(hpLeft);
      const launch = ev.find((e) => e.type === 'spawn');
      if (!launch || launch.type !== 'spawn') throw new Error('no launch');
      expect(launch.launchedBy).toBe(enemy.id);
      expect(launch.enemy.cls).toBe('drone');
      expect(Math.abs(launch.enemy.lane - enemy.lane)).toBe(1);
      expect(launch.enemy.x).toBe(LANE_X[launch.enemy.lane]);
      expect(launch.enemy.y).toBe(enemy.y);
      expect(launch.enemy.y).toBeGreaterThan(SPAWN_Y - 1);
    }
    lowest(sim, enemy);
    const last = answer(sim, enemy.fact.answer);
    expect(last.some((e) => e.type === 'kill' && e.enemy.id === enemy.id)).toBe(true);
    expect(last.some((e) => e.type === 'spawn')).toBe(false);
  });

  it('contact phase: a never-met type pauses the sim until endContact; met types do not', () => {
    const sim = new BattleSim(cfg(planetIds('sub-5')[0], { contacts: [] }));
    let ev: BattleEvent[] = [];
    for (let i = 0; i < 500 && sim.state.phase === 'spawning'; i++) ev = sim.update(16);
    expect(sim.state.phase).toBe('contact');
    const start = ev.find((e) => e.type === 'contactStart');
    if (!start || start.type !== 'contactStart') throw new Error('no contactStart');
    expect(start.key).toBe(contactKey('hive', start.enemy.cls));
    expect(sim.state.contact?.key).toBe(start.key);
    const y = start.enemy.y;
    const time = sim.state.timeMs;
    expect(sim.update(2000)).toEqual([]);
    expect(start.enemy.y).toBe(y);
    expect(sim.state.timeMs).toBe(time);
    sim.typeDigit(3);
    expect(sim.state.input).toBe('');
    expect(sim.submit()).toEqual([]);
    expect(sim.endContact()).toEqual([{ type: 'contactEnd' }]);
    expect(sim.state.phase).toBe('spawning');
    expect(sim.state.contact).toBeNull();
    expect(sim.endContact()).toEqual([]);
    // The same type never opens a second card.
    const keys: string[] = [start.key];
    for (let i = 0; i < 4000; i++) {
      const p = sim.state.phase;
      if (p === 'won' || p === 'lost' || p === 'waveCleared') break;
      for (const e of sim.update(16)) if (e.type === 'contactStart') keys.push(e.key);
      if (sim.state.phase === 'contact') sim.endContact();
      const low = sim.state.enemies.find((e) => e.y > 300);
      if (low && sim.state.phase === 'spawning') answer(sim, low.fact.answer);
    }
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('no contact card for raider scouts, for met types, or when contacts are omitted', () => {
    const run = (planetId: string, contacts?: string[]): number => {
      const sim = new BattleSim(cfg(planetId, { contacts }));
      let cards = 0;
      for (let i = 0; i < 1500; i++) {
        for (const e of sim.update(16)) if (e.type === 'contactStart') cards++;
        if (sim.state.phase === 'contact') sim.endContact();
      }
      return cards;
    };
    expect(run(planetIds('type-1')[0], [])).toBe(0);
    expect(run(planetIds('sub-5')[0])).toBe(0);
    expect(run(planetIds('sub-5')[0], ['hive:scout', 'hive:gunship', 'hive:frigate'])).toBe(0);
  });

  it('save: contacts default and migration of older saves', () => {
    expect(defaultSave().contacts).toEqual(['raider:scout']);
    const { contacts: _drop, ...old } = defaultSave();
    expect(migrate(JSON.parse(JSON.stringify(old))).contacts).toEqual(['raider:scout']);
    expect(migrate({ version: 1, contacts: ['hive:frigate', 3, 'hive:frigate', null] }).contacts)
      .toEqual(['raider:scout', 'hive:frigate']);
    expect(migrate({ version: 1, contacts: ['void:ark', 'raider:scout'] }).contacts).toEqual(['void:ark', 'raider:scout']);
    expect(migrate({ version: 1, contacts: 'x' }).contacts).toEqual(['raider:scout']);
    const s = addContact(defaultSave(), 'hive:scout');
    expect(s.contacts).toEqual(['raider:scout', 'hive:scout']);
    expect(addContact(s, 'hive:scout').contacts).toEqual(s.contacts);
  });
});

describe('faction ship art (v10)', () => {
  it('every faction ship has a URL; the fallback is a tinted raider hull until the art exists', () => {
    expect(FACTION_SHIP_KEYS).toHaveLength(19);
    for (const k of FACTION_SHIP_KEYS) expect(ASSET_URLS[k]).toBe(`assets/ships/${k}.png`);
    const none = (): boolean => false;
    const all = (): boolean => true;
    expect(enemyLookFor('raider', 'scout', 1, all)).toEqual({ texture: IMG.ships.enemyB, tint: null });
    expect(enemyLookFor('raider', 'gunship', 1, none)).toEqual({ texture: IMG.ships.enemyB, tint: null });
    expect(enemyLookFor('hive', 'frigate', 1, none)).toEqual({ texture: IMG.ships.enemyA, tint: 0xc8892a });
    expect(enemyLookFor('machine', 'drone', 1, none)).toEqual({ texture: IMG.ships.enemyC, tint: 0x8fd6e8 });
    expect(enemyLookFor('void', 'carrier', 1, none)).toEqual({ texture: IMG.ships.enemyA, tint: 0xa060e0 });
    expect(enemyLookFor('void', 'carrier', 1, all)).toEqual({ texture: 'enemy_void_carrier', tint: null });
  });
});
