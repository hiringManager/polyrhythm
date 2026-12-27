# Polyrhythm · Prog & Fusion Drum Studio

An offline-first, static **drum pattern studio** for Western fusion and progressive rock. The drum groove is the main event: 34 hand-authored grooves across 27 meters (from 4/4 and 3/4 through 5/4, 5/8, 7/8 in three groupings, 9/8, 11/8, 12/8, 13/8, 15/8, 15/16 and 17/16), played through **five selectable drum-kit perspectives** sampled from the CC0 Virtuosity Drums acoustic kit. A 3:4 polyrhythm etude and a generator for any allowed `A:B` ratio sit behind an explicit **No polyrhythm** default, and an optional root–fifth–octave practice drone is off by default.

No accounts, analytics, CDNs, remote fonts, or runtime network calls. Every sample is bundled locally and precached by a generated service worker.

## Quick start

```bash
npm install
npm run dev       # http://127.0.0.1:5173
npm test          # 47 library, accent, timing, sample, kit, persistence and MIDI checks
npm run build     # type-check + static build into dist/
npm run preview   # serve the production build at http://127.0.0.1:4173
```

Open the page and press **Play** (or tap a non-control area and press **Space**). The first gesture unlocks the `AudioContext`, loads the Studio kit, and starts playback. Pick a **time signature / meter**, a **groove**, and a **drum kit**; the default is the 4/4 Fusion Pocket on the Studio (Mid) kit at 104 BPM. The other kits finish preloading in the background so switching kits while playing is instant.

## Drum-first design

- **The pattern panel spans the full width.** Groove, grouping, counting notes, grid, kit selector and controls are the primary screen; the optional drone and project tools sit below it.
- **Western kit only.** Kick, snare, hi-hat, toms, percussion and cymbals from the Virtuosity Drums acoustic kit. There is no second instrument or style library competing with the drums.
- **Five real sample sets, not EQ presets.** Each kit is a separate set of recordings from a different microphone perspective, calibrated to a consistent mix:
  - **Studio (Mid)** — balanced mid-field kit; the all-round reference and default.
  - **Room** — room-microphone character: wider, more ambient and lively.
  - **Lo-Fi** — gritty, mid-forward vintage kit with saturated character.
  - **Overhead (Live)** — bright overhead perspective with shimmering cymbals and open toms.
  - **Hybrid Punch** — close kick and snare paired with overhead cymbals and room toms for a modern punchy fusion sound.
- **Odd and compound meters are first-class.** 5/4 (3+2 and 2+3), 5/8 (2+3 and 3+2), 6/8, 7/4, 7/8 (2+2+3, 3+2+2, 2+3+2), 9/4, 9/8 (3+3+3 and 2+2+2+3), 11/8, 12/8, 13/8, 15/8, 6/4 and the 16th-note riff meters 5/16 through 17/16 are all authored, not just supported by an editor.
- **Prog and fusion vocabulary.** 3+3+2 kick hemiolas, half-time backbeats, ghost-note snares, hi-hat chokes, tom pickups, ride-bell lifts and open-hat turnarounds are written into the grooves.
- **Short opening accent.** Every groove opens with a simple choked-crash stab (~0.2 s) that marks beat 1 without ringing through the bar. A full crash cymbal is still available in the Cymbal lane when you want one.
- **Regulated tempo.** BPM is a whole number clamped to each groove's authored window, with a dedicated tempo slider. Switching grooves keeps your current tempo whenever it fits the new window; changing meter sets the new groove's nominal tempo.
- **Polyrhythms stay, behind a clear off switch.** The **Polyrhythm** selector defaults to **No polyrhythm**. Choosing a ratio and pressing **Build** loads a cross-rhythm etude; choosing **No polyrhythm** returns to the last straight meter and groove.
- **Drone is optional.** A synthesized root + fifth + octave pad can be enabled for pitch reference; it is off on first run.

| Requirement | Where it lives |
|---|---|
| Drum patterns are the primary content | `BUILTIN_METERS` / `BUILTIN_GROOVES` in `src/audio/presets.ts`, full-width pattern panel in `index.html` and `src/styles.css` |
| Western fusion and prog rock grooves for all reasonable time signatures | 28 meters (27 in the picker + 3:4 polyrhythm), 34 grooves, pinned anchor tests in `tests/studio.test.ts` |
| Selectable drum variants (sample sets) | `SAMPLE_KITS` / `SAMPLE_VARIANTS` in `src/audio/sampleManifest.ts`, built by `scripts/prepare_samples.py` |
| Every meter uses `{ stepsPerCycle, subdivision, groups, accentsByStep }` and `sum(groups) === stepsPerCycle` | `src/types.ts`, `BUILTIN_METERS` and validators in `src/audio/presets.ts` |
| Polyrhythms `A:B` use `lcm(A, B)` pulses per cycle with deterministic coincidences | `makePolyrhythmMeter`, `makePolyrhythmGroove`, built-in 3:4 meter/groove and tests |
| Accents change gain **and** synthesis parameters, not gain alone | `ARTICULATIONS` + sample engine parameter shaping + tests asserting ≥ 2 non-gain changes for every accent pair |
| 25 ms wake-up / 100 ms lookahead, AudioContext-clock scheduling | `JamEngine` in `src/audio/engine.ts` — the interval only calls `scheduleAhead()`, which books everything on `ctx.currentTime` timestamps |
| Relative `./` asset paths for `https://<user>.github.io/<repo>/` | Vite `base: './'`, relative links in `index.html`, scope-relative service worker |
| Realistic drums and song-ready rhythms | Bundled CC0 recordings, velocity layers + round robin, hat choking, authored groove library, per-groove counting notes |

## Meters and 24-PPQN timing

`PPQN = 24`. Ticks per grid step are `24 × 4 / (beatUnit × subdivision)`, and every built-in meter is a 16th-note grid with **6 ticks per step** (so swing, density and accents behave identically across the library). Grid steps are 16th-note cells for every meter family.

The meter picker offers the 27 straight meters below, grouped into **Common time**, **Odd & compound**, and **16th-note riffs**. The 3:4 polyrhythm meter is not listed as a straight meter: it is loaded through the **Polyrhythm** control (choose `3:4` and press **Build**).

### Quarter-note signatures

| Meter | Steps (16ths) | `groups` | Metric grouping | Ticks/step | Cycle ticks |
|---|---:|---|---|---:|---:|
| 4/4 — Common time | 16 | `[4,4,4,4]` | four quarter-note beats | 6 | 96 |
| 3/4 — Waltz & prog | 12 | `[4,4,4]` | three quarter-note beats | 6 | 72 |
| 2/4 — Compact drive | 8 | `[4,4]` | two quarter-note beats | 6 | 48 |
| 5/4 — 3+2 | 20 | `[12,8]` | 3 + 2 quarter-note pulses | 6 | 120 |
| 5/4 — 2+3 | 20 | `[8,12]` | 2 + 3 quarter-note pulses | 6 | 120 |
| 6/4 — 3+3 | 24 | `[12,12]` | 3 + 3 quarter-note pulses | 6 | 144 |
| 7/4 — 4+3 | 28 | `[16,12]` | 4 + 3 quarter-note pulses | 6 | 168 |
| 9/4 — 3+3+3 | 36 | `[12,12,12]` | 3 + 3 + 3 quarter-note pulses | 6 | 216 |

### Odd and compound eighth-note signatures

| Meter | Steps (16ths) | `groups` | Metric grouping | Ticks/step | Cycle ticks |
|---|---:|---|---|---:|---:|
| 5/8 — 2+3 | 10 | `[4,6]` | 2 + 3 eighth-note pulses | 6 | 60 |
| 5/8 — 3+2 | 10 | `[6,4]` | 3 + 2 eighth-note pulses | 6 | 60 |
| 6/8 — 3+3 | 12 | `[6,6]` | 3 + 3 eighth-note pulses | 6 | 72 |
| 7/8 — 2+2+3 | 14 | `[4,4,6]` | 2 + 2 + 3 eighth-note pulses | 6 | 84 |
| 7/8 — 3+2+2 | 14 | `[6,4,4]` | 3 + 2 + 2 eighth-note pulses | 6 | 84 |
| 7/8 — 2+3+2 | 14 | `[4,6,4]` | 2 + 3 + 2 eighth-note pulses | 6 | 84 |
| 9/8 — 3+3+3 | 18 | `[6,6,6]` | 3 + 3 + 3 eighth-note pulses | 6 | 108 |
| 9/8 — 2+2+2+3 | 18 | `[4,4,4,6]` | 2 + 2 + 2 + 3 eighth-note pulses | 6 | 108 |
| 11/8 — 3+3+3+2 | 22 | `[6,6,6,4]` | 3 + 3 + 3 + 2 eighth-note pulses | 6 | 132 |
| 12/8 — 3+3+3+3 | 24 | `[6,6,6,6]` | four dotted-quarter beats | 6 | 144 |
| 13/8 — 3+3+3+4 | 26 | `[6,6,6,8]` | 3 + 3 + 3 + 4 eighth-note pulses | 6 | 156 |
| 15/8 — 3+3+3+3+3 | 30 | `[6,6,6,6,6]` | five dotted-quarter beats | 6 | 180 |

### Sixteenth-note signatures

| Meter | Steps (16ths) | `groups` | Metric grouping | Ticks/step | Cycle ticks |
|---|---:|---|---|---:|---:|
| 5/16 — 2+3 | 5 | `[2,3]` | 2 + 3 sixteenth-note pulses | 6 | 30 |
| 7/16 — 2+2+3 | 7 | `[2,2,3]` | 2 + 2 + 3 sixteenth-note pulses | 6 | 42 |
| 9/16 — 3+3+3 | 9 | `[3,3,3]` | 3 + 3 + 3 sixteenth-note pulses | 6 | 54 |
| 11/16 — 3+3+3+2 | 11 | `[3,3,3,2]` | 3 + 3 + 3 + 2 sixteenth-note pulses | 6 | 66 |
| 13/16 — 3+3+3+4 | 13 | `[3,3,3,4]` | 3 + 3 + 3 + 4 sixteenth-note pulses | 6 | 78 |
| 15/16 — 4+4+4+3 | 15 | `[4,4,4,3]` | 4 + 4 + 4 + 3 sixteenth-note pulses | 6 | 90 |
| 17/16 — 4+4+4+5 | 17 | `[4,4,4,5]` | 4 + 4 + 4 + 5 sixteenth-note pulses | 6 | 102 |

### Polyrhythm meter

| Meter | Steps | `groups` | Layers | Ticks/step | Cycle ticks |
|---|---:|---|---|---:|---:|
| 3:4 — Polyrhythm | 12 | `[4,4,4]` | 3 pulses (cells 0, 4, 8) against 4 pulses (cells 0, 3, 6, 9); apex at cell 0 | 6 | 72 |

BPM is always quarter-note BPM. Cycle time = `steps × ticks/step × 60 / (BPM × 24)`.

**Swing:** on the 6-tick (16th) grid, `swingTicks` (0, 1 or 2) delays odd steps by that many ticks. Two ticks make a 66.7% long-short 16th pair. The same offsets are used in audio scheduling and MIDI export; the cycle length is unchanged. Built-in grooves start straight (`swingTicks: 0`) and the Swing slider is live on every meter.

**Custom meters:** the meter/group editor accepts grid-step groups (for example `12+8`), a pulse value (4/8/16) and cells per pulse. Every group must be a whole number of pulses, `sum(groups) ≤ 48`, each pulse must divide into whole 24-PPQN ticks, and applying rebuilds a starter groove and clamps the current BPM into its range. All editor inputs are validated with the same functions used for imports.

## Tempo regulation

BPM is treated as part of the arrangement, not a free-for-all:

- Every groove has an authored window (the difference between its minimum and maximum is at most 56 BPM, and every window sits inside 60–156 BPM).
- The tempo number input, −/+ buttons, Tap tempo and the dedicated **tempo slider** all run through `clampBpmToGroove`: values are rounded to a whole BPM and clamped to the current groove's window.
- Changing **groove** within the same meter keeps your current BPM when it fits the new groove's window; if it does not, it is pulled to the nearest bound instead of jumping to the groove's nominal tempo.
- Changing **meter** or building a polyrhythm loads the selected groove's nominal tempo, clamped to its window.
- Imported project files are also clamped to the current groove's window on load.
- While playing, tempo changes apply from the next unscheduled 16th-note step on the AudioContext clock; there is no timer-driven catch-up or drift.

## Groove library (34 grooves)

Every groove is authored on the 16th-note grid for its meter, ships with a suggested BPM, an authored tempo window, a written description and a **Counting** line, and is pinned by exact kick, backbeat-snare, ghost-snare and open-hat placement tests. Every groove opens with the short choked-crash accent (`crashChoke`).

### 4/4, 3/4 and 2/4

| Groove | Style | BPM (window) | What it plays |
|---|---|---:|---|
| **4/4 Fusion Pocket** *(default)* | Fusion · Funk | 104 (92–124) | Kick 1, 2&, 3&; snare 2, 4; ghost snares 2a, 3e, 4a; 8th hats with 16th ghost hats; ride bell on 3. |
| **4/4 Prog Rock Drive** | Prog rock · Hemiola | 112 (96–128) | 3+3+2 kick hemiola on 1, 2&, 4 against snare on 2 and 4; low/high tom fill on 4&, 4a; 8th hats with ghost 16ths; ride bell on 3. |
| **4/4 Prog Half-Time** | Prog rock · Half-time | 90 (76–104) | Kick 1, 2&, 3&; snare on beat 3; ghost snares on 1a, 3a, 4a; low-tom pickup on 4&; 8th hats with ghost 16ths. |
| **3/4 Prog Waltz Drive** | Prog rock · 3/4 | 126 (108–144) | Kick 1, 3, 3&; snare on 2; ghost snares 2a, 3a; 8th hats with ghost 16ths; ride bell on 3. |
| **2/4 Fusion Drive** | Fusion · 2/4 | 132 (112–152) | Kick 1, 1a, 2&; snare on 2; ghost snare 2a; 8th hats with ghost 16ths. |

### 5/4, 6/4, 7/4 and 9/4

| Groove | Meter | BPM (window) | What it plays |
|---|---|---:|---|
| **5/4 Prog Drive (3+2)** | 5/4 — 3+2 | 112 (96–128) | Kick 1, 3, 4; snare 2, 5; open hat 4& choked on pulse 5; ghost snare 3a; ghost 16th hats. |
| **5/4 Fusion Syncopation (3+2)** | 5/4 — 3+2 | 108 (92–126) | Kick 1, 2&, 4, 5&; snare 2, 5; open hat 4&; ghost snare 3a. |
| **5/4 Fusion Turnaround (2+3)** | 5/4 — 2+3 | 114 (96–130) | Kick 1, 3, 4&; snare 2, 5; ghost snares 2a, 3a, 5a; open hat 5&. |
| **6/4 Prog Gallop (3+3)** | 6/4 — 3+3 | 116 (96–136) | Kick 1, 3, 4, 6; snare 2, 5; ghost snares 2a, 3a, 5a, 6a; low/high tom answers on 4&, 6&; ride bell on 4. |
| **7/4 Prog Drive (4+3)** | 7/4 — 4+3 | 116 (92–132) | Kick 1, 3, 5, 6&; snare 2, 6; ghost snares 4a, 7a; open hat 7&. |
| **9/4 Prog Cinematic (3+3+3)** | 9/4 — 3+3+3 | 100 (84–116) | Kick 1, 3&, 4, 6&, 7, 9&; snare 2, 5, 8; ghost snares 3a, 6a, 9a; ride bells on 4 and 7; open hat 9&. |

### 5/8, 6/8, 7/8, 9/8, 11/8, 12/8, 13/8 and 15/8

| Groove | Meter | BPM (window) | What it plays |
|---|---|---:|---|
| **5/8 Prog Rush (2+3)** | 5/8 — 2+3 | 126 (108–148) | Kick pulses 1, 3, 4a; snare 2, 4; ghost snare 5a; 8th hats with ghost 16ths. |
| **5/8 Fusion Lift (3+2)** | 5/8 — 3+2 | 122 (102–144) | Kick pulses 1, 4, 5; snare 3; ghost snares 2a, 5a; open hat on pulse 5. |
| **6/8 Prog Drive (3+3)** | 6/8 — 3+3 | 112 (88–136) | Kick pulses 1, 3, 4, 6; snare 4; ghost snares 2a, 5a, 6a; open hat on pulse 6; ride bell on 4. |
| **7/8 Prog Drive (2+2+3)** | 7/8 — 2+2+3 | 108 (92–124) | Kick 1, 4, 5; snare 3, 7; open hat on 6 choked by pulse 7; 8th hats with ghost 16ths. |
| **7/8 Fusion Linear (2+2+3)** | 7/8 — 2+2+3 | 112 (96–128) | Kick 1, 1a, 5, 6; snare 3, 7; ghost snares 4a, 7a; ride bell on 5. |
| **7/8 Prog Limp (3+2+2)** | 7/8 — 3+2+2 | 108 (92–124) | Kick pulses 1, 4, 6; snare 3, 7; ghost snares 2a, 5a, 7a; open hat on pulse 7. |
| **7/8 Fusion Shift (2+3+2)** | 7/8 — 2+3+2 | 108 (94–126) | Kick pulses 1, 3, 5, 6; snare 4, 7; ghost snares 2a, 7a; ride bell on 6; open hat on 7. |
| **9/8 Prog Drive (3+3+3)** | 9/8 — 3+3+3 | 116 (96–140) | Kick pulses 1, 4, 7, 8; snare 3, 6, 9; ghost snares 6a, 9a; ride bells on 4 and 7; open hat on 9. |
| **9/8 Fusion 2+2+2+3** | 9/8 — 2+2+2+3 | 120 (100–140) | Kick pulses 1, 3, 5, 7, 9; snare 2, 4, 6, 8; ghost snare 9a; ride bell on 5; open hat on 9. |
| **11/8 Prog Drive (3+3+3+2)** | 11/8 — 3+3+3+2 | 118 (96–138) | Kick pulses 1, 4, 7, 10; snare 3, 6, 9, 11; ride bell on 7; open hat on 11. |
| **11/8 Fusion Shift (3+3+3+2)** | 11/8 — 3+3+3+2 | 112 (96–132) | Kick pulses 1, 5, 7, 10; snare 3, 8, 11; ghost snares 4a, 7a, 11a; ride bell on 7; open hat on 11. |
| **12/8 Slow-Burn Prog (3+3+3+3)** | 12/8 — 3+3+3+3 | 84 (68–100) | Kick pulses 1, 6, 7, 12; snare 4, 10; ghost snares 4a, 8a, 12a; ride bell on beat 3; open hat on pulse 12. |
| **13/8 Prog Drive (3+3+3+4)** | 13/8 — 3+3+3+4 | 120 (100–140) | Kick pulses 1, 4, 7, 10, 13; snare 3, 6, 9, 12; ghost snares 11a, 13a; ride bell on 7; open hat on 13. |
| **13/8 Fusion Shift (3+3+3+4)** | 13/8 — 3+3+3+4 | 114 (96–134) | Kick pulses 1, 5, 7, 10, 12; snare 3, 8, 13; ghost snares 4a, 9a, 13a; ride bell on 7; open hat on 13. |
| **15/8 Prog Cascade (3+3+3+3+3)** | 15/8 — 3+3+3+3+3 | 120 (100–138) | Kick pulses 1, 7, 10, 14; snare 4, 13; ghost snares 6a, 9a, 15a; ride bell on 7; open hat on 15. |

### 16th-note riff meters

| Groove | Meter | BPM (window) | What it plays |
|---|---|---:|---|
| **5/16 Prog Burst (2+3)** | 5/16 — 2+3 | 120 (104–140) | Kick 16ths 1, 3, 5; snare 4; ghost snare 2; closed hats on 1, 3, 5 with ghost 16ths. |
| **7/16 Prog Riff (2+2+3)** | 7/16 — 2+2+3 | 120 (104–140) | Kick 1, 3, 5; snare 7; ghost snare 4; 8th-pulse hats with ghost 16ths. |
| **9/16 Prog Odd (3+3+3)** | 9/16 — 3+3+3 | 124 (106–142) | Kick 1, 4, 7; snare 3, 6, 9; ghost snares 5, 8; dotted-eighth hats with ghost 16ths. |
| **11/16 Prog Riff (3+3+3+2)** | 11/16 — 3+3+3+2 | 122 (104–140) | Kick 1, 4, 7, 9, 10; snare 3, 6, 11; ghost snares 5, 8. |
| **13/16 Prog Riff (3+3+3+4)** | 13/16 — 3+3+3+4 | 122 (104–140) | Kick 1, 4, 7, 10, 13; snare 3, 6, 9, 12; ghost snare 11. |
| **15/16 Prog Drive (4+4+4+3)** | 15/16 — 4+4+4+3 | 120 (102–140) | Kick 1, 5, 9, 13, 15; snare 3, 11, 15; ghost snare 7; 8th hats with ghost 16ths; ride bell on 9. |
| **17/16 Prog Riff (4+4+4+5)** | 17/16 — 4+4+4+5 | 116 (98–136) | Kick 1, 5, 9, 13, 17; snare 3, 7, 11, 15; ghost snare 16; 8th hats with ghost 16ths; ride bell on 9. |

### Polyrhythm

| Groove | Meter | BPM (window) | What it plays |
|---|---|---:|---|
| **3:4 Polyrhythm Groove** | 3:4 — Polyrhythm | 96 (80–112) | Kick plays the 3-pulse layer (steps 1, 5, 9); snare answers with the 4-pulse layer (steps 1, 4, 7, 10); ride bell marks the apex at step 1; 8th hats with ghost 16ths. |

## Polyrhythm setting

The **Polyrhythm** control in the pattern panel has an explicit default of **No polyrhythm** (the Build button is disabled while it is selected; custom `A:B` fields remain available for a direct build).

- **Off:** every straight meter and groove plays without any cross-rhythm layer.
- **On:** pick a curated ratio from the list (or type `A` and `B` and press **Build A:B**) and press **Build**. Ratios need whole numbers with `2 ≤ A,B ≤ 8` and `lcm(A,B) ≤ 30` (grids up to 30 cells).
- **Generated groove:** `lcm(A,B)` steps; kick carries the A-layer; snare answers on the B-layer only where it does not coincide with the A-layer; a cymbal marks every deterministic coincidence (apex); 8th hats fill the pulse cells with ghost 16ths between.
- **Built-in 3:4:** selecting `3:4` and pressing Build loads the hand-authored 3:4 meter and groove.
- **Turning it off:** selecting **No polyrhythm** while a polyrhythm etude is active returns to the last straight meter + groove (or the 4/4 Fusion Pocket) and preserves the tempo when it fits.

## Accent grammar

Accent storage order is `downbeat`, `backbeat`, `group`, `apex`, `offbeat`, `ghost`. Each cell in a lane cycles `empty → downbeat → backbeat → group → apex → offbeat → ghost → empty`; Shift-click (or right-click / Delete) clears. The read-only **Metric accents** strip is driven by `meter.accentsByStep`: each group start is a `group` accent, the cycle start is the `downbeat`, and other cells are `ghost`.

| Accent | Default voice | Glyph | Gain | Articulation (all applied to the chosen voice sample) |
|---|---|---:|---:|---|
| `downbeat` | kick | D | 1.00 | High-velocity layer; pitch tilt 1.00→0.965 over 90 ms; low-pass 5.6 kHz→480 Hz over 200 ms; natural decay |
| `backbeat` | snare | B | 0.84 | High-velocity layer; pitch 1.02→1.00 over 55 ms; low-pass 8.2 kHz→2.1 kHz; natural decay |
| `group` | perc | G | 0.64 | Mid velocity layer; pitch 1.008→0.995; low-pass 5.4 kHz→1.9 kHz; 90% decay envelope |
| `apex` | cymbal / bell | A | 0.90 | High-velocity layer; pitch 1.028→1.00 over 150 ms; high-pass 170→280 Hz; full tail (the built-in opening accent uses the short choked crash) |
| `offbeat` | hat | O | 0.42 | Low-mid velocity layer; pitch 1.045→1.028; high-pass 260→460 Hz; 55% decay envelope |
| `ghost` | hat | g | 0.19 | Lowest velocity layer; pitch 1.065→1.045; high-pass 380→720 Hz; 36% decay envelope; gated by density |

**Accent override modes:** **Full accents** applies each stored accent's articulation; **Flat** applies a neutral articulation (gain 0.52, mid velocity layer, pitch 1.004→1.0, low-pass 6.2→3.3 kHz, 72% decay) to every active hit; **Apex only** keeps full articulation for `downbeat`/`apex` hits (and step 1) and applies the `ghost` articulation to every other active voice.

**Density / fill** gates only stored `ghost` cells (ghost-note hats, ghost snares, ghost percussion). Each ghost hit has a deterministic priority (FNV-1a hash of meter, step, lane and variant; or an explicit `fill` threshold in imported data). At 0% none of them play; at 100% all play. Structural hits (downbeat, backbeat, group, apex, offbeat) are never dropped.

**Velocity layers:** accents map onto each kit's soft / medium / hard layers by velocity — ghost hits use the soft layer, offbeat/neutral/group hits use the middle layer where a kit has three, and only backbeats (plus apex/downbeat) reach the hardest layer. Round robin stays deterministic per layer.

## Drum kits and sample sets

Every groove hit names a canonical drum voice (`kick`, `snareCenter`, `snareCross`, `hatClosed`, `hatOpen`, `hatPedal`, `crash`, `crashChoke`, `rideBell`, `highTom`, `lowTom`, `shaker`, `cowbell`, `claves`). The selected **drum kit** maps each voice to a concrete sample variant; grooves never change when you switch kits.

| Kit id | Name | Character | Reverb send |
|---|---|---|---:|
| `studio` | Studio (Mid) | Balanced mid-field kit: punchy kick, centred snare and controlled cymbals. Default. | 0.10 |
| `room` | Room | Room-microphone character: wider, more ambient and lively. | 0.055 |
| `lofi` | Lo-Fi | Gritty, mid-forward vintage kit with saturated character. | 0.055 |
| `oh` | Overhead (Live) | Bright overhead perspective: shimmering cymbals, open toms, live-stage feel. | 0.08 |
| `punch` | Hybrid Punch | Close kick and snare with overhead cymbals and room toms: modern punchy fusion sound. | 0.08 |

- **58 variants / 239 WAV files / about 9.7 MB.** Each kit has 11 drum voices (3 velocity layers for kick, snare center, cross-stick and closed hi-hat; snare hits have two round-robin takes per layer; cymbals and toms have layered hits) and shares the three percussion voices.
- **Calibrated per voice.** `scripts/prepare_samples.py` trims and fades each recording, then sets one scale per voice so its top layer hits a target RMS unless the peak cap (0.97) is reached first. Kicks and snares sit around −19 to −23 dBFS RMS; hats, bells, crashes and percussion sit lower by design, so cymbals and hats no longer compete with the kick for loudness.
- **Short opening accent.** `crashChoke` is the crash recording trimmed to 0.20 s with a 120 ms choke fade. It is the only cymbal used by built-in groove openings. The standard `crash` voice is trimmed to 1.25 s (with a 160 ms fade) for manual use.
- **Loading.** Unlock loads the active kit first (46–55 files) and the status pill returns to “Audio ready”. The other four kits preload quietly in the background; switching a kit while preloading shows a short “Loading drum kit…” status and keeps the transport running. If a kit is not ready yet, the engine keeps time with the Studio kit's matching voice.
- **Kit voice mapping:** `Studio (Mid)` uses the mid mics; `Room`, `Lo-Fi` and `Overhead (Live)` use their respective mic perspectives for every drum voice; `Hybrid Punch` uses the kick mic for kick, snare mic for snare centre and cross-stick, overhead mics for hats and cymbals, and room mics for toms. Percussion always uses the shared close-mic recordings.

## Audio engine

- **Unlock:** `AudioContext` is created lazily inside the first pointer/key gesture or Play click. Samples are fetched from relative `samples/kits/...` URLs and decoded via `decodeAudioData` (6-way concurrency pool). The status pill reports locked/loading/ready/suspended/error.
- **Scheduler:** a 25 ms `setInterval` is used strictly as a wake-up. `scheduleAhead()` looks 100 ms ahead on `ctx.currentTime` and calls `source.start(when)`, AudioParam ramps and drone automation at exact future timestamps. Late wake-ups/tab stalls drop missed time instead of firing a catch-up burst. BPM changes apply to the next unscheduled step; meter/subdivision structure changes restart cleanly from step 0. Play/Pause/Stop cancel and fade pending voices.
- **Playhead:** scheduled steps are queued with their AudioContext timestamps. `requestAnimationFrame` drains due events, highlights the whole column (step head, grouping block, lane cells, metric cell), updates cycle/step/pulse readouts, and advances a cycle progress bar.
- **Drums:** kit-aware sample selection, deterministic round robin, velocity-layer mapping (see above), hat choke group (any hat stroke closes a ringing open hat at the new stroke's start time), gentle per-voice stereo placement (kick and snare centre, hats left, ride bell right, toms spread, crash and percussion offset), then the drum bus.
- **Mix bus:** drum bus → master sum → 28 Hz high-pass → glue compressor (threshold −10 dB, ratio 3:1, 3 ms attack, 180 ms release) → master volume (default 82%) → output. The generated room reverb send is kit-specific, band-limited (200 Hz high-pass before the convolver, 7.5 kHz low-pass after) and shorter (0.95 s impulse) so it adds space without washing out the groove.
- **Optional drone:** root (C3–B3 selectable) + perfect fifth (`1.5 × root`) + octave, built from five detuned oscillators panned across the stereo field. Signal path: sum → HPF at 120 Hz → brightness low-pass → LFO gain → duck gain → drone level → master. The sine LFO runs at `1 / cycleSeconds` and modulates both amplitude and brightness; its phase restarts on transport start/resume. Every cycle downbeat and every resolved `downbeat` accent schedules a fast attack / slow release duck (depth configurable, default 22%). The drone keeps playing independently when transport stops.
- **No clipping guard:** every sample is scaled under a 0.97 peak cap during preparation, kit voices are loudness-calibrated against one another, the master compressor smooths coincident layers, and master volume defaults to 82%.

## Persistence, privacy, offline

- **localStorage:** `polyrhythm.studio.v3` stores the working meter, groove, BPM, accent mode, density, master volume, drone and selected drum kit (`kitId`). Retired keys (`polyrhythm.studio.v1`, `polyrhythm.studio.v2`, `polyrhythm.practice.v1`) are removed on boot. Saves are debounced; invalid stored data falls back to defaults; storage failures show a toast and leave the session usable in memory.
- **Service worker:** `vite.config.ts` emits `dist/sw.js` after the build with a fingerprinted cache name and a precache list of every emitted file (JS, CSS, HTML, manifest, icons, all 239 WAVs). URLs are resolved against the worker's own directory, so it works under `/repo/`. Production registration uses `new URL('./sw.js', document.baseURI)`. Offline tab reloads are served cache-first; navigations fall back to the cached `index.html`.
- **PWA manifest:** relative `start_url: "./"`, scope `./`, local SVG + 192/512 PNG icons.

## Export / import

- **JSON** (`Export JSON`): `{ kind: "polyrhythm-jam-project", schemaVersion: 3, exportedAt, sampleKitVersion, studio }`, where `studio` includes `kitId`. Import validates meter invariants, groove length/lane/accent/voice, polyrhythm metadata, BPM, density, swing, drone ranges, master volume and the drum-kit id, with clear errors and no partial state mutation. Files over 4 MB are rejected. Studio states saved before kit support (no `kitId`) import with the Studio kit; unknown kit ids are rejected.
- **MIDI** (`Export MIDI`): hand-written Standard MIDI File format 0, division 24 PPQN, channel 10, one cycle. Includes track name, tempo meta event, time signature (cycle length in pulse units over the pulse value), any groove markers, and note-ons/note-offs with accent-derived velocities and lengths. Density gating, accent override, swing ticks and section markers are applied using the same resolver as the audio engine. GM mapping: kick 36, snare 38, cross-stick 37, closed hat 42, open hat 46, pedal hat 44, crash 49, choked crash accent 55 (short 3-tick note), ride bell 53, high tom 50, low tom 45, shaker 82, cowbell 56, claves 75.
- **Not implemented:** MIDI import. Import covers project JSON only.

## Project layout

```
index.html                     UI shell, transport + tempo slider, drum-pattern panel, optional drone, I/O
src/types.ts                   All shared interfaces (incl. DrumKitDef) and accent grammar constants
src/audio/engine.ts            JamEngine: unlock, kit loading/preload, graph, scheduler, playback, drone
src/audio/presets.ts           Meters, grooves, articulations, tempo regulation, resolution, validators
src/audio/sampleManifest.ts    Auto-generated SAMPLE_KITS + SAMPLE_VARIANTS manifest
src/io.ts                      JSON validation/round-trip, MIDI writer, storage parsing, defaults
src/main.ts                    DOM wiring, rendering, rAF playhead, tempo/kit/polyrhythm controls, SW setup
src/styles.css                 Responsive studio UI (local system fonts only)
public/samples/kits/<kit>/*.wav  239 Virtuosity Drums one-shots across five kit perspectives
public/samples/manifest.json   Runtime-friendly copy of the sample manifest
public/icon.svg, icon-*.png    Local PWA icons
scripts/prepare_samples.py     Reproducible download/trim/calibrate/manifest generator
tests/studio.test.ts           47 Vitest checks
.github/workflows/deploy.yml   Build, test and deploy dist/ to GitHub Pages
THIRD_PARTY_NOTICES.md         CC0 sample provenance and license details
```

## GitHub Pages deployment

1. Push this repository to GitHub (default branch `main`).
2. In **Settings → Pages**, set **Source** to **GitHub Actions**.
3. The included workflow installs with `npm ci`, runs `npm test`, builds `dist/`, and deploys it as the Pages artifact.

All asset URLs are relative (`.`) so the site works from `https://<user>.github.io/<repo>/`. No repository name or custom base path is needed. The app can also be served from any static subfolder with `npx serve dist` or any HTTPS static host; service workers require HTTPS or localhost.

## Sample provenance and regeneration

All recordings are **CC0 1.0 Universal** (public domain). Details and the source file list are in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

- Acoustic drum kit: [Virtuosity Drums](https://github.com/sfzinstruments/virtuosity_drums) by Versilian Studios & Karoryfer Samples (pinned commit `9f04cf9a…`), using its `mid`, `room`, `lofi`, `oh`, `kickmic` and `snaremic` microphone perspectives and close-mic percussion. This is the only bundled instrument.

To regenerate after changing voices, gains or targets in `scripts/prepare_samples.py`:

```bash
python -m pip install numpy soundfile
python scripts/prepare_samples.py
```

This rebuilds `public/samples/kits/` (about 9.7 MB of normalised 16-bit/44.1 kHz mono WAVs) plus `src/audio/sampleManifest.ts` and `public/samples/manifest.json`. The generated files are committed, so neither the script nor network access is required to build or run the app.

## Verification

`npm test` covers 47 checks:

- structural invariants and the 24-PPQN table for all 28 built-in meters, including every reasonable Western time signature from 2/4 to 17/16;
- exact kick, backbeat-snare and ghost-snare placement for all 34 grooves, group-start alignment for the odd-meter variants, open-hat choke safety and the short choked-crash opening accent on every groove;
- structural invariants for all curated polyrhythm ratios, incl. lcm/apex determinism and non-coprime cases;
- 24-PPQN cycle seconds and swing tick offsets;
- tempo regulation (whole BPM, groove-window clamping, tempo preservation across groove changes) and accent-to-velocity-layer mapping;
- accent specs changing multiple synthesis dimensions (not gain alone), accent cycling, deterministic density gating, Flat and Apex-override rules;
- custom meter editor parsing/validation (partial pulses, non-whole ticks, step limit);
- five-kit manifest integrity: every kit maps every canonical voice to distinct samples, the 0.2 s choked-crash accent, 239 bundled WAVs with RIFF/WAVE headers, size budget, retired-folder absence, and a copy check that the shipped product stays Western and drum-focused;
- JSON round-trip at schema v3 (including `kitId`, sync/local state fallback and rejection of unknown kits), pristine-vs-edited detection, hostile/malformed/retired input rejection and stored-state rejection;
- SMF header/tempo/time-signature/markers/note-on parsing across odd, compound and 16th-note meters, the short choked-crash MIDI note, and accent/density-derived velocities.

Manual checklist for a local preview:

1. Press Play once → status becomes “Audio ready”; kick, snare and hats play in time with a short opening accent (not a ringing crash); step highlight and cycle progress stay in sync; console shows no errors. The drone is off until you enable it.
2. Cycle the **Drum kit** dropdown through Studio, Room, Lo-Fi, Overhead and Hybrid Punch while playing → the groove continues, the character changes, and all five kits finish preloading in the background.
3. Move the tempo slider, use −/+, type an out-of-range BPM and tap tempo → BPM clamps to the displayed groove window. Change grooves within 4/4 → 108 BPM is preserved where it fits and clamped where it does not; change meter → nominal tempo for the new groove.
4. Leave **Polyrhythm** on **No polyrhythm** → straight grooves only. Pick `4:5` and Build → a 20-step polyrhythm loads; choose **No polyrhythm** → the previous straight groove returns. Build `3:4` → the hand-authored 3:4 groove loads.
5. Step through the time signature list (5/4, 7/8 variants, 9/8, 11/8, 13/8, 15/8, 15/16, 17/16) and each groove; check the counting line and grid grouping.
6. Pause/Resume/Stop; switch meters while playing; drag Density and Swing; toggle accent modes; edit cells; add a tom/percussion lane; reset groove.
7. Enable the optional drone → a root + fifth pad sounds; switch root notes; disable again.
8. Edit a custom meter via the editor (`9/8` with pulse value 8, subdivision 2, groups `6+6+6`) → 18-step grid with groups `3+3+3`.
9. Export JSON/MIDI; import the JSON; reload → state (including kit and tempo) restores. In a production build, wait for “Offline ready”, disconnect the network/stop the server, reload → app, kits and settings still work.

## Browser notes

- Needs a modern browser with Web Audio, ES modules, `AudioContext.decodeAudioData` for WAV, `StereoPannerNode`, and `structuredClone`-free code (uses JSON cloning) — current Chrome, Edge, Firefox and Safari.
- Audio starts only after a user gesture (browser autoplay policy).
- Service-worker offline reload works in production builds over HTTPS or localhost; the Vite dev server intentionally does not register it.
- Timing accuracy depends on browser timer delivery for wake-ups; the 100 ms lookahead absorbs normal 25 ms jitter. Foreground/visible playback is the target; when a tab is heavily throttled the scheduler drops missed time instead of bursting.
