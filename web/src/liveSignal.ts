import { DISPLAY_EVENT, displayPreferences, packetPalette } from './displayPreferences';
import { isFrench, LANGUAGE_EVENT } from './language';
import { normalizePacketKind, type PacketKind } from './trafficVisuals';
import './liveSignal.css';

type Arc = { start: number; kind: PacketKind; lane: number };
const life = 1240;
const width = 110;
const height = 40;

// A packet contributes one short sweep, regardless of its number of hops. The
// points follow a shallow arch with a receding tail and a second fainter strand.
function paintArc(ctx: CanvasRenderingContext2D, arc: Arc, progress: number, colour: string, quiet: boolean) {
  const steps = quiet ? 10 : 30;
  const base = 31 + arc.lane % 3;
  const rise = 24 - arc.lane % 4;
  ctx.fillStyle = colour;
  for (let i = 0; i < steps; i++) {
    const tail = i / steps;
    const t = progress * 1.24 - .24 * tail;
    if (t < 0 || t > 1) continue;
    const x = 4 + t * (width - 8);
    const y = base - rise * 4 * t * (1 - t);
    const fade = (1 - tail) * Math.min(1, (1 - progress) * 9, progress * 14);
    if (i === 0) {
      ctx.globalAlpha = fade * .21;
      ctx.beginPath(); ctx.arc(x, y, 3.4, 0, 2 * Math.PI); ctx.fill();
    }
    ctx.globalAlpha = fade * (quiet ? .7 : 1);
    const radius = i === 0 ? 1.35 : i % 4 === 0 ? .87 : .57;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    if (!quiet) {
      ctx.globalAlpha = fade * .58;
      const drift = Math.sin((i + arc.lane) * 2.31);
      ctx.fillRect(x - .5, y + drift * tail * 7 - .5, 1, 1);
      ctx.fillRect(x - .5, 33 - 3 * Math.sin(t * 9 + arc.lane) + drift, .9, .9);
    }
  }
}

/** One visit, one feed. No interval, topology subscription, audio, or persistent history. */
export function mountSignal(app: HTMLElement, stage: HTMLElement) {
  const bar = app.querySelector<HTMLElement>('#topbar')!;
  const meter = bar.querySelector<HTMLElement>('#traffic-meter')!;
  const badge = document.createElement('span');
  badge.className = 'signal-tally';
  badge.setAttribute('role', 'img');
  badge.innerHTML = '<canvas aria-hidden="true" width="220" height="80"></canvas><b></b><small></small>';
  const canvas = badge.querySelector('canvas')!;
  const count = badge.querySelector('b')!;
  const unit = badge.querySelector('small')!;
  // Outside role=status so a busy mesh never monopolises the screen reader.
  bar.append(badge);
  let context: CanvasRenderingContext2D | null | undefined;
  const arcs: Arc[] = [];
  const times: number[] = [];
  let total = 0;
  let enabled = true;
  let disposed = false;
  let nextFrame: number | undefined;
  let lastFrame = -Infinity;
  let lastCount = -Infinity;
  let lastPulse = -Infinity;
  let lastArc = -Infinity;
  let sleep: number | undefined;
  let publish: number | undefined;
  let pulseEnd: number | undefined;
  let palette = packetPalette(document.documentElement.dataset.theme === 'light');
  let formatter = new Intl.NumberFormat();
  let compact = new Intl.NumberFormat();
  const localize = () => {
    const lang = isFrench() ? 'fr-CA' : 'en-CA';
    formatter = new Intl.NumberFormat(lang);
    compact = new Intl.NumberFormat(lang, { notation: 'compact', maximumFractionDigits: 1 });
  };
  const showCount = () => {
    publish = undefined;
    if (document.hidden) return;
    lastCount = performance.now();
    const french = isFrench();
    const formatted = formatter.format(total);
    const label = (french ? 'paquet' : 'packet') + (total === 1 ? '' : 's');
    badge.dataset.total = String(total);
    count.textContent = total < 100_000 ? formatted : compact.format(total);
    if (unit.textContent !== label) unit.textContent = label;
    badge.title = formatted + ' ' + label + (french ? (total === 1 ? ' reçu' : ' reçus') + ' durant cette visite' : ' received this visit');
    badge.setAttribute('aria-label', badge.title);
  };
  const canAnimate = () => enabled && !document.hidden && document.documentElement.dataset.motion !== 'reduced'
    && displayPreferences().effects !== 'minimal' && displayPreferences().quality !== 'economy'
    && stage.dataset.qualityMode !== 'low' && document.documentElement.dataset.batterySaver !== 'true';
  const calm = () => displayPreferences().effects === 'calm' || stage.dataset.qualityMode === 'balanced';
  const clearArcs = () => {
    if (nextFrame !== undefined) cancelAnimationFrame(nextFrame);
    nextFrame = undefined;
    if (arcs.length) context?.clearRect(0, 0, width, height);
    arcs.length = 0;
    badge.dataset.sweeping = 'false';
    bar.classList.remove('traffic-pulse');
    window.clearTimeout(pulseEnd);
    pulseEnd = undefined;
  };
  const draw = (now: number) => {
    nextFrame = undefined;
    if (!context || !canAnimate()) { clearArcs(); return; }
    const quiet = calm();
    if (now - lastFrame >= (quiet ? 60 : 31)) {
      lastFrame = now;
      context.clearRect(0, 0, width, height);
      while (arcs.length && now - arcs[0]!.start >= life) arcs.shift();
      for (const arc of arcs) paintArc(context, arc, (now - arc.start) / life, palette[arc.kind], quiet);
      if (!arcs.length) { badge.dataset.sweeping = 'false'; return; }
    }
    nextFrame = requestAnimationFrame(draw);
  };
  const idle = () => {
    sleep = undefined;
    times.length = 0;
    meter.dataset.level = '0';
    app.classList.remove('traffic-awake');
  };
  // Keep a single wake-up even during sustained high throughput.
  const settle = () => {
    const remaining = (times.at(-1) ?? -Infinity) + 2400 - performance.now();
    if (remaining > 0) sleep = window.setTimeout(settle, remaining);
    else idle();
  };
  const receive = (payloadType: string | undefined) => {
    if (disposed) return;
    total++;
    if (document.hidden) return;
    const now = performance.now();
    if (total === 1) { window.clearTimeout(publish); showCount(); }
    else if (publish === undefined) {
      if (now - lastCount >= 200) showCount();
      else publish = window.setTimeout(showCount, 200);
    }
    // The meter tops out at sixteen packets in three seconds.
    while (times.length && (times.length >= 16 || now - times[0]! >= 3000)) times.shift();
    times.push(now);
    const level = times.length >= 16 ? '5' : times.length >= 10 ? '4' : times.length >= 6 ? '3' : times.length >= 3 ? '2' : '1';
    if (level !== meter.dataset.level) meter.dataset.level = level;
    const kind = normalizePacketKind(payloadType);
    if (app.dataset.trafficKind !== kind.toLowerCase()) app.dataset.trafficKind = kind.toLowerCase();
    if (sleep === undefined) sleep = window.setTimeout(settle, 2400);
    if (!canAnimate()) return;
    if (now - lastPulse >= 850) {
      lastPulse = now;
      app.classList.add('traffic-awake');
      bar.classList.add('traffic-pulse');
      pulseEnd = window.setTimeout(() => { bar.classList.remove('traffic-pulse'); pulseEnd = undefined; }, 700);
    }
    const quiet = calm();
    if (now - lastArc < (quiet ? 420 : 160)) return;
    lastArc = now;
    if (context === undefined) {
      context = canvas.getContext('2d');
      context?.setTransform(2, 0, 0, 2, 0, 0);
    }
    if (!context) return;
    while (arcs.length >= (quiet ? 2 : 7)) arcs.shift();
    arcs.push({ start: now, kind, lane: total % 12 });
    if (nextFrame === undefined) {
      badge.dataset.sweeping = 'true';
      nextFrame = requestAnimationFrame(draw);
    }
  };
  const park = () => {
    clearArcs();
    window.clearTimeout(sleep);
    window.clearTimeout(publish);
    publish = undefined;
    idle();
  };
  const appearance = () => {
    palette = packetPalette(document.documentElement.dataset.theme === 'light');
    if (!canAnimate()) clearArcs();
  };
  const visibility = () => {
    if (document.hidden) park();
    else showCount();
  };
  const refresh = () => {
    window.clearTimeout(publish);
    localize();
    showCount();
  };
  window.addEventListener(DISPLAY_EVENT, appearance);
  window.addEventListener(LANGUAGE_EVENT, refresh);
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('pagehide', park);
  window.addEventListener('pageshow', refresh);
  badge.dataset.sweeping = 'false';
  refresh();
  return {
    receive,
    resetActivity() { park(); showCount(); },
    setMotionEnabled(value: boolean) {
      enabled = value;
      if (!enabled) { clearArcs(); app.classList.remove('traffic-awake'); }
    },
    destroy() {
      disposed = true;
      park();
      window.removeEventListener(DISPLAY_EVENT, appearance);
      window.removeEventListener(LANGUAGE_EVENT, refresh);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', park);
      window.removeEventListener('pageshow', refresh);
      badge.remove();
    },
  };
}
