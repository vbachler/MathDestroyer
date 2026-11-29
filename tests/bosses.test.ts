import { describe, expect, it } from 'vitest';
import { BOSS_Y, BattleSim, HULL_MAX, IMPACT_Y, MISSION_WAVES, WAVE_START_DELAY_MS, maxAlive, spawnIntervalMs } from '../src/core/battle';
import type { BattleConfig, BattleEvent, BossTarget } from '../src/core/battle';
import {
  BOSS_CREDITS_MULT, BOSS_ESCORT_INTERVAL, BOSS_DEFEAT_POINTS_PER_TIER, CORE_HIT_MULT, ENRAGE_FACTOR, FINAL_BOSS_TIER,
  GENERATOR_DOWN_POINTS, bossChargeMs, bossFor, bossPlanetOfSector, bossPlanets, isBossPlanet,
} from '../src/core/bosses';
import { CORE_PLANET_ID, PLANETS, SECTORS, planetsOfSector } from '../src/core/content';
import { missionCredits } from '../src/core/economy';
import { applyMission, defaultSave, migrate } from '../src/core/save';
import { ASSET_URLS, BOSS_SHIP_KEYS, FACTION_COLOR, IMG, bossLookFor, bossShipKey } from '../src/fx/assets';
import { NOW } from './helpers';

const BOSS_PLANET = bossPlanetOfSector('add-5') as string;

const cfg = (planetId: string, over: Partial<BattleConfig> = {}): BattleConfig => ({
  planetId, totalWaves: MISSION_WAVES, stats: {}, planets: {}, modules: { hull: 3 }, now: NOW, seed: 1, speedScale: 1, ...over,
});

function answer(sim: BattleSim, n: number): BattleEvent[] {
  for (const ch of String(Math.abs(n))) sim.typeDigit(Number(ch));
  if (n < 0) sim.toggleSign();
  return sim.submit();
}

/** A sim at the start of the boss fight (intro done). */
function bossFight(planetId = BOSS_PLANET, over: Partial<BattleConfig> = {}): BattleSim {
  const sim = new BattleSim(cfg(planetId, over));
  sim.skipToWave(MISSION_WAVES);
  sim.update(16);
  sim.endBossIntro();
  return sim;
}

/** Steps `ms` in 50 ms steps, removing every escort so only the boss acts. */
function stepAlone(sim: BattleSim, ms: number): BattleEvent[] {
  const ev: BattleEvent[] = [];
  for (let t = 0; t < ms; t += 50) {
    ev.push(...sim.update(50));
    sim.state.enemies.length = 0;
  }
  return ev;
}

const types = (ev: BattleEvent[]): string[] => ev.map((e) => e.type);

/** Answers boss targets until `done` is true; returns every event. */
function hitUntil(sim: BattleSim, done: () => boolean): BattleEvent[] {
  const ev: BattleEvent[] = [];
  for (let i = 0; i < 100 && !done(); i++) {
    sim.state.enemies.length = 0;
    const t = sim.bossTargets()[0];
    ev.push(...answer(sim, t.fact.answer));
  }
  return ev;
}

describe('boss planets and definitions (v11)', () => {
  it('one boss planet per non-typing sector: the last planet of its last system; the core hosts the final boss', () => {
    for (const s of SECTORS) {
      const planets = planetsOfSector(s.id);
      const boss = planets.filter((p) => isBossPlanet(p.id));
      if (s.skill === 'typing') {
        expect(boss).toEqual([]);
        expect(bossPlanetOfSector(s.id)).toBeNull();
        continue;
      }
      expect(boss.map((p) => p.id)).toEqual([planets[planets.length - 1].id]);
      expect(boss[0].systemId).toBe(s.systems[s.systems.length - 1].id);
    }
    expect(bossPlanetOfSector('core')).toBe(CORE_PLANET_ID);
    expect(bossPlanets()).toHaveLength(SECTORS.filter((s) => s.skill !== 'typing').length);
    expect(PLANETS.filter((p) => isBossPlanet(p.id))).toHaveLength(bossPlanets().length);
    expect(bossFor(planetsOfSector('add-5')[0].id)).toBeNull();
    expect(bossFor('nope')).toBeNull();
  });

  it('tiers by index within the faction; the final boss is tier 6', () => {
    const tier = (sector: string): number | undefined => bossFor(bossPlanetOfSector(sector) as string)?.tier;
    expect(['add-5', 'add-10', 'add-15', 'add-50', 'add-100'].map(tier)).toEqual([1, 2, 3, 4, 5]);
    expect(['sub-5', 'sub-100', 'neg-10'].map(tier)).toEqual([1, 5, 6]);
    expect(['mul-a', 'mul-d', 'miss-add'].map(tier)).toEqual([1, 4, 5]);
    expect(['div-a', 'div-d'].map(tier)).toEqual([1, 4]);
    const final = bossFor(CORE_PLANET_ID);
    expect(final?.faction).toBe('final');
    expect(final?.tier).toBe(FINAL_BOSS_TIER);
    expect(bossFor(bossPlanetOfSector('sub-10') as string)?.faction).toBe('hive');
  });

  it('definition formulas', () => {
    const t1 = bossFor(BOSS_PLANET);
    expect(t1).toEqual({
      id: 'boss:add-5', faction: 'raider', tier: 1, nameKey: 'battle.boss.raider.name',
      generators: 2, chain: 2, coreHp: 4, enrage: false, barrageMs: 8100,
    });
    const t4 = bossFor(bossPlanetOfSector('add-50') as string);
    expect(t4).toMatchObject({ generators: 4, chain: 3, coreHp: 7, enrage: true, barrageMs: 5400 });
    const t5 = bossFor(bossPlanetOfSector('add-100') as string, 1.25);
    expect(t5).toMatchObject({ generators: 4, chain: 3, coreHp: 8, barrageMs: 4500 / 1.25 });
    expect(bossFor(bossPlanetOfSector('add-10') as string)).toMatchObject({ generators: 3, chain: 2, coreHp: 5, enrage: true });
  });
});

describe('boss fight in the battle sim (v11)', () => {
  it('waves 1-2 are normal; the last wave opens the boss intro, which waits for endBossIntro()', () => {
    const sim = new BattleSim(cfg(BOSS_PLANET));
    expect(sim.isBossWave()).toBe(false);
    expect(types(sim.update(5000))).not.toContain('bossIntro');
    sim.skipToWave(2);
    expect(types(sim.update(5000))).not.toContain('bossIntro');
    sim.skipToWave(3);
    expect(sim.isBossWave()).toBe(true);
    const ev = sim.update(16);
    expect(types(ev)).toEqual(['bossIntro']);
    expect(sim.state.phase).toBe('bossIntro');
    expect(sim.state.boss?.phase).toBe('intro');
    expect(sim.update(10_000)).toEqual([]);
    expect(sim.state.enemies).toEqual([]);
    expect(sim.endBossIntro()).toEqual([{ type: 'bossIntroEnd' }]);
    expect(sim.endBossIntro()).toEqual([]);
    const b = sim.state.boss;
    expect(sim.state.phase).toBe('spawning');
    expect(b?.phase).toBe('shields');
    expect(b?.generators).toHaveLength(2);
    expect(b?.generators.every((g) => g.y === BOSS_Y && g.hp === 2 && g.maxHp === 2)).toBe(true);
    expect(new Set(b?.generators.map((g) => g.fact.id)).size).toBe(2);
    // A normal planet never gets a boss.
    const plain = new BattleSim(cfg(planetsOfSector('add-5')[0].id));
    plain.skipToWave(3);
    expect(types(plain.update(3000))).not.toContain('bossIntro');
  });

  it('generators: generatorHit per problem, generatorDown on the last, then the core; scoring and records', () => {
    const sim = bossFight();
    const s = sim.state;
    const g = s.boss?.generators[0] as BossTarget;
    const first = g.fact;
    const before = { score: s.score, records: sim.records.length };
    const hit = answer(sim, first.answer).find((e) => e.type === 'generatorHit');
    if (!hit || hit.type !== 'generatorHit') throw new Error('no generatorHit');
    expect(hit.target).toBe(g);
    expect(hit.hpLeft).toBe(1);
    expect(g.fact.id).not.toBe(first.id);
    expect(s.score - before.score).toBe(hit.points);
    expect(hit.points).toBe(15);   // normal kill points: 10 + fast 5 + streak 0
    expect(sim.records).toHaveLength(before.records + 1);
    expect(sim.records[sim.records.length - 1].factId).toBe(first.statId);

    const down = answer(sim, g.fact.answer).find((e) => e.type === 'generatorDown');
    if (!down || down.type !== 'generatorDown') throw new Error('no generatorDown');
    expect(g.hp).toBe(0);
    expect(down.points).toBe(10 + 5 + 1 + GENERATOR_DOWN_POINTS);
    expect(sim.bossTargets()).toHaveLength(1);

    const ev = hitUntil(sim, () => s.boss?.phase === 'core');
    const core = ev.find((e) => e.type === 'bossCore');
    if (!core || core.type !== 'bossCore') throw new Error('no bossCore');
    expect(core.target.hp).toBe(4);
    expect(sim.bossTargets()).toEqual([core.target]);
    expect(core.target.fact.answer).toBeTypeOf('number');
  });

  it('core: bossHit per answer (2x points), defeat bonus, bossDefeated then won; no enrage at tier 1', () => {
    const sim = bossFight();
    const s = sim.state;
    hitUntil(sim, () => s.boss?.phase === 'core');
    const core = s.boss?.core as BossTarget;
    const streak = s.streak;
    const scoreBefore = s.score;
    const ev = answer(sim, core.fact.answer);
    const hit = ev.find((e) => e.type === 'bossHit');
    if (!hit || hit.type !== 'bossHit') throw new Error('no bossHit');
    expect(hit.hpLeft).toBe(3);
    expect(hit.points).toBe(CORE_HIT_MULT * (10 + 5 + Math.min(streak, 20)));
    expect(s.score - scoreBefore).toBe(hit.points);
    const rest = hitUntil(sim, () => s.phase === 'won');
    expect(types(rest)).not.toContain('bossEnrage');
    expect(types(rest).slice(-3)).toEqual(['bossHit', 'bossDefeated', 'won']);
    const defeated = rest.find((e) => e.type === 'bossDefeated');
    expect(defeated && defeated.type === 'bossDefeated' && defeated.points).toBe(BOSS_DEFEAT_POINTS_PER_TIER * 1);
    expect(s.boss?.phase).toBe('dead');
    expect(s.enemies).toEqual([]);
    expect(sim.bossTargets()).toEqual([]);
  });

  it('enrage at half core hp: event once, faster barrage and escorts', () => {
    const planet = bossPlanetOfSector('add-10') as string;   // tier 2: core 5
    const sim = bossFight(planet);
    const s = sim.state;
    hitUntil(sim, () => s.boss?.phase === 'core');
    const ev = hitUntil(sim, () => s.boss?.enraged === true);
    expect(types(ev).filter((t) => t === 'bossEnrage')).toHaveLength(1);
    expect(s.boss?.core?.hp).toBe(2);   // 5 -> 2 is the first value <= 2.5
    const def = s.boss?.def;
    expect(s.boss?.barrageTimerMs).toBeCloseTo((def?.barrageMs ?? 0) * ENRAGE_FACTOR);
    expect(types(hitUntil(sim, () => s.phase === 'won'))).not.toContain('bossEnrage');
  });

  it('barrage: charge after barrageMs, hull hit after the charge; answers do not cancel it; last generator and core hits reset it', () => {
    const sim = bossFight();
    const s = sim.state;
    const b = s.boss;
    if (!b) throw new Error('no boss');
    const charge = bossChargeMs(1);
    let ev = stepAlone(sim, b.def.barrageMs - 100);
    expect(types(ev)).not.toContain('bossCharge');
    ev = stepAlone(sim, 150);
    expect(types(ev)).toContain('bossCharge');
    expect(b.charging).toBe(true);
    ev = stepAlone(sim, charge - 200);
    expect(types(ev)).not.toContain('bossBarrage');
    // Answering a generator problem during the charge does not cancel it.
    answer(sim, b.generators[0].fact.answer);
    expect(b.charging).toBe(true);
    ev = stepAlone(sim, 300);
    expect(ev.filter((e) => e.type === 'bossBarrage')).toEqual([{ type: 'bossBarrage', hull: HULL_MAX - 1 }]);
    expect(s.hull).toBe(HULL_MAX - 1);
    expect(b.charging).toBe(false);

    // Charging again; destroying the last generator resets the charge.
    stepAlone(sim, b.def.barrageMs + 500);
    expect(b.charging).toBe(true);
    hitUntil(sim, () => b.phase === 'core');
    expect(b.charging).toBe(false);
    expect(b.charge).toBe(0);
    expect(b.barrageTimerMs).toBe(b.def.barrageMs);

    // A core hit resets it too.
    stepAlone(sim, b.def.barrageMs + 500);
    expect(b.charging).toBe(true);
    answer(sim, (b.core as BossTarget).fact.answer);
    expect(b.charging).toBe(false);
    expect(b.barrageTimerMs).toBe(b.def.barrageMs);
    expect(s.hull).toBe(HULL_MAX - 1);
  });

  it('barrage at hull 0: breach and boarding; repelled resets the charge, lost ends the mission', () => {
    const sim = bossFight();
    const s = sim.state;
    const b = s.boss as NonNullable<typeof s.boss>;
    s.hull = 1;
    const ev = stepAlone(sim, b.def.barrageMs + bossChargeMs(1) + 200);
    expect(types(ev).slice(-2)).toEqual(['bossBarrage', 'breach']);
    expect(s.phase).toBe('boarding');
    sim.resolveBoarding({ repelled: true, records: [], kills: 0 });
    expect(s.phase).toBe('spawning');
    expect(s.hull).toBe(HULL_MAX);
    expect(b.charging).toBe(false);
    s.hull = 1;
    stepAlone(sim, b.def.barrageMs + bossChargeMs(1) + 200);
    expect(sim.resolveBoarding({ repelled: false, records: [], kills: 0 })).toEqual([{ type: 'lost' }]);
    expect(s.phase).toBe('lost');
  });

  it('escorts: from the wave queue at 1.6x the spawn interval, one fewer alive, impacts as usual', () => {
    const sim = bossFight();
    const s = sim.state;
    const spawns: number[] = [];
    let maxSeen = 0;
    for (let t = 0; t < 40_000 && s.phase === 'spawning'; t += 50) {
      for (const e of sim.update(50)) if (e.type === 'spawn') spawns.push(s.timeMs);
      for (const e of s.enemies) e.speed = 0;   // they stay on the field
      if (s.boss) s.boss.barrageTimerMs = 1e9;
      maxSeen = Math.max(maxSeen, s.enemies.length);
    }
    const interval = spawnIntervalMs(3) * BOSS_ESCORT_INTERVAL;
    expect(spawns[1] - spawns[0]).toBeGreaterThanOrEqual(interval - 50);
    expect(spawns[1] - spawns[0]).toBeLessThanOrEqual(interval + 50);
    expect(maxSeen).toBe(maxAlive(1) - 1);
    expect(s.phase).toBe('spawning');   // a full field of escorts does not end the wave

    // An escort reaching a dome works as today.
    const fight = bossFight();
    stepAlone(fight, WAVE_START_DELAY_MS - 100);
    const ev = fight.update(200);
    const escort = fight.state.enemies[0];
    expect(types(ev)).toContain('spawn');
    escort.y = IMPACT_Y;
    expect(types(fight.update(16))).toEqual(expect.arrayContaining(['impact', 'explainStart']));
  });

  it('escorts are answered before boss targets when lower; generator answers are recorded for mastery', () => {
    const sim = bossFight();
    const s = sim.state;
    for (let t = 0; t < 4000 && s.enemies.length === 0; t += 50) sim.update(50);
    const escort = s.enemies[0];
    const g = sim.bossTargets()[0];
    escort.y = BOSS_Y + 10;
    // Give both the same answer: the lower escort takes it.
    g.fact = { ...g.fact, answer: escort.fact.answer };
    expect(types(answer(sim, escort.fact.answer))).toContain('kill');
    expect(g.hp).toBe(g.maxHp);
  });

  it('the boss wave does not end when the queue is used', () => {
    const sim = bossFight();
    const s = sim.state;
    for (let t = 0; t < 120_000 && s.phase === 'spawning'; t += 50) {
      sim.update(50);
      for (const e of [...s.enemies]) answer(sim, e.fact.answer);
      if (s.boss) s.boss.barrageTimerMs = 1e9;
    }
    expect(sim.remainingToSpawn()).toBe(0);
    expect(s.phase).toBe('spawning');
    expect(s.boss?.phase).toBe('shields');
  });
});

describe('boss save and credits (v11)', () => {
  it('bossesDefeated: [] by default and for older saves, strings kept', () => {
    expect(defaultSave().bossesDefeated).toEqual([]);
    expect(migrate({ version: 1 }).bossesDefeated).toEqual([]);
    expect(migrate({ version: 1, bossesDefeated: ['boss:add-5', 4, 'boss:add-5', 'boss:sub-5'] }).bossesDefeated)
      .toEqual(['boss:add-5', 'boss:sub-5']);
  });

  it('applyMission adds a won boss once; a lost fight adds nothing', () => {
    const base = { planetId: BOSS_PLANET, records: [], credits: 0, score: 0, accuracy: 1, now: NOW, bossId: 'boss:add-5' };
    const lost = applyMission(defaultSave(), { ...base, won: false });
    expect(lost.bossesDefeated).toEqual([]);
    const won = applyMission(defaultSave(), { ...base, won: true });
    expect(won.bossesDefeated).toEqual(['boss:add-5']);
    expect(applyMission(won, { ...base, won: true }).bossesDefeated).toEqual(['boss:add-5']);
    expect(applyMission(won, { ...base, won: true, bossId: null }).bossesDefeated).toEqual(['boss:add-5']);
  });

  it('a boss win pays 3x a normal win', () => {
    const args = { score: 900, won: true, domesStanding: 3, salvageTier: 1 };
    expect(missionCredits({ ...args, bossWin: true })).toBe(missionCredits(args) * BOSS_CREDITS_MULT);
    expect(missionCredits({ ...args, won: false, bossWin: true })).toBe(missionCredits({ ...args, won: false }));
  });
});

describe('boss art fallback (v11)', () => {
  it('own image when it loaded, else the faction carrier look; never a missing texture', () => {
    expect(ASSET_URLS[bossShipKey('hive')]).toBe('assets/ships/boss_hive.png');
    expect(BOSS_SHIP_KEYS).toHaveLength(5);
    expect(bossLookFor('hive', (k) => k === 'boss_hive')).toEqual({ own: true, texture: 'boss_hive', tint: null });
    const none = (): boolean => false;
    expect(bossLookFor('hive', none)).toEqual({ own: false, texture: IMG.ships.enemyA, tint: FACTION_COLOR.hive });
    expect(bossLookFor('final', none)).toMatchObject({ own: false, texture: IMG.ships.enemyC });
    expect(bossLookFor('raider', none).own).toBe(false);
    expect(bossLookFor('machine', (k) => k === 'enemy_machine_carrier'))
      .toEqual({ own: false, texture: 'enemy_machine_carrier', tint: null });
  });
});
