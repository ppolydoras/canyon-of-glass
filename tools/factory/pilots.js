#!/usr/bin/env node
// Players who finished the story and asked to have their name in a daily Short (supabase/pilots.sql).
//   short(day): the approved name of that day's Short, { no, nick }, or null
//   node tools/factory/pilots.js todo: what waits for the owner, as lines for the daily reminder
// This repository, its issues and its logs are public, so nothing here ever prints a name. When the database cannot be
// reached or is not set up yet, the Short is made without a name and the reminder says nothing.
const fs = require('fs');
const path = require('path');

const game = fs.readFileSync(path.resolve(__dirname, '../../game.js'), 'utf8');
const URL = (game.match(/SB_URL='([^']+)'/) || [])[1];
const KEY = (game.match(/SB_KEY='([^']+)'/) || [])[1];   // the game's own public key

async function call(fn, body) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(`${process.env.PILOTS_URL || URL}/rest/v1/rpc/${fn}`, {
        method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}), signal: AbortSignal.timeout(15000),
      });
      if (r.ok) return await r.json();
      if (r.status < 500) { console.error(`pilots: ${fn} answered ${r.status}`); return null; }
    } catch (e) { if (i === 2) console.error(`pilots: ${fn} failed: ${e.name}`); }
    await new Promise((done) => setTimeout(done, 2000 * (i + 1)));
  }
  return null;
}

// the same rules as in the database, checked again before a name goes into a video
function clean(p) {
  if (!p || !Number.isInteger(p.no) || p.no < 3 || typeof p.nick !== 'string') return null;
  const nick = p.nick.trim();
  return [...nick].length >= 2 && [...nick].length <= 16 && !/[<>\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/.test(nick) ? { no: p.no, nick } : null;
}

const short = async (day) => clean(await call('pilot_short', { p_day: day }));

async function todo() {
  const t = await call('pilots_todo'), lines = [], table = `https://supabase.com/dashboard/project/${URL.split('//')[1].split('.')[0]}/editor`;
  if (t && t.waiting > 0) lines.push(`${t.waiting === 1 ? '1 pilot name is' : t.waiting + ' pilot names are'} waiting for you. Open the table "pilots" and set approved or refused to true: ${table}`);
  if (t && t.remove > 0) lines.push(`${t.remove === 1 ? '1 Short has' : t.remove + ' Shorts have'} to be deleted, because a player wants their name removed. The table "pilots" says which (remove_day): ${table}`);
  return lines;
}

module.exports = { short, todo, clean };
if (require.main === module && process.argv[2] === 'todo') todo().then((l) => { if (l.length) console.log('\n' + l.join('\n\n')); });
