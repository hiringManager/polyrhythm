# Polyrhythm — Integrated Splice Lab & Drum Pattern Generator

An offline-first drum pattern generator with **everything on one page at `/`** — no separate studio option or mode switch. The **Pattern source** panel holds the full studio: 27 built-in multi-bar patterns across 24 time signatures, a sampled acoustic drum kit (**AVL Drumkits “Red Zeppelin”** by Glen MacArthur, CC-BY-SA 3.0, five recorded velocity layers per piece), the editable grid, sheet view, an optional polyrhythm builder behind a **No polyrhythm** default, and a practice drone. The **Cut & splice** panel directly below cuts that source pattern into slices, then reseeds and rebuilds it into new beats; **Resulting beat** previews the cutup. One shared transport, tempo, swing, master volume, clock and sampled engine drive both: Monitor **Spliced / Original** chooses whether the cutup or the untouched source plays. Patterns are authored and counted in standard Western notation, every groove can be edited, rebuilt from custom pulse groups, or viewed as a staff sheet, and grid edits feed the splicer live. Old `/studio.html` and `/splice.html` URLs redirect to `/` and keep their query/hash.


## Quick start

```bash
npm install
npm run dev       # http://127.0.0.1:5173
npm test          # 74 meter, groove, tempo, swing, sample-kit, sheet-view, theme/stop/sizing, JSON, MIDI, Splice Lab generation/history/persistence, mobile-audio/wake-lock, compact-UI/keyboard and copy checks
npm run build     # type-check + static build into dist/
npm run preview   # serve the production build at http://127.0.0.1:4173 (one integrated page)
```

Open `http://127.0.0.1:5173/` and press **Play**. The first gesture loads the local kit (70 small WAVs, about 5.5 MB) and the beat starts playing as soon as decoding finishes. The page stacks the shared transport, **Pattern source** (groove menu, info, Polyrhythm, grid/sheet, Edit pattern, Optional drone), **Cut & splice** (slice size, seed, cutup intensity, pads, Undo/Redo and transforms) and **Resulting beat** preview, with no separate screen to visit. The default is the two-bar 4/4 Fusion Pocket cut into eight 4-step slices (6 ticks per step) with seed 4821 and 45% cutup intensity at 100 BPM. The studio state and the splice plan are stored in separate session keys, so each keeps its own settings even though they share one transport and engine.

## Design principles

- **Real, well-recorded samples.** The kit is the AVL Drumkits Red Zeppelin rock kit: Ludwig 26" kick, Porkpie snare, sidestick, Ludwig 14" tom and 18" floor tom, Sabian Rock hats, Zildjian A 20" crash, Sabian AAX 20" ride and ride bell (the shorter, smoother ride pair from the same library, lightly trimmed on the faders so the cymbal is not harsh or overpowering), tambourine, cowbell and hand clap. Every voice keeps all **five velocity layers** as recorded; no round-robin or artificial reverb is baked in.
- **No accent processing.** There are no pitch envelopes, filter sweeps, decay cuts or accent modes. A hit's authored velocity (0.05–1) selects the recorded velocity layer and applies a small 70–100% gain trim. Ghost notes are simply quieter layers; backbeats are louder layers.
- **One global tempo.** BPM is a single studio setting, persisted and shared by every groove and meter. Switching groove, switching meter, building a polyrhythm or editing a pattern never changes it. Only the tempo controls (slider, number, −/+, Tap) change tempo, inside the single 40–220 range.
- **Multi-bar phrases, not one-bar loops.** Almost every groove is a two-bar phrase with a real fill or variation in bar 2. 9/4 and 15/8 are long single-bar phrases with the fill written in.
- **No automatic crash cymbal.** Grooves do not open with a ringing cymbal. Hi-hats carry the time with ride-bell accents that replace the closed hat on the accented step (never doubling it); the ride cymbal and crash samples exist for manual edits and MIDI export, but no built-in groove uses them.
- **Polyrhythm is opt-in.** The Polyrhythm panel defaults to **No polyrhythm**. Building a ratio loads a polyrhythm etude (the 3:4 one is a two-bar phrase); choosing **No polyrhythm** returns to your last straight groove.
- **Drums first, few controls.** Time signature & groove, Play and Tempo are the whole main screen. Pattern editing, the polyrhythm builder and the optional practice drone are collapsed panels.
- **Dark by default.** The studio opens in a warm dark theme. A compact **Dark mode** toggle in the header switches to the light theme and remembers the choice (`polyrhythm.theme`, kept out of project JSON). The transport stays dark in both themes.
- **Stop means stop.** The Stop button halts playback, clears active drum voices and also silences the optional drone, flipping its switch and badge off and saving that state.
- **Phone-ready.** Phones and tablets get ≥44 px touch targets, 16 px form text (no iOS focus zoom), compact CSS-only transport. While playing, the Screen Wake Lock API keeps the screen from sleeping; Pause/Stop release it and returning to the tab reacquires it when playback is still active. Unsupported or denied wake locks never affect audio.
- **Less text, help on demand.** Helper sentences live in small `?` help bubbles (hover or keyboard focus on desktop, tap for a fixed bottom sheet on phones; Escape or tapping elsewhere closes them), not in visible paragraphs. The transport, pattern header, Splice panels and footer show only controls, live values and the required attribution.
- **Space starts and stops.** Outside form controls, Space starts playback from stopped and fully stops anything active — including a paused phrase — matching the Stop button, not Pause. Play/Pause and Stop still work as labeled.

## Tempo

- One global tempo: default **100 BPM**, range **40–220**, whole BPM, quarter-note beats per minute.
- Tempo is clamped and rounded only by `clampBpm`; there are no per-groove tempo fields or ranges. Swing is likewise one global setting, never stored on a groove.
- While playing, a tempo change applies from the next unscheduled grid step on the AudioContext clock. With straight swing, every step is `stepTicks × secondsPerTick(bpm)` apart (6 ticks × 60 / (BPM × 24) for every built-in meter).
- The tempo slider, number input, −/+ buttons and Tap tempo all write through the same `setBpm` function.

## Swing

- The **Swing** slider sits in the top transport next to Tempo: **50–75%**, default **50% shown as Swing Off / “No swing”** (straight time), with a short feel label when moved (Light swing / Triplet swing at 62–69% / Heavy swing at 70%+).
- Swing pairs adjacent grid steps inside each bar (steps 0–1, 2–3, …). At ratio `swing / 100`, the first step of a pair owns `2 × step × ratio` and the second owns the remainder, so every pair still lasts exactly two straight steps and the phrase/bar length never changes. At 66% a pair splits roughly 2:1 (triplet swing).
- Pairing resets at each bar line so bar downbeats are never delayed, and odd-length bars (the 5/16–17/16 riff meters) leave their last unpaired 16th straight.
- Changing swing while playing applies from the next unscheduled step; BPM and the playhead/counter stay locked to the swung audio timestamps. Swing is saved in the studio state, included in project JSON, and shifts odd-16th onsets in MIDI export (clamped to whole 24-PPQN ticks; default straight).
- `clampSwing()` and `swingGapSeconds()` in `src/audio/presets.ts` are the single source of truth for the range and timing.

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

**Custom meters:** the meter editor takes **groups in pulses** (for example `3+2` or `2+2+3`), a **pulse note** (quarter, eighth or sixteenth) and a **grid** resolution labelled in note values (for example “16th notes · 4 per pulse”). The meter is named automatically from the result (for example `5/4 — 3+2`). A bar can hold at most 48 grid steps and every pulse must divide into whole 24-PPQN ticks; applying rebuilds a one-bar starter groove — without touching tempo or swing.

## Groove library (27 grooves)

Every groove is validated for bar length, lane/voice matching, one hit per lane per step and velocity range.

**Accent hierarchy (Western metric stress):** every bar downbeat kick is the top accent (`1.0`); group-start kicks sit at `0.86–0.90` and syncopated pushes at `0.80–0.85`; snare backbeats/fill snares are `0.90–0.95` (soft fill pickups `0.55`, ghost snares `0.35`); closed hats are `0.66` on the beat / `0.50` on the off-beat 8th with ghost 16ths at `0.32`; open hats lift to `0.72`; ride-bell accents sit at `0.70` (above every closed hat, and they replace the hat on that step); tom fills build evenly from about `0.80` to `0.94` and never exceed the snare accent. The sheet view prints a standard `>` accent above each column that carries a hit at `0.92` or above, and parentheses around ghost notes.

| Groove | Meter | Bars | Character |
|---|---|---:|---|
| **4/4 Fusion Pocket** *(default)* | 4/4 | 2 | Syncopated kick 1, 2&, 3&; backbeat 2, 4; ghost snares 2a, 3e, 4a; 8th hats with ghost 16ths; ride bell on 3. Bar 2 ends with a 4e soft snare and 4&/4a high/low tom fill. |
| **4/4 Prog Rock Drive** | 4/4 | 2 | 3+3+2 kick hemiola (1, 2&, 4); backbeat 2, 4; 8th hats with ghost 16ths; ride bell on 3. Bar 2 has ghost-snare pickups 1e/1a and a 4e–4a snare–tom fill. |
| **4/4 Prog Half-Time** | 4/4 | 2 | Kick 1, 2&, 3&; snare backbeat on beat 3; ghosts on 1a, 3a, 4a; ride bell on 3; bar 2 adds a 4e ghost and 4&/4a tom pickup. |
| **3/4 Prog Waltz Drive** | 3/4 | 2 | Kick 1, 3, 3&; backbeat 2; ghosts 2a, 3a; ride bell on 2; bar 2 leaves beat 3 to a 3e ghost snare, 3& high tom, 3a low tom fill. |
| **2/4 Fusion Drive** | 2/4 | 2 | Kick 1, 1a, 2&; backbeat 2; ghost snare 2a in bar 1 (2e in bar 2); ride bell on 1; bar 2 ends on a 2a low tom. |
| **5/4 Prog Drive (3+2)** | 5/4 — 3+2 | 2 | 3-group kick–snare–kick, 2-group kick–snare; ride bell on pulse 4; bar 1 open hat 4&, bar 2 open hat 3&; bar 2 ends with a 5e soft snare and 5&/5a tom fill. |
| **5/4 Fusion Turnaround (2+3)** | 5/4 — 2+3 | 2 | Kick 1, 3, 4&; snare 2, 5; ghosts 2a, 3a (and 5a in bar 1); ride bell on 3; open hat 5& in bar 1; bar 2 ends with a 5e–5a snare–tom fill. |
| **6/4 Prog Gallop (3+3)** | 6/4 | 2 | Galloping kick 1, 3, 4, 6; snare 2, 5; ghosts 2a, 3a, 5a, 6a; ride bell on 4; bar 2 fills 5&–6a with high toms, low toms and two snares. |
| **7/4 Prog Drive (4+3)** | 7/4 | 2 | Kick 1, 3, 5, 6&; snare 2, 6; ghosts 4a (and 7a in bar 1); ride bell on 5; bar 1 open hat 7&, bar 2 open hat on 7 then 7& high tom and 7a low tom. |
| **9/4 Prog Cinematic (3+3+3)** | 9/4 | 1 | Three 3-beat arcs: kick on each arc's first and third beats (1, 3, 4, 6, 7, 9); snare 2, 5, 8; ghosts 3a, 6a; ride bells on 4 and 7; open hat 9&. |
| **5/8 Prog Rush (2+3)** | 5/8 | 2 | Kick 1, 3, 4&; snare 2, 4; ghost snare 5&; ride bell on pulse 3; bar 2 ends with high tom on 5 and low tom on 5&. |
| **6/8 Prog Drive (3+3)** | 6/8 | 2 | Kick 1, 3, 4, 6; snare 4 with ride bell; ghosts 2&, 5&, 6&; open hat on 6; bar 2 ends with high tom on 6 and low tom on 6&. |
| **7/8 Prog Drive (2+2+3)** | 7/8 — 2+2+3 | 2 | Kick 1, 4, 5; snare 3, 7; ride bell on 5; open hat 6; bar 2 adds a kick on 3&, ghosts 2&/5& and closes with a low tom on 7&. |
| **7/8 Prog Limp (3+2+2)** | 7/8 — 3+2+2 | 2 | Kick 1, 4, 6; snare 3, 7; ghosts 2&, 5&, 7&; ride bell on 4; open hat 7; bar 2 drops the open hat and adds a low tom on 7&. |
| **9/8 Prog Drive (3+3+3)** | 9/8 | 2 | Kick–snare in every 3-pulse group with ride bells on pulses 4 and 7; bar 1 adds a kick on 8 and an open hat on 9; bar 2 ends with a high/high/low/low tom fill over pulses 8–9. |
| **11/8 Prog Drive (3+3+3+2)** | 11/8 | 2 | Kick 1, 4, 7, 10; snare 3, 6, 9, 11; ride bells outline the 3-pulse group starts; open hat 11; bar 2 ends with a high/high/low/low tom fill over pulses 10–11. |
| **12/8 Slow-Burn Prog (3+3+3+3)** | 12/8 | 2 | Slow four-dotted-quarter feel; kick 1, 6, 7, 12; snare 4, 10; ghosts 4&, 8&, 12&; ride bell on 7; open hat 12; bar 2 ends with a 16th-note tom fill across pulses 11–12. |
| **13/8 Prog Drive (3+3+3+4)** | 13/8 | 2 | Kick 1, 4, 7, 10, 13; snare 3, 6, 9, 12; ride bells on 4, 7, 10; open hat 13; bar 2 finishes with a six-cell fill: high/high toms, low/low toms, snare pair. |
| **15/8 Prog Cascade (3+3+3+3+3)** | 15/8 | 1 | Five dotted-quarter beats: kick on beats 1, 3, 4, 5 (pulses 1, 7, 10, 13); snare backbeats on beats 2 and 4 (pulses 4, 10); ride bells on beats 3 and 5; final two eighths are a high/low tom fill. |
| **5/16 Prog Burst (2+3)** | 5/16 | 2 | Kick 1, 3, 5; snare 4; ghost snare 2; hats 1, 3 with ghost on 2; bar 2 drops the 5 kick for a high tom. |
| **7/16 Prog Riff (2+2+3)** | 7/16 | 2 | Kick 1, 3, 5; snare 7; ghost snare 4; hats 1, 3, 5 with ghost 16ths; bar 2 swaps 16th 6 to a high tom. |
| **9/16 Prog Odd (3+3+3)** | 9/16 | 2 | Each 3-group runs kick–ghost snare–snare; bar 2 hands 16ths 8 and 9 to high and low toms. |
| **11/16 Prog Riff (3+3+3+2)** | 11/16 | 2 | Kick spine 1, 4, 7, 9, 10; snare 3, 6, 11; ghosts 5, 8; bar 2 closes with high/high/low toms on 9–11. |
| **13/16 Prog Riff (3+3+3+4)** | 13/16 | 2 | Three quick kick–snare waves plus a 10–13 four-16th group (kick 10, ghost 11, snare 12, kick 13); bar 2 turns 16ths 11–13 into a high/high/low tom fill. |
| **15/16 Prog Drive (4+4+4+3)** | 15/16 | 2 | Kick 1, 5, 9, 13, 15; snare 3, 11, 15; ghost snare 7; 8th hats with ghost 16ths; bar 2 ends with high/high/low toms on 13–15. |
| **17/16 Prog Riff (4+4+4+5)** | 17/16 | 2 | Kick 1, 5, 9, 13, 17; snare 3, 7, 11, 15; ghost snare 16; 8th hats with ghost 16ths; bar 2 closes with a three-16th tom fill on 15–17. |
| **3:4 Polyrhythm Groove** | 3:4 polyrhythm | 2 | Kick on the 3-pulse layer (1, 2, 3), snare on the 4-pulse layer (1a, 2&, 3e), ride bell on the downbeat; bar 2 adds high tom 3& and low tom 3a. |

Every groove shows its **Counting** line and grouping in the app. Counting uses standard 16th-note syllables (`e`, `&`, `a`) for quarter-note meters, pulse numbers with `&` for the second 16th of an eighth-note pulse in X/8 meters, and straight 16th numbers in the X/16 riff meters.

## Polyrhythm panel

- Default: **No polyrhythm** (Build disabled; straight meters only).
- Curated ratios or custom `A:B` with whole `2 ≤ A,B ≤ 8` and `lcm(A,B) ≤ 30`; press **Build** to load.
- Generated meters use `lcm(A,B)` steps per bar; kick plays the A-layer, snare answers on the B-layer where it does not coincide, the ride bell replaces the closed hat on each coincidence, and ghost hats fill the gaps.
- Choosing `3:4` and pressing Build loads the hand-authored two-bar 3:4 phrase.
- Choosing **No polyrhythm** while a polyrhythm is active returns to your last straight meter and groove. Tempo is untouched throughout.

## Sampled kit, playback and audio engine

The kit is **AVL Drumkits “Red Zeppelin”** (5-piece) by **Glen MacArthur**, licensed **CC-BY-SA 3.0**. Attribution and the licence notice are in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md). Converted WAVs in `public/samples/kit/` are derivatives under the same licence.

| Voice | Kit piece | Source files (AVL) | Layers |
|---|---|---|---:|
| `kick` | Ludwig 26" kick | `36-Ludwig26Kick-1…5.flac` | 5 |
| `snare` | Porkpie snare | `38-PorkpieSnare-1…5.flac` | 5 |
| `crossStick` | Sidestick | `37-Sidestick2-1…5.flac` | 5 |
| `hatClosed` / `hatOpen` / `hatPedal` | Sabian Rock hats (closed / semi-open / pedal) | `42-…`, `46-…`, `44-…` | 5 each |
| `crash` | Zildjian A 20" crash | `49-ZildjianA20Crash-1…5.flac` | 5 |
| `ride` / `rideBell` | Sabian AAX 20" ride / ride bell (shorter, smoother) | `51-SabianAAX20Ride-1…5.flac`, `53-SabianAAX20RideBell-1…5.flac` | 5 each |
| `highTom` / `lowTom` | Ludwig 14" tom / 18" floor tom | `45-…`, `43-…` | 5 each |
| `tambourine` / `cowbell` / `clap` | Tambourine / cowbell / hand clap | `54-…`, `56-…`, `39-…` | 5 each |

- **Files:** 14 voices × 5 layers = **70 WAVs**, 16-bit / 44.1 kHz mono, **5.13 MB total (5,256 KB)**, all bundled under `public/samples/kit/`.
- **Preparation:** decoded from the pinned AVL FLACs, trimmed of excess silence, shortened with fade-outs (kick 0.95 s, snare 0.65 s, toms 0.95–1.15 s, hats 0.35–0.65 s, crash 3.0 s, ride 1.8 s with a 320 ms fade, ride bell 1.4 s with a 260 ms fade, percussion 0.5–0.7 s) and scaled by one common gain (0.95). No sample is peak-normalised, so the recorded kit balance is preserved; playback adds only a modest trim on ride (0.88 ×) and ride bell (0.84 ×). The default **ride and ride bell are the Sabian AAX 20" pair**, chosen because the previous Zildjian A 24" ride/bell sounded too intense (brighter, longer and louder); the crash remains the Zildjian A 20". Built-in groove ride-bell accents also sit at 0.70, above every closed hat.
- **Velocity layers:** a hit's velocity maps onto the library's own layer ranges (MIDI 1–26, 27–52, 53–77, 78–102, 103–127). Ghost hits (0.35) use the second-softest layer, soft hits (0.55) the middle layer, normal hits (0.8) the fourth, firm backbeats and accents the hardest. On top of that, gain is trimmed to `70% + 30% × velocity` (ghost 80.5%, normal 94%, accent 100%). No pitch, filter or decay automation is applied.
- **Choke group:** closed, pedal and open hats share a choke group: any hat stroke fades a ringing open hat at the new stroke's start time.
- **Stereo placement:** subtle panning per voice (kick and snare centred, hats left, ride right, toms spread, percussion offset).
- **Master bus:** drum bus (0.8) → master sum → 28 Hz high-pass → gentle glue compressor (threshold −10 dB, ratio 3:1, 3 ms attack, 160 ms release) → master volume (default 82%).
- **Room:** a subtle 0.5 s stereo room send (0.05) high-passed at 300 Hz and low-passed at 6 kHz adds glue on top of the kit's natural room.
- **Loading:** `unlock()` loads the 70 WAVs with a 6-way fetch/decode pool; the status pill shows "Loading drum kit n / 70" and then "Audio ready". The service worker precaches all 80 emitted files for offline use.
- **Scheduler:** a 25 ms `setInterval` is only a wake-up; `scheduleAhead()` books 100 ms ahead on `ctx.currentTime` timestamps. Late wake-ups drop missed time instead of bursting. BPM and swing changes apply to the next unscheduled step; changing meter or phrase length restarts cleanly from step 0. Pause/Stop ramp active voices to silence and stop their sources.
- **Position readout and playhead:** the counter, step highlight and progress bar are driven from the audio clock by both `requestAnimationFrame` and the scheduler's 25 ms wake-up (`onTick`). Animation frames are paused or throttled when a window is occluded or a tab is in the background while audio keeps playing; the timer path keeps the readout advancing anyway, and visibility/focus resyncs pick up immediately on return. The rAF loop is exception-safe so it can never silently stop, and the progress bar is only written when its value changes.
- **Optional drone:** root (C3–B3) + perfect fifth + octave built from six detuned saw/triangle layers through a resonant low-pass and HPF 120 Hz. Every control is live and clearly audible: **Root note** retunes all layers; **Brightness** sweeps the low-pass from 240 Hz to 5.84 kHz; **LFO swell** runs at two swells per phrase and drives both tremolo (up to a ~90% volume swing) and a ±72% filter sweep; **Duck on kick** dips the drone on each downbeat / firm kick (110 ms hold + 85 ms recovery, decaying smoothly). LFO and duck settings are persisted and shown in the readout (`LFO 0.42 Hz · 2 swells per phrase`). Off by default; it can be switched on while stopped, and pressing **Stop** silences it and turns it off.

## Editing

- Click any grid cell to add or remove a hit at normal velocity (0.8). Shift-click, right-click or Delete removes a hit. Added hits use the lane's default voice (Kick, Snare, Closed hi-hat, High tom, Tambourine, Ride cymbal).
- Sequencer columns size to the available width (up to 54 px) with a **24 px minimum**; longer phrases keep 24 px columns and scroll horizontally instead of squeezing step numbers into one another. Column sizing re-fits automatically when the window or panel resizes and when switching back from Sheet view. Step numbers use tabular figures and clip inside their column as a safeguard.
- **Reset groove** restores the authored built-in pattern (or regenerates the polyrhythm / starter groove).
- The **Time signature & groove** menu lists all built-in phrases grouped by family (Common time, Odd & compound, 16th-note riffs); edited built-ins are marked `· edited`, and custom meters or edited polyrhythms appear under **Current**.
- The **Polyrhythm** panel sits directly above the sequencer toolbar/grid; **Edit pattern** stays below the grid. The old **Project** panel (JSON export/import and MIDI export buttons) and its sample-credit block have been removed from the page; the required sample attribution now sits in the footer.
- Under the menu, the pattern info block is intentionally short: **Grouping** and **Steps** only. The old style badges, pattern title, description, counting line, phrase-length and voice list are not shown in the app (the fields stay in project data for JSON compatibility).
- The **Edit pattern** panel has two plain sections:
  - **Lanes** — pick a missing instrument lane and press **Add lane** to add an empty row; click its cells to place hits. When every lane is shown the selector and button disable with a one-line note.
  - **Meter** — choose the pulse note, a grid resolution labelled in note values, and type the groups in **pulses** (`3+2`, `2+2+3`, `1+1+1+1`). A live preview shows the derived signature, step count and cells per pulse, and the Apply button stays disabled until the input is valid. Applying asks once, then rebuilds a one-bar starter pattern and closes the panel. The starter pattern puts kick on group starts, snare on each group's second pulse (or a 2-and-4 backbeat when groups are one pulse long, so a custom 4/4 still gets a kick–snare backbeat), hats on pulse cells and ghost 16ths between. Tempo and swing are untouched.

## Sheet view (test feature)

The **Sequencer | Sheet test** toggle sits in the pattern toolbar. The sequencer grid stays the default and is never replaced: switching to **Sheet** only hides it behind a read-only staff-notation rendering of the current phrase, and switching back restores the same editable grid.

- Each bar is drawn as its own staff system with a neutral percussion clef, time signature (stacked numbers, or the ratio for polyrhythm meters), barlines, bar numbers and the tempo mark.
- Notes follow a drum key: filled heads for kick, snare and toms; x heads for hi-hats, ride, crash, cross-stick, tambourine, cowbell and clap; an open diamond for the ride bell; `o` above open hi-hats and an underline for pedal hi-hat.
- Articulation follows the authored hits: ghost notes (velocity below 0.5) are parenthesised and dimmed; strongly accented columns (any hit at velocity 0.92+) carry a standard accent mark (`>`) above the top note; stems and double beams follow the meter's pulse grouping, isolated notes get flags, and silent chunks show rests.
- Grouping brackets beneath each staff mirror the sequencer's grouping row. A notation key lists only the voices used by the phrase.
- The sheet updates live with phrase, edit, tempo and reset changes; while playing, the current step column is highlighted on the sheet too (and stays in sync via the timer-backed readout).
- The view choice is in-memory only and is not stored in localStorage.

## Cut & splice (built into the main page)

Splicing is not a separate tool or mode. `index.html` is one direct page with one transport (`Play`, `Stop`, `Tempo`, `Swing`, `Master`, `Position`), one `JamEngine` and one clock. The **Pattern source** panel above provides the groove: any of the 27 grooves, edited cells, added lanes, polyrhythm builds and custom meters all become the source the splicer cuts. **Cut & splice** sits directly below it and **Resulting beat** below that. Only Monitor **Spliced / Original** changes what the shared engine plays (the cutup or the untouched source); there is no second transport, engine or mode screen. Old `/studio.html` and `/splice.html` links both redirect to `/`, keeping query/hash.

- **Source + slice setup** — pick the source in **Pattern source** (the grouped Time signature & groove menu), then choose a slice size that divides its phrase evenly (1 step, 2 steps, half bar, 1 bar, full loop and so on, labelled per meter), a seed and a cutup intensity (0–100%). **Generate splice** builds a deterministic plan from the seed; **Roll seed +1** advances the seed and regenerates. Grid edits, lane additions, polyrhythm builds and Reset groove update the source slices live; changing groove, meter or phrase length (or slice size) resets the plan to a fresh identity and default slice size.
- **Seeded cutup grammar (good rhythms by construction)** — the source order is the skeleton, not random soup:
  - **Anchors never move or get cut:** slot 1 always stays the source downbeat; the last slot always stays the turnaround/cadence; and for even phrases with at least three slices per half the middle slot (bar 2's downbeat) also stays put. For the default 8-slice 4/4 phrase that locks slots 1, 5 and 8.
  - **Musical edit families:** adjacent local swaps inside a bar, 2–3 slot local shifts/reverses, parallel bar-to-bar motif exchanges (equal 1- or 2-slot blocks swapped between bars), occasional neighbor stutters, and isolated cuts. Every edit is rolled from the seed, validated, and reverted if it would break a rule.
  - **Hard rhythm rules:** cuts only on non-anchor slots, never adjacent to another cut, and capped at `max(1, floor(slices / 4))` (at most 25% of the phrase). No three identical unmuted slices in a row (stutters top out at a two-slice pair). Stutters are capped at `max(1, floor(slices / 8))`. Audible slots stay ≥ 75% for phrases of 4+ slices (2 of 3 for the tiny 3-slice case); the old 60% floor is exceeded everywhere.
  - **Intensity means something:** 0% is the untouched source order; below 40% edits are sparse and cuts are optional; 40–79% always has at least one cut; 80–100% always has at least two cuts (up to the cap). Edit count scales with `sqrt(mutable slots)` from 1 to at most 8, so long 1-step phrases stay motif-level rather than turning into noise.
  - **Guarantees:** the same seed + intensity always gives the same plan; any non-zero intensity on 3+ slices never returns the unchanged source; different seeds explore genuinely different plans (12 straight seeds on the default 8-slice phrase give 12 distinct plans in the UI check; 60 seeds give 45+ distinct plans on 16/32-slice phrases); every plan still passes `validateGroove`.
- **Cut & splice pads** — the source pattern is cut at grid-step boundaries into whole-slice blocks (`S01`, `S02`, …). Every slot stays a full, intact sampled hit; slices are never audio-truncated mid-sample, so the drums stay solid. Click one pad then another to swap their slices; select a pad to **Cut selected / Restore selected** or **Stutter → next**. **Rotate ← / →**, **Reverse**, **Shuffle** (random) and **Reset slices** cover the rest. Cut slots are silent for exactly one slice duration. Manual edits are not restricted by the generator's rules, so you can still cut or swap anything you like.
- **Undo / redo** — every plan-changing action (Generate, Roll seed, swaps, cut/restore, stutter, rotate, reverse, shuffle, reset) records a snapshot of the plan plus seed and intensity. Use the **Undo / Redo** buttons or `Ctrl/Cmd+Z`, `Shift+Ctrl/Cmd+Z` / `Ctrl+Y` outside text fields; identical edits add no entry and the history keeps the latest 50 steps. Changing the source groove/meter/phrase length or slice size starts a fresh history on the new slice grid; grid edits keep the current history and plan. Undo/redo can run while playing; the beat updates in place.
- **Resulting beat** — a read-only step grid shows the splice result with the same lane labels, glyphs, velocity levels, bar lines and playing-step highlight as the studio. While monitoring Spliced, the slice pad currently sounding gets a teal playing highlight (the sequence box has the matching outline); switching to Original or pausing/stopping clears it. **Monitor: Spliced / Original** in the Cut & splice header switches what the shared engine plays without moving the slice plan, so you can A/B the cut against the untouched source.
- Changing the plan, seed, slice size, source, intensity or monitor mode while playing updates the beat in place and never stops playback (structural groove/meter changes restart cleanly from step 1 through the normal studio path). Space starts from stopped and fully stops active playback (including paused) outside controls; Stop resets both highlights. Helper copy for each panel lives behind a `?` tip (tap on phones for a bottom sheet).
- **Session persistence and auto-scroll** — the splice plan, slice size, seed, intensity and monitor mode are saved to `polyrhythm.spliceLab.v1` (debounced, plus a flush when the page is hidden or closed), with the current source groove id and shared BPM. On reload it restores only when the stored source id and slice grid match the studio source; it is validated as a whole (known built-in groove, legal slice size, exact slice count, in-range slices/seed/intensity/BPM), and malformed, hostile, mismatched or unknown-version data falls back cleanly to the default 4/4 identity plan. Reloaded sessions start with a fresh undo history. While playing, only the Resulting-beat preview scrolls horizontally to keep the active step clear of the sticky lane labels (it stays put on short phrases); Stop and source/slice changes return it to the left edge.
- The splicer reuses the studio's validation (`buildSplicedGroove` returns a valid normal `Groove`), so every generated splice passes `validateGroove` and the existing accent-hierarchy and pattern-hygiene rules.

## Persistence and offline

- **localStorage:** `polyrhythm.studio.v4` stores the studio state (meter, source groove, global BPM, global swing, master volume, drone); `polyrhythm.theme` stores the theme choice (`dark` if unset or invalid); `polyrhythm.spliceLab.v1` stores the Cut & splice session (validated by `parseSpliceLabSession`, restored only when its source matches the current studio groove/grid). The two session keys stay independent even though one page and one engine use them. Retired keys (`polyrhythm.studio.v1`–`v3`, `polyrhythm.practice.v1`) are removed on boot. Saves are debounced; bad stored data falls back to defaults.
- **Project panel removed:** JSON import/export and MIDI export buttons are no longer part of the UI. `src/io.ts` still contains the validated studio/project serialisers and the 24-PPQN MIDI builder as tested library helpers (schema v4 with `studio.swing`, swing-shifted odd-16th MIDI onsets).
- **Service worker:** `vite.config.ts` emits `dist/sw.js` with a fingerprinted precache list of every emitted file (82 files: the one-page HTML shell, CSS + JS bundle, two legacy redirect pages, icons, manifest, sample manifest, 70 kit WAVs). URLs are relative so the app works under `https://<user>.github.io/<repo>/`. Offline reloads are served cache-first, including the redirect pages.
- **PWA manifest:** relative `start_url: "./"`, scope `./`, local SVG + 192/512 PNG icons.

## Project layout

```
index.html                 ONE direct page at /: transport, Pattern source, Cut & splice, Resulting beat, Optional drone, footer; loads src/main.ts
studio.html                tiny redirect for old /studio.html links -> ./ (keeps query/hash)
splice.html                tiny redirect for old /splice.html links -> ./ (keeps query/hash)
src/types.ts               meters, grooves, voices, sample definitions, studio state and project types
src/audio/presets.ts       25 meters, 27 multi-bar grooves, timing helpers, validators, polyrhythm builder
src/audio/engine.ts        sample loading/playback, scheduler, master bus, hat choke, optional drone
src/audio/sampleManifest.ts   Generated sample manifest (AVL Red Zeppelin, 14 voices × 5 layers)
src/io.ts                  library-only project JSON validation, persistence helpers, MIDI builder, defaults (no UI export controls)
src/sheet.ts               read-only drum-sheet (staff notation) SVG/HTML renderer for the test view
src/wake-lock.ts          Screen Wake Lock keeper for the shared transport (acquire on play, release on pause/stop, reacquire when visible)
src/tooltip.ts             accessible `?` help-tip controller (hover/focus/click/tap, Escape/outside click)
src/main.ts                shared transport + engine wiring, grid/sheet renderers, tempo, swing, polyrhythm, drone, editing; initializes Cut & splice
src/styles.css             responsive UI (system fonts only)
src/splice-core.ts         pure slice/splice planning: slicing, swaps/cuts/stutter, anchored musically-constrained seeded cutup generator, undo/redo snapshots, validated session parsing
src/splice-panel.ts        Cut & splice panel controller: slices the Pattern source, pads, undo/redo, Spliced/Original monitor, preview auto-scroll, separate session key (no engine/transport)
src/splice.css             Splice Lab layout, slice pads and read-only preview styles
public/samples/kit/*.wav   70 trimmed AVL Red Zeppelin samples (CC-BY-SA 3.0 derivatives)
public/samples/manifest.json   Runtime-readable sample manifest with attribution
public/icon.svg, icon-*.png, manifest.webmanifest   local PWA assets
scripts/prepare_samples.py Reproducible download/trim/manifest generator for the kit
tests/studio.test.ts       52 Vitest checks (studio core, kit, sheet, layout/copy)
tests/splice.test.ts       13 Vitest checks (splice core, musical seed grammar/variety, undo/redo, session validation + integrated-page/redirect wiring)
tests/mobile.test.ts       3 Vitest checks (mobile audio resume retry + single-page gesture wiring)
tests/wake-lock.test.ts    4 Vitest checks (wake-lock acquire/release/retry/visibility + shared-transport wiring)
tests/ui.test.ts           2 Vitest checks (one Space shortcut, one transport + helper copy in tooltip bubbles)
.github/workflows/deploy.yml   build, test, deploy dist/ to GitHub Pages
README.md, THIRD_PARTY_NOTICES.md
```

## GitHub Pages deployment

1. Push to GitHub (default branch `main`).
2. **Settings → Pages → Source: GitHub Actions**.
3. The workflow runs `npm ci`, `npm test`, `npm run build`, then deploys `dist/`.

## Sample provenance and regeneration

The bundled kit is **AVL Drumkits — Red Zeppelin** by **Glen MacArthur**, licensed **CC-BY-SA 3.0**. Full attribution, source file mapping and the changes made are in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

- Upstream project: <https://bandshed.net/avldrumkits>
- Source repository (pinned commit `b06cb2c27359cbc68a830a82bddced05bd73d1a0`): <https://github.com/studiorack/avl-drumkits>
- Licence: <https://creativecommons.org/licenses/by-sa/3.0/>

To regenerate the kit after editing `scripts/prepare_samples.py`:

```bash
python -m pip install numpy soundfile
python scripts/prepare_samples.py
```

The script downloads the 70 source FLACs, writes the trimmed WAVs to `public/samples/kit/`, and regenerates `src/audio/sampleManifest.ts` and `public/samples/manifest.json`. The generated WAVs and manifests are committed, so neither the script nor network access is required to build or run the app.

## Verification

`npm test` covers 74 checks:

- structural validity, the full 25-meter table, signature coverage (2/4 through 17/16), grouping variants and 24-PPQN timing for one- and two-bar phrases;
- global tempo regulation (clamping, rounding, no per-groove tempo fields, default 100 BPM);
- all curated polyrhythm ratios, non-coprime cases, built-in 3:4 metadata and rejection of invalid ratios;
- all 27 grooves: validation, natural dynamics, no crash voice in built-ins, bar-to-bar variation and tom fills on every multi-bar phrase, pinned flagship/odd-meter/16th-note anchors, and immutable authoring copies;
- standard-pattern hygiene: ride-bell accents never double a hi-hat, no tom or fill collides with a hi-hat, generated polyrhythm etudes skip the closed hat at apex ride bells, every built-in cymbal hit is a ride bell (no random ride-bow stabs over hats), and single-pulse custom meters get a 2-and-4 snare backbeat in the starter groove;
- Western accent hierarchy across all 27 grooves: bar-downbeat kicks are exactly 1.0 while off-downbeat kicks stay ≤ 0.90; played snares are either soft fill pickups (0.55–0.60) or backbeat/fill accents (≥ 0.86), with ghosts ≤ 0.36; closed hats cap at 0.68, ghost hats/ghosts stay ≤ 0.36; open hats are ≥ 0.70; ride bells are ≥ 0.70 and strictly above every closed hat; toms stay in 0.80–0.95;
- global swing: clamping 50–75%, long–short pair timing that preserves bar length, bar-downbeat safety in odd-length bars, persistence and legacy fallback to 50%, JSON range rejection, MIDI onset shifts and phrase-end clamping, plus source guards that the swing control sits in the top transport and the per-pattern prose is gone from the info block;
- the pulse-based meter editor (groups typed in pulses, auto-generated signature prefix, pulse-note change keeping pulses and picking the standard 16th grid) and the lane editor labels;
- custom meter editor parsing, rejections and one-bar starter groove generation;
- the sampled kit: 14 voices with matching lanes and metadata, five recorded layers per voice, velocity-layer mapping and gain trim, all 70 WAVs present with RIFF/WAVE headers, footprint budget (5–7 MB), crash ≤ 3.0 s, ride ≤ 1.8 s with 0.88 gain, ride bell ≤ 1.4 s with 0.84 gain, attribution metadata in the public manifest and no retired sample folders;
- layout guards: no Project panel or JSON/MIDI export buttons in the studio, Polyrhythm panel directly above the sequencer toolbar, sample attribution in the footer, default Swing Off / “No swing” and drone off, neutral “Drum Pattern Generator” title/subtitle/manifest;
- library-only serialiser tests (no UI): JSON round-trip at schema v4 (including `sampleKitVersion` and `swing`), pristine detection, retired schema rejection, malformed/hostile input rejection and stored-state rejection;
- library-only MIDI builder tests (no UI): header/tempo/time signatures/note timing/velocities/lengths for 4/4, odd, compound, 16th-note and polyrhythm phrases, including identical notes at different global tempos, swing onset shifts and the ride/ride-bell/percussion note map;
- the sheet view: every voice mapped to a non-colliding drum-key slot, pulse grouping/beam chunks, flags and rests by 24-PPQN duration, one note group per hit, ghost-note parentheses, one accent mark (`>`) per strongly accented column, clef/staff/time-signature/tempo/bar markup, polyrhythm ratios, XML escaping of hostile imported names, silent-phrase rests, and the Sequencer/Sheet toggle keeping the grid intact while wiring the timer-backed transport readout;
- the dark-by-default theme (dark token block before the light override, `data-theme="dark"` markup, header toggle and stored preference), Stop silencing and persisting the drone off, and responsive sequencer column sizing (24 px floor, width fitting, ResizeObserver, tabular non-overflowing step numbers);
- the cutup engine and integrated page (13 checks): evenly dividing slice-size options and defaults for every groove and meter family, exact identity rebuild and silent cut slots, reordered/stuttered splice grids that stay valid `Groove`s, pure manual transforms (rotate/reverse/swap/cut/stutter/deterministic shuffle), seeded plans across every built-in groove/seed/intensity by `validateGroove`; **musical seed grammar** across 3–32 slices and five intensities (identity at 0%, explicit anchors including the bar-2 downbeat, isolated cuts within the quarter cap, forced cuts at 40%+/80%+, ≤2-slice runs, never identity at non-zero intensity, deterministic same-seed output); **seed variety** (60 seeds give 32+/42+/45+ distinct plans at 8/16/32 slices and high intensity likewise); undo/redo snapshots (plan + seed + intensity, branching clears redo, identical edits ignored, 50-step cap); session round-trip for every built-in groove plus isolation, whole-session rejection of malformed/out-of-range/unknown-version payloads; and integrated-page wiring: `index.html` is one direct page (no mode switch/boot, no `lab-back`, no duplicate transport) loading `src/main.ts`; one `#play-btn`, `#stop-btn` and `#bpm-number`; all studio + splice controls (including Undo/Redo) live in that page; `src/main.ts` imports `initSplicePanel`, feeds it source changes, playhead steps and clear hooks, and plays `splicePanel.playbackGroove()` through its single engine; `src/splice-panel.ts` creates no engine and stays off studio persistence; old `studio.html` and `splice.html` both redirect to `./` keeping query/hash;
- mobile audio unlock (3 checks): a resume call blocked before mobile user activation times out instead of hanging, a later gesture retries and succeeds, late/blocked/rejected attempts stay harmless, and the single page wires first-gesture unlock from `click` (never `pointerdown`) while `src/splice-panel.ts` creates no second engine or unlock path, with transport refusing to start while the AudioContext is suspended;
- Screen Wake Lock (4 checks): one acquire on play, no duplicate request, release on pause/stop, denied requests leave playback unaffected and retry on the next gesture, reacquire after the page becomes visible again, disposal releases/removes the listener, and the one shared transport in `src/main.ts` calls the keeper while `src/splice-panel.ts` has no wake-lock/engine code;
- compact UI and keyboard transport (2 checks): one Space shortcut starts only from stopped and calls full Stop (not pause) while playing or paused (including when the Play button has focus), there is exactly one Play/Stop transport and the splice panel adds no Space handler, footer/tooltip copy says “Space: play / stop”, no visible `panel-sub`, `transport-subreadout`, `monitor-hint` or `bpm-hint` paragraphs remain, required help text lives in `role="tooltip"` bubbles with `aria-expanded`/`aria-controls` buttons, and the page initializes the tooltip controller with click/Escape/outside-click handling;
- a copy check keeping the product Western, drum-focused, properly attributed (AVL Drumkits / Glen MacArthur / CC-BY-SA) and free of old accent terminology.

Manual checklist (one integrated page at `/` with no mode switch: steps 1–11 cover the shared transport and Pattern source/studio features, step 12 covers Cut & splice + monitor + reload, step 13 mobile, step 14 wake lock, step 15 help tips):

1. Press Play → the status shows “Loading drum kit n / 70”, then “Audio ready”; the 4/4 Fusion Pocket plays a tight two-bar acoustic phrase with a snare–tom fill in bar 2. The Play button pauses/resumes. Outside controls, Space starts from stopped, and Space while playing or paused fully stops (label returns to Play, readout “Ready when you are”, sound silent). Press Stop with the drone on → the drone also stops. First load is dark, **Swing** reads Off / No swing, and Optional drone reads Off.
2. Drag the tempo slider or use Tap / − / + → tempo stays inside 40–220. Switch through every time signature and groove while playing → BPM never changes. Drag the top **Swing** slider to 66% → the label reads “Triplet swing”, step spacing alternates long–short while BPM stays fixed, and the bar downbeat stays on time; reload → swing is restored.
3. Confirm the default groove has no opening cymbal and no pitch/filter “accent” effects; ghost notes are just quieter layers. Ride bells replace the closed hat on beat 3 (no doubled cymbal+hat), and tom fills never share a step with a hi-hat. The cymbal heard is the shorter, softer Sabian AAX 20" ride bell; clicking a cymbal cell adds the matching AAX 20" ride.
4. Check a few counting lines against the sheet view: 9/4 kick 1, 3, 4, 6, 7, 9; 15/8 snare backbeats on pulses 4 and 10; 3:4 polyrhythm snare on 1a, 2&, 3e with the bell on 1; 7/8 bar 2 kick 1, 3&, 5. X/8 counts use pulse numbers with `&` for the second 16th of a pulse.
5. The **Polyrhythm** panel sits directly above the sequencer toolbar, starts at **No polyrhythm** with Build disabled. Pick `4:5` and Build → 20-step etude; pick **No polyrhythm** → previous straight groove returns at the same BPM. `3:4` loads the two-bar phrase. The old **Project** panel is gone from the page; the AVL attribution is in the footer.
6. Click grid cells to add/remove hits; Reset groove restores the authoring. The info block under the picker shows only **Grouping** and **Steps**. In **Edit pattern**, add a lane from the Instrument lane menu, then set Pulse note = Eighth note, Groups in pulses = `2+2+3` → preview reads `7/8 — 2+2+3 · 14 steps per bar · 2 cells per pulse`; applying rebuilds a one-bar starter pattern and leaves tempo/swing unchanged.
7. Click **Sheet test** in the pattern toolbar → the staff-notation sheet replaces the grid; notes, beams, rests, grouping brackets, legend and tempo match the phrase. While playing, the highlighted sheet column follows the counter. Pick another meter/groove, tweak the tempo or edit hits, then return to **Sequencer** → the grid still works as before.
8. Reload → meter, groove, tempo, swing, drone settings and theme restore from localStorage. In a production build, wait for **Offline ready**, go offline and reload → the app and kit still work.
9. Toggle the optional drone in its panel → root/fifth pad plays (even while stopped). Change **Root note** → pitch shifts; **Brightness** 0% vs 100% → muffled vs bright buzzy pad; **LFO swell** 0% vs 100% → steady vs strong two-swells-per-phrase tremolo/filter movement; **Duck on kick** → clear pumping with the kick while playing. Press **Stop** → the drone is silenced and the switch/badge flip to Off.
10. Play a phrase while the window is partly covered or in the background → audio keeps time and the position counter/playhead keep advancing (no freeze at bar or phrase ends).
11. The header **Dark mode** toggle switches to light and back, and the choice survives a reload. In Sequencer view, step numbers have clear space at desktop widths (4/4 → 30 px columns, 5/4 → 24 px, 17/16 → 28 px) and long phrases scroll horizontally instead of colliding.
12. Scroll to **Cut & splice** below Pattern source (same page, same transport). Press Play → the shared transport plays the spliced beat, the studio grid and Resulting-beat preview both advance, and the slice pad currently sounding gets a teal playing highlight. Change Seed and press **Generate splice** (same seed + intensity gives the same plan): seeds 1–12 on the default 8-slice phrase give 12 distinct plans; slot 1 (downbeat), slot 5 (bar-2 downbeat) and slot 8 (turnaround) always stay S01/S05/S08 unmuted; at 45% there is one isolated cut and no triple runs; at 80%+ there are two cuts. Select two pads to swap, cut/restore a pad, stutter, rotate, reverse, shuffle and reset; manual edits can override the generator's rules. Use **Undo / Redo** or `Ctrl/Cmd+Z`, `Shift+Ctrl/Cmd+Z` / `Ctrl+Y` to step through every change (seed/intensity restore too; changing slice size starts fresh history). While playing, switch **Monitor: Original / Spliced** → the shared engine immediately plays the untouched source or the cutup; the pad highlight clears on Original and returns on Spliced. Edit a source grid cell while playing → the splice plan and undo history stay the same while the cut slices and preview update live. Pick `5/16 Prog Burst` in **Time signature & groove** → the cut panel follows the new source: `10 slices × 1 step`, identity plan, updated slice options (`1, 2, 5, 10` steps), and playback becomes the 5/16 splice. While playing on a phone, the Resulting-beat preview auto-scrolls to keep the active step clear of the lane labels; Stop returns it to the left edge. Reload → both `polyrhythm.studio.v4` and `polyrhythm.spliceLab.v1` restore together (source groove, plan, seed, intensity, monitor mode; fresh undo history); corrupting the splice key falls back cleanly to the default identity plan without touching the studio key. Old `/splice.html?from=old#x` and `/studio.html?foo=1#y` both land on `/?from=old#x` and `/?foo=1#y` with the same integrated page.
13. On a phone (or a mobile-emulated browser with touch input and autoplay set to require a user gesture): `/` is the same single page at 390 px with no page overflow, the ~324 px shared transport, Pattern source, Cut & splice and Resulting beat all present, all controls ≥44 px and inputs at 16 px; there is no mode switch or studio link. Tap **Play** once → one-tap audio without a second tap; tap Pause / Resume / Stop (Stop is silent) and change tempo while playing. Scroll to Cut & splice: Monitor, Generate, Cut, Shuffle and Undo/Redo all sound and keep playing; the pad highlight and preview auto-scroll follow the active step. Lock/interrupt audio or background the page, return and tap **Play** → audio resumes. At 360–390 px wide, the page fits without horizontal overflow.
14. While playing, the browser should hold a screen wake lock (check `navigator.wakeLock` / the page's debug `getWakeLock()` status); Pause, Stop and hiding the tab release it; returning to the tab while playback is still active reacquires it. If the API is unavailable or denied, playback continues normally.
15. On desktop, hover or keyboard-focus a `?` help icon → its bubble appears; click it to pin open, then click elsewhere or press Escape to close. On a phone, tap the `?` → the help bubble appears as a fixed bottom sheet inside the viewport, and tapping elsewhere closes it. Every helper paragraph that used to sit under headings/transport/readouts is now only inside these bubbles; the single footer shows “Space: play / stop”, attribution and a footer `?` with engine details and “Splice Lab” copy.

## Browser notes

- Needs a modern browser with Web Audio, ES modules, `AudioContext.decodeAudioData` for WAV, `StereoPannerNode`, `ConvolverNode` and `DynamicsCompressorNode` — current Chrome, Edge, Firefox and Safari.
- Audio starts only after a real user gesture (browser autoplay policy). On phones the unlock is triggered from **click** (after `touchend`), not from `pointerdown`, because mobile browsers do not grant audio activation on touch-down; a resume started too early can stay pending forever. The engine also retries `resume()` on every gesture with a 1.5 s timeout, so a blocked attempt never freezes the loader: the status shows **Audio suspended — press Play** and the next tap retries. Pause/Resume/Stop and interruption recovery call the same path.
- On mobile, keep the phone's media volume up; iOS can also mute browser audio with the hardware silent switch. Bluetooth audio may add output latency, but the scheduler uses `AudioContext.currentTime` so timing stays consistent.
- While playing, the shared transport requests a screen wake lock through `src/wake-lock.ts` so phones do not auto-lock mid-groove. Pause/Stop release it, visibility changes resync it, and missing/denied support is a silent no-op. Touch-target and 16 px form-text rules live under `@media (pointer: coarse)`; the compact phone transport is CSS-only under 700 px, so the desktop layout is unchanged.
- `?` help bubbles use `src/tooltip.ts`: desktop hover / keyboard focus shows an absolutely positioned bubble, click pins it, outside click or Escape closes it. On phones and touch devices (`max-width: 700px` or `hover: none`) the bubble becomes a fixed bottom sheet with 12 px side margins so it is never clipped; its trigger is a 44 px tap target. Space is a play/stop shortcut outside form controls; when the Play button itself has focus, Space still routes to play/stop instead of the browser's native Pause click. Other buttons, selects, inputs, summaries and links keep their native Space behavior.
- Routes: `index.html` is one direct page at `/` with all studio + cut-and-splice markup and one `src/main.ts` entry; there is no mode switch, no lazy view boot, and no separate studio page. `src/main.ts` owns the one transport/engine and calls `initSplicePanel` from `src/splice-panel.ts` for Cut & splice. `studio.html` and `splice.html` are tiny redirects to `./` that keep query and hash for old links/bookmarks. The page, both redirects, CSS/JS and samples are precached by the service worker; studio and splice sessions still use separate keys (`polyrhythm.studio.v4`, `polyrhythm.spliceLab.v1`) and share only the theme choice.
- Service-worker offline reload works in production builds over HTTPS or localhost; the Vite dev server does not register it. The single page works offline once cached, and the old redirect pages work offline too.
- Timing accuracy depends on browser timer delivery for wake-ups; the 100 ms lookahead absorbs normal 25 ms jitter. If timers are heavily throttled while hidden, audio scheduling drops missed time instead of bursting, and the readout resyncs when the page becomes visible again.
- The position readout is updated from both `requestAnimationFrame` and the scheduler's 25 ms wake-up, so the counter does not freeze when animation frames are paused or throttled (occluded window, background tab) while audio keeps playing.
