import { setCopy } from './language';
import { viewIcon, type CartoView } from './viewNavigation';

/** Rehome existing controls on phones; their handlers and saved state stay intact. */
export function mountMobileDock(controls: HTMLElement, navigation: HTMLElement, view: CartoView): void {
  const compact = matchMedia('(max-width: 900px), (pointer: coarse)');
  const root = document.documentElement;
  const host = document.createElement('div'); host.className = 'view-menu';
  host.innerHTML = `<button id="view-button" class="control-button" type="button" aria-label="Switch view" aria-controls="view-panel" aria-expanded="false" title="Switch view">
    ${viewIcon(view)}<span></span><i class="view-chevron" aria-hidden="true"></i>
  </button>
  <section id="view-panel" class="glass" aria-label="Views and view tools" hidden>
    <header><strong>Switch view</strong><button type="button" aria-label="Close view menu">×</button></header>
    <div class="signal-sky" aria-hidden="true"></div>
    <div class="view-actions"></div>
  </section>`;
  const button = host.querySelector<HTMLButtonElement>('#view-button')!;
  const panel = host.querySelector<HTMLElement>('#view-panel')!;
  panel.dataset.view = view.toLowerCase();
  const actions = host.querySelector<HTMLElement>('.view-actions')!;
  actions.before(navigation);
  controls.prepend(host);
  const setOpen = (open: boolean, restore = false) => {
    if (open === !panel.hidden) return;
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open) panel.scrollTop = 0;
    else if (restore) button.focus({ preventScroll: true });
  };
  button.addEventListener('click', () => setOpen(panel.hidden));
  panel.querySelector('header button')!.addEventListener('click', () => setOpen(false, true));
  document.addEventListener('pointerdown', event => { if (!host.contains(event.target as Node)) setOpen(false); });
  document.addEventListener('focusin', event => { if (!host.contains(event.target as Node)) setOpen(false); });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden) { event.preventDefault(); event.stopImmediatePropagation(); setOpen(false, true); }
  });
  host.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      !['ArrowDown','ArrowUp','Home','End'].includes(event.key) ||
      (event.target !== button && !navigation.contains(event.target as Node))) return;
    event.preventDefault();
    event.stopPropagation();
    // Use the regular click path so other panels close and Back sees one sheet.
    if (panel.hidden) button.click();
    const items = [...navigation.querySelectorAll('a')];
    const current = items.findIndex(item => item === document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : event.key === 'ArrowUp' ? (current <= 0 ? items.length - 1 : current - 1)
      : (current + 1) % items.length;
    items[next]?.focus();
  });
  panel.addEventListener('click', event => {
    const action = event.target instanceof Element ? event.target.closest('a,button') : null;
    if (!action || (action instanceof HTMLAnchorElement && event instanceof MouseEvent &&
      (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0))) return;
    const current = action.getAttribute('aria-current') === 'page';
    if (current) event.preventDefault();
    setOpen(false, current || panel.contains(document.activeElement));
  });
  const anchors = new Map<HTMLElement, Comment>();
  const move = (element: HTMLElement | null, target: HTMLElement) => {
    if (!element) return;
    if (!anchors.has(element)) {
      const anchor = document.createComment('dock control'); element.before(anchor); anchors.set(element, anchor);
    }
    const anchor = anchors.get(element)!;
    if (compact.matches) { if (element.parentElement !== target) target.append(element); }
    else if (anchor.parentNode && element.previousSibling !== anchor) anchor.after(element);
  };
  let traffic: HTMLElement | undefined;
  const sync = () => {
    root.dataset.mobileDock = String(compact.matches);
    setCopy(button.querySelector('span')!, compact.matches ? (view === 'Netgraph' ? 'Graph' : view === 'Terminal' ? 'TTY' : view) : view);
    for (const item of controls.querySelectorAll<HTMLElement>('#reset-button,#display-shortcut,#help-button')) move(item, actions);
    if (view === 'Netgraph') {
      const display = document.getElementById('display-panel')!;
      if (!traffic) { traffic = document.createElement('section'); traffic.className = 'mobile-network-controls'; traffic.setAttribute('aria-label', 'Traffic and regions'); display.querySelector('header')!.after(traffic); }
      traffic.hidden = !compact.matches;
      move(document.querySelector('.graph-focus'), traffic);
      move(controls.querySelector('.route-window'), traffic);
      move(document.querySelector('.zoom-controls'), traffic);
      move(document.getElementById('legend'), panel);
      const displayButton = document.getElementById('display-button')!;
      setCopy(displayButton.querySelector('span:last-child')!, compact.matches ? 'Layers' : 'Display');
      displayButton.setAttribute('aria-label', compact.matches ? 'Layers and display settings' : 'Display settings');
    }
  };
  compact.addEventListener('change', () => { setOpen(false, panel.contains(document.activeElement)); sync(); });
  // Follow is appended with the asynchronous graph focus controls, triggering their rehome together.
  const observer = new MutationObserver(sync); observer.observe(controls, { childList: true });
  sync();
  const measure = () => {
    const viewport = window.visualViewport;
    root.style.setProperty('--available-height', `${viewport?.height ?? innerHeight}px`);
    root.style.setProperty('--keyboard-offset', `${Math.max(0, innerHeight - (viewport ? viewport.height + viewport.offsetTop : innerHeight))}px`);
    root.style.setProperty('--dock-height', `${controls.offsetHeight}px`);
    root.dataset.dockTight = String(innerWidth - controls.offsetWidth < 480);
  };
  const resize = new ResizeObserver(measure); resize.observe(controls);
  window.addEventListener('resize', measure);
  window.visualViewport?.addEventListener('resize', measure);
  window.visualViewport?.addEventListener('scroll', measure);
  window.addEventListener('pagehide', () => { observer.disconnect(); resize.disconnect(); });
  window.addEventListener('pageshow', () => { observer.observe(controls, { childList: true }); resize.observe(controls); sync(); measure(); });
  measure();
}
