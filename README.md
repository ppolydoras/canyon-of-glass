# Canyon of Glass

A flying game in the browser: one endless run through a procedurally built city of skyscrapers, chasing gates through changing light and weather.

Play it at https://ppolydoras.github.io/canyon-of-glass/ once GitHub Pages is on.

## How a run works

- **Gates.** Thread them to buy time. Dead centre is a *Perfect*, and every Perfect in a row plays the next note of a melody. Each sector of 8 gates starts above the roofs and dives deeper into the canyons, then climbs back out.
- **Rush events.** Every sector peaks in one: Golden Rush, Overdrive, Rotor Alley, Low Pass, Cache Storm, Pacer Duel (race a ghost of yourself) or Chrono Crunch.
- **Loot caches and gold rings.** Grab them and a reel rolls a reward: Common, Rare, Epic or Legendary.
- **Upgrades.** Between sectors you pick 1 of 3 (Magnet, Razor Edge, Golden Eye, Second Chance and more). They last for the run.
- **Crashes rewind time**, at the cost of a few seconds. Run out of clock and you get a 5-second **last gasp**: make the next gate and you are back in.
- **Between runs:** XP and ranks unlock new upgrades, paints and wingtip trails. Three daily contracts keep a streak going.

## Controls

**Keyboard:** S / ↓ pull up · W / ↑ push down · A D / ← → bank · Shift afterburner · Space airbrake (tighter turns) · F focus (slow time) · 1 2 3 pick an upgrade · P pause · M mute · I swap pitch direction

**Phone:** drag anywhere to steer. Let go and the plane levels out and lines up with the street. A hard turn brakes by itself, and a guardian slows time and steers you away from walls and helicopters. BOOST and BRAKE sit under the left thumb. Choose "Tilt phone" on the start screen to steer by tilting; on iPhone, Safari asks for motion access when you tap Take off.

Everything is in `index.html`; it loads three.js r128 from cdnjs. Progress is saved in the browser's local storage.
