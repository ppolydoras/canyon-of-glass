# Canyon of Glass

A flying game in the browser: one endless run through a procedurally built city of skyscrapers, chasing gates through changing light and weather.

Play it at https://ppolydoras.github.io/canyon-of-glass/ once GitHub Pages is on.

## How a run works

- **Gates.** Thread them to buy time. Dead centre is a *Perfect*, and every Perfect in a row plays the next note of a melody. Each sector of 8 gates starts above the roofs and dives deeper into the canyons, then climbs back out.
- **Rush events.** Every sector peaks in one: Golden Rush, Overdrive, Rotor Alley, Low Pass, Cache Storm, Pacer Duel (race a ghost of yourself) or Chrono Crunch.
- **Loot caches and gold rings.** Grab them and a reel rolls a reward: Common, Rare, Epic or Legendary.
- **Upgrades.** Between sectors you pick 1 of 3 (Magnet, Razor Edge, Golden Eye, Second Chance and more). They last for the run.
- **Crashes rewind time**, at the cost of a few seconds. Run out of clock and you get a 5-second **last gasp**: make the next gate and you are back in.
- **Daily Run:** one route a day, the same for everyone, changing at your own midnight. Your first attempt is the official one; share it as a grid of gates (◆ Perfect, ● gate, ○ clipped, ✕ missed).
- **Friend leagues:** pick a nickname, start a league and send the invite link. You see each other's Daily Run scores and can race a friend's recorded ghost on the same route. No accounts: each device signs in anonymously to the game's Supabase database (setup in `supabase/schema.sql`).
- **Replay clips:** the end screen replays your run's best moment (a razor shave, a Perfect streak, a clutch save) in slow motion and records it as a video you can share or save.
- **Between runs:** XP and ranks unlock new upgrades, paints and wingtip trails. Three daily contracts keep a streak going.

## Controls

**Keyboard:** S / ↓ pull up · W / ↑ push down · A D / ← → bank · Shift afterburner · Space airbrake (tighter turns) · F focus (slow time) · 1 2 3 pick an upgrade · P pause · M mute · I swap pitch direction

**Phone:** drag anywhere to steer. Let go and the plane levels out and lines up with the street. A hard turn brakes by itself, and a guardian slows time and steers you away from walls and helicopters. BOOST and BRAKE sit under the left thumb. Choose "Tilt phone" on the start screen to steer by tilting; on iPhone, Safari asks for motion access when you tap Fly.

## Files

- `index.html`: the page and its markup. It loads three.js r128 from cdnjs.
- `style.css`: all styles.
- `game.js`: the game.
- `stats.html`: the play statistics page (totals only), at https://ppolydoras.github.io/canyon-of-glass/stats.html
- `manifest.webmanifest`, `icon.svg`, `icon-*.png`: install to home screen.
- `og.jpg`: the picture shown when a link to the game is shared.
- `supabase/schema.sql`: the database for leagues, ghosts and statistics. Run it in the Supabase SQL Editor; running it again is safe.

Progress is saved in the browser's local storage. A first visit opens straight into a dive; open the game in a private window to see it again.

## Testing switches

Add these to the address, for example `index.html?debug`:

- `?debug`: an overlay with frame rate, slowest frames, load time, render size and graphics chip, plus a Copy report button.
- `?menu`: skip the opening dive and show the menu.
- `?fps=N`: frame-rate cap. Touch screens default to 60; `?fps=0` removes the cap.
- `?ref=NAME`: tags where a visitor came from (for example `?ref=reddit`), shown on the stats page. The game's own share links tag themselves (`daily`, `invite`, `clip`), and the installed app opens with `?ref=app`.

## Privacy

Play statistics are anonymous and opt-in: the game asks once, and a browser's Global Privacy Control counts as a no. With a yes, it sends a random id for the device (not the sign-in id), a session id, the channel tag, and events such as runs started and finished, shares, installs and where a session ended. No names or locations. Until the player answers, events stay on the device; a no deletes them. Players can switch statistics off in the hangar.

Each run has a seed that rebuilds the same route, gates and events on any device, and the whole flight is recorded for ghosts and replays (see the implementation plan).
