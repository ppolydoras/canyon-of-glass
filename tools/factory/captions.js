// Captions for each platform, by Daily Run number. Every link carries a channel tag (?ref=) for the stats page.
// Public posts never name players.
const URL = 'https://ppolydoras.github.io/canyon-of-glass/';
const EPOCH = Date.UTC(2026, 11, 5); // Daily Run #1

// Day N is the date (in the time zone of the machine running this) minus 5 Dec 2026, plus 1, as in the game.
function dailyNum(d) {
  d = d || new Date();
  return Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - EPOCH) / 864e5) + 1;
}

const HOOKS = [
  'One route. Everyone flies the same one today.',
  'Thread the gates. Shave the glass.',
  'Dead centre of the gate is a Perfect. Can you hold it?',
  'A new canyon of glass every day.',
  'How close can you fly to the towers?',
  'Today’s route has a corner that eats beginners.',
  'Fly it once for real. Practise as much as you like.',
];
// the pilot's view's hooks: the route as a player sees it
const PILOT_HOOKS = [
  'This is what playing it looks like.',
  'Today’s route from the pilot’s seat.',
  'Score, gates and close shaves, as a player sees them.',
  'Could you hold a Perfect streak like this?',
];
// one take's hooks: one unbroken flight at street level
const TAKE_HOOKS = [
  'One take. No cuts. Eight metres above the traffic.',
  'Street level, 540 km/h, one camera, no cuts.',
  'Down the avenues at street level, one camera all the way.',
];
// the ghost duel's hooks: a race against a recorded run
const DUEL_HOOKS = [
  'Race a friend’s run, side by side.',
  'Same route, two jets, one of them a ghost.',
  'Every run you fly becomes a ghost to beat.',
  'Can you catch the ghost before the gate?',
];
// crash and rewind's hooks: a stunt flown wrong, rewound, flown right
const CRASH_HOOKS = [
  'Too high for the skybridge. Rewind.',
  'Crash, rewind, try again. That is the whole game.',
  'Wings level in the gap? Rewind.',
  'Every crash rewinds. Nobody has to know.',
];
// the stunt reel's hooks: what the stunts in it are
const STUNT_HOOKS = [
  'Under the skybridge, down to the street, along the glass.',
  'Three metres under the skybridge at 540 km/h.',
  'Knife edge, four metres from the glass.',
  'Through the gap between two towers, wings vertical.',
  'Four stunts, one city of glass.',
];
const TAGS = '#indiegame #browsergame #flightgame #dailychallenge';

// the film's format by day, the same rule as filmPlan in game.js: four formats in turn by the day's number
const formatOf = (day) => ['duel', 'take', 'stunts', 'route', 'pilot', 'crash'][day % 6];

// a Short's title, at most 100 characters: the hook, what it is, the series
function ytTitle(hook, day, name) {
  const t = `${hook} · Free browser game · Daily Run #${day} #shorts`;
  return t.length <= 100 ? t : `Free browser game · Daily Run #${day}${name} #shorts`;
}

// look: the name of the day's film look (light and weather), as the game reports it, e.g. 'Neon Night'
// fmt: the film's format ('route' or 'stunts'), as the game reports it; by default the day's own
function captions(day, date, look, fmt) {
  fmt = fmt || formatOf(day);
  const pick = (list) => list[Math.floor(day / 6) % list.length];
  const hook = fmt === 'stunts' ? pick(STUNT_HOOKS) : fmt === 'pilot' ? pick(PILOT_HOOKS) : fmt === 'crash' ? pick(CRASH_HOOKS) : fmt === 'duel' ? pick(DUEL_HOOKS) : fmt === 'take' ? pick(TAKE_HOOKS) : HOOKS[(day - 1) % HOOKS.length];
  // Saturday posts join #ScreenshotSaturday, a feed many players and developers follow
  const sat = (date || new Date()).getDay() === 6 ? ' #ScreenshotSaturday' : '';
  const link = (ref) => URL + '?ref=' + ref;
  const name = look ? ` · ${look}` : '';
  return {
    day,
    hook,
    look: look || '',
    fmt,
    title: 'Daily Run #' + day + name,
    tiktok: { text: `${hook} Daily Run #${day} of Canyon of Glass, free in your browser. Link in bio. ${TAGS} #gaming${sat}`, bioLink: link('tiktok') },
    instagram: { text: `${hook}\n\nDaily Run #${day} of Canyon of Glass: the same route for everyone today. Free, in your browser. Link in bio.\n\n${TAGS} #gamedev`, bioLink: link('ig') },
    // Shorts can't hold clickable links (YouTube's rule), so the description points to the channel page and the Short's
    // related video, where the link is clickable; the address stays in the text for anyone who types it
    // Shorts viewers do not tap the related video (none did in the first week), so the title says what this is, and the
    // description points to the channel page, whose link is clickable; "Daily Run #N" stays in the title for youtube.js
    youtube: { title: ytTitle(hook, day, name), description: `${hook} A free browser game, no download or account. Tap the channel name: the link to play is on the channel page.\n\n${link('yt')}\n\n${TAGS}` },
    bluesky: { text: `${hook} Daily Run #${day} is live: ${link('bsky')}${sat}`, link: link('bsky') },
    mastodon: { text: `${hook} Daily Run #${day} is live, free in your browser: ${link('masto')}\n\n#IndieGame #BrowserGame #GameDev${sat}` },
    discord: { text: `**Daily Run #${day}**${look ? ` (${look})` : ''} is live. ${hook}\n${link('discord')}` },
    telegram: { text: `Daily Run #${day}${look ? ` (${look})` : ''} is live. ${hook}\n${link('tg')}` },
  };
}

module.exports = { URL, dailyNum, captions, formatOf };
