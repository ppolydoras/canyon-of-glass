#!/usr/bin/env node
// Films today's Daily Run on autopilot and writes a post kit: a 9:16 MP4, a thumbnail, captions and notes.
// The game's film mode (?film) lets this script step time one frame at a time, so the video is smooth even
// when the machine renders slowly (no graphics card is needed).
//
// usage: node tools/factory/make-daily.js [--out out] [--seconds S] [--preroll P] [--day N] [--format route|stunts] [--three path/to/three.min.js] [--offline]
//   the day picks its format (route on odd-numbered days, the stunt reel on even ones); each format sets its own length
//   (the route 15 s after a 6 s pre-roll, the stunt reel about 20 s with none) unless --seconds and --preroll say otherwise
//   --size WxH: the frame size, 720x1280 by default (a vertical Short); 1280x720 for a landscape video
//   --no-end: leave out the closing card (for a segment of a longer video)
//   --preroll: seconds flown before filming starts, so the video opens on the day's own route. Up to day 27 every
//   run starts on the same street and days part ways between 4 and 8 seconds in; from day 28 each day has its own
//   street, and a film skips the straight opening and starts one gate before the first corner
//   --three, --offline: for machines that cannot reach the CDN (load three.js from a file, block other requests)
//   --format: the film's format instead of the day's
//   --title, --sub: the opening card's words instead of the Daily Run's; --style chase|angle|drone|cycle (cycle changes
//   camera every 12 s); --music N: the soundtrack's least intensity (0 to 7, default 4); --no-audio: a silent film;
//   --maxrate: the video bitrate cap (default 3500k); --no-pilot: no player's name on the closing card;
//   --pilot 14,Maria: try a name on the closing card (for a look, not for publishing)
// The sound is the game's own synth, recorded on the film's clock (see filmAudio in game.js). If that fails, the film is
// made silent rather than not at all.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { dailyNum, captions } = require('./captions');
const pilots = require('./pilots');

const arg = {};
for (let i = 2; i < process.argv.length; i++) {
  const k = process.argv[i].replace(/^--/, '');
  const v = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : true;
  arg[k] = v;
}
const ROOT = path.resolve(__dirname, '../..');
const FPS = 30;
const [W, H] = String(arg.size || '720x1280').split('x').map(Number);
const day = Number(arg.day) || dailyNum(new Date());
const out = path.resolve(arg.out || 'out');
const frames = path.join(out, 'frames');
const base = 'daily-' + day;

(async () => {
  fs.rmSync(frames, { recursive: true, force: true });
  fs.mkdirSync(frames, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  // a phone-shaped touch screen: the game's touch flight assist flies the autopilot smoothly
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.addInitScript(() => { window.__noAdapt = true; });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.route('**/*', (r) => {
    const u = r.request().url();
    if (arg.three && u.includes('three.min.js')) return r.fulfill({ body: fs.readFileSync(arg.three), contentType: 'text/javascript' });
    if (arg.offline && !u.startsWith('file:')) return r.abort();
    return r.continue();
  });
  await page.goto('file://' + ROOT + '/index.html?film&menu');
  await page.waitForFunction(() => window.__film, null, { timeout: 60000 });
  await page.evaluate(() => document.fonts.ready);
  // the game picks the day's look and camera style (see filmPlan in game.js), so every day's film looks different
  const opts = {};
  for (const k of ['title', 'sub', 'style']) if (typeof arg[k] === 'string') opts[k] = arg[k];
  if (typeof arg.format === 'string') opts.fmt = arg.format;
  if (arg.music != null) opts.music = Number(arg.music);
  // a player who finished the story and asked to be named, once the owner has approved the name. Never printed: the logs
  // of this repository are public
  if (!arg['no-end'] && !arg['no-pilot']) {
    const p = typeof arg.pilot === 'string' ? pilots.clean({ no: parseInt(arg.pilot, 10), nick: arg.pilot.split(',').slice(1).join(',') }) : arg.offline ? null : await pilots.short(day);
    if (p) opts.pilot = p;
    console.log(p ? 'with a pilot on the closing card' : 'no pilot on the closing card');
  }
  const plan = await page.evaluate(([d, o]) => { window.__film.start(d, o); return window.__film.info(); }, [day, opts]);
  const SECS = Number(arg.seconds) || plan.secs || 15;
  const LEN = SECS + (opts.pilot ? 1 : 0);   // a name on the closing card gets a second more to be read
  const FRAMES = Math.round(FPS * LEN);
  const PRE = arg.preroll != null ? Number(arg.preroll) : plan.preroll != null ? plan.preroll : 6;
  const END = arg['no-end'] ? 1e9 : SECS;   // the closing card fades in over the last 2.6 s of the clip
  console.log(`Daily Run #${day}: ${plan.fmt === 'stunts' ? 'stunt reel (' + plan.stunts.join(', ') + ')' : 'route'}, ${plan.look}, ${plan.style}, ${SECS} s`);
  await page.evaluate((n) => { window.__noRender = true; for (let i = 0; i < n; i++) window.__film.step(1000 / 30, 0, 15); window.__noRender = false; }, Math.round(PRE * FPS));
  const audio = !arg['no-audio'] && await page.evaluate((s) => window.__film.audio(s), LEN).catch(() => false);
  console.log(audio ? 'recording sound' : 'no sound');

  const shots = [];
  const t0 = Date.now();
  for (let i = 0; i < FRAMES; i++) {
    const info = await page.evaluate(([ms, t, total]) => { window.__film.step(ms, t, total); return window.__film.info(); }, [1000 / FPS, i / FPS, END]);
    if (info.shot) shots.push(i);
    fs.writeFileSync(path.join(frames, String(i).padStart(5, '0') + '.jpg'), await page.screenshot({ type: 'jpeg', quality: 90 }));
    if (i % 30 === 0) console.log(`frame ${i}/${FRAMES} · ${Math.round((Date.now() - t0) / 1000)} s · ${JSON.stringify(info)}`);
  }
  let wav = null;
  if (audio) {
    try { const b64 = await page.evaluate(() => window.__film.renderAudio()); if (b64) { wav = path.join(out, base + '.wav'); fs.writeFileSync(wav, Buffer.from(b64, 'base64')); } }
    catch (e) { console.error('sound failed, the film will be silent:', e.message); }
  }
  await browser.close();

  // capped at 3.5 Mbit/s: about 6 MB for 15 s, under Discord's 10 MB limit for webhooks
  // the sound is levelled to -14 LUFS, the loudness YouTube and TikTok play at, with a limiter so no peak clips
  const rate = String(arg.maxrate || '3500k'), buf = (parseInt(rate, 10) * 2) + 'k';
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', path.join(frames, '%05d.jpg'),
    ...(wav ? ['-i', wav, '-c:a', 'aac', '-b:a', '128k', '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11,alimiter=limit=0.8:level=disabled', '-ar', '44100', '-shortest'] : []),
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '24', '-maxrate', rate, '-bufsize', buf, '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(out, base + '.mp4')]);
  if (wav) fs.rmSync(wav, { force: true });
  // the thumbnail: the middle of the head-on gate shots if there were any (a stunt reel: the middle of its first stunt's
  // moment, the jet under the skybridge), else the middle of the clip
  let first = shots;
  if (plan.fmt === 'stunts') { const end = shots.findIndex((f, k) => k && f !== shots[k - 1] + 1); if (end > 0) first = shots.slice(0, end); }
  const pick = first.length ? first[Math.floor(first.length / 2)] : Math.floor(FRAMES * 0.45);
  fs.copyFileSync(path.join(frames, String(pick).padStart(5, '0') + '.jpg'), path.join(out, base + '.jpg'));

  const cap = captions(day, new Date(), plan.look, plan.fmt);
  fs.writeFileSync(path.join(out, base + '.json'), JSON.stringify(cap, null, 2));
  fs.writeFileSync(path.join(out, 'latest.json'), JSON.stringify({ day, base }));
  fs.writeFileSync(path.join(out, base + '.md'), [
    `Post kit for Daily Run #${day}: the video, a thumbnail and a caption for each platform.`,
    '',
    `TikTok (bio link ${cap.tiktok.bioLink}):`, '', cap.tiktok.text, '',
    `Instagram (bio link ${cap.instagram.bioLink}):`, '', cap.instagram.text, '',
    'YouTube Shorts title:', '', cap.youtube.title, '', 'YouTube Shorts description:', '', cap.youtube.description, '',
    '```json', JSON.stringify(cap), '```', '',
  ].join('\n'));
  if (!arg['keep-frames']) fs.rmSync(frames, { recursive: true, force: true });
  const mb = (fs.statSync(path.join(out, base + '.mp4')).size / 1048576).toFixed(1);
  console.log(`done: ${base}.mp4 (${mb} MB, ${SECS} s), ${base}.jpg, captions, in ${Math.round((Date.now() - t0) / 1000)} s`);
})().catch((e) => { console.error(e); process.exit(1); });
