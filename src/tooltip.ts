/*
 * Tiny accessible help-tip controller shared by the studio and Splice Lab.
 * Desktop shows bubbles on hover or keyboard focus; touch toggles them on tap.
 * Clicking elsewhere or pressing Escape closes the open bubble.
 */

function setTipOpen(tip: Element, open: boolean): void {
  tip.classList.toggle('is-open', open);
  tip.querySelector<HTMLElement>('.tip-btn')?.setAttribute('aria-expanded', String(open));
}

export function closeTooltips(except?: Element | null): void {
  document.querySelectorAll('.tip.is-open').forEach((tip) => {
    if (tip !== except) setTipOpen(tip, false);
  });
}

export function initTooltips(): void {
  if (document.documentElement.dataset.tooltipsReady === 'true') return;
  document.documentElement.dataset.tooltipsReady = 'true';

  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const button = target?.closest<HTMLElement>('.tip-btn');
    if (button) {
      const tip = button.closest('.tip');
      const open = Boolean(tip && !tip.classList.contains('is-open'));
      closeTooltips();
      if (tip) setTipOpen(tip, open);
      return;
    }
    if (!target?.closest('.tip-bubble')) closeTooltips();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeTooltips();
  });
}
