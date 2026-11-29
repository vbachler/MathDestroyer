import type Phaser from 'phaser';
import { BOSS_FACTIONS } from '../core/bosses';
import type { BossFaction } from '../core/bosses';
import { sectorOfPlanet } from '../core/content';
import { ENEMY_CLASSES, FACTIONS } from '../core/enemies';
import type { EnemyClass, Faction } from '../core/enemies';
import { STORY_IMAGES, stableHash } from '../core/story';
import type { LineSender, SenderId } from '../core/story';
import type { Locale } from '../core/types';

/**
 * Image assets produced by `npm run art` under public/assets/. Every value is a Phaser
 * texture key. A file that is missing at runtime is skipped with one console warning; check
 * `hasImage(scene, key)` and fall back (procedural texture or plain colour) when it is false.
 */
export const IMG = {
  bg: {
    battleOcean: 'bg_battle_ocean',
    battleDesert: 'bg_battle_desert',
    battleIce: 'bg_battle_ice',
    menu: 'bg_menu',
    starmap: 'bg_starmap',
    bridge: 'bg_bridge',
    ftl: 'bg_ftl',
    station: 'station_shop_bg',
    hangar: 'bg_hangar',
  },
  ui: {
    dash: 'ui_dash',            // 1920 px wide dashboard strip, transparent above the console
    /** Foreground hangar guns (background-space px, boardingLayout GUNS). */
    gunLeft: 'ui_gun_left',
    gunRight: 'ui_gun_right',
  },
  /** Boarding crawlers by kind, 512x512 with transparency (front view). */
  crawlers: {
    scorpion: 'crawler_scorpion',
    spider: 'crawler_spider',
    crab: 'crawler_crab',
    beetle: 'crawler_beetle',
    stalker: 'crawler_stalker',
    drifter: 'crawler_drifter',
    wraith: 'crawler_wraith',
  },
  /** Walk cycles: 4x4 spritesheets of 256 px cells, 16 frames looping (crawlers/<kind>_walk.png). */
  crawlerWalk: {
    scorpion: 'crawler_scorpion_walk',
    spider: 'crawler_spider_walk',
    crab: 'crawler_crab_walk',
    beetle: 'crawler_beetle_walk',
    stalker: 'crawler_stalker_walk',
    drifter: 'crawler_drifter_walk',
    wraith: 'crawler_wraith_walk',
  },
  ships: {
    enemyA: 'ship_enemy_a',
    enemyB: 'ship_enemy_b',
    enemyC: 'ship_enemy_c',
    player: 'ship_player',
    station: 'station_orbital',
  },
  /** Mission objects (v13), `ships/<name>.png`, optional (stand-ins are drawn without them). The freighter
   *  (512 frame) points right, the pod lies across, the mine is round, the ace points down. */
  missions: {
    freighter: 'ship_freighter',
    pod: 'ship_pod',
    mine: 'ship_mine',
    ace: 'ship_ace',
  },
  /** planet_1 .. planet_8 (index 0..7), 256x256 with transparent corners. */
  planets: ['planet_1', 'planet_2', 'planet_3', 'planet_4', 'planet_5', 'planet_6', 'planet_7', 'planet_8'],
  portraits: {
    tarrow: 'portrait_tarrow',
    kito: 'portrait_kito',
    abacus: 'portrait_abacus',
  } satisfies Record<SenderId, string>,
  /** 256x256 card pictures by upgrade / station module id. */
  icons: {
    slowField: 'icon_slowField',
    autoTurret: 'icon_autoTurret',
    overcharge: 'icon_overcharge',
    salvage: 'icon_salvage',
    repairDrone: 'icon_repairDrone',
    shield: 'icon_shield',
    hull: 'icon_hull',
    targeting: 'icon_targeting',
    headStart: 'icon_headStart',
  },
} as const;

/** Texture key of a faction ship image (raider scouts use the three IMG.ships.enemy* variants). */
export const factionShipKey = (faction: Faction, cls: EnemyClass): string => `enemy_${faction}_${cls}`;

/** Every faction/class ship image except the raider scout (it keeps ship_enemy_a/b/c). */
export const FACTION_SHIP_KEYS: readonly string[] = FACTIONS.flatMap((f) => ENEMY_CLASSES
  .filter((c) => !(f === 'raider' && c === 'scout')).map((c) => factionShipKey(f, c)));

/** Faction colour: tint of the fallback hull, engine glow, shield flash and contact card frame. */
export const FACTION_COLOR: Readonly<Record<Faction, number>> = {
  raider: 0xff5a4f,
  hive: 0xc8892a,
  machine: 0x8fd6e8,
  void: 0xa060e0,
};

/** Texture key of a boss image (`ships/boss_<faction>.png`, optional). */
export const bossShipKey = (faction: BossFaction): string => `boss_${faction}`;
export const BOSS_SHIP_KEYS: readonly string[] = BOSS_FACTIONS.map(bossShipKey);

/** Boss colour: engine glow, generators, shield dome, hp bar; the final boss is crimson. */
export const BOSS_COLOR: Readonly<Record<BossFaction, number>> = { ...FACTION_COLOR, final: 0xff2f5a };

/** Texture key of a story image (`story/<name>.jpg`, 1280x720, optional). */
export const storyImageKey = (name: string): string => `story_${name}`;
export const STORY_IMAGE_KEYS: readonly string[] = STORY_IMAGES.map(storyImageKey);

const BATTLE_BGS = [IMG.bg.battleOcean, IMG.bg.battleDesert, IMG.bg.battleIce] as const;
const ENEMY_SHIPS = [IMG.ships.enemyA, IMG.ships.enemyB, IMG.ships.enemyC] as const;

/** Texture key -> URL (relative to the page; vite `base` is './'). */
export const ASSET_URLS: Readonly<Record<string, string>> = {
  ...Object.fromEntries(Object.values(IMG.bg).map((k) => [k, `assets/bg/${k}.jpg`])),
  [IMG.ui.dash]: 'assets/ui/dash.png',
  [IMG.ui.gunLeft]: 'assets/ui/gun_left.png',
  [IMG.ui.gunRight]: 'assets/ui/gun_right.png',
  ...Object.fromEntries(Object.entries(IMG.crawlers).map(([kind, k]) => [k, `assets/crawlers/${kind}.png`])),
  ...Object.fromEntries(Object.values(IMG.ships).map((k) => [k, `assets/ships/${k}.png`])),
  ...Object.fromEntries(Object.entries(IMG.missions).map(([n, k]) => [k, `assets/ships/${n}.png`])),
  ...Object.fromEntries(FACTION_SHIP_KEYS.map((k) => [k, `assets/ships/${k}.png`])),
  ...Object.fromEntries(BOSS_SHIP_KEYS.map((k) => [k, `assets/ships/${k}.png`])),
  ...Object.fromEntries(STORY_IMAGES.map((n) => [storyImageKey(n), `assets/story/${n}.jpg`])),
  ...Object.fromEntries(IMG.planets.map((k) => [k, `assets/planets/${k}.png`])),
  ...Object.fromEntries(Object.values(IMG.portraits).map((k) => [k, `assets/portraits/${k}.jpg`])),
  ...Object.fromEntries(Object.entries(IMG.icons).map(([id, k]) => [k, `assets/icons/${id}.jpg`])),
};

/** Walk-cycle sheet geometry (tools/process-art.mjs). */
export const WALK_FRAMES = 16;
export const WALK_CELL = 256;

/** Spritesheet texture key -> URL; loaded with WALK_CELL frames. */
export const SHEET_URLS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(IMG.crawlerWalk).map(([kind, k]) => [k, `assets/crawlers/${kind}_walk.png`]),
);

/** Written by `npm run art`: the image files that exist under public/assets/. */
export const MANIFEST_URL = 'assets/manifest.json';
const MANIFEST_KEY = 'asset-manifest';

interface AssetManifest { images: string[]; }
const isManifest = (v: unknown): v is AssetManifest =>
  typeof v === 'object' && v !== null && Array.isArray((v as { images?: unknown }).images);

/**
 * Queues the images on the scene's loader (call from preload()). It first loads the manifest
 * written by `npm run art` and then only the images listed there, so missing art costs no
 * failed requests. Missing files never throw: when loading completes, one console warning
 * lists the textures that are unavailable; scenes check `hasImage()` and fall back.
 */
export function preloadAssets(scene: Phaser.Scene): void {
  const urlToKey = new Map(Object.entries(ASSET_URLS).map(([k, url]) => [url, k]));
  const urlToSheet = new Map(Object.entries(SHEET_URLS).map(([k, url]) => [url, k]));
  scene.load.json(MANIFEST_KEY, MANIFEST_URL);
  scene.load.once(`filecomplete-json-${MANIFEST_KEY}`, (_key: string, _type: string, data: unknown) => {
    if (!isManifest(data)) return;
    for (const url of data.images) {
      const key = urlToKey.get(url);
      if (key && !scene.textures.exists(key)) scene.load.image(key, url);
      const sheet = urlToSheet.get(url);
      if (sheet && !scene.textures.exists(sheet)) {
        scene.load.spritesheet(sheet, url, { frameWidth: WALK_CELL, frameHeight: WALK_CELL });
      }
    }
  });
  scene.load.once('complete', () => {
    const missing = [...Object.keys(ASSET_URLS), ...Object.keys(SHEET_URLS)].filter((k) => !scene.textures.exists(k));
    if (missing.length > 0) {
      console.warn(`[assets] ${missing.length} image(s) missing, scenes will use fallbacks: ${missing.join(', ')}`);
    }
    scene.cache.json.remove(MANIFEST_KEY);
  });
}

/** True when the texture loaded (false for a missing or broken file). */
export function hasImage(scene: Phaser.Scene, key: string): boolean {
  return scene.textures.exists(key);
}

/** One of the eight planet pictures, stable for a planet id. */
export function planetImageFor(planetId: string): string {
  return IMG.planets[stableHash(planetId) % IMG.planets.length];
}

/** Battle background for the planet's sector: sector order % 3 (ocean, desert, ice). */
export function battleBgFor(planetId: string): string {
  const order = sectorOfPlanet(planetId)?.order ?? 0;
  return BATTLE_BGS[order % BATTLE_BGS.length];
}

/** Enemy hull by enemy id % 3. */
export function enemyImageFor(enemyId: number): string {
  return ENEMY_SHIPS[((enemyId % ENEMY_SHIPS.length) + ENEMY_SHIPS.length) % ENEMY_SHIPS.length];
}

/** Raider image standing in for a class until its own art exists. */
const FALLBACK_HULL: Readonly<Record<Exclude<EnemyClass, 'scout'>, string>> = {
  gunship: IMG.ships.enemyB,
  frigate: IMG.ships.enemyA,
  carrier: IMG.ships.enemyA,
  drone: IMG.ships.enemyC,
};

/** Image of an enemy and the tint to draw it with (null = none). */
export interface EnemyLook { texture: string; tint: number | null; }

/**
 * Image of an enemy ship: `ships/enemy_<faction>_<class>.png` when it loaded (`has`), else the
 * raider image of the closest class tinted with the faction colour (raider: untinted). Raider
 * scouts always use the a/b/c variants by id.
 */
export function enemyLookFor(faction: Faction, cls: EnemyClass, enemyId: number, has: (key: string) => boolean): EnemyLook {
  if (faction === 'raider' && cls === 'scout') return { texture: enemyImageFor(enemyId), tint: null };
  const own = factionShipKey(faction, cls);
  if (has(own)) return { texture: own, tint: null };
  const texture = cls === 'scout' ? enemyImageFor(enemyId) : FALLBACK_HULL[cls];
  return { texture, tint: faction === 'raider' ? null : FACTION_COLOR[faction] };
}

/** Image of a boss: its own art (`own`, a wide picture) when it loaded, else the faction's carrier look
 *  (the final boss: raider_c in crimson) that the scene builds into a big composite hull. */
export interface BossLook { own: boolean; texture: string; tint: number | null; }

export function bossLookFor(faction: BossFaction, has: (key: string) => boolean): BossLook {
  const own = bossShipKey(faction);
  if (has(own)) return { own: true, texture: own, tint: null };
  if (faction === 'final') return { own: false, texture: IMG.ships.enemyC, tint: BOSS_COLOR.final };
  const look = enemyLookFor(faction, 'carrier', 0, has);
  // A raider carrier without its own art is the untinted raider hull: give the boss a dark red cast.
  return { own: false, texture: look.texture, tint: look.tint ?? (faction === 'raider' ? 0xd08880 : null) };
}

/** Candidate URLs of an optional boss radio voice clip (`voice/boss/<key>.wav`). */
export function bossVoiceUrlFor(key: string, locale: Locale): string[] {
  return voiceUrlFor(key, locale);
}

/** Crawler kinds (the same union as core/boarding's CrawlerKind). */

export type CrawlerImageKind = keyof typeof IMG.crawlers;

/** Image of a boarding crawler; check hasImage() and use the procedural fallback (fx/textures) when missing. */
export function crawlerImageFor(kind: CrawlerImageKind): string {
  return IMG.crawlers[kind];
}

/** Walk-cycle spritesheet of a crawler kind (check hasImage(); fall back to the still). */
export function crawlerWalkFor(kind: CrawlerImageKind): string {
  return IMG.crawlerWalk[kind];
}

/** Card picture for an upgrade or station module id (falls back to the shield icon for unknown ids). */
export function iconFor(id: string): string {
  const icons: Readonly<Record<string, string>> = IMG.icons;
  return icons[id] ?? IMG.icons.shield;
}

/** Portrait texture key of a story sender. */
export function portraitFor(sender: SenderId): string {
  return IMG.portraits[sender];
}

/** Portrait of a story line's sender; null for NULA (shown as a red glow). */
export function linePortrait(sender: LineSender): string | null {
  return sender === 'nula' ? null : IMG.portraits[sender];
}

/**
 * Candidate URLs of the voice clip for a story message, in fallback order: the locale's
 * .mp3 then .wav, then English. Clips are optional and loaded lazily by the scene that plays
 * them; a clip that fails to load should simply stay silent.
 */
export function voiceUrlFor(storyKey: string, locale: Locale): string[] {
  const langs: Locale[] = locale === 'en' ? ['en'] : [locale, 'en'];
  return langs.flatMap((l) => [`assets/voice/${l}/${storyKey}.mp3`, `assets/voice/${l}/${storyKey}.wav`]);
}
