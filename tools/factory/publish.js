#!/usr/bin/env node
// Posts the newest post kit (from make-daily.js) to the game's own accounts. Each channel runs only when its
// secrets are set, so channels can be switched on one at a time. Never posts into other people's communities.
//
// usage: node tools/factory/publish.js [out] [--dry-run]
// secrets (environment variables; in GitHub: Settings > Secrets and variables > Actions):
//   DISCORD_WEBHOOK_URL                    a webhook of the game's Discord channel
//   TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID   a bot that is an admin of the game's Telegram channel
//   MASTODON_URL, MASTODON_TOKEN           e.g. https://mastodon.social and an access token with write:media, write:statuses
//   BLUESKY_HANDLE, BLUESKY_APP_PASSWORD   the game's Bluesky account and an app password (BLUESKY_SERVICE if not bsky.social)
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const DRY = args.includes('--dry-run');
const out = path.resolve(args.find((a) => !a.startsWith('--')) || 'out');
const { base } = JSON.parse(fs.readFileSync(path.join(out, 'latest.json'), 'utf8'));
const cap = JSON.parse(fs.readFileSync(path.join(out, base + '.json'), 'utf8'));
const video = path.join(out, base + '.mp4');
const thumb = path.join(out, base + '.jpg');
const env = process.env;
const file = (p, type) => new Blob([fs.readFileSync(p)], { type });

async function ok(res, what) {
  const text = await res.text();
  if (!res.ok) throw new Error(`${what}: HTTP ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

const channels = {
  async discord() {
    const fd = new FormData();
    fd.append('payload_json', JSON.stringify({ content: cap.discord.text }));
    fd.append('files[0]', file(video, 'video/mp4'), base + '.mp4');
    await ok(await fetch(env.DISCORD_WEBHOOK_URL, { method: 'POST', body: fd }), 'Discord');
  },
  async telegram() {
    const fd = new FormData();
    fd.append('chat_id', env.TELEGRAM_CHAT_ID);
    fd.append('caption', cap.telegram.text);
    fd.append('supports_streaming', 'true');
    fd.append('video', file(video, 'video/mp4'), base + '.mp4');
    await ok(await fetch(`${env.TELEGRAM_API || 'https://api.telegram.org'}/bot${env.TELEGRAM_BOT_TOKEN}/sendVideo`, { method: 'POST', body: fd }), 'Telegram');
  },
  async mastodon() {
    const host = env.MASTODON_URL.replace(/\/$/, '');
    const auth = { Authorization: 'Bearer ' + env.MASTODON_TOKEN };
    const fd = new FormData();
    fd.append('file', file(video, 'video/mp4'), base + '.mp4');
    fd.append('description', 'A jet flying today’s Daily Run route between glass skyscrapers.');
    let media = await ok(await fetch(host + '/api/v2/media', { method: 'POST', headers: auth, body: fd }), 'Mastodon upload');
    for (let i = 0; i < 30 && !media.url; i++) {   // videos are processed after upload
      await new Promise((r) => setTimeout(r, 2000));
      media = await ok(await fetch(host + '/api/v1/media/' + media.id, { headers: auth }), 'Mastodon processing');
    }
    await ok(await fetch(host + '/api/v1/statuses', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: cap.mastodon.text, media_ids: [media.id], visibility: 'public' }) }), 'Mastodon post');
  },
  async bluesky() {
    // a link card with the thumbnail; the link in the text is made clickable with a facet (byte offsets)
    const svc = (env.BLUESKY_SERVICE || 'https://bsky.social').replace(/\/$/, '');
    const s = await ok(await fetch(svc + '/xrpc/com.atproto.server.createSession', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: env.BLUESKY_HANDLE, password: env.BLUESKY_APP_PASSWORD }) }), 'Bluesky sign-in');
    const auth = { Authorization: 'Bearer ' + s.accessJwt };
    const blob = await ok(await fetch(svc + '/xrpc/com.atproto.repo.uploadBlob', { method: 'POST', headers: { ...auth, 'Content-Type': 'image/jpeg' },
      body: fs.readFileSync(thumb) }), 'Bluesky image');
    const text = cap.bluesky.text, at = text.indexOf(cap.bluesky.link);
    const start = Buffer.byteLength(text.slice(0, at)), end = start + Buffer.byteLength(cap.bluesky.link);
    const record = {
      $type: 'app.bsky.feed.post', text, createdAt: new Date().toISOString(), langs: ['en'],
      facets: [{ index: { byteStart: start, byteEnd: end }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: cap.bluesky.link }] }],
      embed: { $type: 'app.bsky.embed.external', external: { uri: cap.bluesky.link, title: 'Canyon of Glass · ' + cap.title,
        description: 'One route for everyone today. Free, in your browser.', thumb: blob.blob } },
    };
    await ok(await fetch(svc + '/xrpc/com.atproto.repo.createRecord', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ repo: s.did, collection: 'app.bsky.feed.post', record }) }), 'Bluesky post');
  },
};
const needs = {
  discord: ['DISCORD_WEBHOOK_URL'], telegram: ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'],
  mastodon: ['MASTODON_URL', 'MASTODON_TOKEN'], bluesky: ['BLUESKY_HANDLE', 'BLUESKY_APP_PASSWORD'],
};

(async () => {
  let failed = 0;
  console.log(`post kit: ${base} (video ${(fs.statSync(video).size / 1048576).toFixed(1)} MB)`);
  for (const [name, post] of Object.entries(channels)) {
    const missing = needs[name].filter((k) => !env[k]);
    if (missing.length) { console.log(`- ${name}: skipped (no ${missing.join(', ')})`); continue; }
    if (DRY) { console.log(`- ${name}: would post: ${JSON.stringify(cap[name].text).slice(0, 120)}`); continue; }
    try { await post(); console.log(`- ${name}: posted`); } catch (e) { failed++; console.log(`- ${name}: FAILED ${e.message}`); }
  }
  if (failed) process.exit(1);
})();
