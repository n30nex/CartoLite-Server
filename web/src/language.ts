import { browserStorage } from './browserStorage';
import { frCA } from './frCA';

export const LANGUAGE_EVENT = 'cartolite:language-change';
const key = 'cartolite:language:v1';
const catalogues = { 'fr-CA': frCA };
type Language = 'en' | keyof typeof catalogues;

function validate(value: string | null): Language {
  return value === 'fr-CA' ? value : 'en';
}
let language: Language = 'en';
let initialized = false;

export function isFrench(): boolean { return language === 'fr-CA'; }

/** Only pass interface copy here. Names, protocol values and traffic stay verbatim. */
export function t(label: string): string {
  if (language === 'en') return label;
  const messages = catalogues[language];
  return Object.prototype.hasOwnProperty.call(messages, label) ? messages[label as keyof typeof messages] : label;
}

// Translate existing text/attribute nodes in place. This preserves native
// controls, listeners, focus, disclosure state and the active feed. Remember
// each original separately, since e.g. French "Routes" means English "Roads".
const originals = new WeakMap<Node, { source: string; rendered: string }>();
function localize(node: Text | Attr): void {
  const value = node.nodeValue ?? '';
  const last = originals.get(node);
  const source = last?.rendered === value ? last.source : value;
  const label = source.trim();
  if (!label || !Object.prototype.hasOwnProperty.call(frCA, label)) return;
  const rendered = source.replace(label, () => t(label));
  if (rendered !== value) node.nodeValue = rendered;
  originals.set(node, { source, rendered });
}

// Dynamic controls retain their English key even when first drawn in French.
export function setCopy(element: Element, source: string): void {
  const rendered = t(source);
  if (element.textContent !== rendered) element.textContent = rendered;
  const text = element.firstChild;
  if (text instanceof Text) originals.set(text, { source, rendered });
}

const chrome = [
  '.display-settings', '#view-button', '#view-panel > header', '.dock-views', '#display-button', '#display-shortcut',
  '#display-panel > header', '#layers-summary', '#layers-panel', '#find-button', '#find-panel', '#sound-button',
  '#sound-panel', '#follow-button', '#follow-card > header', '.follow-scope', '.follow-actions', '#follow-state',
  '#legend-toggle', '#legend-items > span', '.role-legend', '.route-window', '#graph-summary', '#graph-3d-button',
  '#follow-card > footer', '#status-text', '#reset-button', '#terrain-shortcut',
  '.control-help', '.graph-layout',
].join(',');
const skip = 'svg, output, script, [translate="no"], option:not([value]), .graph-layout select option, #node-search-results, .node-search-results, [role="listbox"], .scene-bookmarks section, .scene-bookmarks [role="status"], #sound-scene, .scope-status, .region-checks, #layer-summary, #appearance-summary, #terrain-summary, #building-status, [data-language]';

export function refreshLanguage(): void {
  if (!initialized) return;
  for (const select of document.querySelectorAll<HTMLSelectElement>('select[data-language]')) select.value = language;
  if (language === 'en' && document.documentElement.lang !== 'fr-CA') return;
  for (const root of document.querySelectorAll(chrome)) {
    const walk = (element: Element): void => {
      if (element.matches(skip)) return;
      for (const name of ['aria-label', 'title', 'placeholder']) {
        const attr = element.getAttributeNode(name);
        if (attr) localize(attr);
      }
      for (const child of element.childNodes) {
        if (child instanceof Text) localize(child);
        else if (child instanceof Element) walk(child);
      }
    };
    walk(root);
  }
}

function apply(next: Language): void {
  language = next;
  refreshLanguage();
  document.documentElement.lang = next;
  window.dispatchEvent(new Event(LANGUAGE_EVENT));
}

export function mountLanguage(section: HTMLElement): void {
  const label = document.createElement('label');
  label.innerHTML = 'Language<select data-language><option value="en" lang="en">English</option><option value="fr-CA" lang="fr-CA">Français (Canada)</option></select>';
  section.prepend(label);
  const select = label.querySelector('select')!;
  if (!initialized) {
    initialized = true;
    try { language = validate(browserStorage().getItem(key)); } catch { /* Private storage. */ }
    document.documentElement.lang = language;
    window.addEventListener('storage', event => {
      if (event.key === key || event.key === null) apply(validate(event.newValue));
    });
  }
  select.value = language;
  select.addEventListener('change', () => {
    const next = validate(select.value);
    try { browserStorage().setItem(key, next); } catch { /* Use this tab only. */ }
    apply(next);
  });
  // Dock and menu children are appended in the same turn.
  queueMicrotask(refreshLanguage);
}
