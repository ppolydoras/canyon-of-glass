#!/usr/bin/env node
// Every line that is spoken in the game, read from game.js: one JSON object per line, with who says it and the file it needs.
// usage: node tools/voice/lines.js [--check]     --check: only say which files are missing in voice/, or no longer needed
const fs = require('fs'), path = require('path'), ROOT = path.join(__dirname, '../..');
const src = fs.readFileSync(path.join(ROOT, 'game.js'), 'utf8');
const part = src.slice(src.indexOf('/* <spoken>'), src.indexOf('/* </spoken> */'));
const { LEVELS, TALKS, TALKS2, TALKS3, TELL, FIRED, KNOCK, CALL, AD, LINE, LASTSAY } = new Function(part + ';return {LEVELS,TALKS,TALKS2,TALKS3,TELL,FIRED,KNOCK,CALL,AD,LINE,LASTSAY};')();
const key = (t) => { let h = 2166136261; for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619); return (h >>> 0).toString(16).padStart(8, '0'); };   // the same as vKey in game.js
const out = [], add = (who, kind, t) => { const k = key(who + '|' + t); if (!out.some((o) => o.key === k)) out.push({ key: k, who, kind, text: t }); };
LEVELS.forEach((L) => { const w = L.who || 'Ines', by = L.by || {};
  for (const t of L.off || []) add(w, 'off', t);
  for (const t of L.talk || []) Array.isArray(t) ? add(t[0], 'talk', t[1]) : add(w, 'talk', t);   // [who, what]: somebody else breaks in
  for (const k of ['crash', 'up', 'end', 'lost', 'half', 'gap']) if (L[k]) add(by[k] || w, k, L[k]); });
for (const [w, T] of [['Ines', TALKS], ['Ines 2', TALKS2], ['Rosa', TALKS3]]) for (const k in T) for (const t of T[k]) add(w, k, t);
for (const k in TELL) add('Story', k, TELL[k]);
add('Ines', 'off', FIRED); add('Ines', 'off', KNOCK); add('Ines 2', 'off', KNOCK); add('Rosa', 'off', CALL); add('Halden', 'ad', AD); for (const [w, t] of LINE) add(w, 'off', t); for (const [w, t] of LASTSAY) add(w, w === 'Ines' ? 'off' : 'film', t);
if (process.argv.includes('--check')) {
  const have = fs.readdirSync(path.join(ROOT, 'voice')).filter((f) => f.endsWith('.mp3')).map((f) => f.slice(0, -4));
  const miss = out.filter((o) => !have.includes(o.key)), old = have.filter((k) => !out.some((o) => o.key === k));
  miss.forEach((o) => console.log('missing: ' + o.key + '  ' + o.who + ': ' + o.text)); old.forEach((k) => console.log('not needed: ' + k));
  console.log(out.length + ' lines, ' + miss.length + ' missing, ' + old.length + ' not needed'); process.exit(miss.length ? 1 : 0);
}
out.forEach((o) => console.log(JSON.stringify(o)));
