# Third-party notices

This project bundles recorded drum samples from AVL Drumkits. There are no runtime dependencies on third-party servers.

## Bundled audio — AVL Drumkits “Red Zeppelin” (CC-BY-SA 3.0)

- **Work:** AVL Drumkits — Red Zeppelin kit (5-piece configuration)
- **Author:** Glen MacArthur (AVL Drumkits / Bandshed Records)
- **Project page:** <https://bandshed.net/avldrumkits>
- **Source repository:** <https://github.com/studiorack/avl-drumkits>, pinned commit `b06cb2c27359cbc68a830a82bddced05bd73d1a0`
- **Licence:** Creative Commons Attribution-ShareAlike 3.0 Unported — <https://creativecommons.org/licenses/by-sa/3.0/> (see the repository `LICENSE` file)
- **Kit pieces used:** Ludwig 26" kick, Porkpie snare, sidestick, Ludwig 14" tom, Ludwig 18" floor tom, Sabian Rock hi-hats (closed, pedal, semi-open), Zildjian A 20" crash, Sabian AAX 20" ride and ride bell, tambourine, cowbell and hand clap.

### Changes made for this project

The original recordings are 44.1 kHz 16-bit mono FLAC files with five velocity layers per voice (no round robins). For the web app they were converted by `scripts/prepare_samples.py`:

- decoded to mono WAV, trimmed of excess leading/trailing silence, shortened with fade-outs (kick 0.95 s, snare 0.65 s, cross-stick 0.30 s, hats 0.35–0.65 s, crash 3.0 s, ride 1.8 s with a 320 ms fade-out, ride bell 1.4 s with a 260 ms fade-out, toms 0.95–1.15 s, percussion 0.5–0.7 s). The default ride and ride bell were changed from the longer, more intense 24" Zildjian A ride pair to the shorter, smoother 20" Sabian AAX ride pair from the same library;
- scaled by one common gain (0.95) so the recorded kit balance is preserved — no per-sample peak normalisation. Playback additionally applies a small per-voice trim of 0.88 on ride and 0.84 on ride bell so the cymbals sit back in the mix;
- written as 16-bit / 44.1 kHz mono WAV files under `public/samples/kit/` (`<voice>_v<layer>.wav`) with a generated manifest (`src/audio/sampleManifest.ts`, `public/samples/manifest.json`).

**The converted WAV files in `public/samples/kit/` are adaptations of the AVL Drumkits Red Zeppelin samples and are distributed under the same CC-BY-SA 3.0 licence.** If you reuse them, keep attribution to Glen MacArthur / AVL Drumkits, link to the licence, indicate that changes were made, and share alike.

### Source files used

All files are taken from `Samples/` in the pinned repository commit above, layers 1–5 of each name:

| Voice in app | AVL source files | Notes |
|---|---|---|
| `kick` | `36-Ludwig26Kick-1.flac` … `-5.flac` | Ludwig 26" kick |
| `snare` | `38-PorkpieSnare-1.flac` … `-5.flac` | Porkpie snare |
| `crossStick` | `37-Sidestick2-1.flac` … `-5.flac` | Sidestick |
| `hatClosed` | `42-SabianRockHatClosed-1.flac` … `-5.flac` | Sabian Rock hats, closed |
| `hatOpen` | `46-SabianRockHatSemiOpen-1.flac` … `-5.flac` | Sabian Rock hats, semi-open |
| `hatPedal` | `44-SabianRockHatPedal-1.flac` … `-5.flac` | Sabian Rock hats, pedal |
| `crash` | `49-ZildjianA20Crash-1.flac` … `-5.flac` | Zildjian A 20" crash |
| `ride` | `51-SabianAAX20Ride-1.flac` … `-5.flac` | Sabian AAX 20" ride |
| `rideBell` | `53-SabianAAX20RideBell-1.flac` … `-5.flac` | Sabian AAX 20" ride bell |
| `highTom` | `45-Ludwig14Tom-1.flac` … `-5.flac` | 14" tom |
| `lowTom` | `43-Ludwig18FloorTom-1.flac` … `-5.flac` | 18" floor tom |
| `tambourine` | `54-Tambourine-1.flac` … `-5.flac` | Tambourine |
| `cowbell` | `56-Cowbell-1.flac` … `-5.flac` | Cowbell |
| `clap` | `39-HandClap-1.flac` … `-5.flac` | Hand clap |

The exact raw recordings were not otherwise edited; pitch, dynamics and character are the library’s.

## Original assets

- `public/icon.svg`, `public/icon-192.png`, `public/icon-512.png` — original project artwork, no third-party trademarks.
- `public/manifest.webmanifest`, the generated service worker and all HTML/CSS/TypeScript code — original to this project.
- All authored meters and grooves are original to this project.
- The optional practice drone, the generated room impulse and the master bus graph are synthesized at runtime in code.

## Development-only tools (not shipped)

- Vite, TypeScript, Vitest and `@types/node` — MIT / Apache-2.0 / BSD-style licenses; used for local development and the GitHub Actions build only.
- Python `numpy` and `soundfile` (libsndfile) — used only by `scripts/prepare_samples.py` to convert the original FLAC downloads into trimmed WAVs; not needed to build or run the site.
