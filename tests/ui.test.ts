import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('compact UI and keyboard transport', () => {
  it('makes Space fully start/stop playback on the one unified page', () => {
    const mainSource = fs.readFileSync(path.resolve(process.cwd(), 'src/main.ts'), 'utf8');
    const panelSource = fs.readFileSync(path.resolve(process.cwd(), 'src/splice-panel.ts'), 'utf8');
    const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');

    const mainShortcut = mainSource.match(/function handleSpaceShortcut\(\): void \{[\s\S]*?\n\}/)?.[0] ?? '';
    expect(mainShortcut).toContain("if (engine.transportState === 'stopped')");
    expect(mainShortcut).toContain('void handlePlayPause();');
    expect(mainShortcut).toContain('handleStop();');
    const mainSpaceMarker = mainSource.indexOf('// Space starts from stopped');
    const mainSpaceEnd = mainSource.indexOf('function handleSpaceShortcut', mainSpaceMarker);
    const mainSpaceListener = mainSource.slice(mainSpaceMarker, mainSpaceEnd);
    expect(mainSpaceListener).toContain('handleSpaceShortcut();');
    expect(mainSpaceListener).not.toContain('handlePlayPause');
    expect(mainSpaceListener).toContain("target.closest('#play-btn')");

    // One transport only: the splice panel never adds its own Space handler or play/stop buttons.
    expect((html.match(/id="play-btn"/g) ?? []).length).toBe(1);
    expect((html.match(/id="stop-btn"/g) ?? []).length).toBe(1);
    expect(panelSource).not.toContain("event.code !== 'Space'");
    expect(panelSource).not.toContain('togglePlayPause');

    expect(html).toContain('Space: play / stop');
    expect(html).not.toContain('play / pause');
    expect(html).toContain('Space starts / stops playback');
  });

  it('keeps long helper copy in tooltip bubbles instead of visible paragraphs', () => {
    const root = process.cwd();
    const html = fs.readFileSync(path.resolve(root, 'index.html'), 'utf8');
    const css = fs.readFileSync(path.resolve(root, 'src/styles.css'), 'utf8');
    const tooltip = fs.readFileSync(path.resolve(root, 'src/tooltip.ts'), 'utf8');
    const mainSource = fs.readFileSync(path.resolve(root, 'src/main.ts'), 'utf8');

    expect(html).not.toContain('class="panel-sub"');
    expect(html).not.toContain('transport-subreadout');
    expect(html).not.toContain('monitor-hint');
    expect(html).not.toContain('bpm-hint');
    expect(html).toContain('class="tip-btn"');
    expect(html).toContain('role="tooltip"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-controls="tip-');
    expect(html).not.toContain('24 PPQN · 27 grooves · 25 meters</span>');
    expect(html).toContain('id="tip-pattern"');
    expect(html).toContain('Click a cell to toggle a hit; Shift-click clears.');
    expect(html).toContain('id="tip-about"');
    expect(html).toContain('24 PPQN');
    expect(html).toContain('id="tip-plan"');
    expect(html).toContain('id="tip-result"');
    expect(html).toContain('class="visually-hidden" aria-live="polite"');

    expect(tooltip).toContain("closest<HTMLElement>('.tip-btn')");
    expect(tooltip).toContain("event.key === 'Escape'");
    expect(tooltip).toContain("setAttribute('aria-expanded'");
    expect(css).toContain('.tip.is-open .tip-bubble');
    expect(css).toContain('@media (hover: hover)');
    expect(mainSource).toContain('initTooltips();');
  });
});
