#!/usr/bin/env node
// Uploads the newest post kit's video (from make-daily.js) to the game's own YouTube channel, where a vertical clip
// under 3 minutes is a Short. Runs only when its secrets are set. Checks the channel first, so running the workflow
// again never uploads the same day twice (an upload made by hand counts too, if its title names the Daily Run).
//
// usage: node tools/factory/youtube.js [out] [--privacy public|private|unlisted|skip|check] [--dry-run]
// A Short of its own (tools/factory/shorts.json, posted by the "Post a Short" workflow) has no day: latest.json then holds
//   only { base }, its exact title is what counts as already uploaded, and youtube.publishAt in its captions, if still
//   ahead, uploads it as private for YouTube to make public at that time.
//   A 16:9 video goes the same way: "wide": true in shorts.json, and <name>.jpg next to the video is its thumbnail.
// secrets (README: "YouTube uploads"): YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET, YOUTUBE_REFRESH_TOKEN, a refresh token
//   with the youtube.upload and youtube.readonly scopes; YOUTUBE_PRIVACY instead of --privacy (default public)
// YouTube's rules: uploads from an API project that has not passed YouTube's audit are locked as private; and the
// API can neither set a Short's related video nor pin a comment, so those two stay by hand in YouTube Studio.
const fs = require('fs');
const path = require('path');

const API = 'https://www.googleapis.com';
const NEEDS = ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET', 'YOUTUBE_REFRESH_TOKEN'];
const TAGS = ['Canyon of Glass', 'browser game', 'flight game', 'indie game', 'daily challenge', 'free game'];
const PRIVACY = ['public', 'private', 'unlisted'];

async function ok(res, what) {
  const text = await res.text();
  if (!res.ok) {
    let why = text.slice(0, 300);
    try {
      const j = JSON.parse(text), e = j.error;
      why = typeof e === 'string'   // Google's sign-in replies { error, error_description }; its APIs { error: { message, errors } }
        ? e + (j.error_description ? ': ' + j.error_description : '') + (e === 'invalid_grant' ? ' (make a new refresh token: README, "YouTube uploads")' : '')
        : (e.errors && e.errors[0] && e.errors[0].reason ? e.errors[0].reason + ': ' : '') + e.message;
    } catch (_) {}
    throw new Error(`${what}: HTTP ${res.status} ${why}`);
  }
  return text ? JSON.parse(text) : null;
}

// YouTube refuses < and > in titles and descriptions, and titles over 100 characters
function texts(cap) {
  const strip = (s) => String(s).replace(/[<>]/g, '');
  let title = strip(cap.youtube.title);
  if (title.length > 100) title = strip('Free browser game · ' + cap.title + ' #shorts');
  return { title: title.slice(0, 100), description: strip(cap.youtube.description).slice(0, 5000) };
}

async function token(env) {
  const body = new URLSearchParams({ client_id: env.YOUTUBE_CLIENT_ID, client_secret: env.YOUTUBE_CLIENT_SECRET,
    refresh_token: env.YOUTUBE_REFRESH_TOKEN, grant_type: 'refresh_token' });
  const t = await ok(await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body }), 'YouTube sign-in');
  return { Authorization: 'Bearer ' + t.access_token };
}

// the channel's newest uploads (private ones too: the owner sees them), looking for this day's Daily Run or this title
async function already(auth, day, title) {
  const ch = await ok(await fetch(API + '/youtube/v3/channels?part=contentDetails&mine=true', { headers: auth }), 'YouTube channel');
  if (!ch.items || !ch.items.length) throw new Error('YouTube channel: this Google account has no channel; make the refresh token with the account (or brand account) that owns it');
  const list = ch.items[0].contentDetails.relatedPlaylists.uploads;
  const items = await ok(await fetch(API + '/youtube/v3/playlistItems?part=snippet&maxResults=25&playlistId=' + encodeURIComponent(list), { headers: auth }), 'YouTube uploads');
  const re = new RegExp('Daily Run #' + day + '(?!\\d)');
  const hit = (items.items || []).find((it) => day ? re.test(it.snippet.title) : it.snippet.title === title);
  return hit ? { id: hit.snippet.resourceId.videoId, title: hit.snippet.title } : null;
}

// how the channel's newest uploads (50 at most) are doing: id, state, publish time, length, size and the game's address in
// the description (reads only)
async function check(auth) {
  const ch = await ok(await fetch(API + '/youtube/v3/channels?part=contentDetails&mine=true', { headers: auth }), 'YouTube channel');
  const list = ch.items[0].contentDetails.relatedPlaylists.uploads;
  const items = await ok(await fetch(API + '/youtube/v3/playlistItems?part=contentDetails&maxResults=50&playlistId=' + encodeURIComponent(list), { headers: auth }), 'YouTube uploads');
  const ids = (items.items || []).map((it) => it.contentDetails.videoId).join(',');
  const v = await ok(await fetch(API + '/youtube/v3/videos?part=snippet,status,contentDetails,fileDetails,processingDetails&id=' + ids, { headers: auth }), 'YouTube videos');
  for (const x of v.items || []) {
    const st = x.status || {}, fd = x.fileDetails || {}, text = x.snippet.description || '';
    const link = [text.includes('ppolydoras.github.io') && 'OLD address', text.includes('canyonofglass.com') && 'new address'].filter(Boolean).join(' and ') || 'no address';
    console.log(`- youtube: ${x.id} | ${st.privacyStatus}${st.publishAt ? ' until ' + st.publishAt : ''} | ${st.uploadStatus}${st.failureReason || st.rejectionReason ? ' (' + (st.failureReason || st.rejectionReason) + ')' : ''} | processing ${(x.processingDetails || {}).processingStatus} | ${(x.contentDetails || {}).duration} | ${fd.fileSize || '?'} bytes | ${link} | ${text.length} characters | ${x.snippet.title}`);
  }
  return { checked: (v.items || []).length };
}

async function upload(auth, video, meta) {
  const size = fs.statSync(video).size;
  const init = await fetch(API + '/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(size), 'X-Upload-Content-Type': 'video/mp4' },
    body: JSON.stringify(meta),
  });
  if (!init.ok) await ok(init, 'YouTube upload start');
  const at = init.headers.get('location');
  if (!at) throw new Error('YouTube upload start: no upload address in the reply');
  const bytes = fs.readFileSync(video);
  for (let i = 1; ; i++) {   // the upload address takes the whole file again after a failed attempt
    try {
      const res = await fetch(at, { method: 'PUT', headers: { ...auth, 'Content-Type': 'video/mp4' }, body: bytes });
      if (res.status >= 500 && i < 3) throw new Error('HTTP ' + res.status);
      return await ok(res, 'YouTube upload');
    } catch (e) {
      if (i >= 3 || /^YouTube upload: HTTP 4/.test(e.message)) throw e;
      console.log(`- youtube: upload attempt ${i} failed (${e.message}), trying again`);
      await new Promise((r) => setTimeout(r, 5000 * i));
    }
  }
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const DRY = argv.includes('--dry-run');
  const pi = argv.indexOf('--privacy');
  const privacy = (pi >= 0 ? argv[pi + 1] : env.YOUTUBE_PRIVACY) || 'public';
  const out = path.resolve(argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--privacy') || 'out');
  if (privacy === 'skip') { console.log('- youtube: skipped (asked to)'); return { skipped: 'asked' }; }
  if (privacy === 'check') return check(await token(env));
  if (!PRIVACY.includes(privacy)) throw new Error(`YouTube: privacy must be one of ${PRIVACY.join(', ')}, skip or check (got "${privacy}")`);
  const { day, base } = JSON.parse(fs.readFileSync(path.join(out, 'latest.json'), 'utf8'));
  const cap = JSON.parse(fs.readFileSync(path.join(out, base + '.json'), 'utf8'));
  const video = path.join(out, base + '.mp4');
  const { title, description } = texts(cap);
  const meta = {
    snippet: { title, description, tags: TAGS, categoryId: '20', defaultLanguage: 'en' },   // 20: Gaming
    status: { privacyStatus: privacy, selfDeclaredMadeForKids: false, embeddable: true },
  };
  const what = day ? 'Daily Run #' + day : 'This Short', when = Date.parse(cap.youtube.publishAt || '');
  const later = privacy === 'public' && when > Date.now() + 6e4;   // YouTube takes a publish time only on a private video
  if (later) Object.assign(meta.status, { privacyStatus: 'private', publishAt: new Date(when).toISOString() });
  const missing = NEEDS.filter((k) => !env[k]);
  if (missing.length) { console.log(`- youtube: skipped (no ${missing.join(', ')})`); return { skipped: 'secrets' }; }
  if (DRY) { console.log(`- youtube: would upload ${base}.mp4 as ${privacy}${later ? ' at ' + meta.status.publishAt : ''}: ${JSON.stringify(title)}`); return { dry: meta }; }

  const auth = await token(env);
  const dup = await already(auth, day, title);
  if (dup) { console.log(`- youtube: skipped (${what} is already on the channel: https://youtube.com/shorts/${dup.id})`); return { skipped: 'uploaded', id: dup.id }; }
  const v = await upload(auth, video, meta);
  const link = (cap.wide ? 'https://www.youtube.com/watch?v=' : 'https://youtube.com/shorts/') + v.id;
  // a picture of its own (a 16:9 video has <name>.jpg next to it); YouTube takes one only from a verified channel
  let todo = 'Set its related video';
  const jpg = path.join(out, base + '.jpg');
  if (cap.wide && fs.existsSync(jpg)) {
    todo = 'Make it the channel trailer, and the related video of the Shorts';
    try {
      await ok(await fetch(API + '/upload/youtube/v3/thumbnails/set?uploadType=media&videoId=' + v.id, { method: 'POST', headers: { ...auth, 'Content-Type': 'image/jpeg' }, body: fs.readFileSync(jpg) }), 'YouTube thumbnail');
      console.log('- youtube: thumbnail set');
    } catch (e) { console.log('- youtube: no thumbnail (' + e.message + ')'); todo = 'Add its thumbnail by hand. ' + todo; }
  }
  const got = later && v.status && v.status.publishAt ? 'public at ' + v.status.publishAt : (v.status && v.status.privacyStatus) || '?';
  console.log(`- youtube: uploaded ${link} (${got})`);
  // for the reminder step: YouTube's API cannot set a Short's related video, so the workflow asks the owner to
  fs.writeFileSync(path.join(out, 'youtube.json'), JSON.stringify({ day, title, id: v.id, link, status: got, todo }));
  const notes = [`Uploaded to YouTube as ${got}: ${link}`];
  if (privacy === 'public' && !got.startsWith('public')) {
    notes.push('YouTube kept it private: uploads from an API project that has not passed YouTube\'s audit are locked as private (README: "YouTube uploads").');
    console.log('  ' + notes[1]);
  }
  notes.push('By hand in YouTube Studio: set the related video, and pin the comment.');
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, notes.map((n) => '- ' + n).join('\n') + '\n');
  return { id: v.id, privacy: got };
}

if (require.main === module) main().catch((e) => { console.log('- youtube: FAILED ' + e.message); process.exit(1); });
module.exports = { main, texts };
