# Polyrhythm — Drum + Drone Studio

An offline-first static rhythm studio for GitHub Pages. A sampled acoustic drum kit and real tabla bols sit inside a 24-PPQN step grid with authored grooves, accent-aware synthesis, a cycle-synced Sa–Pa drone, and JSON/MIDI export.

No accounts, analytics, CDNs, remote fonts, or runtime network calls. Every sample is bundled in `public/samples/` and precached by a generated service worker.

## Quick start

```bash
npm install
npm run dev       # http://127.0.0.1:5173
npm test          # 44 geometry, groove, accent, sample and MIDI checks
npm run build     # type-check + static build into dist/
npm run preview   # production build at http://127.0.0.1:4173
```

Open the page and press **Play** (or tap a non-control area and press **Space**). The first gesture unlocks the `AudioContext`, loads and decodes the local kit, and starts the drone if it is enabled.

## What it does

- **Real recorded drums, not pure synthesis.** 65 bundled CC0 WAVs (17 sample views) with velocity layers, round-robin takes, open-hat choking, a generated room impulse and master compression.
- **Song-ready grooves.** Rock/Pop backbeat, four-on-the-floor disco-pop, swung boom-bap, two 5/4 `3+2` grooves, two 7/8 `2+2+3` grooves, a 3:4 polyrhythm groove, and an authentic Teental theka with real bayan/dayan bols.
- **Accurate grids.** 24 PPQN, whole-tick step divisions, no random timing. Swing is expressed as integer 24-PPQN tick delays and applied identically to audio and MIDI.
- **Polyrhythm generator.** Curated ratios and custom `A:B` (`2–8`, `lcm ≤ 30`), always exactly `lcm(A, B)` pulses per cycle with deterministic apex coordinates.
- **Editable passes.** Click any grid cell to cycle `empty → S → B → G → A → K → g → empty`; Shift-click, right-click or Delete clears. Add instrument lanes, edit the meter/grouping, reset the groove, or switch between Authentic / Flat / Apex accent overrides.
- **Cycle-synced drone.** Selectable Sa (C3–B3), fifth at `1.5 × root`, stereo-detuned oscillator bank, 120 Hz HPF, brightness low-pass, LFO at one cycle per bar, and configurable ducking on sam/downbeats. The panel shows a live technical readout of Sa, Pa, LFO frequency and cycle length.
- **Transport extras.** Tap tempo (Tap button), BPM ±1 buttons, master volume, cycle/step readout, progress bar, and Space to toggle play/pause when focus is not inside a control.
- **Local persistence.** Working meter, groove, BPM, mode, density, volume and drone settings autosave under `polyrhythm.studio.v1`. No practice log is stored or exported.
- **Offline PWA.** A build-generated precache-first service worker stores every emitted asset (including all 65 WAVs) under a relative scope, with local manifest and icons.

## Requirements → implementation

| Requirement | Where it lives |
|---|---|
| Every meter uses `{ stepsPerCycle, subdivision, groups, accentsByStep }` with `sum(groups) === stepsPerCycle` | `src/types.ts`; `BUILTIN_METERS` and validators in `src/audio/presets.ts` |
| Polyrhythms `A:B` use `lcm(A, B)` pulses per cycle with deterministic coincidences | `makePolyrhythmMeter`, `makePolyrhythmGroove`; tested in `tests/studio.test.ts` |
| Accents change gain **and** synthesis parameters, never gain alone | `ARTICULATIONS` + engine parameter shaping; every accent pair is tested for ≥ 2 non-gain differences |
| 25 ms wake-up / 100 ms lookahead, all audio scheduled on the AudioContext clock, no direct timer triggers | `JamEngine` in `src/audio/engine.ts` |
| Relative `./` asset paths for `https://<user>.github.io/<repo>/` | Vite `base: './'`, relative links in `index.html`, scope-relative service worker |
| Realistic drums and accurate rhythms applicable to songs | Bundled CC0 recordings, velocity layers + round robin, hat choking, per-groove counting notes and exact-placement tests |

## Meters and 24-PPQN timing

`PPQN = 24`. Ticks per grid step are `24 × 4 / (beatUnit × subdivision)`, so every preset maps to whole MIDI ticks.

| Preset | Pulse value | Steps | Subdivision | `groups` | Metric grouping | Ticks/step | Cycle ticks |
|---|---:|---:|---:|---|---|---:|---:|
| 4/4 — Divisive | 4 | 16 | 4 | `[4,4,4,4]` | four quarter-note beats, 16th grid | 6 | 96 |
| 5/4 — 3+2 | 4 | 20 | 4 | `[12,8]` | 12 + 8 cells = 3 + 2 beats | 6 | 120 |
| 7/8 — Aksak 2+2+3 | 8 | 14 | 2 | `[4,4,6]` | 4 + 4 + 6 cells = 2 + 2 + 3 eighth pulses | 6 | 84 |
| 3:4 — Polyrhythm | 4 | 12 | 4 | `[4,4,4]` | 3 pulses (0,4,8) vs 4 pulses (0,3,6,9), lcm 12 | 6 | 72 |
| Teental — 16 matras | 4 | 16 | 1 | `[4,4,4,4]` | four vibhagas of four matras | 24 | 384 |

BPM is quarter-note BPM. Cycle time = `steps × ticks/step × 60 / (BPM × 24)`.

**Swing:** on 6-tick (16th) grids, `swingTicks` (0, 1 or 2) delays odd steps by that many ticks (50%, 58.3%, 66.7% long-short pair). The cycle length is unchanged, and MIDI receives the same tick offsets.

**Custom meters:** the Meter & group editor takes grid-step groups (for example `12+8`), a pulse value (4/8/16) and cells per pulse. Every group must contain whole pulses, `sum(groups) ≤ 48`, and each pulse must map to whole 24-PPQN ticks. Applying rebuilds a starter groove; inline preview explains every error before Apply is enabled.

## Groove library

Each built-in groove has a suggested BPM range, a description and a “Counting” line, and is locked down by exact placement tests.

- **4/4 Rock / Pop Backbeat** — kick on 1, 3, 3&; snare on 2 and 4; closed 8th hats, open hat on 4& choked on the next downbeat; density adds 16th ghost hats and a soft snare pickup on 4a.
- **4/4 Four-on-the-Floor Pop / Disco** — kick on every quarter; snare on 2 and 4; closed hats on beats and open hats on every offbeat 8th, choked by the following closed hat; density adds 16th shaker and ghost snares on 2a and 4a.
- **4/4 Boom-Bap (16th swing)** — kick on 1, 2a and 3&; snare on 2 and 4; 8th hats with swung 16th ghost hats; two ticks of swing (66.7%).
- **5/4 Odd Rock (3+2)** — kick on pulses 1, 3, 4; snare on pulses 2 and 5; 8th hats, open hat on 4&; ghost snares/hats as fill.
- **5/4 Syncopated Groove (3+2)** — kick on 1, 2&, 4, 5&; snare on pulses 2 and 5; 8th hats with open hat on 4&.
- **7/8 Aksak Rock (2+2+3)** — kick on pulses 1, 4, 5; snare on pulses 3 and 7; hats on all seven eighth pulses, open hat on pulse 6 choked on pulse 7; ghost 16ths.
- **7/8 Half-Time Drive (2+2+3)** — kick on pulses 1 and 5; snare on 3 and 7; low tom on pulse 4; same 8th hat framework.
- **3:4 Polyrhythm Groove** — kick carries the 3-layer (steps 1, 5, 9); snare carries the 4-layer (steps 1, 4, 7, 10); ride bell on apex step 1; 8th hats with ghost 16ths.
- **Teental Theka** — `Dha Dhin Dhin Dha | Dha Dhin Dhin Dha | Dha Tin Tin Ta | Ta Dhin Dhin Dha`. Sam = matra 1, Tali = matras 5 and 13, Khali = matra 9. Dha = na + ghe, Dhin = tun + ghe, Tin = tun, Ta = te/tas. Khali and its closing Ta are voiced on dayan alone (no bayan); the untouched theka has no ghost cells, so the density and swing sliders are intentionally inactive there.

**Polyrhythm generator:** curated coprime ratios plus custom `A:B` with `2 ≤ A,B ≤ 8` and `lcm ≤ 30`. It creates exactly `lcm(A,B)` steps, kick on the A-layer, snare on the B-layer where it does not coincide, cymbal on every coincidence (apex), quarter/grid hats and optional ghost hats. Building 3:4 loads the hand-authored 3:4 groove.

## Accent grammar

Stored accents are `sam`, `backbeat`, `group`, `apex`, `khali`, `ghost`. The grid shows them as single-letter codes, and the read-only **Metric accents** row mirrors `meter.accentsByStep`.

| Code | Accent | Default voice | Gain | Articulation applied to the chosen sample |
|---|---|---|---:|---|
| `S` | `sam` | kick | 1.00 | High-velocity layer; pitch 1.00→0.965 over 90 ms; low-pass 5.6 kHz→480 Hz over 200 ms; natural decay |
| `B` | `backbeat` | snare | 0.84 | High-velocity layer; pitch 1.02→1.00 over 55 ms; low-pass 8.2 kHz→2.1 kHz; natural decay |
| `G` | `group` | perc | 0.64 | Mid velocity layer; pitch 1.008→0.995; low-pass 5.4 kHz→1.9 kHz; 90% decay envelope |
| `A` | `apex` | bell | 0.90 | High-velocity layer; pitch 1.028→1.00 over 150 ms; high-pass 170→280 Hz; full tail |
| `K` | `khali` | hat | 0.42 | Low-mid layer; pitch 1.045→1.028; high-pass 260→460 Hz; 55% decay envelope (damped) |
| `g` | `ghost` | hat | 0.19 | Lowest layer; pitch 1.065→1.045; high-pass 380→720 Hz; 36% decay envelope; gated by density |

- **Authentic:** every hit uses its stored accent.
- **Flat:** every active hit uses a neutral articulation (gain 0.52, mid velocity layer, pitch 1.004→1.0, low-pass 6.2→3.3 kHz, 72% decay) with the same samples and placement.
- **Apex:** `sam`/`apex` hits (plus step 1 / poly coincidences) keep full articulation; all other active voices use the soft, tight ghost articulation.

**Density / fill** gates only `ghost` cells. Each ghost hit has a deterministic priority (FNV-1a hash of meter id, step, lane and variant, or an explicit `fill` threshold from authored/imported data): 0% plays none, 100% plays all. Structural hits are never dropped. The grid dims gated ghost cells.

## Audio engine

- **Unlock:** `AudioContext` is created/resumed lazily inside the first pointer/key gesture or Play click; later calls retry `resume()` if the context was suspended. Samples are fetched from relative `samples/...` paths and decoded with `decodeAudioData` through a six-way pool. Status is reported as locked / loading / ready / suspended / error.
- **Scheduler:** a 25 ms `setInterval` is only a wake-up. `scheduleAhead()` books everything within a 100 ms horizon on timestamps derived from `ctx.currentTime`. Sample starts, gain envelopes, filter sweeps, hat chokes and drone automation all use future timestamps. A late wake-up drops missed time instead of bursting. BPM changes apply from the next unscheduled step; meter/subdivision changes restart cleanly from step 1. Pause/Stop fade pending voices, with pending voices held silent via an initial gain of 0.0001.
- **Playhead:** scheduled steps carry their audio timestamps into a queue; `requestAnimationFrame` drains due events, highlights the column, and advances readouts/progress.
- **Drums:** 17 variants, 65 WAVs, 1–3 velocity layers, 1–4 round-robin takes, deterministic rotation. Hats share a choke group: any hat stroke closes an active open hat at the new stroke’s start time. A short generated stereo impulse feeds a convolver send; a compressor and master gain sit before the destination.
- **Drone:** root + fifth (`1.5 × root`) + octave from five detuned, panned oscillators. Chain: sum → HPF 120 Hz → brightness low-pass → LFO gain → duck gain → level → master. The sine LFO runs at `1 / cycleSeconds` with phase restarted on transport start/resume and modulates both amplitude and filter brightness. Every cycle downbeat and every resolved `sam` accent schedules a fast-attack, slow-release duck (default 22%). The drone can keep running while transport is stopped.
- **Level safety:** samples are peak-normalised at −0.5 dBFS during preparation, variant gains balance kit pieces, and the master compressor smooths coincident layers. Master defaults to 82%.

## Interface

The UI is a paper-and-ink studio sheet rather than a glossy dashboard:

- flat warm paper background with a faint 32 px rule grid, ink panels with 1 px rules and tiny corner radii;
- one dark transport bar, one accent red (`#cf4a2c`), letter-coded sequencer cells instead of decorative glyphs;
- condensed uppercase headings and monospaced labels/numbers; system/local fonts only;
- no gradients for decoration, glass blur, glow, floating blobs or pill badges;
- compact groove notes (description, counting, grid/cycle/lane/timing facts) instead of badge clutter;
- a live technical drone readout, tap tempo, reset-groove button disabled when there is nothing to reset, and keyboard-visible focus outlines.

## Persistence, offline and layout

- **localStorage:** `polyrhythm.studio.v1` stores the working meter, groove, BPM, accent mode, density, master volume and drone. Saves are debounced; invalid data falls back to defaults; storage failures show a toast and leave the session usable in memory. The retired `polyrhythm.practice.v1` key is removed on boot.
- **Service worker:** `vite.config.ts` emits `dist/sw.js` after the build with a fingerprinted cache name and a precache list of every emitted file. URLs resolve against the worker’s own directory, so the build works under `/repo/`. Cache lookups use `ignoreSearch` and `ignoreVary` (Vite preview and some hosts add `Vary: Origin`, while module scripts/styles with `crossorigin` send an Origin header). Navigations fall back to cached `index.html`.
- **PWA manifest:** relative `start_url: "./"`, scope `./`, local SVG + 192/512 PNG icons in the paper/ink palette.

```
index.html                     UI shell: transport, pattern, grid, editor, drone, project
src/types.ts                   Shared interfaces, accent grammar, project schema types
src/audio/engine.ts            JamEngine: unlock, graph, scheduler, sample playback, drone
src/audio/presets.ts           Meters, grooves, accent specs, timing, validation, resolution
src/audio/sampleManifest.ts    Auto-generated manifest of bundled WAVs
src/io.ts                      JSON validation/round-trip, MIDI writer, storage parsing, defaults
src/main.ts                    DOM wiring, rendering, rAF playhead, export/import, shortcuts, SW
src/styles.css                 Paper/ink studio styling, responsive rules
public/samples/kit/*.wav       53 Virtuosity Drums one-shots
public/samples/tabla/*.wav     12 mmiron tabla bol one-shots
public/icon.svg, icon-*.png    Local PWA icons
scripts/prepare_samples.py     Reproducible download/trim/normalise/manifest generator
tests/studio.test.ts           44 Vitest checks
.github/workflows/deploy.yml   Test, build and deploy dist/ to GitHub Pages
THIRD_PARTY_NOTICES.md         CC0 sample provenance
```

## Export / import

- **JSON** (`Export JSON`): `{ kind: "polyrhythm-jam-project", schemaVersion: 2, exportedAt, sampleKitVersion, studio }`. No practice log is included. Import validates meter invariants, groove length/lane/accent/sample variant, polyrhythm metadata, BPM, density, swing, drone ranges and master volume, with clear errors and no partial state mutation. Files over 4 MB are rejected. Legacy schema v1 files still import; their `practiceLog` field is ignored.
- **MIDI** (`Export MIDI`): hand-written Standard MIDI File format 0, division 24 PPQN, channel 10, one cycle. Includes track name, tempo, time signature (cycle length over pulse value), Sam/Tali/Khali markers, and note-on/off events with accent-derived velocities and lengths. Density gating, accent override and swing ticks come from the same resolver as audio. GM notes: kick 36, snare 38, cross-stick 37, closed hat 42, open hat 46, pedal hat 44, crash 49, ride bell 53, high tom 50, low tom 45, shaker 82, cowbell 56, claves 75, bayan 64, dayan Tin/Na 63, dayan Ta 62. Tabla notes are GM approximations for DAW playback; the app plays the real tabla samples.
- **Not implemented:** MIDI import. Import covers project JSON only.

## GitHub Pages deployment

1. Push the repository to GitHub (default branch `main`).
2. In **Settings → Pages**, set **Source** to **GitHub Actions**.
3. The workflow installs with `npm ci`, runs `npm test`, builds `dist/` and deploys it as the Pages artifact.

All asset URLs are relative so the site works from `https://<user>.github.io/<repo>/` without extra configuration. Service workers require HTTPS or localhost. `npm run preview` serves the production build locally; the Vite dev server does not register the service worker.

## Sample provenance and regeneration

All bundled recordings are **CC0 1.0 Universal**. Full file lists and processing notes are in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

- Acoustic kit: [Virtuosity Drums](https://github.com/sfzinstruments/virtuosity_drums) by Versilian Studios & Karoryfer Samples, pinned commit `9f04cf9a…`.
- Tabla bols: [“tabla bols” by mmiron, Freesound pack 8162](https://freesound.org/people/mmiron/packs/8162/) (CC0), pinned mirror commit `82d2a35b…`.

To change the selection, edit `scripts/prepare_samples.py` and run:

```bash
python -m pip install numpy soundfile
python scripts/prepare_samples.py
```

The output WAVs (~3.3 MB total, 16-bit/44.1 kHz mono), `src/audio/sampleManifest.ts` and `public/samples/manifest.json` are committed, so neither the script nor network access is needed to build or run.

## Verification

`npm test` covers:

- structural invariants for every built-in meter and all curated polyrhythm ratios, including lcm/apex determinism and non-coprime cases;
- the 24-PPQN preset table, cycle seconds and swing tick offsets;
- exact groove hit placements/counting anchors, Teental bols/markers/dayan-only khali;
- accent specs changing multiple non-gain synthesis dimensions, letter codes and cell cycling;
- deterministic density gating (0%/100%/thresholds), Flat and Apex articulation rules;
- custom meter validation (partial pulses, non-whole ticks, step limit);
- bundled sample manifest, WAV RIFF/WAVE headers, file count and size budget;
- JSON round-trip, schema v2 export without a practice log, legacy v1 import with ignored log data, hostile/malformed input rejection and stored-state rejection;
- SMF header/tempo/time-signature/markers/note parsing, swung ticks and accent/density-derived velocities.

Manual checklist in a production preview:

1. Press Play (or Space outside a control) → “Audio ready”; drums and drone play; highlight and progress stay in sync; no console errors.
2. Tap tempo four times, BPM ±, Pause/Resume/Stop, Space toggle, master volume.
3. Switch presets/ratios/grooves while playing; adjust Density, Swing, Accent override, Drone sliders/root/toggle.
4. Edit cells, clear with Shift-click/right-click/Delete, add a lane, reset groove, and check the Drone readout updates with BPM/meter/root changes.
5. Open the Meter & group editor and apply `9/8`, pulse 8, subdivision 2, groups `6+6+6` → 18-step grid with `3+3+3` groups.
6. Export JSON (schema v2, no log), export MIDI, import both a v2 file and a v1 legacy file.
7. In the production build, wait for “Offline ready”, stop the preview server, reload → app, samples and saved studio state still work offline.

## Browser notes

- Requires a current browser with Web Audio, ES modules, WAV `decodeAudioData`, `StereoPannerNode` and service workers (Chrome, Edge, Firefox, Safari).
- Audio starts only after a user gesture.
- Timing relies on browser timer delivery for 25 ms wake-ups; the 100 ms lookahead absorbs normal jitter. Heavily throttled background tabs drop missed time instead of bursting when they resume.
