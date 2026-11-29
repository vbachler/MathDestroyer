// Bundled fonts (SIL OFL). Rajdhani: Latin + Latin Extended (Croatian diacritics), no Devanagari.
import '@fontsource/rajdhani/latin-400.css';
import '@fontsource/rajdhani/latin-ext-400.css';
import '@fontsource/rajdhani/latin-500.css';
import '@fontsource/rajdhani/latin-ext-500.css';
import '@fontsource/rajdhani/latin-600.css';
import '@fontsource/rajdhani/latin-ext-600.css';
import '@fontsource/rajdhani/latin-700.css';
import '@fontsource/rajdhani/latin-ext-700.css';
import '@fontsource/share-tech-mono/latin-400.css';
import Phaser from 'phaser';
import { BattleScene } from './scenes/BattleScene';
import { BoardingScene } from './scenes/BoardingScene';
import { BootScene } from './scenes/BootScene';
import { CodexScene } from './scenes/CodexScene';
import { CutsceneScene, cutsceneData } from './scenes/CutsceneScene';
import { FtlScene } from './scenes/FtlScene';
import { MasteryScene } from './scenes/MasteryScene';
import { MenuScene } from './scenes/MenuScene';
import { ResultsScene } from './scenes/ResultsScene';
import { SettingsScene } from './scenes/SettingsScene';
import { StarMapScene } from './scenes/StarMapScene';
import { StationScene } from './scenes/StationScene';
import { UpgradeScene } from './scenes/UpgradeScene';
import { COLORS, GAME_HEIGHT, GAME_WIDTH } from './ui/theme';
import { chapterCutscene, endingCutscene, prologueCutscene } from './core/story';
import type { Cutscene } from './core/story';
import type { SkillId } from './core/types';
import { PLANETS, SKILLS } from './core/content';
import { missionFor } from './core/missions';
import type { MissionType } from './core/missions';

const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: 'game',
  width: GAME_WIDTH,
  height: GAME_HEIGHT,
  backgroundColor: COLORS.bg,
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
  },
  render: { antialias: true },
  input: { activePointers: 3 },
  scene: [
    BootScene, MenuScene, StarMapScene, StationScene, MasteryScene,
    SettingsScene, FtlScene, BattleScene, UpgradeScene, BoardingScene, ResultsScene, CutsceneScene, CodexScene,
  ],
};

const game = new Phaser.Game(config);

// Dev-only handle for inspecting the running game from the browser console.
if (import.meta.env.DEV) {
  (window as unknown as { __game: Phaser.Game }).__game = game;
  // Dev-only story hook: __story.play('prologue' | 'ending' | <skill>) starts that cutscene from
  // the active scene (it marks the story keys seen, like playing it normally) and returns to the map.
  const play = (id: string): void => {
    const ids = ['prologue', 'ending', ...SKILLS];
    if (!ids.includes(id)) {
      console.warn(`[story] unknown cutscene '${id}'. Use one of: ${ids.join(', ')}`);
      return;
    }
    const c: Cutscene = id === 'prologue' ? prologueCutscene() : id === 'ending' ? endingCutscene() : chapterCutscene(id as SkillId);
    const active = game.scene.getScenes(true)[0];
    active?.scene.start('Cutscene', cutsceneData(c, { scene: 'StarMap' }));
  };
  (window as unknown as { __story: { play: (id: string) => void } }).__story = { play };
  // Dev-only mission hook (v13): __mission.list('convoy') -> planet ids with that mission;
  // __mission.play('convoy', planetId?) starts the battle with that mission type (on the first such
  // planet when none is given; a given planet is forced to the type).
  const list = (type: MissionType): string[] => PLANETS.filter((p) => missionFor(p.id) === type).map((p) => p.id);
  const playMission = (type: MissionType, planetId?: string): void => {
    const id = planetId ?? list(type)[0];
    const active = game.scene.getScenes(true)[0];
    active?.scene.start('Battle', { planetId: id, mission: type });
  };
  (window as unknown as { __mission: object }).__mission = { list, play: playMission };
}
