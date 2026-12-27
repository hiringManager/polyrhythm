# Third-party notices

This project bundles recorded audio and a few generated local assets. There are no runtime dependencies on third-party servers.

## Bundled audio — CC0 1.0 Universal (public domain)

### 1. Virtuosity Drums — acoustic drum kit (only bundled instrument)

- **Authors:** Versilian Studios LLC and Karoryfer Samples
- **Source:** <https://github.com/sfzinstruments/virtuosity_drums>
- **Pinned commit:** `9f04cf9a734527edfbb0a4eee1f674e45bbf71bc`
- **License:** CC0 1.0 Universal — <https://creativecommons.org/publicdomain/zero/1.0/> (repository `LICENSE` is CC0-1.0)
- **Recordings used:** mid/close microphone samples from `Samples/mid/` and `Samples/perc/close/`
- **Processing:** trimmed, DC offset removed, peak-normalised to −0.5 dBFS, edge fades applied, 16-bit/44.1 kHz mono WAV.

The generated files in `public/samples/kit/` map to these original files:

| Generated files | Original Virtuosity Drums files |
|---|---|
| `kick_v1_1.wav`, `kick_v1_2.wav` | `mid_kick_snoff_vl1_rr1.flac`, `mid_kick_snoff_vl1_rr2.flac` |
| `kick_v2_1.wav`, `kick_v2_2.wav` | `mid_kick_snoff_vl2_rr1.flac`, `mid_kick_snoff_vl2_rr2.flac` |
| `kick_v3_1.wav`, `kick_v3_2.wav` | `mid_kick_snoff_vl4_rr1.flac`, `mid_kick_snoff_vl4_rr2.flac` |
| `snareCenter_v1_1.wav`, `snareCenter_v1_2.wav` | `mid_snare_center_vl2.flac`, `mid_snare_center_vl4.flac` |
| `snareCenter_v2_1.wav`, `snareCenter_v2_2.wav` | `mid_snare_center_vl12.flac`, `mid_snare_center_vl16.flac` |
| `snareCenter_v3_1.wav`, `snareCenter_v3_2.wav` | `mid_snare_center_vl26.flac`, `mid_snare_center_vl30.flac` |
| `snareCross_v1_1.wav`, `snareCross_v1_2.wav` | `mid_snare_crossstick_vl2.flac`, `mid_snare_crossstick_vl4.flac` |
| `snareCross_v2_1.wav`, `snareCross_v2_2.wav` | `mid_snare_crossstick_vl9.flac`, `mid_snare_crossstick_vl11.flac` |
| `snareCross_v3_1.wav`, `snareCross_v3_2.wav` | `mid_snare_crossstick_vl14.flac`, `mid_snare_crossstick_vl16.flac` |
| `hatClosed_v1_1.wav`, `hatClosed_v1_2.wav` | `mid_hh_closed_vl1_rr1.flac`, `mid_hh_closed_vl1_rr2.flac` |
| `hatClosed_v2_1.wav`, `hatClosed_v2_2.wav` | `mid_hh_closed_vl2_rr1.flac`, `mid_hh_closed_vl2_rr2.flac` |
| `hatClosed_v3_1.wav`, `hatClosed_v3_2.wav` | `mid_hh_closed_vl4_rr1.flac`, `mid_hh_closed_vl4_rr2.flac` |
| `hatOpen_v1_1.wav`, `hatOpen_v1_2.wav` | `mid_hh_open_vl1_rr1.flac`, `mid_hh_open_vl1_rr3.flac` |
| `hatOpen_v2_1.wav`, `hatOpen_v2_2.wav` | `mid_hh_open_vl3_rr1.flac`, `mid_hh_open_vl3_rr2.flac` |
| `hatPedal_v1_1.wav`, `hatPedal_v1_2.wav` | `mid_hh_pedal_vl1_rr1.flac`, `mid_hh_pedal_vl1_rr2.flac` |
| `hatPedal_v2_1.wav`, `hatPedal_v2_2.wav` | `mid_hh_pedal_vl2_rr1.flac`, `mid_hh_pedal_vl2_rr2.flac` |
| `crash_v1_1.wav` | `mid_crash_crash_vl1_rr1.flac` |
| `crash_v2_1.wav` | `mid_crash_crash_vl2_rr2.flac` |
| `rideBell_v1_1.wav` | `mid_ride_bell_vl1_rr1.flac` |
| `rideBell_v2_1.wav` | `mid_ride_bell_vl2_rr2.flac` |
| `highTom_v1_1.wav`, `highTom_v1_2.wav` | `mid_htom_center_vl3.flac`, `mid_htom_center_vl6.flac` |
| `highTom_v2_1.wav`, `highTom_v2_2.wav` | `mid_htom_center_vl11.flac`, `mid_htom_center_vl14.flac` |
| `lowTom_v1_1.wav`, `lowTom_v1_2.wav` | `mid_ltom_center_vl3.flac`, `mid_ltom_center_vl6.flac` |
| `lowTom_v2_1.wav`, `lowTom_v2_2.wav` | `mid_ltom_center_vl11.flac`, `mid_ltom_center_vl14.flac` |
| `shaker_v1_1.wav` … `shaker_v1_4.wav` | `LShaker_Shake1D_rr1_Close.wav`, `LShaker_Shake1D_rr3_Close.wav`, `LShaker_Shake1D_rr5_Close.wav`, `LShaker_Shake1D_rr7_Close.wav` |
| `cowbell_v1_1.wav`, `cowbell_v1_2.wav` | `Cowbell1_Normal_v1_rr1_Close.wav`, `Cowbell1_Normal_v2_rr2_Close.wav` |
| `claves_v1_1.wav` … `claves_v1_3.wav` | `Claves1_Hit_v1_rr1_Close.wav`, `Claves1_Hit_v2_rr2_Close.wav`, `Claves1_Hit_v3_rr3_Close.wav` |

The `crashChoke` variant is an alias of the two crash recordings (`crash_v1_1.wav`, `crash_v2_1.wav`): it adds no WAV files; the engine fades the crash out after 0.2 s for the short opening accent.

### 2. Original project assets

- `public/icon.svg`, `public/icon-192.png`, `public/icon-512.png` — original project artwork, no third-party trademarks.
- PWA manifest, service worker and all UI/CSS/TypeScript code — original to this project; no external fonts, icon packs, or UI libraries.
- Audio drone, generated room impulse, stereo placement, voice-level mixing and compressor graph — synthesized at runtime with the Web Audio API; no recordings.
- All authored drum grooves are original to this project.

## Development-only tools (not shipped)

- Vite, TypeScript, Vitest, `@types/node` — MIT / Apache-2.0 / BSD-style licenses; build-time only.
- Python `numpy` and `soundfile` (libsndfile) — used only by `scripts/prepare_samples.py` to convert the original FLAC/WAV downloads into trimmed WAVs; not needed to build or run the site.
- No other sample packs or audio recordings are bundled.
