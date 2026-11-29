# MathDestroyer

Space campaign for practising maths. Enemy ships carry problems; type the answer to shoot them down, free the galaxy sector by sector and defeat the warlord of each one.

**[Play in the browser](https://vbachler.github.io/MathDestroyer/)** · **[Download for Windows](https://github.com/vbachler/MathDestroyer/releases/latest)**

![Story](docs/story.jpg)

| Warlord arrival | Warlord fight | Battle |
|---|---|---|
| ![Rift](docs/rift.jpg) | ![Warlord](docs/warlord.jpg) | ![Battle](docs/battle.jpg) |

| Star map | Boarding | Menu |
|---|---|---|
| ![Star map](docs/map.jpg) | ![Boarding](docs/boarding.jpg) | ![Menu](docs/menu.jpg) |

- Addition, subtraction, multiplication, division, negatives and unknowns
- Story campaign with animated, voiced cutscenes and a log of every message
- Six mission types: defend, convoy, rescue, minefield, ace hunt, warlord
- Four alien factions, five ship classes, a warlord boss in every sector
- Spaced repetition: missed facts come back until they stick
- Croatian and English; keyboard, mouse or touch

## Run locally

```
npm install
npm run dev      # browser version, http://localhost:5173
npm test
```

Godot version (Godot 4.7.2): `godot/play.cmd`, details in [godot/PORT.md](godot/PORT.md). Story script: [STORY.md](STORY.md).

## Releases

Push to `main` deploys the web version to GitHub Pages. A tag `v*` builds the Windows exe and publishes a release:

```
git tag v1.1.0 && git push origin v1.1.0
```
