#!/usr/bin/env node
// The weekly report: totals from the game's anonymous statistics, sent privately to the owner, never to the public
// channels: DISCORD_REPORT_WEBHOOK_URL (a webhook of a private Discord channel) and/or TELEGRAM_BOT_TOKEN with
// TELEGRAM_REPORT_CHAT_ID (the owner's chat with the bot). Printed when neither is set.
//
// usage: node tools/factory/report.js [--days 7] [--dry-run]
const SB = 'https://wcdeouxeprnudotqxqsz.supabase.co/rest/v1/rpc/game_stats';
const KEY = 'sb_publishable_mSd0W2HIVhnnPQgvWUyY-Q_7Sy6qZeD';   // the game's public key; game_stats returns totals only
const args = process.argv.slice(2);
const DRY = args.includes('--dry-run');
const DAYS = Number(args[args.indexOf('--days') + 1]) || 7;
const env = process.env;
const pct = (a, b) => (b ? Math.round((100 * a) / b) + '%' : 'n/a');
const sum = (rows, k) => rows.reduce((a, r) => a + (r[k] || 0), 0);

(async () => {
  const res = await fetch(SB, { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_days: DAYS }) });
  if (!res.ok) throw new Error('statistics: HTTP ' + res.status);
  const s = await res.json();
  const days = s.days || [], co = s.cohorts || [], last = days[days.length - 1];
  const done = co.filter((c) => c.day < last.day);   // cohorts with a full next day
  const med = s.run_seconds_median;
  const lines = [
    `Canyon of Glass, last ${DAYS} days (to ${last.day}, UTC)`,
    `Players on an average day: ${Math.round(sum(days, 'players') / days.length)} · new players: ${sum(days, 'new_players')}`,
    `Came back the next day: ${pct(sum(done, 'next_day'), sum(done, 'new_players'))} · within 7 days: ${pct(sum(co, 'within_week'), sum(co, 'new_players'))}`,
    `Runs: ${sum(days, 'runs')} · median run: ${med == null ? 'n/a' : Math.floor(med / 60) + ':' + String(Math.round(med % 60)).padStart(2, '0')} · shares: ${sum(days, 'shares')}`,
    `Top channels: ${(s.channels || []).slice(0, 4).map((c) => `${c.channel} ${c.players} (${pct(c.returned, c.players)} back)`).join(', ') || 'none yet'}`,
    `Where sessions end: ${(s.session_ends || []).slice(0, 3).map((e) => `${e.place} ${e.sessions}`).join(', ') || 'none yet'}`,
    'Full page: https://ppolydoras.github.io/canyon-of-glass/stats.html',
  ];
  const text = lines.join('\n');
  console.log(text);
  if (DRY) return;
  if (env.DISCORD_REPORT_WEBHOOK_URL) {
    const r = await fetch(env.DISCORD_REPORT_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: '**Weekly report**\n' + text }) });
    console.log('discord:', r.ok ? 'posted' : 'FAILED ' + r.status);
  }
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_REPORT_CHAT_ID) {
    const r = await fetch(`${env.TELEGRAM_API || 'https://api.telegram.org'}/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: env.TELEGRAM_REPORT_CHAT_ID, text: 'Weekly report\n' + text }) });
    console.log('telegram:', r.ok ? 'posted' : 'FAILED ' + r.status);
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
