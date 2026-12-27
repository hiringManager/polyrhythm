#!/usr/bin/env python3
"""Download, trim, normalise and package the CC0 drum/tabla one-shots.

Sources (both CC0-1.0):
  * Virtuosity Drums - Versilian Studios & Karoryfer Samples
    https://github.com/sfzinstruments/virtuosity_drums
  * "tabla bols" by mmiron (Freesound pack 8162), mirrored with its licence at
    https://github.com/idaljot/gurbani-shabad-search/tree/main/sample-sources/8162__mmiron__tabla-bols

The generated WAVs and src/audio/sampleManifest.ts are committed, so neither
this script nor any network access is needed at build time or at runtime.
Requires: python -m pip install numpy soundfile
"""
from __future__ import annotations

import json
import math
import os
import sys
import tempfile
import urllib.request
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parent.parent
PUBLIC_SAMPLES = ROOT / "public" / "samples"
MANIFEST_TS = ROOT / "src" / "audio" / "sampleManifest.ts"
CACHE_DIR = Path(os.environ.get("POLYRHYTHM_SAMPLE_CACHE", Path(tempfile.gettempdir()) / "polyrhythm-sample-cache"))

VIRTUOSITY_BASE = (
    "https://raw.githubusercontent.com/sfzinstruments/virtuosity_drums/"
    "9f04cf9a734527edfbb0a4eee1f674e45bbf71bc/"
)
TABLA_BASE = (
    "https://raw.githubusercontent.com/idaljot/gurbani-shabad-search/"
    "82d2a35bc759a148de88b08882e53985d4807d1a/"
    "sample-sources/8162__mmiron__tabla-bols/"
)

TARGET_PEAK = 0.94


@dataclass
class VariantSpec:
    id: str
    lane: str
    label: str
    family: str
    folder: str
    gain: float
    choke_group: str | None
    max_seconds: float
    layers: list[list[str]]
    source_base: str
    trim_db: float = -46.0
    fade_out_ms: float = 22.0


def kit(name: str) -> str:
    return "kit/" + name


def mid(name: str) -> str:
    return "Samples/mid/" + name


def perc(name: str) -> str:
    return "Samples/perc/close/" + name


VIRTUOSITY_VARIANTS: list[VariantSpec] = [
    VariantSpec(
        "kick", "kick", "Kick", "Virtuosity Drums", "kit", 1.0, None, 0.62,
        [
            [mid("kick/mid_kick_snoff_vl1_rr1.flac"), mid("kick/mid_kick_snoff_vl1_rr2.flac")],
            [mid("kick/mid_kick_snoff_vl2_rr1.flac"), mid("kick/mid_kick_snoff_vl2_rr2.flac")],
            [mid("kick/mid_kick_snoff_vl4_rr1.flac"), mid("kick/mid_kick_snoff_vl4_rr2.flac")],
        ],
        VIRTUOSITY_BASE,
    ),
    VariantSpec(
        "snareCenter", "snare", "Snare (center)", "Virtuosity Drums", "kit", 0.92, None, 0.42,
        [
            [mid("snare/mid_snare_center_vl2.flac"), mid("snare/mid_snare_center_vl4.flac")],
            [mid("snare/mid_snare_center_vl12.flac"), mid("snare/mid_snare_center_vl16.flac")],
            [mid("snare/mid_snare_center_vl26.flac"), mid("snare/mid_snare_center_vl30.flac")],
        ],
        VIRTUOSITY_BASE,
    ),
    VariantSpec(
        "snareCross", "snare", "Cross-stick", "Virtuosity Drums", "kit", 0.9, None, 0.34,
        [
            [mid("snare/mid_snare_crossstick_vl2.flac"), mid("snare/mid_snare_crossstick_vl4.flac")],
            [mid("snare/mid_snare_crossstick_vl9.flac"), mid("snare/mid_snare_crossstick_vl11.flac")],
            [mid("snare/mid_snare_crossstick_vl14.flac"), mid("snare/mid_snare_crossstick_vl16.flac")],
        ],
        VIRTUOSITY_BASE,
    ),
    VariantSpec(
        "hatClosed", "hat", "Closed hi-hat", "Virtuosity Drums", "kit", 0.62, "hat", 0.15,
        [
            [mid("hh/mid_hh_closed_vl1_rr1.flac"), mid("hh/mid_hh_closed_vl1_rr2.flac")],
            [mid("hh/mid_hh_closed_vl2_rr1.flac"), mid("hh/mid_hh_closed_vl2_rr2.flac")],
            [mid("hh/mid_hh_closed_vl4_rr1.flac"), mid("hh/mid_hh_closed_vl4_rr2.flac")],
        ],
        VIRTUOSITY_BASE,
        trim_db=-38.0,
        fade_out_ms=8.0,
    ),
    VariantSpec(
        "hatOpen", "hat", "Open hi-hat", "Virtuosity Drums", "kit", 0.58, "hat", 1.15,
        [
            [mid("hh/mid_hh_open_vl1_rr1.flac"), mid("hh/mid_hh_open_vl1_rr3.flac")],
            [mid("hh/mid_hh_open_vl3_rr1.flac"), mid("hh/mid_hh_open_vl3_rr2.flac")],
        ],
        VIRTUOSITY_BASE,
        trim_db=-40.0,
        fade_out_ms=70.0,
    ),
    VariantSpec(
        "hatPedal", "hat", "Pedal hi-hat", "Virtuosity Drums", "kit", 0.55, "hat", 0.16,
        [
            [mid("hh/mid_hh_pedal_vl1_rr1.flac"), mid("hh/mid_hh_pedal_vl1_rr2.flac")],
            [mid("hh/mid_hh_pedal_vl2_rr1.flac"), mid("hh/mid_hh_pedal_vl2_rr2.flac")],
        ],
        VIRTUOSITY_BASE,
        trim_db=-40.0,
        fade_out_ms=10.0,
    ),
    VariantSpec(
        "crash", "cymbal", "Crash cymbal", "Virtuosity Drums", "kit", 0.42, None, 1.9,
        [
            [mid("crash/mid_crash_crash_vl1_rr1.flac")],
            [mid("crash/mid_crash_crash_vl2_rr2.flac")],
        ],
        VIRTUOSITY_BASE,
        trim_db=-42.0,
        fade_out_ms=140.0,
    ),
    VariantSpec(
        "rideBell", "cymbal", "Ride bell", "Virtuosity Drums", "kit", 0.48, None, 1.3,
        [
            [mid("ride/mid_ride_bell_vl1_rr1.flac")],
            [mid("ride/mid_ride_bell_vl2_rr2.flac")],
        ],
        VIRTUOSITY_BASE,
        trim_db=-42.0,
        fade_out_ms=100.0,
    ),
    VariantSpec(
        "highTom", "toms", "High tom", "Virtuosity Drums", "kit", 0.8, None, 0.62,
        [
            [mid("htom/mid_htom_center_vl3.flac"), mid("htom/mid_htom_center_vl6.flac")],
            [mid("htom/mid_htom_center_vl11.flac"), mid("htom/mid_htom_center_vl14.flac")],
        ],
        VIRTUOSITY_BASE,
    ),
    VariantSpec(
        "lowTom", "toms", "Low tom", "Virtuosity Drums", "kit", 0.84, None, 0.78,
        [
            [mid("ltom/mid_ltom_center_vl3.flac"), mid("ltom/mid_ltom_center_vl6.flac")],
            [mid("ltom/mid_ltom_center_vl11.flac"), mid("ltom/mid_ltom_center_vl14.flac")],
        ],
        VIRTUOSITY_BASE,
    ),
    VariantSpec(
        "shaker", "perc", "Shaker", "Virtuosity Drums", "kit", 0.34, None, 0.2,
        [
            [
                perc("shaker/LShaker_Shake1D_rr1_Close.wav"),
                perc("shaker/LShaker_Shake1D_rr3_Close.wav"),
                perc("shaker/LShaker_Shake1D_rr5_Close.wav"),
                perc("shaker/LShaker_Shake1D_rr7_Close.wav"),
            ]
        ],
        VIRTUOSITY_BASE,
        trim_db=-40.0,
        fade_out_ms=14.0,
    ),
    VariantSpec(
        "cowbell", "perc", "Cowbell", "Virtuosity Drums", "kit", 0.46, None, 0.42,
        [
            [perc("cowbell/Cowbell1_Normal_v1_rr1_Close.wav"), perc("cowbell/Cowbell1_Normal_v2_rr2_Close.wav")],
        ],
        VIRTUOSITY_BASE,
        trim_db=-44.0,
        fade_out_ms=25.0,
    ),
    VariantSpec(
        "claves", "perc", "Claves", "Virtuosity Drums", "kit", 0.52, None, 0.34,
        [
            [
                perc("claves/Claves1_Hit_v1_rr1_Close.wav"),
                perc("claves/Claves1_Hit_v2_rr2_Close.wav"),
                perc("claves/Claves1_Hit_v3_rr3_Close.wav"),
            ]
        ],
        VIRTUOSITY_BASE,
        trim_db=-44.0,
        fade_out_ms=20.0,
    ),
]


def tabla_file(name: str) -> str:
    return TABLA_BASE + name


TABLA_VARIANTS: list[VariantSpec] = [
    VariantSpec(
        "tablaGhe", "bayan", "Bayan (Ge)", "mmiron tabla bols", "tabla", 1.0, None, 0.95,
        [
            [
                tabla_file("130404__mmiron__ghe_3.wav"),
                tabla_file("130405__mmiron__ghe_2.wav"),
                tabla_file("130410__mmiron__ghe_5.wav"),
            ]
        ],
        TABLA_BASE,
        trim_db=-46.0,
        fade_out_ms=60.0,
    ),
    VariantSpec(
        "tablaTin", "dayan", "Dayan (Tin / Tun)", "mmiron tabla bols", "tabla", 0.78, None, 1.15,
        [
            [
                tabla_file("130416__mmiron__tun.wav"),
                tabla_file("130419__mmiron__tun_2.wav"),
                tabla_file("130420__mmiron__tun_3.wav"),
            ]
        ],
        TABLA_BASE,
        trim_db=-48.0,
        fade_out_ms=80.0,
    ),
    VariantSpec(
        "tablaNa", "dayan", "Dayan (Na)", "mmiron tabla bols", "tabla", 0.82, None, 0.55,
        [
            [
                tabla_file("130421__mmiron__na.wav"),
                tabla_file("130422__mmiron__na-open.wav"),
                tabla_file("130428__mmiron__na_sharp.wav"),
            ]
        ],
        TABLA_BASE,
        trim_db=-46.0,
        fade_out_ms=45.0,
    ),
    VariantSpec(
        "tablaTa", "dayan", "Dayan (Ta / Te)", "mmiron tabla bols", "tabla", 0.7, None, 0.3,
        [
            [
                tabla_file("130429__mmiron__te.wav"),
                tabla_file("130418__mmiron__te_2.wav"),
                tabla_file("130426__mmiron__tas.wav"),
            ]
        ],
        TABLA_BASE,
        trim_db=-44.0,
        fade_out_ms=20.0,
    ),
]


def download(url: str) -> Path:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    name = url.split("/")[-1]
    target = CACHE_DIR / name
    if target.exists() and target.stat().st_size > 0:
        return target
    print(f"  downloading {name}")
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (polyrhythm-jam-studio sample preparation)"})
    with urllib.request.urlopen(req, timeout=90) as response:
        data = response.read()
    target.write_bytes(data)
    return target


def process_audio(src: Path, dest: Path, max_seconds: float, trim_db: float, fade_out_ms: float) -> dict:
    data, sr = sf.read(str(src), dtype="float32", always_2d=True)
    mono = data.mean(axis=1)
    if mono.size == 0:
        raise ValueError(f"empty sample: {src}")
    mono = mono - float(mono.mean())
    peak = float(np.max(np.abs(mono)))
    if peak <= 1e-5:
        raise ValueError(f"silent sample: {src}")
    threshold = peak * (10.0 ** (trim_db / 20.0))
    loud = np.flatnonzero(np.abs(mono) > threshold)
    if loud.size == 0:
        loud = np.array([0, mono.size - 1])
    start = max(0, int(loud[0]) - int(0.002 * sr))
    end = min(mono.size, int(loud[-1]) + int(0.012 * sr))
    max_samples = int(max_seconds * sr)
    end = min(end, start + max_samples)
    mono = mono[start:end].copy()

    # Remove any residual DC introduced by slicing, then apply tiny edge fades.
    mono -= float(mono.mean())
    fade_in = min(int(0.0012 * sr), mono.size // 8)
    if fade_in > 0:
        mono[:fade_in] *= 0.5 - 0.5 * np.cos(np.linspace(0, math.pi, fade_in, dtype=np.float32))
    fade_out = min(int((fade_out_ms / 1000.0) * sr), mono.size // 3)
    if fade_out > 0:
        mono[-fade_out:] *= 0.5 + 0.5 * np.cos(np.linspace(0, math.pi, fade_out, dtype=np.float32))

    peak = float(np.max(np.abs(mono)))
    mono *= TARGET_PEAK / max(peak, 1e-6)
    dest.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(dest), mono.astype(np.float32), 44100, subtype="PCM_16", format="WAV")

    rms = float(np.sqrt(np.mean(mono.astype(np.float64) ** 2)))
    return {
        "seconds": round(mono.size / 44100.0, 3),
        "rms_db": round(20 * math.log10(max(rms, 1e-9)), 1),
        "bytes": dest.stat().st_size,
    }


def main() -> int:
    if PUBLIC_SAMPLES.exists():
        # Only generated kit/tabla folders are replaced.
        for sub in ("kit", "tabla"):
            folder = PUBLIC_SAMPLES / sub
            if folder.exists():
                for old in folder.glob("*.wav"):
                    old.unlink()
    else:
        PUBLIC_SAMPLES.mkdir(parents=True, exist_ok=True)

    variants: list[dict] = []
    total_bytes = 0
    for spec in VIRTUOSITY_VARIANTS + TABLA_VARIANTS:
        print(f"Preparing {spec.id} ...")
        layers_out: list[list[dict]] = []
        for layer_index, layer_files in enumerate(spec.layers):
            rr_out: list[dict] = []
            for rr_index, rel in enumerate(layer_files):
                url = rel if rel.startswith("http") else spec.source_base + rel
                raw = download(url)
                dest = PUBLIC_SAMPLES / spec.folder / f"{spec.id}_v{layer_index + 1}_{rr_index + 1}.wav"
                info = process_audio(raw, dest, spec.max_seconds, spec.trim_db, spec.fade_out_ms)
                total_bytes += info["bytes"]
                print(f"  {dest.name}: {info['seconds']}s, rms {info['rms_db']} dB, {info['bytes'] // 1024} KB")
                rr_out.append({
                    "rr": rr_index,
                    "file": f"samples/{spec.folder}/{dest.name}",
                    "seconds": info["seconds"],
                })
            layers_out.append(rr_out)

        variants.append({
            "id": spec.id,
            "lane": spec.lane,
            "label": spec.label,
            "family": spec.family,
            "gain": spec.gain,
            "chokeGroup": spec.choke_group,
            "layers": layers_out,
        })

    manifest_js = json.dumps({v["id"]: v for v in variants}, indent=2, ensure_ascii=False)
    MANIFEST_TS.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST_TS.write_text(
        "/* AUTO-GENERATED by scripts/prepare_samples.py. Do not edit by hand. */\n"
        "import type { SampleVariantDef } from '../types';\n\n"
        "export const SAMPLE_KIT_VERSION = 'virtuosity-mmiron-cc0-v1';\n\n"
        "export const SAMPLE_VARIANTS: Record<string, SampleVariantDef> = "
        + manifest_js
        + ";\n",
        encoding="utf-8",
    )

    # A small runtime-friendly manifest copy is served next to the WAVs, and is
    # handy for debugging or verifying precache contents.
    public_manifest = {
        "version": "virtuosity-mmiron-cc0-v1",
        "license": "CC0-1.0",
        "variants": [
            {
                "id": v["id"],
                "label": v["label"],
                "family": v["family"],
                "files": [entry["file"] for layer in v["layers"] for entry in layer],
            }
            for v in variants
        ],
    }
    (PUBLIC_SAMPLES / "manifest.json").write_text(json.dumps(public_manifest, indent=2), encoding="utf-8")

    print(f"\nDone. {len(variants)} variants, {total_bytes / 1024:.0f} KB total WAV data.")
    print(f"Manifest: {MANIFEST_TS}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
