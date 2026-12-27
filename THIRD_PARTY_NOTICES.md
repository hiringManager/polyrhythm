# Third-party notices

This project bundles recorded audio and original local assets. There are no runtime dependencies on third-party servers.

## Bundled audio — CC0 1.0 Universal (public domain)

### 1. Virtuosity Drums — acoustic kit (only bundled instrument)

- **Authors:** Versilian Studios LLC and Karoryfer Samples
- **Source:** <https://github.com/sfzinstruments/virtuosity_drums>
- **Pinned commit:** `9f04cf9a734527edfbb0a4eee1f674e45bbf71bc`
- **License:** CC0 1.0 Universal — <https://creativecommons.org/publicdomain/zero/1.0/> (repository `LICENSE` is CC0-1.0)
- **Recordings used:** microphone perspectives from `Samples/<mic>/` (`mid`, `room`, `lofi`, `oh`, `kickmic`, `snaremic`) plus close-mic percussion from `Samples/perc/close/`.
- **Processing:** trimmed, DC offset removed, edge fades applied, loudness-calibrated per voice (top-layer RMS target with a 0.97 peak cap), written as 16-bit/44.1 kHz mono WAV.

### Kit folders and microphone sources

Each generated WAV lives at `public/samples/kits/<kit>/<voice>_v<layer>_<rr>.wav`. Source files are `Samples/<mic>/<piece>/<mic>_<name>` below the pinned commit.

| Kit folder | Kit name | Microphone source per voice |
|---|---|---|
| `studio` | Studio (Mid) | `mid` for all drum voices; close-mic `perc` for shaker, cowbell, claves |
| `room` | Room | `room` for all drum voices; shared studio percussion |
| `lofi` | Lo-Fi | `lofi` for all drum voices; shared studio percussion |
| `oh` | Overhead (Live) | `oh` for all drum voices; shared studio percussion |
| `punch` | Hybrid Punch | `kickmic` kick; `snaremic` snare centre and cross-stick; `oh` hats, cymbals and ride bell; `room` high and low toms; shared studio percussion |

The `crashChoke` voice uses the same crash crash recordings as the `crash` voice (`vl1_rr1` and `vl2_rr2`), trimmed to 0.20 s with a 120 ms choke fade.

### Voice source map (file names mirror the `studio` kit for every kit)

| Generated voices | Original Virtuosity Drums files (prefix `Samples/<mic>/<piece>/<mic>_`) |
|---|---|
| `kick_v1_1.wav`, `kick_v1_2.wav`, `kick_v2_1.wav`, `kick_v2_2.wav`, `kick_v3_1.wav`, `kick_v3_2.wav` | `kick_snoff_vl1_rr1.flac`, `kick_snoff_vl1_rr2.flac`, `kick_snoff_vl2_rr1.flac`, `kick_snoff_vl2_rr2.flac`, `kick_snoff_vl4_rr1.flac`, `kick_snoff_vl4_rr2.flac` |
| `snareCenter_v1_1.wav`, `snareCenter_v1_2.wav`, `snareCenter_v2_1.wav`, `snareCenter_v2_2.wav`, `snareCenter_v3_1.wav`, `snareCenter_v3_2.wav` | `snare_center_vl2.flac`, `snare_center_vl4.flac`, `snare_center_vl12.flac`, `snare_center_vl16.flac`, `snare_center_vl26.flac`, `snare_center_vl30.flac` |
| `snareCross_v1_1.wav`, `snareCross_v1_2.wav`, `snareCross_v2_1.wav`, `snareCross_v2_2.wav`, `snareCross_v3_1.wav`, `snareCross_v3_2.wav` | `snare_crossstick_vl2.flac`, `snare_crossstick_vl4.flac`, `snare_crossstick_vl9.flac`, `snare_crossstick_vl11.flac`, `snare_crossstick_vl14.flac`, `snare_crossstick_vl16.flac` |
| `hatClosed_v1_1.wav`, `hatClosed_v1_2.wav`, `hatClosed_v2_1.wav`, `hatClosed_v2_2.wav`, `hatClosed_v3_1.wav`, `hatClosed_v3_2.wav` | `hh_closed_vl1_rr1.flac`, `hh_closed_vl1_rr2.flac`, `hh_closed_vl2_rr1.flac`, `hh_closed_vl2_rr2.flac`, `hh_closed_vl4_rr1.flac`, `hh_closed_vl4_rr2.flac` |
| `hatOpen_v1_1.wav`, `hatOpen_v1_2.wav`, `hatOpen_v2_1.wav`, `hatOpen_v2_2.wav` | `hh_open_vl1_rr1.flac`, `hh_open_vl1_rr3.flac`, `hh_open_vl3_rr1.flac`, `hh_open_vl3_rr2.flac` |
| `hatPedal_v1_1.wav`, `hatPedal_v1_2.wav`, `hatPedal_v2_1.wav`, `hatPedal_v2_2.wav` | `hh_pedal_vl1_rr1.flac`, `hh_pedal_vl1_rr2.flac`, `hh_pedal_vl2_rr1.flac`, `hh_pedal_vl2_rr2.flac` |
| `crash_v1_1.wav`, `crash_v2_1.wav` | `crash_crash_vl1_rr1.flac`, `crash_crash_vl2_rr2.flac` |
| `crashChoke_v1_1.wav`, `crashChoke_v2_1.wav` | Same two crash recordings as above, trimmed to 0.20 s with a choke fade |
| `rideBell_v1_1.wav`, `rideBell_v2_1.wav` | `ride_bell_vl1_rr1.flac`, `ride_bell_vl2_rr2.flac` |
| `highTom_v1_1.wav`, `highTom_v1_2.wav`, `highTom_v2_1.wav`, `highTom_v2_2.wav` | `htom_center_vl3.flac`, `htom_center_vl6.flac`, `htom_center_vl11.flac`, `htom_center_vl14.flac` |
| `lowTom_v1_1.wav`, `lowTom_v1_2.wav`, `lowTom_v2_1.wav`, `lowTom_v2_2.wav` | `ltom_center_vl3.flac`, `ltom_center_vl6.flac`, `ltom_center_vl11.flac`, `ltom_center_vl14.flac` |
| `shaker_v1_1.wav` … `shaker_v1_4.wav` | `Samples/perc/close/shaker/LShaker_Shake1D_rr1_Close.wav`, `…_rr3_Close.wav`, `…_rr5_Close.wav`, `…_rr7_Close.wav` |
| `cowbell_v1_1.wav`, `cowbell_v1_2.wav` | `Samples/perc/close/cowbell/Cowbell1_Normal_v1_rr1_Close.wav`, `…_v2_rr2_Close.wav` |
| `claves_v1_1.wav` … `claves_v1_3.wav` | `Samples/perc/close/claves/Claves1_Hit_v1_rr1_Close.wav`, `…_v2_rr2_Close.wav`, `…_v3_rr3_Close.wav` |

### 2. Original project assets

- `public/icon.svg`, `public/icon-192.png`, `public/icon-512.png` — original project artwork, no third-party trademarks.
- PWA manifest, service worker and all UI/CSS/TypeScript code — original to this project; no external fonts, icon packs, or UI libraries.
- Audio drone, generated room impulse, stereo placement, kit calibration targets and compressor graph — original to this project; the drone and room impulse are synthesized at runtime with the Web Audio API.
- All authored drum grooves are original to this project.

## Development-only tools (not shipped)

- Vite, TypeScript, Vitest, `@types/node` — MIT / Apache-2.0 / BSD-style licenses; build-time only.
- Python `numpy` and `soundfile` (libsndfile) — used only by `scripts/prepare_samples.py` to convert the original FLAC/WAV downloads into trimmed WAVs; not needed to build or run the site.
- No other sample packs or audio recordings are bundled.
