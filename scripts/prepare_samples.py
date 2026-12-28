#!/usr/bin/env python3
"""Download, trim and package the AVL Drumkits "Red Zeppelin" acoustic kit.

Source: https://github.com/studiorack/avl-drumkits (pinned commit below)
Author: Glen MacArthur (AVL Drumkits), licensed CC-BY-SA 3.0.
  https://creativecommons.org/licenses/by-sa/3.0/

Each voice keeps the five recorded velocity layers (no round robins). The kit
balance is preserved: every file is scaled by the same common gain and only
trimmed/faded; nothing is peak-normalised per sample. Converted WAVs are
derivatives under the same CC-BY-SA 3.0 licence.

Generated outputs (committed): public/samples/kit/*.wav,
src/audio/sampleManifest.ts and public/samples/manifest.json.
Requires: python -m pip install numpy soundfile
"""
from __future__ import annotations

import json
import math
import os
import shutil
import tempfile
import urllib.request
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parent.parent
PUBLIC_SAMPLES = ROOT / "public" / "samples"
KIT_DIR = PUBLIC_SAMPLES / "kit"
MANIFEST_TS = ROOT / "src" / "audio" / "sampleManifest.ts"
CACHE_DIR = Path(os.environ.get("AVL_SAMPLE_CACHE", Path(tempfile.gettempdir()) / "avl-zeppelin"))
PINNED_COMMIT = "b06cb2c27359cbc68a830a82bddced05bd73d1a0"
SAMPLE_BASE = f"https://raw.githubusercontent.com/studiorack/avl-drumkits/{PINNED_COMMIT}/Samples/"
SAMPLE_RATE = 44100
SAMPLE_KIT_VERSION = "avl-red-zeppelin-cc-by-sa-v3"
FAMILY = "AVL Drumkits - Red Zeppelin"
COMMON_GAIN = 0.95


@dataclass
class VoiceSpec:
    id: str
    lane: str
    label: str
    source: str
    choke_group: str | None
    max_seconds: float
    fade_out_ms: float
    gain: float = 1.0


VOICES: list[VoiceSpec] = [
    VoiceSpec("kick", "kick", "Kick", "36-Ludwig26Kick", None, 0.95, 40.0),
    VoiceSpec("snare", "snare", "Snare", "38-PorkpieSnare", None, 0.65, 40.0),
    VoiceSpec("crossStick", "snare", "Cross-stick", "37-Sidestick2", None, 0.30, 30.0),
    VoiceSpec("hatClosed", "hat", "Closed hi-hat", "42-SabianRockHatClosed", "hat", 0.35, 25.0),
    VoiceSpec("hatOpen", "hat", "Open hi-hat", "46-SabianRockHatSemiOpen", "hat", 0.65, 140.0),
    VoiceSpec("hatPedal", "hat", "Pedal hi-hat", "44-SabianRockHatPedal", "hat", 0.35, 25.0),
    VoiceSpec("crash", "cymbal", "Crash cymbal", "49-ZildjianA20Crash", None, 3.0, 500.0),
    VoiceSpec("ride", "cymbal", "Ride cymbal", "51-SabianAAX20Ride", None, 1.8, 320.0, 0.88),
    VoiceSpec("rideBell", "cymbal", "Ride bell", "53-SabianAAX20RideBell", None, 1.4, 260.0, 0.84),
    VoiceSpec("highTom", "toms", "High tom", "45-Ludwig14Tom", None, 0.95, 60.0),
    VoiceSpec("lowTom", "toms", "Low tom", "43-Ludwig18FloorTom", None, 1.15, 70.0),
    VoiceSpec("tambourine", "perc", "Tambourine", "54-Tambourine", None, 0.50, 40.0),
    VoiceSpec("cowbell", "perc", "Cowbell", "56-Cowbell", None, 0.70, 60.0),
    VoiceSpec("clap", "perc", "Hand clap", "39-HandClap", None, 0.50, 40.0),
]
LAYERS = 5


def download(name: str) -> Path:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    target = CACHE_DIR / name
    if target.exists() and target.stat().st_size > 0:
        return target
    print(f"  downloading {name}")
    req = urllib.request.Request(SAMPLE_BASE + name, headers={"User-Agent": "Mozilla/5.0 (polyrhythm-drum-studio sample preparation)"})
    with urllib.request.urlopen(req, timeout=120) as response:
        target.write_bytes(response.read())
    return target


def process(raw_path: Path, dest: Path, max_seconds: float, fade_out_ms: float) -> dict:
    data, sr = sf.read(str(raw_path), dtype="float32", always_2d=True)
    mono = data.mean(axis=1).astype(np.float64)
    if mono.size == 0:
        raise ValueError(f"empty sample: {raw_path}")
    if sr != SAMPLE_RATE:
        count = max(1, int(round(mono.size * SAMPLE_RATE / sr)))
        mono = np.interp(np.linspace(0, mono.size - 1, count), np.arange(mono.size), mono)
        sr = SAMPLE_RATE
    mono -= float(mono.mean())
    peak = float(np.max(np.abs(mono)))
    if peak <= 1e-5:
        raise ValueError(f"silent sample: {raw_path}")

    threshold = peak * (10.0 ** (-48.0 / 20.0))
    loud = np.flatnonzero(np.abs(mono) > threshold)
    if loud.size == 0:
        loud = np.array([0, mono.size - 1])
    start = max(0, int(loud[0]) - int(0.0015 * sr))
    end = min(mono.size, int(loud[-1]) + int(0.02 * sr))
    end = min(end, start + int(max_seconds * sr))
    mono = mono[start:end].copy()
    mono -= float(mono.mean())

    fade_in = min(int(0.001 * sr), mono.size // 10)
    if fade_in > 0:
        mono[:fade_in] *= 0.5 - 0.5 * np.cos(np.linspace(0, math.pi, fade_in, dtype=np.float64))
    fade_out = min(int((fade_out_ms / 1000.0) * sr), mono.size // 2)
    if fade_out > 0:
        mono[-fade_out:] *= 0.5 + 0.5 * np.cos(np.linspace(0, math.pi, fade_out, dtype=np.float64))

    # One common gain for the whole kit: relative recorded balance is preserved.
    mono = np.clip(mono * COMMON_GAIN, -0.999, 0.999)
    dest.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(dest), mono.astype(np.float32), SAMPLE_RATE, subtype="PCM_16", format="WAV")

    rms = float(np.sqrt(np.mean(mono ** 2)))
    return {
        "seconds": round(mono.size / sr, 3),
        "peak_db": round(20 * math.log10(max(float(np.max(np.abs(mono))), 1e-9)), 1),
        "rms_db": round(20 * math.log10(max(rms, 1e-9)), 1),
        "bytes": dest.stat().st_size,
    }


def main() -> int:
    if KIT_DIR.exists():
        shutil.rmtree(KIT_DIR)
    KIT_DIR.mkdir(parents=True, exist_ok=True)

    variants: list[dict] = []
    total_bytes = 0
    for spec in VOICES:
        print(f"Preparing {spec.id} ...")
        layers_out: list[list[dict]] = []
        for layer in range(1, LAYERS + 1):
            raw = download(f"{spec.source}-{layer}.flac")
            dest = KIT_DIR / f"{spec.id}_v{layer}.wav"
            info = process(raw, dest, spec.max_seconds, spec.fade_out_ms)
            total_bytes += info["bytes"]
            print(f"  {dest.name}: {info['seconds']}s, peak {info['peak_db']} dB, rms {info['rms_db']} dB, {info['bytes'] // 1024} KB")
            layers_out.append([{
                "rr": 0,
                "file": f"samples/kit/{dest.name}",
                "seconds": info["seconds"],
            }])
        variants.append({
            "id": spec.id,
            "lane": spec.lane,
            "label": spec.label,
            "family": FAMILY,
            "gain": spec.gain,
            "chokeGroup": spec.choke_group,
            "layers": layers_out,
        })

    manifest_js = json.dumps({variant["id"]: variant for variant in variants}, indent=2, ensure_ascii=False)
    MANIFEST_TS.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST_TS.write_text(
        "/* AUTO-GENERATED by scripts/prepare_samples.py. Do not edit by hand.\n"
        " * Audio: AVL Drumkits \"Red Zeppelin\" by Glen MacArthur, CC-BY-SA 3.0.\n"
        " * Converted WAVs are derivatives under the same licence; see THIRD_PARTY_NOTICES.md. */\n"
        "import type { SampleVariantDef } from '../types';\n\n"
        f"export const SAMPLE_KIT_VERSION = '{SAMPLE_KIT_VERSION}';\n\n"
        "export const SAMPLE_VARIANTS: Record<string, SampleVariantDef> = "
        + manifest_js
        + ";\n",
        encoding="utf-8",
    )

    public_manifest = {
        "version": SAMPLE_KIT_VERSION,
        "name": "AVL Drumkits - Red Zeppelin",
        "author": "Glen MacArthur",
        "license": "CC-BY-SA-3.0",
        "licenseUrl": "https://creativecommons.org/licenses/by-sa/3.0/",
        "source": "https://github.com/studiorack/avl-drumkits",
        "variants": [
            {
                "id": variant["id"],
                "label": variant["label"],
                "family": variant["family"],
                "files": [entry["file"] for layer in variant["layers"] for entry in layer],
            }
            for variant in variants
        ],
    }
    (PUBLIC_SAMPLES / "manifest.json").write_text(json.dumps(public_manifest, indent=2) + "\n", encoding="utf-8")

    file_count = sum(len(layer) for variant in variants for layer in variant["layers"])
    print(f"\nDone. {len(variants)} voices, {file_count} WAV files, {total_bytes / 1024:.0f} KB total.")
    print(f"Manifest: {MANIFEST_TS}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
