// Short one-shot transitions. No frame loop or readiness/audio dependency.
function allowMotion(): boolean {
  const { motion, effects, batterySaver } = document.documentElement.dataset;
  return motion === 'full' && effects !== 'minimal' && batterySaver !== 'true' && !document.hidden;
}

export function revealScene(surface: HTMLElement): void {
  if (allowMotion()) surface.animate?.([{ opacity: 0.72 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
}

export function retirePreview(canvas: HTMLCanvasElement, dismiss: () => void): void {
  const fade = allowMotion() && canvas.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: 'ease-out' });
  if (!fade) return dismiss();
  fade.onfinish = fade.oncancel = dismiss;
}

export function revealSubject(card: HTMLElement): void {
  if (!allowMotion()) return;
  card.querySelector<HTMLElement>('.follow-copy')?.animate?.(
    [{ opacity: 0.5, transform: 'translateY(3px)' }, { opacity: 1, transform: 'none' }],
    { duration: 160, easing: 'ease-out' },
  );
}
