#!/usr/bin/env node
// Opens the game the way a player does and checks that it starts: a first-time visitor (nothing saved) must land in the
// opening scene and, after it, in level 1; a returning player must get the first screen and be able to press Play; each on a computer and on a phone screen.
// It fails on any script error, any missing file of the game, a flight that does not move, or a visit that is not counted.
//
// usage: node tools/factory/check-game.js [--root folder] [--out out-check] [--wait 60] [--three path/to/three.min.js]
//   --root: the folder with the game's files (this repository by default)
//   --out: where the screenshots and report.md go
//   --wait: seconds a step may take (60)
//   --three: a local copy of three.js, for machines that cannot reach the CDN
// The game's statistics are held back, so the check is never counted as a player.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const http = require('http');

const arg = {};
for (let i = 2; i < process.argv.length; i += 2) arg[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
const ROOT = path.resolve(arg.root || path.join(__dirname, '../..'));
const OUT = path.resolve(arg.out || 'out-check');
const WAIT = (Number(arg.wait) || 60) * 1000;   // for each step; a machine without a graphics card is slow, not broken
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const SCREENS = {
  computer: { viewport: { width: 1280, height: 720 } },
  phone: { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true },
};

function serve() {
  const srv = http.createServer((q, r) => {
    let f = path.join(ROOT, path.normalize(decodeURIComponent(q.url.split('?')[0])));
    if (f.endsWith(path.sep)) f += 'index.html';
    if (!f.startsWith(ROOT + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(r);
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok(srv)));
}

// one visit; returns what went wrong, or an empty list
async function visit(browser, base, who, screen) {
  const wrong = [], ctx = await browser.newContext(SCREENS[screen]), page = await ctx.newPage();
  let counted = false;
  page.on('pageerror', (e) => wrong.push('script error: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && m.text().includes('THREE.')) wrong.push('graphics error: ' + m.text().slice(0, 300)); });
  page.on('response', (r) => { if (r.url().startsWith(base) && r.status() >= 400) wrong.push('missing file: ' + r.url().slice(base.length)); });
  await page.route('**/*', (r) => {
    const u = r.request().url();
    if (u.startsWith(base)) return r.continue();
    if (u.includes('three.min.js')) return arg.three ? r.fulfill({ body: fs.readFileSync(arg.three), contentType: 'text/javascript' }) : r.continue();
    if (u.includes('supabase')) { if ((r.request().postData() || '').includes('"visit"')) counted = true; return r.abort(); }
    return u.includes('fonts.g') && !arg.three ? r.continue() : r.abort();
  });
  if (who === 'returning') await page.addInitScript(() => { if (!localStorage.getItem('cog-meta')) { localStorage.setItem('cog-meta', JSON.stringify({ xp: 150, paint: 'arctic', trail: 'vapor', runs: 4, seen: [] })); localStorage.setItem('cog-level', JSON.stringify({ n: 2, p: { wide: 1, magnet: 1 }, t: 0, pend: 0, seen: ['open'] })); } });
  const shown = (id) => page.waitForFunction((i) => { const e = document.getElementById(i); return e && !e.hidden && !document.documentElement.classList.contains('first'); }, id, { timeout: WAIT });
  // waits for a step; once something has gone wrong it gets 20 s more, enough to see whether the game starts all the same
  const step = async (name, p) => {
    let on = true;
    const thrown = (async () => { let left = 80; while (on) { if (wrong.length && !left--) return 'thrown'; await new Promise((f) => setTimeout(f, 250)); } })();
    const r = await Promise.race([p.then(() => 'ok', (e) => e.message.split('\n')[0]), thrown]);
    on = false;
    if (r !== 'ok') { wrong.push(name); throw new Error('stop'); }
  };
  try {
    await step('the page did not load', page.goto(base + '/', { waitUntil: 'load', timeout: WAIT }));
    if (who === 'returning') {
      await step('the first screen did not appear', shown('home'));
      await step('the Play button did not work', page.click('#start', { timeout: WAIT }));
    }
    // the scene plays in real time, so a slow machine skips it like a player can
    else await step('the opening scene did not start or could not be skipped', page.click('#eSkip', { timeout: WAIT }));
    await step(who === 'first' ? 'level 1 did not start' : 'the flight did not start', shown('hud'));
    // flying: the readings keep changing
    await step('the plane did not move', page.evaluate((ms) => new Promise((ok, no) => {
      const seen = new Set(), t0 = Date.now(), read = () => ['gAlt', 'gSpd', 'gTime', 'mDist'].map((i) => (document.getElementById(i) || {}).textContent).join();
      const h = setInterval(() => {
        seen.add(read());
        if (seen.size >= 8 && Date.now() - t0 > 5000) { clearInterval(h); ok(); }
        else if (Date.now() - t0 > ms) { clearInterval(h); no(new Error('still')); }
      }, 200);
    }), WAIT));
    await step('the visit was not counted', (async () => { const t0 = Date.now(); while (!counted) { if (Date.now() - t0 > 20000) throw new Error('no count'); await new Promise((f) => setTimeout(f, 250)); } })());
  } catch (e) { if (e.message !== 'stop') wrong.push(e.message.split('\n')[0]); }
  await page.screenshot({ path: path.join(OUT, who + '-' + screen + '.jpg'), type: 'jpeg', quality: 80, timeout: 20000 }).catch(() => {});
  await ctx.close();
  return [...new Set(wrong)];
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = await serve(), base = 'http://127.0.0.1:' + srv.address().port;
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const lines = [];
  let bad = 0;
  for (const who of ['first', 'returning']) {
    // both screens at once; a failure gets a second try, so a network hiccup does not raise the alarm
    const res = await Promise.all(Object.keys(SCREENS).map(async (screen) => {
      const one = await visit(browser, base, who, screen);
      const two = one.length ? await visit(browser, base, who, screen) : [];
      return { screen, wrong: two, once: one.length && !two.length ? one : null };
    }));
    for (const { screen, wrong, once } of res) {
      const name = (who === 'first' ? 'First-time visitor' : 'Returning player') + ', ' + screen;
      if (wrong.length) bad++;
      lines.push('- ' + (wrong.length ? '**Broken:** ' : 'OK: ') + name + (wrong.length ? ': ' + wrong.join('; ') : '') + (once ? ' (failed on the first try: ' + once.join('; ') + ')' : ''));
    }
  }
  await browser.close();
  srv.close();
  const text = lines.join('\n') + '\n';
  fs.writeFileSync(path.join(OUT, 'report.md'), text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '### Does the game start?\n\n' + text);
  console.log(text + (bad ? 'The game does not start for everyone.' : 'The game starts.'));
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
