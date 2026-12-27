#!/usr/bin/env python3
"""Download, trim, calibrate and package the CC0 Virtuosity Drums one-shots.

Source (CC0-1.0):
  * Virtuosity Drums - Versilian Studios & Karoryfer Samples
    https://github.com/sfzinstruments/virtuosity_drums

The library is multi-mic: the script builds several selectable drum kits from
its mic perspectives (mid, room, lofi, overhead, kick mic, snare mic) using the
same voice list. Each voice is loudness-calibrated (RMS target, peak-capped)
so kits share a balanced, consistent mix.

The generated WAVs and src/audio/sampleManifest.ts are committed, so neither
this script nor any network access is needed at build time or at runtime.
Requires: python -m pip install numpy soundfile
"""
from __future__ import annotations

import json
import math
import os
import shutil
import tempfile
import urllib.request
from dataclasses import dataclass, field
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

SAMPLE_KIT_VERSION = "virtuosity-multikit-cc0-v3"
DEFAULT_KIT_ID = "studio"
PEAK_LIMIT = 0.97
SAMPLE_RATE = 44100

# Canonical voice ids used by grooves. A groove hit names a voice; the selected
# drum kit maps that voice to a concrete sample variant.
DRUM_VOICES = [
    "kick", "snareCenter", "snareCross", "hatClosed", "hatOpen", "hatPedal",
    "crash", "crashChoke", "rideBell", "highTom", "lowTom",
]
PERC_VOICES = ["shaker", "cowbell", "claves"]


def src(mic: str, piece: str, name: str) -> str:
    return f"Samples/{mic}/{piece}/{name}"


def perc(name: str) -> str:
    return "Samples/perc/close/" + name


def drum_layers(voice: str, mic: str) -> list[list[str]]:
    m = mic
    if voice == "kick":
        return [[src(m, "kick", f"{m}_kick_snoff_vl{v}_rr{r}.flac") for r in (1, 2)] for v in (1, 2, 4)]
    if voice == "snareCenter":
        return [
            [src(m, "snare", f"{m}_snare_center_vl{v}.flac") for v in (2, 4)],
            [src(m, "snare", f"{m}_snare_center_vl{v}.flac") for v in (12, 16)],
            [src(m, "snare", f"{m}_snare_center_vl{v}.flac") for v in (26, 30)],
        ]
    if voice == "snareCross":
        return [
            [src(m, "snare", f"{m}_snare_crossstick_vl{v}.flac") for v in (2, 4)],
            [src(m, "snare", f"{m}_snare_crossstick_vl{v}.flac") for v in (9, 11)],
            [src(m, "snare", f"{m}_snare_crossstick_vl{v}.flac") for v in (14, 16)],
        ]
    if voice == "hatClosed":
        return [[src(m, "hh", f"{m}_hh_closed_vl{v}_rr{r}.flac") for r in (1, 2)] for v in (1, 2, 4)]
    if voice == "hatOpen":
        return [
            [src(m, "hh", f"{m}_hh_open_vl1_rr{r}.flac") for r in (1, 3)],
            [src(m, "hh", f"{m}_hh_open_vl3_rr{r}.flac") for r in (1, 2)],
        ]
    if voice == "hatPedal":
        return [[src(m, "hh", f"{m}_hh_pedal_vl{v}_rr{r}.flac") for r in (1, 2)] for v in (1, 2)]
    if voice in ("crash", "crashChoke"):
        # crashChoke is the same crash recording, trimmed short and choked with a fast fade.
        return [
            [src(m, "crash", f"{m}_crash_crash_vl1_rr1.flac")],
            [src(m, "crash", f"{m}_crash_crash_vl2_rr2.flac")],
        ]
    if voice == "rideBell":
        return [
            [src(m, "ride", f"{m}_ride_bell_vl1_rr1.flac")],
            [src(m, "ride", f"{m}_ride_bell_vl2_rr2.flac")],
        ]
    if voice == "highTom":
        return [
            [src(m, "htom", f"{m}_htom_center_vl{v}.flac") for v in (3, 6)],
            [src(m, "htom", f"{m}_htom_center_vl{v}.flac") for v in (11, 14)],
        ]
    if voice == "lowTom":
        return [
            [src(m, "ltom", f"{m}_ltom_center_vl{v}.flac") for v in (3, 6)],
            [src(m, "ltom", f"{m}_ltom_center_vl{v}.flac") for v in (11, 14)],
        ]
    raise KeyError(voice)


def perc_layers(voice: str) -> list[list[str]]:
    if voice == "shaker":
        return [[
            perc("shaker/LShaker_Shake1D_rr1_Close.wav"),
            perc("shaker/LShaker_Shake1D_rr3_Close.wav"),
            perc("shaker/LShaker_Shake1D_rr5_Close.wav"),
            perc("shaker/LShaker_Shake1D_rr7_Close.wav"),
        ]]
    if voice == "cowbell":
        return [[
            perc("cowbell/Cowbell1_Normal_v1_rr1_Close.wav"),
            perc("cowbell/Cowbell1_Normal_v2_rr2_Close.wav"),
        ]]
    if voice == "claves":
        return [[
            perc("claves/Claves1_Hit_v1_rr1_Close.wav"),
            perc("claves/Claves1_Hit_v2_rr2_Close.wav"),
            perc("claves/Claves1_Hit_v3_rr3_Close.wav"),
        ]]
    raise KeyError(voice)


# lane, display label, choke group, max length, trim threshold, fade-out, target RMS of the top layer (dBFS)
VOICE_META: dict[str, dict] = {
    "kick": dict(lane="kick", label="Kick", choke=None, max_s=0.58, trim_db=-46.0, fade_ms=24.0, rms_db=-19.0),
    "snareCenter": dict(lane="snare", label="Snare (center)", choke=None, max_s=0.40, trim_db=-46.0, fade_ms=22.0, rms_db=-21.0),
    "snareCross": dict(lane="snare", label="Cross-stick", choke=None, max_s=0.32, trim_db=-46.0, fade_ms=22.0, rms_db=-23.0),
    "hatClosed": dict(lane="hat", label="Closed hi-hat", choke="hat", max_s=0.15, trim_db=-38.0, fade_ms=8.0, rms_db=-28.0),
    "hatOpen": dict(lane="hat", label="Open hi-hat", choke="hat", max_s=0.90, trim_db=-40.0, fade_ms=80.0, rms_db=-25.0),
    "hatPedal": dict(lane="hat", label="Pedal hi-hat", choke="hat", max_s=0.16, trim_db=-40.0, fade_ms=10.0, rms_db=-31.0),
    "crash": dict(lane="cymbal", label="Crash cymbal", choke=None, max_s=1.25, trim_db=-42.0, fade_ms=160.0, rms_db=-23.0),
    "crashChoke": dict(lane="cymbal", label="Crash accent (choked)", choke=None, max_s=0.20, trim_db=-42.0, fade_ms=120.0, rms_db=-18.0),
    "rideBell": dict(lane="cymbal", label="Ride bell", choke=None, max_s=0.85, trim_db=-42.0, fade_ms=120.0, rms_db=-24.0),
    "highTom": dict(lane="toms", label="High tom", choke=None, max_s=0.58, trim_db=-46.0, fade_ms=22.0, rms_db=-20.0),
    "lowTom": dict(lane="toms", label="Low tom", choke=None, max_s=0.74, trim_db=-46.0, fade_ms=22.0, rms_db=-19.0),
    "shaker": dict(lane="perc", label="Shaker", choke=None, max_s=0.20, trim_db=-40.0, fade_ms=14.0, rms_db=-31.0),
    "cowbell": dict(lane="perc", label="Cowbell", choke=None, max_s=0.42, trim_db=-44.0, fade_ms=25.0, rms_db=-28.0),
    "claves": dict(lane="perc", label="Claves", choke=None, max_s=0.34, trim_db=-44.0, fade_ms=20.0, rms_db=-27.0),
}


@dataclass
class KitSpec:
    id: str
    name: str
    description: str
    reverb_send: float
    default_mic: str | None = None
    voice_mics: dict[str, str] = field(default_factory=dict)

    def mic_for(self, voice: str) -> str:
        if voice in self.voice_mics:
            return self.voice_mics[voice]
        if self.default_mic is None:
            raise KeyError(f"No microphone configured for {self.id}/{voice}")
        return self.default_mic


KITS: list[KitSpec] = [
    KitSpec(
        "studio",
        "Studio (Mid)",
        "Balanced mid-field kit: punchy kick, centred snare and controlled cymbals. The all-round reference.",
        0.10,
        default_mic="mid",
    ),
    KitSpec(
        "room",
        "Room",
        "Room-microphone character: wider, more ambient and lively. A bigger rock sound.",
        0.055,
        default_mic="room",
    ),
    KitSpec(
        "lofi",
        "Lo-Fi",
        "Gritty, mid-forward vintage kit with saturated character. Great for raw grooves.",
        0.055,
        default_mic="lofi",
    ),
    KitSpec(
        "oh",
        "Overhead (Live)",
        "Bright overhead perspective: shimmering cymbals, open toms and a live-stage feel.",
        0.08,
        default_mic="oh",
    ),
    KitSpec(
        "punch",
        "Hybrid Punch",
        "Close kick and snare paired with overhead cymbals and room toms - modern punchy fusion sound.",
        0.08,
        voice_mics={
            "kick": "kickmic",
            "snareCenter": "snaremic",
            "snareCross": "snaremic",
            "hatClosed": "oh",
            "hatOpen": "oh",
            "hatPedal": "oh",
            "crash": "oh",
            "crashChoke": "oh",
            "rideBell": "oh",
            "highTom": "room",
            "lowTom": "room",
        },
    ),
]


@dataclass
class VariantSpec:
    id: str
    voice: str
    kit_id: str
    lane: str
    label: str
    family: str
    folder: str
    choke_group: str | None
    max_seconds: float
    trim_db: float
    fade_out_ms: float
    target_rms_db: float
    layers: list[list[str]]


def build_variant_specs() -> list[VariantSpec]:
    specs: list[VariantSpec] = []
    for kit in KITS:
        for voice in DRUM_VOICES:
            meta = VOICE_META[voice]
            specs.append(VariantSpec(
                id=f"{kit.id}-{voice}",
                voice=voice,
                kit_id=kit.id,
                lane=meta["lane"],
                label=meta["label"],
                family=f"Virtuosity Drums - {kit.name}",
                folder=f"kits/{kit.id}",
                choke_group=meta["choke"],
                max_seconds=meta["max_s"],
                trim_db=meta["trim_db"],
                fade_out_ms=meta["fade_ms"],
                target_rms_db=meta["rms_db"],
                layers=drum_layers(voice, kit.mic_for(voice)),
            ))
    # Percussion is shared by every kit and generated once under the studio folder.
    for voice in PERC_VOICES:
        meta = VOICE_META[voice]
        specs.append(VariantSpec(
            id=f"studio-{voice}",
            voice=voice,
            kit_id="studio",
            lane=meta["lane"],
            label=meta["label"],
            family="Virtuosity Drums - Studio (Mid)",
            folder="kits/studio",
            choke_group=meta["choke"],
            max_seconds=meta["max_s"],
            trim_db=meta["trim_db"],
            fade_out_ms=meta["fade_ms"],
            target_rms_db=meta["rms_db"],
            layers=perc_layers(voice),
        ))
    return specs


def build_kits_manifest() -> dict[str, dict]:
    kits: dict[str, dict] = {}
    for kit in KITS:
        samples = {voice: f"{kit.id}-{voice}" for voice in DRUM_VOICES}
        for voice in PERC_VOICES:
            samples[voice] = f"studio-{voice}"
        kits[kit.id] = {
            "id": kit.id,
            "name": kit.name,
            "description": kit.description,
            "reverbSend": kit.reverb_send,
            "samples": samples,
        }
    return kits


def download(url: str) -> Path:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    name = url.split("/")[-1]
    target = CACHE_DIR / name
    if target.exists() and target.stat().st_size > 0:
        return target
    print(f"  downloading {name}")
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (polyrhythm-drum-studio sample preparation)"})
    with urllib.request.urlopen(req, timeout=120) as response:
        data = response.read()
    target.write_bytes(data)
    return target


def load_trimmed(raw_path: Path, max_seconds: float, trim_db: float, fade_out_ms: float) -> np.ndarray:
    data, sr = sf.read(str(raw_path), dtype="float32", always_2d=True)
    mono = data.mean(axis=1).astype(np.float64)
    if mono.size == 0:
        raise ValueError(f"empty sample: {raw_path}")
    if sr != SAMPLE_RATE:
        # Linear resample is more than enough for one-shot preparation.
        count = max(1, int(round(mono.size * SAMPLE_RATE / sr)))
        mono = np.interp(np.linspace(0, mono.size - 1, count), np.arange(mono.size), mono)
        sr = SAMPLE_RATE
    mono = mono - float(mono.mean())
    peak = float(np.max(np.abs(mono)))
    if peak <= 1e-5:
        raise ValueError(f"silent sample: {raw_path}")

    threshold = peak * (10.0 ** (trim_db / 20.0))
    loud = np.flatnonzero(np.abs(mono) > threshold)
    if loud.size == 0:
        loud = np.array([0, mono.size - 1])
    start = max(0, int(loud[0]) - int(0.002 * sr))
    end = min(mono.size, int(loud[-1]) + int(0.012 * sr))
    end = min(end, start + int(max_seconds * sr))
    mono = mono[start:end].copy()
    mono -= float(mono.mean())

    fade_in = min(int(0.0012 * sr), mono.size // 8)
    if fade_in > 0:
        mono[:fade_in] *= 0.5 - 0.5 * np.cos(np.linspace(0, math.pi, fade_in, dtype=np.float64))
    fade_out = min(int((fade_out_ms / 1000.0) * sr), mono.size // 3)
    if fade_out > 0:
        mono[-fade_out:] *= 0.5 + 0.5 * np.cos(np.linspace(0, math.pi, fade_out, dtype=np.float64))
    return mono.astype(np.float32)


def rms_db(mono: np.ndarray) -> float:
    rms = float(np.sqrt(np.mean(mono.astype(np.float64) ** 2)))
    return 20.0 * math.log10(max(rms, 1e-9))


def write_variant(spec: VariantSpec, dest_root: Path) -> tuple[dict, int]:
    layers_arrays: list[list[np.ndarray]] = []
    for layer_files in spec.layers:
        layer_arrays: list[np.ndarray] = []
        for rel in layer_files:
            raw = download(VIRTUOSITY_BASE + rel)
            layer_arrays.append(load_trimmed(raw, spec.max_seconds, spec.trim_db, spec.fade_out_ms))
        layers_arrays.append(layer_arrays)

    all_arrays = [a for layer in layers_arrays for a in layer]
    peak_raw = max(float(np.max(np.abs(a))) for a in all_arrays)
    top_layer = layers_arrays[-1]
    top_rms = float(np.sqrt(np.mean([float(np.mean(a.astype(np.float64) ** 2)) for a in top_layer])))
    scale_for_rms = (10.0 ** (spec.target_rms_db / 20.0)) / max(top_rms, 1e-9)
    scale_for_peak = PEAK_LIMIT / max(peak_raw, 1e-9)
    scale = min(scale_for_rms, scale_for_peak)
    limited_by = "rms" if scale_for_rms <= scale_for_peak else "peak"

    folder = dest_root / spec.folder
    folder.mkdir(parents=True, exist_ok=True)
    layers_out: list[list[dict]] = []
    bytes_written = 0
    for layer_index, layer_arrays in enumerate(layers_arrays):
        rr_out: list[dict] = []
        for rr_index, mono in enumerate(layer_arrays):
            scaled = np.clip(mono.astype(np.float64) * scale, -0.999, 0.999).astype(np.float32)
            dest = folder / f"{spec.voice}_v{layer_index + 1}_{rr_index + 1}.wav"
            sf.write(str(dest), scaled, SAMPLE_RATE, subtype="PCM_16", format="WAV")
            bytes_written += dest.stat().st_size
            rr_out.append({
                "rr": rr_index,
                "file": f"samples/{spec.folder}/{dest.name}",
                "seconds": round(scaled.size / SAMPLE_RATE, 3),
            })
        layers_out.append(rr_out)

    top_scaled = [a * scale for a in top_layer]
    top_peaks = [20.0 * math.log10(max(float(np.max(np.abs(a))), 1e-9)) for a in top_scaled]
    top_rms_after = 20.0 * math.log10(max(top_rms * scale, 1e-9))
    print(
        f"  {spec.id:<22} top-layer rms {top_rms_after:6.1f} dB, peak {max(top_peaks):5.1f} dB, "
        f"scale x{scale:5.2f} ({limited_by}), {len(all_arrays)} files"
    )

    variant = {
        "id": spec.id,
        "lane": spec.lane,
        "label": spec.label,
        "family": spec.family,
        "gain": 1.0,
        "chokeGroup": spec.choke_group,
        "layers": layers_out,
    }
    return variant, bytes_written


def main() -> int:
    if not PUBLIC_SAMPLES.exists():
        PUBLIC_SAMPLES.mkdir(parents=True, exist_ok=True)
    # Generated sample folders are rebuilt from scratch so removed voices never linger.
    for generated in ("kit", "kits"):
        folder = PUBLIC_SAMPLES / generated
        if folder.exists():
            shutil.rmtree(folder)
    (PUBLIC_SAMPLES / "kits").mkdir(parents=True, exist_ok=True)

    specs = build_variant_specs()
    kits = build_kits_manifest()
    variants: list[dict] = []
    total_bytes = 0
    for spec in specs:
        variant, size = write_variant(spec, PUBLIC_SAMPLES)
        variants.append(variant)
        total_bytes += size

    manifest_js = json.dumps({v["id"]: v for v in variants}, indent=2, ensure_ascii=False)
    kits_js = json.dumps(kits, indent=2, ensure_ascii=False)
    voices_js = json.dumps(DRUM_VOICES + PERC_VOICES, indent=2, ensure_ascii=False)
    MANIFEST_TS.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST_TS.write_text(
        "/* AUTO-GENERATED by scripts/prepare_samples.py. Do not edit by hand. */\n"
        "import type { DrumKitDef, SampleVariantDef } from '../types';\n\n"
        f"export const SAMPLE_KIT_VERSION = '{SAMPLE_KIT_VERSION}';\n"
        f"export const DEFAULT_KIT_ID = '{DEFAULT_KIT_ID}';\n\n"
        f"export const DRUM_VOICES = {voices_js} as const;\n\n"
        "export type DrumVoice = (typeof DRUM_VOICES)[number];\n"
        "const DRUM_VOICE_SET: ReadonlySet<string> = new Set(DRUM_VOICES);\n\n"
        "/** True when a value is a canonical drum voice name used by groove hits. */\n"
        "export function isDrumVoice(value: string): value is DrumVoice {\n"
        "  return DRUM_VOICE_SET.has(value);\n"
        "}\n\n"
        "export const SAMPLE_KITS: Record<string, DrumKitDef> = " + kits_js + ";\n\n"
        "export const SAMPLE_VARIANTS: Record<string, SampleVariantDef> = " + manifest_js + ";\n",
        encoding="utf-8",
    )

    # Runtime-friendly manifest copy served next to the WAVs for debugging and offline checks.
    public_manifest = {
        "version": SAMPLE_KIT_VERSION,
        "license": "CC0-1.0",
        "kits": list(kits.values()),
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
    (PUBLIC_SAMPLES / "manifest.json").write_text(json.dumps(public_manifest, indent=2) + "\n", encoding="utf-8")

    file_count = sum(len(layer) for v in variants for layer in v["layers"])
    print(f"\nDone. {len(kits)} kits, {len(variants)} variants, {file_count} WAV files, {total_bytes / 1024:.0f} KB total.")
    print(f"Manifest: {MANIFEST_TS}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
