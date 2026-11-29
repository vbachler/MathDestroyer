#!/usr/bin/env node
/**
 * Copies the shared game data into the Godot port (godot/PORT.md):
 *   public/assets/**        -> godot/assets/**   (same relative paths; godot/assets/audio is left alone,
 *                                                 it is written by tools/render-audio.mjs)
 *   src/locales/<l>/*.json  -> godot/locales/<l>/*.json
 *   public/assets/story/*.mp4 -> godot/assets/story/*.ogv (Ogg Theora for VideoStreamPlayer, via ffmpeg:
 *                                 libtheora q 7, 1280x720, 48 fps, no audio; re-encoded when the mp4 is newer)
 *   @fontsource Rajdhani 400/500/600/700 + Share Tech Mono 400 (latin, latin-ext) woff2 -> godot/fonts/
 * Only changed files are rewritten (Godot re-imports on change). Files that no longer exist in the
 * source are removed from the copies (except under godot/assets/audio).
 * Usage: npm run godot:sync
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GODOT = join(ROOT, 'godot');

let copied = 0;
let unchanged = 0;
let removed = 0;
let encoded = 0;

const hash = (file) => createHash('sha1').update(readFileSync(file)).digest('hex');

function walk(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

function copy(src, dst) {
  if (existsSync(dst) && statSync(dst).size === statSync(src).size && hash(dst) === hash(src)) {
    unchanged++;
    return;
  }
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
  copied++;
}

/** Mirrors srcDir into dstDir. `keep(relPath)` protects destination files from removal; `skip(relPath)`
 *  source files that are not copied (and are removed from the copy). */
function mirror(srcDir, dstDir, keep = () => false, skip = () => false) {
  const wanted = new Set();
  for (const src of walk(srcDir)) {
    const rel = relative(srcDir, src);
    if (skip(rel)) continue;
    wanted.add(rel);
    copy(src, join(dstDir, rel));
  }
  for (const dst of walk(dstDir)) {
    const rel = relative(dstDir, dst);
    if (rel.endsWith('.import') || keep(rel)) continue;   // Godot import sidecars follow their file
    if (!wanted.has(rel)) {
      rmSync(dst);
      if (existsSync(`${dst}.import`)) rmSync(`${dst}.import`);
      removed++;
    }
  }
}

// Images, manifest, story images and voice clips. godot/assets/audio belongs to tools/render-audio.mjs.
// Story clips (mp4, which Godot cannot play) become Ogg Theora below; the .ogv files are kept.
const isClip = (rel) => rel.startsWith(`story${sep}`) && rel.endsWith('.mp4');
mirror(join(ROOT, 'public', 'assets'), join(GODOT, 'assets'),
  (rel) => rel === 'audio' || rel.startsWith(`audio${sep}`) || (rel.startsWith(`story${sep}`) && rel.endsWith('.ogv')),
  isClip);

// Story clips: public/assets/story/<name>.mp4 -> godot/assets/story/<name>.ogv (same frames, 48 fps).
const storySrc = join(ROOT, 'public', 'assets', 'story');
const storyDst = join(GODOT, 'assets', 'story');
const clips = existsSync(storySrc) ? readdirSync(storySrc).filter((n) => n.endsWith('.mp4')) : [];
for (const name of clips) {
  const src = join(storySrc, name);
  const dst = join(storyDst, name.replace(/.mp4$/, '.ogv'));
  if (existsSync(dst) && statSync(dst).mtimeMs >= statSync(src).mtimeMs && statSync(dst).size > 0) {
    unchanged++;
    continue;
  }
  mkdirSync(storyDst, { recursive: true });
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-an',
    '-vf', 'scale=1280:720', '-r', '48', '-c:v', 'libtheora', '-q:v', '7', dst], { stdio: 'inherit' });
  if (r.status !== 0) {
    if (existsSync(dst)) rmSync(dst);
    console.error(`[godot:sync] ffmpeg failed for ${name}${r.error ? ': ' + r.error.message : ''}`);
    process.exitCode = 1;
    continue;
  }
  encoded++;
}
// Clips whose mp4 is gone.
if (existsSync(storyDst)) {
  for (const name of readdirSync(storyDst).filter((n) => n.endsWith('.ogv'))) {
    if (clips.includes(name.replace(/.ogv$/, '.mp4'))) continue;
    rmSync(join(storyDst, name));
    if (existsSync(join(storyDst, `${name}.import`))) rmSync(join(storyDst, `${name}.import`));
    removed++;
  }
}

// Locale strings.
mirror(join(ROOT, 'src', 'locales'), join(GODOT, 'locales'));

// Fonts: the faces main.ts loads (Rajdhani has no 400 import there, but the theme may use it).
const FONTS = [
  ['rajdhani', 'rajdhani', [400, 500, 600, 700], ['latin', 'latin-ext']],
  ['share-tech-mono', 'share-tech-mono', [400], ['latin', 'latin-ext']],
];
const fontsDir = join(GODOT, 'fonts');
for (const [pkg, prefix, weights, subsets] of FONTS) {
  for (const w of weights) {
    for (const subset of subsets) {
      const name = `${prefix}-${subset}-${w}-normal.woff2`;
      const src = join(ROOT, 'node_modules', '@fontsource', pkg, 'files', name);
      if (existsSync(src)) copy(src, join(fontsDir, name));   // Share Tech Mono has no latin-ext subset
    }
  }
}

console.log(`[godot:sync] ${copied} copied, ${encoded} clips encoded, ${unchanged} unchanged, ${removed} removed`);
