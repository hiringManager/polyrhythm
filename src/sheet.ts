/*
 * Drum-sheet (staff notation) renderer — a read-only alternate view of a groove.
 * Pure string builder so it can be rendered in the app and checked in unit tests.
 */

import { VOICE_INFO, grooveLength, stepTicks } from './audio/presets';
import type { Groove, Meter, VoiceId } from './types';

export type SheetNoteHead = 'normal' | 'x' | 'diamond';

export interface SheetVoiceNotation {
  /** Vertical position in half-spaces from the top staff line (0 = top line, 8 = bottom line). */
  slot: number;
  head: SheetNoteHead;
}

/**
 * Drum-key positions. Voices that share a slot belong to the same lane, and a
 * lane never has two hits in the same step, so notes from different lanes never collide.
 */
export const SHEET_VOICE_NOTATION: Record<VoiceId, SheetVoiceNotation> = {
  tambourine: { slot: -3, head: 'x' },
  crash: { slot: -2, head: 'x' },
  hatClosed: { slot: -1, head: 'x' },
  hatOpen: { slot: -1, head: 'x' },
  hatPedal: { slot: -1, head: 'x' },
  ride: { slot: 0, head: 'x' },
  rideBell: { slot: 0, head: 'diamond' },
  highTom: { slot: 1, head: 'normal' },
  cowbell: { slot: 2, head: 'x' },
  snare: { slot: 3, head: 'normal' },
  crossStick: { slot: 3, head: 'x' },
  clap: { slot: 4, head: 'x' },
  lowTom: { slot: 5, head: 'normal' },
  kick: { slot: 7, head: 'normal' },
};

export interface SheetBeamChunk {
  /** Start step inside the bar (0-based). */
  start: number;
  /** Number of steps in the chunk. */
  steps: number;
}

export interface SheetRest {
  kind: 'whole' | 'half' | 'quarter' | 'eighth' | '16th' | '32nd';
  dotted: boolean;
}

/** Half of a staff-line gap, in SVG units. Staff lines sit at 0, 2U, 4U, 6U and 8U. */
const U = 5.2;
const LEFT = 78;
const RIGHT = 20;
const PAD_TOP = 74;
const PAD_BOTTOM = 44;
const STEM_LEN = 6.6 * U;
const STEM_OFFSET = 4.9;

function fmt(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      default: return '&#39;';
    }
  });
}

function notationFor(voice: VoiceId): SheetVoiceNotation {
  return SHEET_VOICE_NOTATION[voice] ?? SHEET_VOICE_NOTATION.kick;
}

/** Number of flags/beams for one grid step at 24 PPQN (0 = quarter or longer, 2 = sixteenth). */
export function flagsForNoteTicks(ticks: number): number {
  if (ticks >= 24) return 0;
  if (ticks >= 12) return 1;
  if (ticks >= 6) return 2;
  if (ticks >= 3) return 3;
  return 4;
}

/**
 * Split one bar into beaming chunks that follow the grid's pulse grouping:
 * quarter-note beats in 4/4 (4 steps), eighth pulses in 7/8 (2 steps),
 * whole groups in 16th-note riffs and polyrhythm layers.
 */
export function sheetBeamChunks(meter: Meter): SheetBeamChunk[] {
  const chunks: SheetBeamChunk[] = [];
  let cursor = 0;
  for (const group of meter.groups) {
    const groupStart = cursor;
    cursor += group;
    let size: number;
    if (meter.polyrhythm) size = group;
    else if (meter.subdivision === 1) size = group;
    else if (meter.subdivision <= 4) size = meter.subdivision;
    else size = group % 4 === 0 ? 4 : group;
    let offset = 0;
    while (offset < group) {
      const take = Math.min(size, group - offset);
      chunks.push({ start: groupStart + offset, steps: take });
      offset += take;
    }
  }
  return chunks;
}

/** Pick a rest symbol for a silent chunk based on its duration in 24-PPQN ticks. */
export function restForTicks(ticks: number): SheetRest {
  const bases: Array<[number, SheetRest['kind']]> = [
    [96, 'whole'],
    [48, 'half'],
    [24, 'quarter'],
    [12, 'eighth'],
    [6, '16th'],
    [3, '32nd'],
  ];
  for (const [base, kind] of bases) {
    if (ticks >= base - 0.001) {
      return { kind, dotted: ticks >= base * 1.5 - 0.01 && ticks < base * 2 - 0.01 };
    }
  }
  return { kind: '32nd', dotted: false };
}

function noteheadShape(x: number, y: number, head: SheetNoteHead): string {
  if (head === 'x') {
    return `<path class="sheet-notehead sheet-notehead-x" d="M ${fmt(x - 4.4)} ${fmt(y - 4.4)} L ${fmt(x + 4.4)} ${fmt(y + 4.4)} M ${fmt(x + 4.4)} ${fmt(y - 4.4)} L ${fmt(x - 4.4)} ${fmt(y + 4.4)}"/>`;
  }
  if (head === 'diamond') {
    return `<path class="sheet-notehead sheet-notehead-diamond" d="M ${fmt(x)} ${fmt(y - 5.7)} L ${fmt(x + 5.1)} ${fmt(y)} L ${fmt(x)} ${fmt(y + 5.7)} L ${fmt(x - 5.1)} ${fmt(y)} Z"/>`;
  }
  return `<ellipse class="sheet-notehead sheet-notehead-normal" cx="${fmt(x)}" cy="${fmt(y)}" rx="5.3" ry="3.9" transform="rotate(-20 ${fmt(x)} ${fmt(y)})"/>`;
}

/** Notehead plus voice-specific marks (open-hat "o", pedal-hat underline). */
function voiceGlyph(voice: VoiceId, x: number, y: number): string {
  const notation = notationFor(voice);
  const parts = [noteheadShape(x, y, notation.head)];
  if (voice === 'hatOpen') {
    parts.push(`<text class="sheet-open-mark" x="${fmt(x)}" y="${fmt(y - 8.6)}" text-anchor="middle">o</text>`);
  }
  if (voice === 'hatPedal') {
    parts.push(`<path class="sheet-pedal-mark" d="M ${fmt(x - 3.6)} ${fmt(y + 7.8)} H ${fmt(x + 3.6)}"/>`);
  }
  return parts.join('');
}

/** Miniature staff key: shows the voice's notehead worn at its actual staff height. */
function legendGlyph(voice: VoiceId): string {
  const notation = notationFor(voice);
  const x = 14;
  const y = 3 + ((notation.slot + 3) / 10) * 13;
  const parts = [`<path class="sheet-legend-staff" d="M 2 3 H 26 M 2 6.25 H 26 M 2 9.5 H 26 M 2 12.75 H 26 M 2 16 H 26"/>`];
  if (notation.head === 'x') {
    parts.push(`<path class="sheet-notehead sheet-notehead-x" d="M ${fmt(x - 3.1)} ${fmt(y - 3.1)} L ${fmt(x + 3.1)} ${fmt(y + 3.1)} M ${fmt(x + 3.1)} ${fmt(y - 3.1)} L ${fmt(x - 3.1)} ${fmt(y + 3.1)}"/>`);
  } else if (notation.head === 'diamond') {
    parts.push(`<path class="sheet-notehead sheet-notehead-diamond" d="M ${fmt(x)} ${fmt(y - 4)} L ${fmt(x + 3.6)} ${fmt(y)} L ${fmt(x)} ${fmt(y + 4)} L ${fmt(x - 3.6)} ${fmt(y)} Z"/>`);
  } else {
    parts.push(`<ellipse class="sheet-notehead sheet-notehead-normal" cx="${fmt(x)}" cy="${fmt(y)}" rx="3.8" ry="2.7" transform="rotate(-20 ${fmt(x)} ${fmt(y)})"/>`);
  }
  if (voice === 'hatOpen') {
    parts.push(`<text class="sheet-open-mark" x="${fmt(x)}" y="${fmt(y - 5.6)}" text-anchor="middle">o</text>`);
  }
  if (voice === 'hatPedal') {
    parts.push(`<path class="sheet-pedal-mark" d="M ${fmt(x - 3)} ${fmt(y + 5.4)} H ${fmt(x + 3)}"/>`);
  }
  return parts.join('');
}

function restGlyph(x: number, staffTop: number, rest: SheetRest): string {
  const mid = staffTop + 4 * U;
  const dot = rest.dotted ? `<circle class="sheet-rest" cx="${fmt(x + 6.4)}" cy="${fmt(mid)}" r="1.6"/>` : '';
  if (rest.kind === 'whole') {
    return `<rect class="sheet-rest" x="${fmt(x - 5)}" y="${fmt(staffTop + 2 * U + 0.8)}" width="10" height="2.8"/>${dot}`;
  }
  if (rest.kind === 'half') {
    return `<rect class="sheet-rest" x="${fmt(x - 5)}" y="${fmt(staffTop + 4 * U - 3.6)}" width="10" height="2.8"/>${dot}`;
  }
  if (rest.kind === 'quarter') {
    const top = staffTop + 2.1 * U;
    const unit = U * 0.92;
    const d = [
      `M ${fmt(x - 1.5)} ${fmt(top)}`,
      `L ${fmt(x + 2.2)} ${fmt(top + 1.5 * unit)}`,
      `L ${fmt(x - 2.2)} ${fmt(top + 3.2 * unit)}`,
      `L ${fmt(x + 2.2)} ${fmt(top + 4.9 * unit)}`,
      `C ${fmt(x - 0.4)} ${fmt(top + 5.7 * unit)} ${fmt(x - 2.6)} ${fmt(top + 5.6 * unit)} ${fmt(x - 3.2)} ${fmt(top + 6.4 * unit)}`,
    ].join(' ');
    return `<path class="sheet-rest-stroke" d="${d}"/>${dot}`;
  }
  const dots = rest.kind === 'eighth' ? 1 : rest.kind === '16th' ? 2 : 3;
  const y1 = staffTop + 2.6 * U;
  const y2 = staffTop + 6.1 * U;
  const pieces = [`<path class="sheet-rest-stroke" d="M ${fmt(x - 3)} ${fmt(y1)} L ${fmt(x + 3)} ${fmt(y2)}"/>`];
  for (let index = 0; index < dots; index += 1) {
    pieces.push(`<circle class="sheet-rest" cx="${fmt(x - 3.6)}" cy="${fmt(y1 + 0.6 + index * 2.6)}" r="1.55"/>`);
  }
  pieces.push(dot);
  return pieces.join('');
}

function flagPath(stemX: number, top: number): string {
  return [
    `M ${fmt(stemX)} ${fmt(top)}`,
    `C ${fmt(stemX + 6.6)} ${fmt(top + 2.2)} ${fmt(stemX + 6.6)} ${fmt(top + 6.4)} ${fmt(stemX + 2.8)} ${fmt(top + 10.4)}`,
    `C ${fmt(stemX + 4.5)} ${fmt(top + 6.2)} ${fmt(stemX + 2.4)} ${fmt(top + 4.2)} ${fmt(stemX)} ${fmt(top + 3.4)} Z`,
  ].join(' ');
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Time signature shown at the start of each staff: stacked numbers, or the ratio for polyrhythms. */
function timeSignature(meter: Meter): { top: string; bottom: string } | { ratio: string } {
  if (meter.polyrhythm) return { ratio: `${meter.polyrhythm.a}:${meter.polyrhythm.b}` };
  const numerator = meter.stepsPerCycle / meter.subdivision;
  const top = Number.isInteger(numerator) ? String(numerator) : fmt(numerator);
  return { top, bottom: String(meter.beatUnit) };
}

/** SVG staff-notation rendering of the entire phrase (one staff system per bar). */
export function renderDrumSheetSvg(meter: Meter, groove: Groove, bpm: number): string {
  const stepsPerBar = Math.max(1, meter.stepsPerCycle);
  const totalSteps = grooveLength(groove);
  const bars = Math.max(1, groove.bars || Math.ceil(totalSteps / stepsPerBar));
  const tickPerStep = stepTicks(meter);
  const flags = flagsForNoteTicks(tickPerStep);
  const stepW = clamp(1040 / stepsPerBar, 24, 104);
  const width = LEFT + stepsPerBar * stepW + RIGHT;
  const staffHeight = 8 * U;
  const systemHeight = PAD_TOP + staffHeight + PAD_BOTTOM;
  const height = bars * systemHeight;
  const chunks = sheetBeamChunks(meter);
  const signature = timeSignature(meter);
  const systems: string[] = [];

  for (let bar = 0; bar < bars; bar += 1) {
    const staffTop = bar * systemHeight + PAD_TOP;
    const staffBottom = staffTop + staffHeight;
    const barStart = bar * stepsPerBar;
    const baseParts: string[] = [];
    const stemParts: string[] = [];
    const restParts: string[] = [];
    const accentParts: string[] = [];
    const noteParts: string[] = [];

    const hitsAt = (local: number): Groove['hitsByStep'][number] => {
      const globalStep = barStart + local;
      if (local < 0 || local >= stepsPerBar || globalStep >= groove.hitsByStep.length) return [];
      return groove.hitsByStep[globalStep] ?? [];
    };

    // Playhead columns (behind the staff so notes stay crisp).
    for (let local = 0; local < stepsPerBar; local += 1) {
      if (barStart + local >= totalSteps) break;
      baseParts.push(
        `<rect class="sheet-step" data-sheet-step="${barStart + local}" x="${fmt(LEFT + local * stepW)}" y="${fmt(staffTop - 62)}" width="${fmt(stepW)}" height="${fmt(staffHeight + 89)}" rx="2"/>`,
      );
    }

    // Five-line staff.
    for (const line of [0, 2, 4, 6, 8]) {
      baseParts.push(`<path class="sheet-staff-line" d="M 10 ${fmt(staffTop + line * U)} H ${fmt(width - RIGHT)}"/>`);
    }

    // Barlines (final barline is thin + thick on the last bar).
    baseParts.push(`<path class="sheet-barline" d="M ${LEFT} ${fmt(staffTop)} V ${fmt(staffBottom)}"/>`);
    if (bar === bars - 1) {
      baseParts.push(`<path class="sheet-barline" d="M ${fmt(width - RIGHT - 6)} ${fmt(staffTop)} V ${fmt(staffBottom)}"/>`);
      baseParts.push(`<rect class="sheet-barline-thick" x="${fmt(width - RIGHT - 2.8)}" y="${fmt(staffTop)}" width="3.2" height="${fmt(staffHeight)}"/>`);
    } else {
      baseParts.push(`<path class="sheet-barline" d="M ${fmt(width - RIGHT)} ${fmt(staffTop)} V ${fmt(staffBottom)}"/>`);
    }

    // Neutral percussion clef (two thick vertical bars).
    baseParts.push(
      `<g class="sheet-clef" aria-hidden="true"><rect x="15" y="${fmt(staffTop + 2.4)}" width="4.4" height="${fmt(staffHeight - 4.8)}" rx="0.8"/><rect x="22.6" y="${fmt(staffTop + 2.4)}" width="4.4" height="${fmt(staffHeight - 4.8)}" rx="0.8"/></g>`,
    );

    // Time signature.
    if ('ratio' in signature) {
      baseParts.push(`<text class="sheet-timesig sheet-timesig-ratio" x="51" y="${fmt(staffTop + 4 * U + 4.2)}" text-anchor="middle">${escapeXml(signature.ratio)}</text>`);
    } else {
      baseParts.push(`<text class="sheet-timesig" x="51" y="${fmt(staffTop + 2 * U + 5.4)}" text-anchor="middle">${escapeXml(signature.top)}</text>`);
      baseParts.push(`<text class="sheet-timesig" x="51" y="${fmt(staffTop + 6 * U + 5.4)}" text-anchor="middle">${escapeXml(signature.bottom)}</text>`);
    }

    // Bar number, and tempo on the first system.
    baseParts.push(`<text class="sheet-bar-label" x="${LEFT}" y="${fmt(staffTop - 54)}">Bar ${bar + 1}</text>`);
    if (bar === 0) {
      const noteX = width - RIGHT - 84;
      const noteY = staffTop - 58;
      baseParts.push(
        `<g class="sheet-tempo" aria-hidden="true"><ellipse cx="${fmt(noteX)}" cy="${fmt(noteY)}" rx="3.2" ry="2.4" transform="rotate(-20 ${fmt(noteX)} ${fmt(noteY)})"/><path d="M ${fmt(noteX + 3)} ${fmt(noteY)} V ${fmt(noteY - 10)}"/><text x="${fmt(noteX + 9)}" y="${fmt(staffTop - 54)}">= ${bpm} BPM</text></g>`,
      );
    }

    // Grouping brackets beneath the staff, mirroring the sequencer's grouping row.
    let groupCursor = 0;
    meter.groups.forEach((group, index) => {
      const x1 = LEFT + groupCursor * stepW + 3;
      const x2 = LEFT + (groupCursor + group) * stepW - 3;
      const bracketY = staffBottom + 11;
      const label = meter.groupLabels?.[index] ?? String(group / meter.subdivision);
      baseParts.push(
        `<path class="sheet-group-bracket" d="M ${fmt(x1)} ${fmt(bracketY)} v4 M ${fmt(x1)} ${fmt(bracketY)} H ${fmt(x2)} M ${fmt(x2)} ${fmt(bracketY)} v4"/>`,
      );
      baseParts.push(`<text class="sheet-group-label" x="${fmt((x1 + x2) / 2)}" y="${fmt(bracketY + 14)}" text-anchor="middle">${escapeXml(label)}</text>`);
      groupCursor += group;
    });

    // Rests, stems/beams and notes, chunk by chunk.
    for (const chunk of chunks) {
      if (chunk.start >= stepsPerBar) break;
      const chunkEnd = Math.min(stepsPerBar, chunk.start + chunk.steps);
      let chunkHasHits = false;
      for (let local = chunk.start; local < chunkEnd; local += 1) {
        if (hitsAt(local).length > 0) {
          chunkHasHits = true;
          break;
        }
      }
      if (!chunkHasHits) {
        const ticks = (chunkEnd - chunk.start) * tickPerStep;
        const rest = restForTicks(ticks);
        const centerX = LEFT + ((chunk.start + chunkEnd) / 2) * stepW;
        restParts.push(restGlyph(centerX, staffTop, rest));
        continue;
      }

      let local = chunk.start;
      while (local < chunkEnd) {
        if (hitsAt(local).length === 0) {
          local += 1;
          continue;
        }
        let runEnd = local;
        while (runEnd + 1 < chunkEnd && hitsAt(runEnd + 1).length > 0) runEnd += 1;

        const columns: Array<{ local: number; x: number; hits: Groove['hitsByStep'][number]; minY: number; maxY: number }> = [];
        for (let step = local; step <= runEnd; step += 1) {
          const hits = hitsAt(step);
          const ys = hits.map((hit) => staffTop + notationFor(hit.voice).slot * U);
          columns.push({
            local: step,
            x: LEFT + (step + 0.5) * stepW,
            hits,
            minY: Math.min(...ys),
            maxY: Math.max(...ys),
          });
        }

        const runTop = Math.min(...columns.map((column) => column.minY));
        const beamed = flags >= 1 && columns.length >= 2;
        if (beamed) {
          const beamTop = runTop - STEM_LEN;
          for (const column of columns) {
            stemParts.push(`<path class="sheet-stem" d="M ${fmt(column.x + STEM_OFFSET)} ${fmt(beamTop)} V ${fmt(column.maxY)}"/>`);
          }
          const firstX = columns[0].x + STEM_OFFSET;
          const lastX = columns[columns.length - 1].x + STEM_OFFSET;
          for (let beam = 0; beam < flags; beam += 1) {
            const beamY = beamTop + beam * 3.6;
            stemParts.push(
              `<rect class="sheet-beam" x="${fmt(firstX - 0.9)}" y="${fmt(beamY - 1.3)}" width="${fmt(lastX - firstX + 1.8)}" height="2.6" rx="0.7"/>`,
            );
          }
        } else {
          for (const column of columns) {
            const stemTop = column.minY - STEM_LEN;
            const stemX = column.x + STEM_OFFSET;
            stemParts.push(`<path class="sheet-stem" d="M ${fmt(stemX)} ${fmt(stemTop)} V ${fmt(column.maxY)}"/>`);
            if (flags >= 1) {
              for (let flag = 0; flag < flags; flag += 1) {
                stemParts.push(`<path class="sheet-flag" d="${flagPath(stemX, stemTop + flag * 3.7)}"/>`);
              }
            }
          }
        }

        for (const column of columns) {
          const globalStep = barStart + column.local;
          // Standard Western accent mark above the top note of strongly accented beats (velocity 0.92+).
          if (column.hits.some((hit) => hit.velocity >= 0.92)) {
            accentParts.push(`<text class="sheet-accent" x="${fmt(column.x)}" y="${fmt(column.minY - 8)}" text-anchor="middle">&gt;</text>`);
          }
          const slotCounts = new Map<number, number>();
          for (const hit of column.hits) {
            const slot = notationFor(hit.voice).slot;
            slotCounts.set(slot, (slotCounts.get(slot) ?? 0) + 1);
          }
          const slotSeen = new Map<number, number>();
          for (const hit of column.hits) {
            const notation = notationFor(hit.voice);
            const slotTotal = slotCounts.get(notation.slot) ?? 1;
            const slotIndex = slotSeen.get(notation.slot) ?? 0;
            slotSeen.set(notation.slot, slotIndex + 1);
            const spread = slotTotal > 1 ? (slotIndex - (slotTotal - 1) / 2) * 8.6 : 0;
            const x = column.x + spread;
            const y = staffTop + notation.slot * U;
            const ghost = hit.velocity < 0.5;
            const voiceLabel = VOICE_INFO[hit.voice]?.label ?? hit.voice;
            const detail = `Bar ${bar + 1}, step ${column.local + 1}: ${voiceLabel}, velocity ${hit.velocity.toFixed(2)}${ghost ? ' (ghost note)' : ''}`;
            const pieces = [voiceGlyph(hit.voice, x, y)];
            if (ghost) {
              pieces.push(`<text class="sheet-ghost" x="${fmt(x - 8.8)}" y="${fmt(y + 3.8)}" text-anchor="middle">(</text>`);
              pieces.push(`<text class="sheet-ghost" x="${fmt(x + 8.8)}" y="${fmt(y + 3.8)}" text-anchor="middle">)</text>`);
            }
            noteParts.push(
              `<g class="sheet-note${ghost ? ' is-ghost' : ''}" data-voice="${escapeXml(hit.voice)}" data-step="${globalStep}"><title>${escapeXml(detail)}</title>${pieces.join('')}</g>`,
            );
          }
        }

        local = runEnd + 1;
      }
    }

    systems.push(
      `<g class="sheet-system" data-bar="${bar + 1}">${baseParts.join('')}${restParts.join('')}${stemParts.join('')}${accentParts.join('')}${noteParts.join('')}</g>`,
    );
  }

  const title = `${groove.name} — drum sheet`;
  const description = `${bars}-bar phrase in ${meter.name} at ${bpm} BPM, shown in staff notation.`;
  const minWidth = Math.round(width * 0.66);
  return `<svg class="sheet-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fmt(width)} ${fmt(height)}" role="img" aria-label="${escapeXml(title)}" preserveAspectRatio="xMinYMin meet" style="min-width:${minWidth}px"><title>${escapeXml(title)}</title><desc>${escapeXml(description)}</desc>${systems.join('')}</svg>`;
}

/** Full sheet-view markup: heading, notation key for the voices used, staff SVG and footnote. */
export function renderDrumSheetHtml(meter: Meter, groove: Groove, bpm: number): string {
  const usedVoices: VoiceId[] = [];
  for (const hits of groove.hitsByStep) {
    for (const hit of hits) {
      if (!usedVoices.includes(hit.voice)) usedVoices.push(hit.voice);
    }
  }
  const legend = usedVoices
    .map(
      (voice) =>
        `<li class="sheet-legend-item"><svg class="sheet-legend-glyph" viewBox="0 0 28 19" aria-hidden="true">${legendGlyph(voice)}</svg><span>${escapeXml(VOICE_INFO[voice]?.label ?? voice)}</span></li>`,
    )
    .join('');
  const barsLabel = groove.bars === 1 ? 'bar' : 'bars';
  return `
    <div class="sheet-head">
      <div class="sheet-head-copy">
        <p class="micro-label">Drum sheet · test feature · read-only</p>
        <h3 class="sheet-title">${escapeXml(groove.name)}</h3>
        <p class="sheet-meta">${escapeXml(meter.name)} · ${groove.bars} ${barsLabel} · ${grooveLength(groove)} steps · ${bpm} BPM · ${escapeXml(groove.style || 'Groove')}</p>
      </div>
      <ul class="sheet-legend" aria-label="Notation key">${legend || '<li class="sheet-legend-empty">No hits in this phrase yet.</li>'}</ul>
    </div>
    <div class="sheet-scroll" role="region" aria-label="Drum notation sheet. Scroll horizontally to reach all steps." tabindex="0">${renderDrumSheetSvg(meter, groove, bpm)}</div>
    <p class="sheet-footnote">Percussion clef. Ghost notes are in parentheses; strongly accented beats carry an accent mark (&gt;); an open hi-hat has an <strong>o</strong> above it; the ride bell is a diamond. Switch back to Sequencer to edit hits.</p>
  `;
}
