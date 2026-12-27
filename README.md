# Polyrhythm · Prog & Fusion Drum Studio

An offline-first, static drum studio for Western fusion and progressive rock. Everything you hear is synthesized in the browser — no sample library, no loading screen, no accent DSP. The grooves are the main event: 27 hand-authored multi-bar phrases across 24 time signatures, with fills and bar-to-bar variation, one global tempo that never moves on its own, and an optional polyrhythm generator behind a **No polyrhythm** default.

## Quick start

```bash
npm install
npm run dev       # http://127.0.0.1:5173
npm test          # 34 meter, groove, tempo, JSON, MIDI and copy checks
npm run build     # type-check + static build into dist/
npm run preview   # serve the production build at http://127.0.0.1:4173
```

Open the page and press **Play**. Audio unlocks immediately — there are no samples to download or decode. Pick a **time signature** and a **groove**; the default is the two-bar 4/4 Fusion Pocket at 100 BPM.

## Design principles

- **No samples.** The drums are a compact Web Audio synthesis kit (kick, snare, cross-stick, closed/open/pedal hats, crash, ride bell, high/low toms, shaker, cowbell, claves). No WAV files ship with the app, nothing is fetched at runtime, and the first hit is available as soon as the AudioContext starts.
- **No accent processing.** There are no pitch envelopes, filter sweeps, decay cuts or accent modes. A hit's authored velocity (0.05–1) only scales its output level — and, on the snare, tiny brightness. Ghost notes are simply quieter; backbeats are simply louder.
- **One global tempo.** BPM is a single studio setting, persisted and shared by every groove and meter. Switching groove, switching meter, building a polyrhythm or editing a pattern never changes it. Only the tempo controls (slider, number, −/+, Tap) change tempo, within the single 40–220 range.
- **Multi-bar phrases, not one-bar loops.** Almost every groove is a two-bar phrase with a real fill or variation in bar 2. 9/4 and 15/8 are long single-bar phrases with the fill written in.
- **No automatic crash cymbal.** Grooves do not open with a ringing cymbal. Ride bells and open hats carry the time; the crash voice exists in the synthesizer and MIDI mapping if you add it while editing, but no built-in groove uses it.
- **Polyrhythm is opt-in.** The Polyrhythm panel defaults to **No polyrhythm**. Building a ratio loads a polyrhythm etude (the 3:4 one is a two-bar phrase); choosing **No polyrhythm** returns to your last straight groove.
- **Drums first, few controls.** Time signature, groove, Play and Tempo are the whole main screen. Pattern editing, the polyrhythm builder and the optional practice drone are collapsed panels.

## Tempo

- One global tempo: default **100 BPM**, range **40–220**, whole BPM, quarter-note beats per minute.
- Tempo is clamped and rounded only by `clampBpm`; there are no per-groove tempo fields, ranges, or swing settings in the data model.
- While playing, a tempo change applies from the next unscheduled 16th step on the AudioContext clock. Every step in a phrase is exactly `stepTicks × secondsPerTick(bpm)` apart (6 ticks × 60 / (BPM × 24) for every built-in meter).
- The tempo slider, number input, −/+ buttons and Tap tempo all write through the same `setBpm` function.

## Meters and 24-PPQN timing

`PPQN = 24`. Every built-in meter is a 16th-note grid with **6 ticks per step**. Grid steps are grouped into bars by `groups`; a groove repeats its bar layout for its authored `bars` count (1–4).

The meter picker offers 24 straight meters in three groups — **Common time**, **Odd & compound**, **16th-note riffs**. The 3:4 polyrhythm meter lives in the Polyrhythm panel instead.

| Group | Meters (steps per bar · groups) |
|---|---|
| Common time | 4/4 (16 · `4+4+4+4`) · 3/4 (12 · `4+4+4`) · 2/4 (8 · `4+4`) |
| Quarter-note odd | 5/4 — 3+2 (20 · `12+8`) · 5/4 — 2+3 (20 · `8+12`) · 6/4 — 3+3 (24 · `12+12`) · 7/4 — 4+3 (28 · `16+12`) · 9/4 — 3+3+3 (36 · `12+12+12`) |
| Eighth-note odd/compound | 5/8 — 2+3 (10 · `4+6`) · 6/8 — 3+3 (12 · `6+6`) · 7/8 — 2+2+3 (14 · `4+4+6`) · 7/8 — 3+2+2 (14 · `6+4+4`) · 9/8 — 3+3+3 (18 · `6+6+6`) · 11/8 — 3+3+3+2 (22 · `6+6+6+4`) · 12/8 — 3+3+3+3 (24 · `6+6+6+6`) · 13/8 — 3+3+3+4 (26 · `6+6+6+8`) · 15/8 — 3+3+3+3+3 (30 · `6+6+6+6+6`) |
| 16th-note riffs | 5/16 — 2+3 (5 · `2+3`) · 7/16 — 2+2+3 (7 · `2+2+3`) · 9/16 — 3+3+3 (9 · `3+3+3`) · 11/16 — 3+3+3+2 (11 · `3+3+3+2`) · 13/16 — 3+3+3+4 (13 · `3+3+3+4`) · 15/16 — 4+4+4+3 (15 · `4+4+4+3`) · 17/16 — 4+4+4+5 (17 · `4+4+4+5`) |
| Polyrhythm | 3:4 — 12 steps per bar · `4+4+4` · 3 pulses (0, 4, 8) against 4 (0, 3, 6, 9); coincidence at step 0 |

Phrase length = `bars × stepsPerCycle` steps. Duration = `steps × ticks/step × 60 / (BPM × 24)` seconds. A 2-bar 4/4 phrase is 32 steps = 192 ticks = 8 quarter beats.

**Custom meters:** the meter editor accepts grid-step groups (for example `12+8`), a pulse value (4/8/16) and cells per pulse. Every group must be a whole number of pulses, a bar can hold at most 48 steps, each pulse must divide into whole 24-PPQN ticks, and applying rebuilds a one-bar starter groove — without touching tempo.

## Groove library (27 grooves)

Every groove is validated for bar length, lane/voice matching, one hit per lane per step and velocity range. Ghost notes are authored with velocity 0.35 or lower; firm hits reach 0.95–1.0.

| Groove | Meter | Bars | Character |
|---|---|---:|---|
| **4/4 Fusion Pocket** *(default)* | 4/4 | 2 | Syncopated kick 1, 2&, 3&; backbeat 2, 4; ghost snares; 8th hats with ghost 16ths; ride bell on 3. Bar 2 ends with a soft snare and high/low tom fill. |
| **4/4 Prog Rock Drive** | 4/4 | 2 | 3+3+2 kick hemiola (1, 2&, 4); backbeat 2, 4; bar 2 pickup snares and snare–tom fill. |
| **4/4 Prog Half-Time** | 4/4 | 2 | Kick 1, 2&, 3&; backbeat on beat 3; ghost snares; high/low tom pickups at the end of bar 2. |
| **3/4 Prog Waltz Drive** | 3/4 | 2 | Kick 1, 3, 3&; backbeat 2; ghost snares; bar 2 leaves the last beat to a snare–tom fill. |
| **2/4 Fusion Drive** | 2/4 | 2 | Kick 1, 1a, 2&; backbeat 2; ghost-snare pickups; low-tom push at the end of bar 2. |
| **5/4 Prog Drive (3+2)** | 5/4 — 3+2 | 2 | Kick 1, 3, 4; snare 2, 5; open hat 4&; bar 2 adds an open hat on 3& and a 16th fill on beat 5. |
| **5/4 Fusion Turnaround (2+3)** | 5/4 — 2+3 | 2 | Kick 1, 3, 4&; snare 2, 5; ghost snares; open hat 5&; bar 2 ends with a snare–tom fill. |
| **6/4 Prog Gallop (3+3)** | 6/4 | 2 | Galloping kick 1, 3, 4, 6; snare 2, 5; ghost snares; bar 2 finishes with high toms, low toms and two snares. |
| **7/4 Prog Drive (4+3)** | 7/4 | 2 | Kick 1, 3, 5, 6&; snare 2, 6; ghost snares; open hat 7&; bar 2 ends with a high/low tom fill. |
| **9/4 Prog Cinematic (3+3+3)** | 9/4 | 1 | Slow three-arc phrase: kick 1, 3&, 4, 6&, 7, 9&; snare 2, 5, 8; ride bells on 4 and 7; open hat 9&. |
| **5/8 Prog Rush (2+3)** | 5/8 | 2 | Kick 1, 3, 4a; snare 2, 4; ghost snare 5a; bar 2 ends with high and low tom pickups. |
| **6/8 Prog Drive (3+3)** | 6/8 | 2 | Kick 1, 3, 4, 6; snare 4; ghost snares; open hat on 6; bar 2 tom turnaround. |
| **7/8 Prog Drive (2+2+3)** | 7/8 — 2+2+3 | 2 | Kick 1, 4, 5; snare 3, 7; open hat 6; bar 2 shifts the kick to 5 and closes on a low tom. |
| **7/8 Prog Limp (3+2+2)** | 7/8 — 3+2+2 | 2 | Kick 1, 4, 6; snare 3, 7; ghost snares; open hat 7; bar 2 drops the open hat and adds a low-tom pickup. |
| **9/8 Prog Drive (3+3+3)** | 9/8 | 2 | Kick–snare in every 3-pulse group; ride bells on 4 and 7; open hat 9; bar 2 ends with a four-16th tom fill. |
| **11/8 Prog Drive (3+3+3+2)** | 11/8 | 2 | Kick 1, 4, 7, 10; snare 3, 6, 9, 11; open hat 11; bar 2 finishes with a high/low tom fill. |
| **12/8 Slow-Burn Prog (3+3+3+3)** | 12/8 | 2 | Slow four-beat triplet feel; kick 1, 6, 7, 12; snare 4, 10; open hat 12; bar 2 ends with a tom fill. |
| **13/8 Prog Drive (3+3+3+4)** | 13/8 | 2 | Kick 1, 4, 7, 10, 13; snare 3, 6, 9, 12; open hat 13; bar 2 finishes with a six-cell tom and snare fill. |
| **15/8 Prog Cascade (3+3+3+3+3)** | 15/8 | 1 | Five dotted-quarter beats: kick 1, 7, 10, 13; snare 4, 12; ride bells 7, 13; final two eighths are a tom fill. |
| **5/16 Prog Burst (2+3)** | 5/16 | 2 | Kick 1, 3, 5; snare 4; ghost snare 2; bar 2 ends with a high tom. |
| **7/16 Prog Riff (2+2+3)** | 7/16 | 2 | Kick 1, 3, 5; snare 7; ghost snare 4; bar 2 ends with a high tom. |
| **9/16 Prog Odd (3+3+3)** | 9/16 | 2 | Kick–snare waves in three 3-step groups; bar 2 ends with high and low toms. |
| **11/16 Prog Riff (3+3+3+2)** | 11/16 | 2 | Kick spine 1, 4, 7, 9, 10; snare 3, 6, 11; bar 2 closes with high toms and a low tom. |
| **13/16 Prog Riff (3+3+3+4)** | 13/16 | 2 | Three quick waves lead into a four-16th group; bar 2 tom fill over the last three 16ths. |
| **15/16 Prog Drive (4+4+4+3)** | 15/16 | 2 | Kick 1, 5, 9, 13, 15; snare 3, 11, 15; bar 2 tom fill over the final three 16ths. |
| **17/16 Prog Riff (4+4+4+5)** | 17/16 | 2 | Kick 1, 5, 9, 13, 17; snare 3, 7, 11, 15; bar 2 closes with a tom fill over the five-16th group. |
| **3:4 Polyrhythm Groove** | 3:4 polyrhythm | 2 | Kick on the 3-pulse layer, snare on the 4-pulse layer, ride bell on each bar’s step 1, tom turnaround in bar 2. |

Every groove shows its **Counting** line and grouping in the app.

## Polyrhythm panel

- Default: **No polyrhythm** (Build disabled; straight meters only).
- Curated ratios or custom `A:B` with whole `2 ≤ A,B ≤ 8` and `lcm(A,B) ≤ 30`; press **Build** to load.
- Generated meters use `lcm(A,B)` steps per bar; kick plays the A-layer, snare answers on the B-layer where it does not coincide, ride bell marks each coincidence, hats and ghost hats fill the grid.
- Choosing `3:4` and pressing Build loads the hand-authored two-bar 3:4 phrase.
- Choosing **No polyrhythm** while a polyrhythm is active returns to your last straight meter and groove. Tempo is untouched throughout.

## Drum synthesis and audio engine

All drums are generated on the fly with Web Audio oscillators, filtered noise from a shared deterministic noise buffer, and plain velocity envelopes.

| Voice | Synthesis recipe |
|---|---|
| Kick | Sine body sweeping 172 → 47 Hz with a two-stage decay, plus a very short high-passed click. |
| Snare | Triangle + sine shell tones (~215/335 Hz) and a band-passed noise crack with a high-passed sizzle layer. |
| Cross-stick | Short triangle/sine wood click with a tiny band-passed noise transient. |
| Hi-hats | High-passed and band-passed noise: closed 42 ms, pedal 26 ms, open 340 ms with a choke group (any hat hit closes a ringing open hat at its start time). |
| Ride bell | Four inharmonic sine partials with staggered decays plus a short high-passed stick ping. |
| Crash | Two layered high-passed/band-passed noise washes (~0.6 s). |
| Toms | Sine sweeps 265 → 150 Hz (high) and 175 → 96 Hz (low) with small attack transients. |
| Shaker / cowbell / claves | Band-passed noise burst; two square oscillators through a resonant band-pass; short high sine click. |

- **Dynamics only:** velocity multiplies the gain envelopes (and gently opens the snare noise band). Pitch, filters and envelopes are fixed per voice, so there are no “accent” timbre tricks.
- **Stereo placement:** subtle panning per voice (kick and snare centred, hats left, ride bell right, toms spread, percussion offset).
- **Master bus:** drum bus → master sum → 28 Hz high-pass → gentle glue compressor (threshold −11 dB, ratio 3:1, 3 ms attack, 160 ms release) → master volume (default 82%).
- **Room:** a short 0.42 s generated stereo impulse fed from a low 0.06 send, band-limited 280 Hz–6.2 kHz — enough to glue the kit without washing out the groove.
- **Scheduler:** a 25 ms `setInterval` is only a wake-up; `scheduleAhead()` books 100 ms ahead on `ctx.currentTime` timestamps. Late wake-ups drop missed time instead of bursting. BPM changes apply to the next unscheduled step; changing meter or phrase length restarts cleanly from step 0. Pause/Stop ramp active voices to silence and stop their sources.
- **Optional drone:** root (C3–B3) + perfect fifth + octave, five detuned oscillators, HPF 120 Hz, LFO locked to the phrase length, and a duck on each downbeat / firm kick. Off by default.

## Editing

- Click any grid cell to add or remove a hit at normal velocity (0.8). Shift-click, right-click or Delete removes a hit. Added hits use the lane's default voice (for example Toms → high tom).
- **Reset groove** restores the authored built-in pattern (or regenerates the polyrhythm / starter groove).
- The **Edit pattern** panel adds a missing lane or rebuilds a custom meter.

## Persistence, offline and export

- **localStorage:** `polyrhythm.studio.v4` stores the meter, groove, global BPM, master volume and drone. Retired keys (`polyrhythm.studio.v1`–`v3`, `polyrhythm.practice.v1`) are removed on boot. Saves are debounced; bad stored data falls back to defaults.
- **JSON:** `{ kind: "polyrhythm-jam-project", schemaVersion: 4, exportedAt, studio }` with `studio.version = 2`. Import validates meter invariants, groove bars/length/lanes/voices/velocities, polyrhythm metadata, BPM, volume and drone with clear errors and no partial mutation. Older schema versions are rejected. Files over 4 MB are refused.
- **MIDI:** format 0, 24 PPQN, channel 10, one phrase. Includes track name, tempo (from the global BPM), time signature (bar length), note-ons/offs with velocities derived from hit velocity (`round(velocity × 127)`), and voice-appropriate note lengths (1 step, 2 for open hats/ride bells, 3 for crash). GM notes: kick 36, snare 38, cross-stick 37, closed hat 42, open hat 46, pedal hat 44, crash 49, ride bell 53, high tom 50, low tom 45, shaker 82, cowbell 56, claves 75.
- **Service worker:** `vite.config.ts` emits `dist/sw.js` with a fingerprinted precache list of every emitted file. URLs are relative so the app works under `https://<user>.github.io/<repo>/`. Offline reloads are served cache-first.
- **PWA manifest:** relative `start_url: "./"`, scope `./`, local SVG + 192/512 PNG icons.

## Project layout

```
index.html                 app shell, transport, pattern grid, collapsed edit/polyrhythm/drone panels
src/types.ts               meters, grooves, voices, studio state and project types
src/audio/presets.ts       25 meters, 27 multi-bar grooves, timing helpers, validators, polyrhythm builder
src/audio/engine.ts        Web Audio drum synthesizer, scheduler, mix bus, optional drone
src/io.ts                  project JSON validation, persistence helpers, MIDI export, defaults
src/main.ts                DOM wiring, grid renderer, transport, tempo, polyrhythm, drone, export/import
src/styles.css             responsive studio UI (system fonts only)
public/icon.svg, icon-*.png, manifest.webmanifest   local PWA assets (no audio files)
tests/studio.test.ts       34 Vitest checks
.github/workflows/deploy.yml   build, test, deploy dist/ to GitHub Pages
README.md, THIRD_PARTY_NOTICES.md
```

## GitHub Pages deployment

1. Push to GitHub (default branch `main`).
2. **Settings → Pages → Source: GitHub Actions**.
3. The workflow runs `npm ci`, `npm test`, `npm run build`, then deploys `dist/`.

## Verification

`npm test` covers 34 checks:

- structural validity, the full 25-meter table, signature coverage (2/4 through 17/16), grouping variants and 24-PPQN timing for one- and two-bar phrases;
- global tempo regulation (clamping, rounding, no per-groove tempo fields, default 100 BPM);
- all curated polyrhythm ratios, non-coprime cases, built-in 3:4 metadata and rejection of invalid ratios;
- all 27 grooves: validation, natural dynamics, no crash voice in built-ins, bar-to-bar variation and tom fills on every multi-bar phrase, pinned flagship/odd-meter/16th-note anchors, and immutable authoring copies;
- custom meter editor parsing, rejections and one-bar starter groove generation;
- voice metadata, stereo placement and a clean-room check that no sample files or sample references ship;
- JSON round-trip at schema v4, pristine detection, retired schema rejection, malformed/hostile input rejection and stored-state rejection;
- MIDI header/tempo/time signatures/note timing/velocities/lengths for 4/4, odd, compound, 16th-note and polyrhythm phrases, including identical notes at different global tempos;
- a copy check keeping the product Western, drum-focused and free of old sample-kit or accent terminology.

Manual checklist:

1. Press Play → audio is immediately ready; the 4/4 Fusion Pocket plays a tight two-bar phrase with a snare–tom fill in bar 2. Pause/Resume/Stop and Space work.
2. Drag the tempo slider or use Tap / − / + → tempo stays inside 40–220. Switch through every time signature and groove while playing → BPM never changes.
3. Confirm the default groove has no opening cymbal and no pitch/filter “accent” effects; ghost notes are simply quieter.
4. Polyrhythm panel starts at **No polyrhythm** with Build disabled. Pick `4:5` and Build → 20-step etude; pick **No polyrhythm** → previous straight groove returns at the same BPM. `3:4` loads the two-bar phrase.
5. Click grid cells to add/remove hits; Reset groove restores the authoring; Edit pattern can add a tom lane and rebuild a custom meter without changing tempo.
6. Export JSON/MIDI and import the JSON; reload → state restores. In a production build, wait for **Offline ready**, go offline and reload → app still runs.
7. Toggle the optional drone in its panel → root/fifth pad plays with the groove; turn it off for dry drums.

## Browser notes

- Needs a modern browser with Web Audio, ES modules, `OscillatorNode`, `StereoPannerNode`, `ConvolverNode` and `DynamicsCompressorNode` — current Chrome, Edge, Firefox and Safari.
- Audio starts only after a user gesture (browser autoplay policy).
- Service-worker offline reload works in production builds over HTTPS or localhost; the Vite dev server does not register it.
- Timing accuracy depends on browser timer delivery for wake-ups; the 100 ms lookahead absorbs normal 25 ms jitter. Foreground playback is the target; heavily throttled tabs drop missed time instead of bursting.
