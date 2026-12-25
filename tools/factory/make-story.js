#!/usr/bin/env node
// Films the channel's story video (16:9, about 80 seconds, 30 pictures a second, with sound) and writes story.mp4.
// The scenes are in story-film.js. They are placed inside this script's own copy of game.js, so the live game never
// carries them.
//
//   node tools/factory/make-story.js --out out-story                    the whole video, 1920x1080
//   node tools/factory/make-story.js --out x --stills 1.5,8,22 --size 960x540   single pictures, to look at a scene
//   node tools/factory/make-story.js --out x --from 10 --to 22 --size 960x540   a part of it, with sound
//
//   node tools/factory/make-story.js --out x --sound-only                       only the sound, as mix.wav
//
//   --three path: a local three.min.js instead of the CDN; --jobs n: how many browsers draw at the same time (default 3);
//   --maxrate: the video bitrate cap (default 12000k); --keep-frames: do not delete the single pictures
const { chromium } = require('playwright');
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const arg = {};
for (let i = 2; i < process.argv.length; i++) {
  const k = process.argv[i].replace(/^--/, '');
  arg[k] = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : true;
}
const ROOT = path.resolve(__dirname, '../..');
const FPS = 30;
const [W, H] = String(arg.size || '1920x1080').split('x').map(Number);
const out = path.resolve(arg.out || 'out-story');
const frames = path.join(out, 'frames');
const name = (i) => path.join(frames, String(i).padStart(5, '0') + '.jpg');

// the game with the scenes inside it
const game = fs.readFileSync(path.join(ROOT, 'game.js'), 'utf8');
const end = game.lastIndexOf('})();');
if (end < 0) throw new Error('game.js does not end as expected');
const src = game.slice(0, end) + fs.readFileSync(path.join(__dirname, 'story-film.js'), 'utf8') + '\n' + game.slice(end);

async function open() {
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: Math.round(1280 * H / W) }, deviceScaleFactor: W / 1280, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { console.error('page error:', e.message); process.exitCode = 1; });
  await page.addInitScript(() => { window.__noAdapt = true; });
  await page.route('**/*', (r) => {
    const u = r.request().url();
    if (arg.three && u.includes('three.min.js')) return r.fulfill({ body: fs.readFileSync(arg.three), contentType: 'text/javascript' });
    if (u.startsWith('file:') && u.endsWith('/game.js')) return r.fulfill({ body: src, contentType: 'text/javascript' });
    if (u.includes('supabase')) return r.abort();
    return r.continue();
  });
  await page.goto('file://' + ROOT + '/index.html?film&menu');
  await page.waitForFunction(() => window.__film, null, { timeout: 60000 });
  await page.evaluate(async () => { await document.fonts.load('700 80px "Barlow Condensed"'); await document.fonts.load('500 20px "IBM Plex Mono"'); await document.fonts.ready; });
  const info = await page.evaluate((o) => { window.__noRender = true; window.__film.start(21, o); return window.__film.info(); }, JSON.parse(arg.opts || '{}'));
  return { browser, page, info, at: 0 };
}
// fly on to picture n without drawing
const skip = async (o, n) => { await o.page.evaluate(([a, b, fps]) => { window.__noRender = true; for (let i = a; i < b; i++) window.__film.step(1000 / fps, i / fps); }, [o.at, n, FPS]); o.at = Math.max(o.at, n); };
const draw = async (o, file) => {
  const info = await o.page.evaluate(([i, fps]) => { window.__noRender = false; window.__film.step(1000 / fps, i / fps); return window.__film.info(); }, [o.at, FPS]);
  o.at++;
  fs.writeFileSync(file, await o.page.screenshot({ type: 'jpeg', quality: 93 }));
  return info;
};

(async () => {
  fs.mkdirSync(frames, { recursive: true });
  const jobs = Number(arg.jobs) || 3;
  const t0 = Date.now();
  const first = await open();
  console.log(`${first.info.total.toFixed(1)} s · ${first.info.note} · ${first.info.shots.map((s) => s[0] + ' ' + s[1]).join(', ')}`);

  if (typeof arg.stills === 'string') {
    const T = arg.stills.split(',').map(Number).sort((a, b) => a - b), parts = Array.from({ length: jobs }, (_, j) => T.filter((_, k) => Math.floor(k * jobs / T.length) === j)).filter((p) => p.length);
    await Promise.all(parts.map(async (part, j) => {
      const o = j ? await open() : first;
      for (const t of part) { await skip(o, Math.round(t * FPS)); const i = await draw(o, path.join(out, 's-' + String(t.toFixed(2)).padStart(5, '0') + '.jpg')); console.log(JSON.stringify([i.t, i.shot, i.mode, i.at, i.bad, i.gates, i.turn, i.gap])); }
      await o.browser.close();
    }));
    return;
  }

  // whole shots are shared out among the browsers, so a seam between two of them is always a cut
  const A = Math.round((Number(arg.from) || 0) * FPS), B = Math.round((Number(arg.to) || first.info.total) * FPS);
  const cuts = first.info.shots.map((s) => Math.round(s[1] * FPS)).filter((f) => f > A && f < B), list = [A, ...cuts, B], work = [];
  for (let i = 0; i + 1 < list.length; i++) work.push([list[i], list[i + 1]]);
  // the finished file. Sound: the quiet parts come up, then the whole is set to YouTube's loudness in two passes
  const len = (B - A) / FPS, mix = (to, pictures = []) => {
    const wav = ['-ss', String(A / FPS), '-t', String(len), '-i', path.join(out, 'story.wav')], even = 'acompressor=threshold=-34dB:ratio=2:attack=12:release=260:knee=6:makeup=4,alimiter=limit=0.35:level=disabled', goal = 'loudnorm=I=-14:TP=-1.5:LRA=9';
    const m = JSON.parse(spawnSync('ffmpeg', ['-hide_banner', ...wav, '-af', `${even},${goal}:print_format=json`, '-f', 'null', '-'], { encoding: 'utf8' }).stderr.match(/\{[^{}]*\}/)[0]);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...pictures, ...wav, '-t', String(len), '-af', `${even},${goal}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset},alimiter=limit=0.84:level=disabled,afade=t=out:st=${Math.max(0, len - 1.5)}:d=1.5`, '-ar', '48000', ...to]);
  };
  let done = 0;
  const need = (i) => arg.again || !fs.existsSync(name(i));   // a film that was interrupted goes on where it stopped
  const run = async (o) => {
    while (work.length) {
      const [a, b] = work.shift();
      await skip(o, a);
      while (o.at < b) { if (!need(o.at)) { await skip(o, o.at + 1); continue; } await draw(o, name(o.at)); if (++done % 60 === 0) console.log(`${done} of ${B - A} pictures · ${Math.round((Date.now() - t0) / 1000)} s`); }
    }
    await o.browser.close();
  };
  const sound = async () => {   // the sound needs no pictures: one quick flight through the whole video
    const o = await open();
    if (!await o.page.evaluate((s) => window.__film.audio(s), o.info.total)) throw new Error('no sound');
    await skip(o, Math.round(o.info.total * FPS));
    const b64 = await o.page.evaluate(() => window.__film.renderAudio());
    fs.writeFileSync(path.join(out, 'story.wav'), Buffer.from(b64, 'base64'));
    await o.browser.close();
  };
  if (arg['sound-only']) { await Promise.all([sound(), first.browser.close()]); mix(['-c:a', 'pcm_s16le', path.join(out, 'mix.wav')]); return; }
  await Promise.all([sound(), run(first), ...Array.from({ length: jobs - 1 }, async () => run(await open()))]);

  const rate = String(arg.maxrate || '12000k');
  mix(['-c:a', 'aac', '-b:a', '192k', '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-maxrate', rate, '-bufsize', parseInt(rate, 10) * 2 + 'k', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(out, 'story.mp4')],
    ['-framerate', String(FPS), '-start_number', String(A), '-i', path.join(frames, '%05d.jpg')]);
  if (!arg['keep-frames']) fs.rmSync(frames, { recursive: true, force: true });
  console.log(`done: story.mp4 (${(fs.statSync(path.join(out, 'story.mp4')).size / 1048576).toFixed(1)} MB, ${len.toFixed(1)} s) in ${Math.round((Date.now() - t0) / 1000)} s`);
})().catch((e) => { console.error(e); process.exit(1); });
