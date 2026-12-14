import { confirmControl } from './controlSignals';
import { LANGUAGE_EVENT, t } from './language';
import { browserStorage } from './browserStorage';
import { DISPLAY_EVENT } from './displayPreferences';
import { relativeTime } from './nodeInspector';
import { trafficNow } from './clock';
import { DEFAULT_SCOPES, SCOPE_STORAGE, normalizeScopeSettings, scopesFromURL, scopesToURL, parseScopeSnapshot, scopeColor, scopeLabel, scopeConfigLabel, scopeLegendLabel, scopeWindowIndex, type ScopeSettings } from './scopes';
import type { LiveMap } from './map';
import type { NodeScopes, ScopeSnapshot } from './types';
import './scopes.css';

function element<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, text = ''): HTMLElementTagNameMap[K] {
  const el=doc.createElement(tag); el.textContent=text; return el;
}

export function mountScopeControls(view: LiveMap): void {
  if (document.documentElement.hasAttribute('data-terminal')) return;
  const parent=document.getElementById('map-detail-options');
  const legendParent=document.getElementById('legend');
  if (!parent || !legendParent) return;
  let settings={...DEFAULT_SCOPES};
  try { settings=normalizeScopeSettings(JSON.parse(browserStorage()?.getItem(SCOPE_STORAGE) ?? 'null')); } catch { /* Defaults remain usable with unavailable storage. */ }
  settings=scopesFromURL(new URL(location.href),settings);
  let snapshot: ScopeSnapshot | undefined;
  let pending: AbortController | undefined;
  let disposed=false;
  let failure=false;
  let timer: number | undefined;
  const panel=element(document,'section'); panel.className='scope-controls';
  panel.innerHTML=`<button type="button" class="control-button scope-toggle" aria-pressed="false" aria-label="Repeater scopes"><span>Repeater scopes</span><i aria-hidden="true"></i></button>
    <div class="scope-options" hidden>
      <div class="scope-choices">
        <button type="button" class="scope-density" aria-pressed="true"><i aria-hidden="true"></i><span>Scope activity</span></button>
        <button type="button" class="scope-regions" aria-pressed="false"><i aria-hidden="true"></i><span>Grid regions</span></button>
      </div>
      <label>Evidence window<select aria-label="Scope evidence window"><option value="1">1h</option><option value="6">6h</option><option value="24">24h</option></select></label>
      <label>Focus mode<select aria-label="Scope focus mode"><option value="highlight">Highlight</option><option value="isolate">Isolate repeaters</option></select></label>
      <div class="scope-actions"><button type="button" class="scope-clear">Show all</button><button type="button" class="scope-share">Copy scope link</button></div>
      <output class="scope-toast" role="status"></output>
      <details class="scope-info"><summary>Reading the map</summary>
        <p>Rings mark membership. Shading follows observed repeat reports. A station can carry several scopes. Ties and unresolved traffic stay neutral.</p>
        <p>Grid colours group matching stations by Maidenhead square. Numbers count member stations in the whole square.</p><p>These areas cannot predict radio coverage. Reports include the current partial hour and may contain gaps or multiple observations.</p>
        <p class="scope-status"></p>
      </details>
    </div>`;
  const quick=element(document,'button');
  quick.type='button'; quick.id='scopes-button'; quick.className='scope-quick glass';
  quick.setAttribute('aria-controls','scope-legend');
  quick.innerHTML='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M4 6Q7 2 12 4T21 10Q23 16 17 19T7 20Q1 19 3 12Z"/><path d="M8 9Q10 6 14 8T17 14Q15 18 10 16T8 9Z"/><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none"/></svg><span></span>';
  if (window.top===window) document.getElementById('app')?.append(quick);
  parent.append(panel);
  const toggle=panel.querySelector<HTMLButtonElement>('.scope-toggle')!;
  const options=panel.querySelector<HTMLElement>('.scope-options')!;
  const hours=panel.querySelector<HTMLSelectElement>('[aria-label="Scope evidence window"]')!;
  const mode=panel.querySelector<HTMLSelectElement>('[aria-label="Scope focus mode"]')!;
  const clear=panel.querySelector<HTMLButtonElement>('.scope-clear')!;
  const share=panel.querySelector<HTMLButtonElement>('.scope-share')!;
  const status=panel.querySelector<HTMLElement>('.scope-status')!;
  const toast=panel.querySelector<HTMLElement>('.scope-toast')!;
  const density=panel.querySelector<HTMLButtonElement>('.scope-density')!;
  const regions=panel.querySelector<HTMLButtonElement>('.scope-regions')!;
  const legend=element(document,'details'); legend.className='region-legend scope-legend'; legend.id='scope-legend';
  const summary=element(document,'summary','Repeater scopes');
  const list=element(document,'div'); list.className='scope-legend-list glass';
  legend.append(summary,list); legendParent.append(legend);

  const renderLegend=(): void=>{
    if (disposed || !settings.enabled) return;
    const rows=view.scopeLegend();
    const selected=rows.find(row=>row.name===settings.focus);
    summary.textContent=settings.focus ? `${scopeLegendLabel(settings.focus)} · ${selected?.members??0} ${t('in view')}` : `${t('Scopes in view')} (${rows.length})`;
    quick.title=t('Scopes')+(settings.enabled?' · '+summary.textContent:'');
    // Rebuild only on settled camera/evidence changes, preserving the focused row.
    const active=list.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.scope : undefined;
    let restoredFocus=false;
    list.replaceChildren();
    const note=element(document,'p'); note.className='scope-legend-note';
    note.append(element(document,'strong',settings.hours+'h · '+t('Scopes')),element(document,'span',t('Nodes')),element(document,'span',t('Reports')));
    list.append(note);
    if (settings.focus && !selected) {
      const reset=element(document,'button',t('Clear focus')); reset.type='button'; reset.className='scope-reset';
      reset.addEventListener('click',()=>{change({focus:null});summary.focus();}); list.append(reset);
    }
    if (!rows.length) list.append(element(document,'p',t(failure?'Scope feed unavailable':snapshot?'No scopes in view':'Collecting scope evidence…')));
    const peak=rows.reduce((max,row)=>Math.max(max,row.members),1);
    for (const row of rows) {
      const button=element(document,'button'); button.type='button'; button.dataset.scope=row.name;
      button.setAttribute('aria-pressed',String(settings.focus===row.name));
      const swatch=element(document,'i'); swatch.style.backgroundColor=row.color; swatch.setAttribute('aria-hidden','true');
      const name=element(document,'span',scopeLegendLabel(row.name));
      const members=element(document,'small',row.members.toLocaleString());
      const counts=element(document,'small',row.repeats.toLocaleString());
      button.style.setProperty('--scope-tint',row.color);
      button.style.setProperty('--membership',String(row.members/peak));
      button.setAttribute('aria-label',name.textContent+' · '+t('Nodes')+' '+members.textContent+' · '+t('Reports')+' '+counts.textContent);
      button.title=`${row.members} member nodes; ${row.repeats} observed repeat reports. Select to ${settings.mode}.`;
      button.append(swatch,name,members,counts);
      button.addEventListener('click',()=>change({focus:settings.focus===row.name ? null : row.name})); list.append(button);
      if (active===row.name) { button.focus({preventScroll:true}); restoredFocus=true; }
    }
    list.dataset.window=String(settings.hours);
    if (active && !restoredFocus) summary.focus({preventScroll:true});
  };

  const render=(): void=>{
    legendParent.dataset.repeaterScopes=String(settings.enabled);
    quick.setAttribute('aria-pressed',String(settings.enabled));
    quick.setAttribute('aria-label',t('Scopes')); quick.querySelector('span')!.textContent=t('Scopes'); quick.title=t('Scopes');
    density.setAttribute('aria-pressed',String(settings.density!==false));
    regions.setAttribute('aria-pressed',String(settings.regions===true));
    if (!settings.enabled) legend.open=false;
    toggle.setAttribute('aria-pressed',String(settings.enabled)); options.hidden=!settings.enabled; legend.hidden=!settings.enabled;
    hours.value=String(settings.hours); mode.value=settings.mode; clear.disabled=!settings.focus;
    view.setScopes(snapshot,settings);
    status.textContent=snapshot ? t('Updated')+' '+new Date(snapshot.serverTime).toLocaleTimeString()+' · '+t('Since')+' '+new Date(snapshot.since).toLocaleString() : t('Collecting scope evidence…');
    if (snapshot?.limitedAt) status.textContent+=' · '+t('Limited data');
    quick.dataset.stale=String(Boolean(failure || snapshot && !snapshot.connected));
    if (failure || snapshot && !snapshot.connected) toast.textContent=t('Scope feed unavailable');
    else if (toast.textContent===t('Scope feed unavailable')) toast.textContent='';
    renderLegend();
  };

  const schedule=(): void=>{
    if (timer!==undefined) window.clearTimeout(timer);
    timer=undefined;
    if (!disposed && settings.enabled && !document.hidden) timer=window.setTimeout(()=>void refresh(),60_000);
  };
  const refresh=async(): Promise<void>=>{
    if (disposed || !settings.enabled || document.hidden || pending) return;
    const controller=new AbortController(); pending=controller;
    const timeout=window.setTimeout(()=>controller.abort(),10_000);
    try {
      const response=await fetch('/api/scopes',{signal:controller.signal,cache:'no-store',credentials:'same-origin'});
      if (!response.ok) throw new Error('Scope summary unavailable');
      const body=await response.text();
      if (body.length>16*1024*1024) throw new Error('Scope summary too large');
      const parsed=parseScopeSnapshot(JSON.parse(body));
      if (disposed || pending!==controller || !settings.enabled || document.hidden) return;
      snapshot=parsed; failure=false; render();
    } catch {
      if (!disposed && pending===controller && settings.enabled && !document.hidden) { failure=true; render(); }
    } finally {
      window.clearTimeout(timeout);
      if (pending===controller) pending=undefined;
      schedule();
    }
  };
  const change=(patch: Partial<ScopeSettings>, external=false): void=>{
    const wasEnabled=settings.enabled;
    settings=normalizeScopeSettings({...settings,...patch});
    if (!external) {
      try { browserStorage()?.setItem(SCOPE_STORAGE,JSON.stringify(settings)); } catch { /* Private browsing may reject writes. */ }
      const url=scopesToURL(new URL(location.href),settings); history.pushState(history.state,'',url);
    }
    if (!settings.enabled) { pending?.abort(); pending=undefined; }
    render(); schedule(); if (settings.enabled && (!wasEnabled || !snapshot)) void refresh();
  };
  const toggleScopes=()=>change({enabled:!settings.enabled});
  toggle.addEventListener('click',toggleScopes);
  quick.addEventListener('click',toggleScopes);
  density.addEventListener('click',()=>change({density:settings.density===false ? undefined : false}));
  regions.addEventListener('click',()=>change({regions:settings.regions ? undefined : true}));
  hours.addEventListener('change',()=>change({hours:Number(hours.value) as ScopeSettings['hours']}));
  mode.addEventListener('change',()=>change({mode:mode.value as ScopeSettings['mode']}));
  clear.addEventListener('click',()=>change({focus:null}));
  view.onScopeClear=()=>change({focus:null});
  share.addEventListener('click',async()=>{
    try { await navigator.clipboard.writeText(scopesToURL(new URL(location.href),settings).href); confirmControl('Scope link copied.'); }
    catch { confirmControl('Copy the current page address to share these scope settings.'); }
  });
  const popstate=(): void=>change(scopesFromURL(new URL(location.href)),true);
  const storage=(event: StorageEvent): void=>{ if (event.key===SCOPE_STORAGE) { try { change(normalizeScopeSettings(JSON.parse(event.newValue ?? 'null')),true); } catch { /* Keep current view on malformed input. */ } } };
  const visibility=(): void=>{ if (document.hidden) { pending?.abort(); pending=undefined; schedule(); } else void refresh(); };
  const appearance=(): void=>{ queueMicrotask(renderLegend); };
  const outside=(event: PointerEvent): void=>{ if (event.target instanceof Node && !legend.contains(event.target)) legend.open=false; };
  legend.addEventListener('keydown',event=>{ if (event.key==='Escape' && legend.open) { event.preventDefault(); event.stopPropagation(); legend.open=false; summary.focus(); } });
  const dispose=(): void=>{
    view.onScopeClear=undefined;
    window.removeEventListener(LANGUAGE_EVENT,render); quick.remove();
    disposed=true; pending?.abort(); pending=undefined; if (timer!==undefined) window.clearTimeout(timer);
    document.removeEventListener('visibilitychange',visibility); window.removeEventListener('popstate',popstate); window.removeEventListener('storage',storage);
    document.removeEventListener('pointerdown',outside);
    window.removeEventListener(DISPLAY_EVENT,appearance); view.map.off('moveend',renderLegend); panel.remove(); legend.remove();
  };
  document.addEventListener('visibilitychange',visibility); window.addEventListener('popstate',popstate); window.addEventListener('storage',storage);
  document.addEventListener('pointerdown',outside);
  window.addEventListener(DISPLAY_EVENT,appearance); view.map.on('moveend',renderLegend); view.map.once('idle',renderLegend); view.map.once('remove',dispose);
  window.addEventListener(LANGUAGE_EVENT,render);
  render(); void refresh();
}

export function scopeInspector(doc: Document, node: NodeScopes | undefined, snapshot: ScopeSnapshot | undefined, settings: ScopeSettings): HTMLDetailsElement {
  const root=element(doc,'details'); root.className='scope-inspector';
  const index=scopeWindowIndex(settings.hours);
  const total=node?.scopes.reduce((sum,e)=>sum+e.repeats[index]!,0) ?? 0;
  const summary = element(doc, 'summary', `${t('Repeater scopes')} · ${settings.hours}h`);
  if (total) {
    const count = element(doc, 'span', total.toLocaleString());
    count.title = count.textContent + ' ' + t(total === 1 ? 'repeat report' : 'repeat reports');
    summary.setAttribute('aria-label', summary.textContent + ' · ' + count.title);
    summary.append(count);
  }
  root.append(summary);
  const now=Math.max(snapshot?.serverTime ?? 0,trafficNow());
  const age=(at?: number): string=>at ? relativeTime(at,now) : t('age unknown');
  const list=element(doc,'div'); list.className='scope-evidence'; root.append(list);
  if (!total) list.append(element(doc,'p',t('No observed repeats in this window. Missing evidence does not mean disabled.')));
  for (const e of node?.scopes ?? []) {
    const repeats=e.repeats[index]!; const heard=e.heard[index]!;
    if (!repeats && !heard) continue;
    const row=element(doc,'div'); row.className='scope-evidence-row';
    row.append(element(doc,'strong',scopeLabel(e.name)),element(doc,'span',`${repeats.toLocaleString()} ${t('repeat reports')}${total ? ` · ${Math.round(repeats/total*100)}%` : ''}${heard ? ` · ${t('receiver heard')} ${heard}` : ''}`));
    if (repeats) {
      const meter=element(doc,'meter'); meter.style.setProperty('--scope-meter-color',scopeColor(e.name,doc.documentElement.dataset.theme==='light')); meter.min=0; meter.max=Math.max(1,total); meter.value=repeats; meter.setAttribute('aria-label',`${scopeLabel(e.name)} ${t('share of repeat reports')}`); row.append(meter);
      row.append(element(doc,'small',`${t('First')} ${age(e.first)}, ${t('latest')} ${age(e.last)} ${t('within retained 24h evidence.')}`));
    }
    list.append(row);
  }
  const sourceNames: Record<string,string>={'mqtt-self':'MQTT self report','mqtt-neighbor':'MQTT neighbour report','mqtt-status':'MQTT status report','meshmapper-reported':'MeshMapper observer report','meshmapper-uploaded':'MeshMapper uploaded report','meshmapper-default':'MeshMapper default'};
  for (const report of node?.reports ?? []) {
    const row=element(doc,'div'); row.className='scope-evidence-row'; row.append(element(doc,'strong',`${sourceNames[report.source]} · ${age(report.at)}`));
    if (report.list) row.append(element(doc,'span',report.entries.length ? report.entries.map(e=>`${scopeConfigLabel(e.name)} (${age(e.at)})`).join(', ') : t('Explicitly reported empty list.')));
    if (report.defaultState) row.append(element(doc,'span',`Default${report.defaultSource ? ` from ${report.defaultSource}` : ''}: ${report.defaultState==='named' ? scopeConfigLabel(report.default!) : report.defaultState==='none' ? 'none' : 'name unresolved'}.`));
    list.append(row);
  }
  if (!node?.reports.length) list.append(element(doc,'small',t('No explicit scope configuration report available.')));
  list.append(element(doc,'small',t('Reports can include multiple observers of the same transmission. Configuration and receiver-heard evidence do not vote on node color.')));
  return root;
}
