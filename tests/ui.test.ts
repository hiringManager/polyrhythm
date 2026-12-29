import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('compact UI and keyboard transport', () => {
  it('makes Space fully stop active playback in both the studio and Splice Lab', () => {
    const mainSource = fs.readFileSync(path.resolve(process.cwd(), 'src/main.ts'), 'utf8');
    const labSource = fs.readFileSync(path.resolve(process.cwd(), 'src/splice-page.ts'), 'utf8');
    const studioHtml = fs.readFileSync(path.resolve(process.cwd(), 'src/studio-view.html'), 'utf8');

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

    const labShortcut = labSource.match(/function handleSpaceShortcut\(\): void \{[\s\S]*?\n\}/)?.[0] ?? '';
    expect(labShortcut).toContain("if (engine.transportState === 'stopped')");
    expect(labShortcut).toContain('void togglePlayPause();');
    expect(labShortcut).toContain('stopPlayback();');
    const labSpaceMarker = labSource.indexOf("if (event.code !== 'Space'");
    const labSpaceEnd = labSource.indexOf('function handleSpaceShortcut', labSpaceMarker);
    const labSpaceListener = labSource.slice(labSpaceMarker, labSpaceEnd);
    expect(labSpaceListener).toContain('handleSpaceShortcut();');
    expect(labSpaceListener).not.toContain('togglePlayPause');
    expect(labSpaceListener).toContain("!target.closest('#play-btn')");

    expect(studioHtml).toContain('Space: play / stop');
    expect(studioHtml).not.toContain('play / pause');
    expect(studioHtml).toContain('Space starts / stops playback');
    expect(labSource).not.toContain('play / pause');
  });

  it('keeps long helper copy in tooltip bubbles instead of visible paragraphs', () => {
    const root = process.cwd();
    const studioHtml = fs.readFileSync(path.resolve(root, 'src/studio-view.html'), 'utf8');
    const labHtml = fs.readFileSync(path.resolve(root, 'src/splice-view.html'), 'utf8');
    const css = fs.readFileSync(path.resolve(root, 'src/styles.css'), 'utf8');
    const tooltip = fs.readFileSync(path.resolve(root, 'src/tooltip.ts'), 'utf8');
    const mainSource = fs.readFileSync(path.resolve(root, 'src/main.ts'), 'utf8');
    const labSource = fs.readFileSync(path.resolve(root, 'src/splice-page.ts'), 'utf8');

    for (const html of [studioHtml, labHtml]) {
      expect(html).not.toContain('class="panel-sub"');
      expect(html).not.toContain('transport-subreadout');
      expect(html).not.toContain('monitor-hint');
      expect(html).toContain('class="tip-btn"');
      expect(html).toContain('role="tooltip"');
      expect(html).toContain('aria-expanded="false"');
      expect(html).toContain('aria-controls="tip-');
    }
    expect(studioHtml).not.toContain('bpm-hint');
    expect(studioHtml).not.toContain('24 PPQN · 27 grooves · 25 meters</span>');
    expect(studioHtml).toContain('id="tip-pattern"');
    expect(studioHtml).toContain('Click a cell to toggle a hit; Shift-click clears.');
    expect(studioHtml).toContain('id="tip-about"');
    expect(studioHtml).toContain('24 PPQN');
    expect(labHtml).toContain('id="tip-source"');
    expect(labHtml).toContain('id="tip-plan"');
    expect(labHtml).toContain('id="tip-result"');
    expect(labHtml).toContain('id="tip-lab"');
    expect(labHtml).toContain('class="visually-hidden" aria-live="polite"');

    expect(tooltip).toContain("closest<HTMLElement>('.tip-btn')");
    expect(tooltip).toContain("event.key === 'Escape'");
    expect(tooltip).toContain("setAttribute('aria-expanded'");
    expect(css).toContain('.tip.is-open .tip-bubble');
    expect(css).toContain('@media (hover: hover)');
    expect(mainSource).toContain('initTooltips();');
    expect(labSource).toContain('initTooltips();');
  });
});
