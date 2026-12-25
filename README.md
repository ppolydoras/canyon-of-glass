# Canyon of Glass

A flying game in the browser: one endless run through a procedurally built city of skyscrapers, chasing gates through changing light and weather.

Play it at https://canyonofglass.com/

## How a run works

- **Gates.** Thread them to buy time. Dead centre is a *Perfect*, and every Perfect in a row plays the next note of a melody. Each sector of 8 gates starts above the roofs and dives deeper into the canyons, then climbs back out.
- **Rush events.** Every sector peaks in one: Golden Rush, Overdrive, Rotor Alley, Low Pass, Cache Storm, Pacer Duel (race a ghost of yourself) or Chrono Crunch.
- **Loot caches and gold rings.** Grab them and a reel rolls a reward: Common, Rare, Epic or Legendary.
- **Upgrades.** After your fourth gate, then after every sector, you pick 1 of 3 (Magnet, Razor Edge, Golden Eye, Second Chance and more). They last for the run.
- **Crashes rewind time**, at the cost of a few seconds. Run out of clock and you get a 5-second **last gasp**: make the next gate and you are back in.
- **Stunts** pay points and a call-out: *Under the bridge* (below one of the 92 skybridges, pink on the map; closer to the deck pays more), *Through the gap* (between walls at most 36 m apart; narrow and long pays more) and *Street skim*, *River skim* or *Park skim* (below 15 m, or 18 m on a phone, for more than a second). They never add seconds. The best one can be the run's replay clip.
- **The story**, told over the radio, on the city's signs and in races against Pilot 2, a robot. Every finished normal run moves it on by one step; all five chapters are in the game, each under its own sky, and the last one ends with a scene that plays by itself. A switch in the menu turns the radio off, and then the story waits. The lines are in `CHAPTERS` in `game.js`, and how Pilot 2 races is in `RACES`. The Daily Run, races with friends and free flight have no story.
- **Free flight:** the button beside Fly. The whole city with no clock and no gates, for practice and for looking around. A crash only rewinds, the sky changes every two minutes, and the edge of the city turns you round. It ends from the pause screen and counts for no record, rank, contract or streak.
- **Daily Run:** one route a day, the same for everyone, changing at your own midnight. Your first attempt is the official one; share it as a grid of gates (◆ Perfect, ● gate, ○ clipped, ✕ missed). From Daily Run #28 (1 January 2027) the first three gates are straight ahead and the first upgrade comes after the fourth gate, as in a normal run, and stunts count; earlier days keep the rules they were flown with.
- **Friend leagues:** pick a nickname, start a league and send the invite link. You see each other's Daily Run scores and can race a friend's recorded ghost on the same route. No accounts: each device signs in anonymously to the game's Supabase database (setup in `supabase/schema.sql`).
- **Replay clips:** the end screen replays your run's best moment (a razor shave, a Perfect streak, a clutch save) in slow motion and records it as a video you can share or save.
- **Between runs:** XP and ranks unlock new upgrades, paints and wingtip trails. Three daily contracts keep a streak going.

## Controls

**Keyboard:** S / ↓ pull up · W / ↑ push down · A D / ← → bank · Shift afterburner · Space airbrake (tighter turns) · F focus (slow time) · 1 2 3 pick an upgrade · H flight help on or off · P pause · M mute · I swap pitch direction

**Flight help** levels the plane, brakes in hard turns and steers you away from walls. Phones always have it. On a keyboard it is off until you turn it on with H or the switch on the start screen, and it never steers against a key you are holding.

**Finding the way:** the marker slides along the street ahead of you and settles on the gate. Its label says which way the next corner turns and how far it is, and yellow arrows hang at the corner.

**Phone:** drag anywhere to steer. Let go and the plane levels out and lines up with the street. A hard turn brakes by itself, and a guardian slows time and steers you away from walls and helicopters. BOOST and BRAKE sit under the left thumb. Choose "Tilt phone" on the start screen to steer by tilting; on iPhone, Safari asks for motion access when you tap Fly.

## Files

- `index.html`: the page and its markup. It loads three.js r128 from cdnjs.
- `style.css`: all styles.
- `move.js`: takes visitors and their saved progress from the old address (GitHub Pages) to canyonofglass.com. It does nothing until `MOVED` in its first lines is set to `true`; do that only when the game works at the new address.
- `404.html` and `_redirects`: the page for wrong links, and the rule that sends `canyonofglass.com/canyon-of-glass/…` to the same page without that folder. Cloudflare Pages publishes `main` at canyonofglass.com; GitHub Pages must stay on, because it serves the old address.
- `game.js`: the game. The posters on the billboards are drawn in code: change the list in `drawPosters` to change the city's adverts.
- `stats.html`: the play statistics page (totals only), at https://canyonofglass.com/stats.html
- `manifest.webmanifest`, `icon.svg`, `icon-*.png`: install to home screen.
- `og.jpg`: the picture shown when a link to the game is shared.
- `presskit.html` and `press/`: the press kit (facts, trailer, screenshots, key art) at https://canyonofglass.com/presskit.html
- `tools/portal-zip.sh`: builds the zip to upload to itch.io, Newgrounds and Game Jolt (players there are credited to the portal on the stats page).
- `kit.html`: today's post kit (video and captions), made by the Daily content workflow.
- `tools/factory/`: the scripts that film the Daily Run, post it, write the weekly report, and check that the game starts.
- `supabase/schema.sql`: the database for leagues, ghosts and statistics. Run it in the Supabase SQL Editor; running it again is safe.
- `supabase/pilots.sql`: the database for pilot numbers (see below). Run it after `schema.sql`; running it again keeps every number and name.

Progress is saved in the browser's local storage. A first visit opens straight into a dive; open the game in a private window to see it again.

## Testing switches

Add these to the address, for example `index.html?debug`:

- `?debug`: an overlay with frame rate, slowest frames, load time, render size and graphics chip, plus a Copy report button.
- `?menu`: skip the opening dive and show the menu.
- `?fps=N`: frame-rate cap. Touch screens default to 60; `?fps=0` removes the cap.
- `?ref=NAME`: tags where a visitor came from (for example `?ref=reddit`), shown on the stats page. The game's own share links tag themselves (`daily`, `invite`, `clip`), and the installed app opens with `?ref=app`.

## Does the game start?

On every push the **Check the game** workflow (`.github/workflows/check-game.yml`) opens the game in a real browser as a first-time visitor and as a returning player, each on a computer and on a phone screen (`tools/factory/check-game.js`). It fails on a script error, a missing file, a flight that does not start or move, or a visit that is not counted. The check itself is never counted as a player.

If the version on `main` fails, the workflow opens an issue that mentions the owner, so GitHub emails it, and closes the issue when a later version passes. It raises the alarm; it does not stop a version from going live. To check before that, push to a branch first: the check runs there too.

To run it by hand: `cd tools/factory && npm ci && npx playwright install chromium && cd ../.. && node tools/factory/check-game.js`. It leaves screenshots and a report in `out-check/`.

## Pilot numbers

A player who finishes the story can tap for a pilot number (the first one is Pilot 3) and, with a second yes, have a nickname shown on the closing card of one daily Short: "Pilot 14, Maria, finished the story." The number and the name live in the table `pilots` (`supabase/pilots.sql`); players can only reach their own row, and only through its functions.

Nothing is shown before the owner approves it. In the Supabase Table Editor, open `pilots`:

- **A name is waiting** when a row has a `nick` and no tick. Set `approved` to true, or `refused` to true: then the player is asked for another name. An approved name gets the next free day by itself (`short_day`, the number of that Daily Run), one name a day. Refuse full names, insults and anything that gives the ending away.
- **A Short has to go** when `remove_day` has a number: the player wants the name removed, but that day's Short is already out. Delete the Short on YouTube and the release `daily-<number>` here, then set `remove_day` to NULL.
- **A day's Short failed?** Set `approved` to false and then to true again: the name gets a new day.

The daily reminder on GitHub says how many names wait and how many Shorts have to go. It never shows a name, because issues and logs here are public. `tools/factory/pilots.js` reads the day's name while the Short is filmed; try a name on the card with `node tools/factory/make-daily.js --pilot 14,Maria`.

## Automated distribution

Every day the **Daily content** workflow (`.github/workflows/daily-content.yml`) films today's Daily Run on autopilot (`tools/factory/make-daily.js`, using the game's `?film` mode), publishes the video, a thumbnail and captions as a release, posts them to the game's own accounts and uploads the video to the game's YouTube channel as a Short. Six formats take turns by the day's number (day ÷ 6 leaves 0: ghost duel, 1: one take, 2: stunt reel, 3: route, 4: pilot's view, 5: crash and rewind). **One take** (about 19 s) is a single unbroken flight down the avenues 8 m above the traffic, turning at crossings and climbing a little through the banked corners, filmed by one camera that circles the jet the whole way with no cuts, under a running REC counter. The **route** (15 s) flies the Daily Run with cinematic cameras. The **pilot's view** (18 s) is the same route as a player sees it, with the score, speed, gate grades and pop-ups on screen and a stretch on the nose camera under afterburner. **Crash and rewind** (about 18 s) flies two stunts wrong first, the skybridge 2.5 m too high and the gap between two towers with the wings level, shows the explosion and the game's own rewind, then flies them right. The **ghost duel** (18 s) races the route against a ghost, the way a league race does: the jet first flies the route unseen in a lane to one side with the afterburner lit early, the game's flight recorder keeps that run, and the film flies the route again in the other lane against it, with the gap in seconds on screen, a camera that follows whoever leads, and who won at the end. The **stunt reel** (about 20 s) is four set pieces: the jet dives under a skybridge, skims an avenue 3.5 m off the road, flies a knife edge 4 m from a tower's glass and turns through the gap between two towers, each filmed from a camera placed where it passes and then replayed in slow motion from another angle. Every stunt flies a fixed line built from the city's own buildings and checked against all of them, wingtips and fin included; the day picks which bridge, street, tower and gap. Each day's film also has its own look (Clear Noon, Golden Hour, Neon Night, Thunder or First Light), named in the title, and the route films change camera style (chase, three-quarter or drone). Films never count in the play statistics. The same day always gives the same film. Films carry the game's own sound and music, recorded on the film's clock so they match the pictures exactly. The newest kit, with a Copy button per caption, is at https://canyonofglass.com/kit.html, for the platforms that are posted by hand (TikTok, Instagram, and YouTube until its upload is set up). Run it any time from the repository's **Actions** tab: **Daily content → Run workflow**. GitHub often starts scheduled runs hours late and sometimes skips them, so the workflow is scheduled five times a day (05:17, 09:17, 13:17, 17:17 and 21:17 UTC): the first run of a UTC day makes that day's kit, and later runs only make sure its Short reached YouTube, retrying a failed upload. A run by hand always films again. GitHub switches off scheduled workflows in a public repository after 60 days without activity; switch it back on from the Actions tab.

Each channel switches on when its secrets exist (repository **Settings → Secrets and variables → Actions → New repository secret**):

| Channel | Secrets | Where to get them |
|---|---|---|
| Discord | `DISCORD_WEBHOOK_URL` | Server Settings → Integrations → Webhooks → New Webhook, pick the channel, Copy Webhook URL |
| Telegram | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | @BotFather → /newbot gives the token; add the bot to the channel as an admin; the chat id is `@channelname` |
| Mastodon | `MASTODON_URL`, `MASTODON_TOKEN` | Preferences → Development → New application with `write:media` and `write:statuses`; the URL is the server, e.g. `https://mastodon.social`. Mark the profile as an automated account |
| Bluesky | `BLUESKY_HANDLE`, `BLUESKY_APP_PASSWORD` | Settings → Privacy and security → App passwords. Say in the bio that posts are automated |

The **Weekly report** workflow sends last week's statistics privately to the owner on Mondays: `DISCORD_REPORT_WEBHOOK_URL` (a webhook of a private channel) and/or `TELEGRAM_REPORT_CHAT_ID` (your own chat with the bot; send it a message, then find the id at `https://api.telegram.org/bot<token>/getUpdates`).

### The main video

The channel's main video (16:9, 2:20) is the film format `main`, rendered by hand: `node tools/factory/make-daily.js --format main --size 1920x1080 --no-end --maxrate 9000k --day 21 --out out-main`. It opens cold on two stunts, then the title, five chapters with one format each on a day-to-night arc of looks (one take at first light, the pilot's view at noon, crash and rewind at golden hour, the Daily Run raced against a ghost in a thunderstorm, the stunt reel at night) and an outro with room for YouTube's end screen. The music runs on under the cuts; a chapter card opens each chapter and a bar along the bottom shows the chapters and where the video is. Chapters for the description: 0:00 Opening, 0:16 The city, 0:40 How it plays, 1:05 Crash? Rewind, 1:20 The Daily Run, 1:45 Stunts, 2:05 Play it free. A second, 1:30 cut is the format `cut` (same command with `--format cut`): its first week's retention showed half the viewers leaving during the first video's slow title shot, so the cut puts the title over the cold open, keeps one idea per chapter with light labels, and says where to play from 0:08. Chapters: 0:00 Opening, 0:08 The city, 0:22 How it plays, 0:38 Crash? Rewind, 0:46 The Daily Run, 1:01 Stunts, 1:16 Play it free.

### The story video

The video that follows the story (16:9, 1:21) has its own script, also run by hand: `node tools/factory/make-story.js --out out-story`. The scenes are in `tools/factory/story-film.js`; the script puts them inside its own copy of `game.js`, so the live game never carries them. Look at single pictures with `--stills 1.5,8,22 --size 960x540`, at a part with `--from 10 --to 22`, and at the sound alone with `--sound-only`. The thumbnail is `--stills 1.5 --size 1280x720 --opts '{"thumb":[-9,2.6,15,0,3.2,1,40]}'`.

It starts in the middle of a race, shows the title at 0:05, and says where to play from 0:10. The story stops at the gap of the last race: nothing after it is ever shown. Chapters for the description: 0:00 This jet has no pilot, 0:10 Race Pilot 2, 0:22 You get another try, 0:36 Night, 0:47 The storm and the last race, 1:08 Play it free. The last 12 seconds are calm, with room for YouTube's end screen.

### YouTube uploads

`tools/factory/youtube.js` uploads the day's video to the game's own channel with the YouTube title, description and tags from the post kit, in the Gaming category and declared not made for kids. A vertical clip under 3 minutes is a Short. It looks at the channel's newest uploads first and skips a day already there (a Short uploaded by hand counts, if its title names the Daily Run, e.g. `Daily Run #12`), so running the workflow again never uploads twice. Running it by hand offers **public**, **private** (to test) or **skip**.

A Short that is not a Daily Run goes up with the **Post a Short** workflow (`.github/workflows/post-short.yml`), by hand only. Its title, description and optional publish time are in `tools/factory/shorts.json`, and its video is `tools/factory/shorts/<name>.mp4` on the branch it is run from (not on `main`, which is the live site) or `<name>.mp4` on the release named there. With a publish time still ahead, YouTube holds it as private and makes it public then. The same title is never uploaded twice. A 16:9 video goes up the same way: give its entry `"wide": true` and put `<name>.jpg` next to the video as its thumbnail.

Set it up once, signed in with the Google account that owns the channel:

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project and enable **YouTube Data API v3**.
2. Set up the OAuth consent screen as **External**, then press **Publish app** so its status is **In production**. An app left in Testing loses its sign-in after 7 days. Google calls the app unverified when you sign in; that is fine for your own channel.
3. Create an OAuth client of type **Web application** with the authorised redirect URI `https://developers.google.com/oauthplayground`.
4. In the [OAuth 2.0 Playground](https://developers.google.com/oauthplayground), open the gear, tick **Use your own OAuth credentials** and enter the client ID and secret. In Step 1 enter the scopes `https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly`, press **Authorize APIs** and sign in, choosing the channel if asked. In Step 2 press **Exchange authorization code for tokens** and copy the refresh token.
5. Save the repository secrets `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` and `YOUTUBE_REFRESH_TOKEN`.

Three things to know:

- Uploads from an API project that has not passed YouTube's audit are locked as private. The step says so in its log when that happens. Apply with the [YouTube API Services audit form](https://support.google.com/youtube/contact/yt_api_form), describing a script that uploads one video a day to your own channel, with no other users.
- The API can't set a Short's related video or pin a comment: do those in YouTube Studio.
- If the sign-in fails with `invalid_grant`, the refresh token has expired or been revoked (changing the Google password does this): make a new one with step 4.

Posting into communities (Reddit, Hacker News, Product Hunt) is never automated: their rules forbid it.

## Privacy

The page for players is [privacy.html](https://canyonofglass.com/privacy.html); its old address, https://ppolydoras.github.io/canyon-of-glass/privacy.html, is also the privacy policy address on the Google sign-in screen for YouTube uploads.

The game collects two kinds of anonymous play statistics. Both stop if the player says no, and a browser's Global Privacy Control counts as a no.

- **Daily totals, from every player who has not said no.** Counters only, added up per day: visits (by channel tag, phone or computer), runs started (by kind), runs finished (by length band and the sector reached), shares, installs, and where sessions ended. They carry no ID of any kind, nothing is stored on the device for them, and no visit is ever stored as a row of its own: each one only adds 1 to a total for the day.
- **Detailed statistics, only after a yes.** A random id for the device (not the sign-in id), a session id, the channel tag, and events such as runs started and finished, shares, installs and where a session ended. This is what shows how many players come back. The device id is created only when the player says yes, and deleted when they turn statistics off.

No names, no locations, no ads, no tracking across sites. Before an answer, nothing about statistics is kept on the device except the answer itself and how many times the question was shown. The question appears at the top of the menu on up to three visits; after that it stays in the hangar, where players can switch statistics on or off at any time. The stats page and the weekly report show totals only.

Each run has a seed that rebuilds the same route, gates and events on any device, and the whole flight is recorded for ghosts and replays (see the implementation plan).
