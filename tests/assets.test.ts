import { describe, expect, it } from 'vitest';
import { PLANETS, SECTORS } from '../src/core/content';
import { UPGRADES } from '../src/core/upgrades';
import { MODULES } from '../src/core/economy';
import { CRAWLER_KINDS } from '../src/core/boarding';
import {
  ASSET_URLS, BOSS_SHIP_KEYS, FACTION_SHIP_KEYS, IMG, STORY_IMAGE_KEYS, SHEET_URLS, battleBgFor, crawlerImageFor, crawlerWalkFor, enemyImageFor, iconFor, planetImageFor, voiceUrlFor,
} from '../src/fx/assets';

describe('asset helpers', () => {
  it('every texture key has a URL under assets/', () => {
    const keys = [
      ...Object.values(IMG.bg), ...Object.values(IMG.ui), ...Object.values(IMG.crawlers), ...Object.values(IMG.ships), ...Object.values(IMG.missions), ...IMG.planets,
      ...Object.values(IMG.portraits), ...Object.values(IMG.icons), ...FACTION_SHIP_KEYS, ...BOSS_SHIP_KEYS, ...STORY_IMAGE_KEYS,
    ];
    expect(ASSET_URLS.story_prologue_1).toBe('assets/story/prologue_1.jpg');
    expect(ASSET_URLS.story_ch_typing).toBe('assets/story/ch_typing.jpg');
    expect(STORY_IMAGE_KEYS).toHaveLength(19);
    expect(Object.keys(ASSET_URLS).sort()).toEqual([...keys].sort());
    expect(ASSET_URLS[IMG.icons.headStart]).toBe('assets/icons/headStart.jpg');
    expect(ASSET_URLS[IMG.ui.dash]).toBe('assets/ui/dash.png');
    expect(ASSET_URLS[IMG.bg.hangar]).toBe('assets/bg/bg_hangar.jpg');
    expect(ASSET_URLS[crawlerImageFor('spider')]).toBe('assets/crawlers/spider.png');
    expect(SHEET_URLS[crawlerWalkFor('crab')]).toBe('assets/crawlers/crab_walk.png');
    expect(Object.keys(SHEET_URLS).sort()).toEqual(Object.values(IMG.crawlerWalk).sort());
    expect(ASSET_URLS[IMG.ui.gunLeft]).toBe('assets/ui/gun_left.png');
    expect(ASSET_URLS[IMG.ui.gunRight]).toBe('assets/ui/gun_right.png');
    expect(ASSET_URLS[IMG.missions.freighter]).toBe('assets/ships/freighter.png');
  });

  it('every boarding crawler kind has a still and a walk sheet', () => {
    for (const kind of CRAWLER_KINDS) {
      expect(ASSET_URLS[crawlerImageFor(kind)]).toBe(`assets/crawlers/${kind}.png`);
      expect(SHEET_URLS[crawlerWalkFor(kind)]).toBe(`assets/crawlers/${kind}_walk.png`);
    }
    expect(Object.keys(IMG.crawlers).sort()).toEqual([...CRAWLER_KINDS].sort());
  });

  it('planetImageFor is stable and uses one of the eight pictures', () => {
    for (const p of PLANETS) {
      expect(IMG.planets).toContain(planetImageFor(p.id));
      expect(planetImageFor(p.id)).toBe(planetImageFor(p.id));
    }
    expect(new Set(PLANETS.map((p) => planetImageFor(p.id))).size).toBeGreaterThanOrEqual(6);
  });

  it('battleBgFor follows sector order % 3', () => {
    const bgs = [IMG.bg.battleOcean, IMG.bg.battleDesert, IMG.bg.battleIce];
    for (const s of SECTORS) {
      for (const p of s.systems.flatMap((y) => y.planets)) expect(battleBgFor(p.id)).toBe(bgs[s.order % 3]);
    }
    expect(battleBgFor('type-1.1')).toBe(IMG.bg.battleOcean);
    expect(battleBgFor('type-2.1')).toBe(IMG.bg.battleDesert);
    expect(battleBgFor('nope')).toBe(IMG.bg.battleOcean);
  });

  it('enemyImageFor cycles by id; iconFor covers every upgrade and module', () => {
    expect([1, 2, 3, 4].map(enemyImageFor)).toEqual([IMG.ships.enemyB, IMG.ships.enemyC, IMG.ships.enemyA, IMG.ships.enemyB]);
    for (const id of [...UPGRADES.map((u) => u.id), ...MODULES.map((m) => m.id)]) {
      expect(iconFor(id)).toBe(`icon_${id}`);
    }
  });

  it('voiceUrlFor lists the locale first, then English', () => {
    expect(voiceUrlFor('story.system.typing.text', 'hr')).toEqual([
      'assets/voice/hr/story.system.typing.text.mp3', 'assets/voice/hr/story.system.typing.text.wav',
      'assets/voice/en/story.system.typing.text.mp3', 'assets/voice/en/story.system.typing.text.wav',
    ]);
    expect(voiceUrlFor('k', 'en')).toEqual(['assets/voice/en/k.mp3', 'assets/voice/en/k.wav']);
  });
});
