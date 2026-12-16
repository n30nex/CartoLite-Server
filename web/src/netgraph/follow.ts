import { revealSubject } from '../sceneMotion';
import { setControlState } from '../controlSignals';
import { mountFollowIgnore } from '../followControls';
import { LANGUAGE_EVENT, setCopy, t } from '../language';
import { FollowQueue, followEndpoints, followSummary } from '../liveFollow';
import type { PacketView } from '../types';
import type { NetgraphRenderer } from './renderer';

/** Same live-only queue and ten-second dwell as Map. No animation is replayed. */
export function mountGraphFollow(graph: Pick<NetgraphRenderer, 'getNodes' | 'holdView' | 'selectedNode' | 'captureFollowArea' | 'followPacket' | 'nodeInRegions' | 'projectEndpoint'>, select: (id: string) => void, stage = document.getElementById('netgraph-stage')!) {
  const button=document.createElement('button');button.id='follow-button';button.type='button';button.className='control-button';button.innerHTML='<span aria-hidden="true">◎</span><span>Follow</span>';button.setAttribute('aria-label','Follow');button.setAttribute('aria-pressed','false');
  document.querySelector('.controls')!.append(button);
  const card=document.createElement('section');card.id='follow-card';card.className='follow-card glass';card.hidden=true;card.setAttribute('aria-label','Live Follow activity');
  card.innerHTML='<header><strong>Live Follow</strong><button type="button" data-hold>Hold</button><button type="button" id="follow-close" data-close aria-label="Close Live Follow">×</button></header><label class="follow-scope">Follow area<select aria-label="Follow scope"><option value="all">Everywhere</option><option value="area">This area</option><option value="node">Selected node</option></select></label><div class="follow-copy"><strong data-title>Waiting for activity</strong><span data-detail>New live packets only</span></div><footer><span data-state>Waiting for activity</span><output aria-label="Seconds until next activity"></output></footer><progress max="10" value="0" aria-label="Time remaining on this activity"></progress><div class="follow-actions"><button type="button" data-next>Next</button><button type="button" data-inspect disabled>Inspect</button></div>';
  const app=document.querySelector<HTMLElement>('.netgraph-app')!;app.append(card);
  const queue=new FollowQueue();let enabled=false,held=false;let current:PacketView|undefined;let matches:((id:string)=>boolean)|undefined;
  const hold=card.querySelector<HTMLButtonElement>('[data-hold]')!;
  const inspect=card.querySelector<HTMLButtonElement>('[data-inspect]')!;
  const scope=card.querySelector('select')!;
  const clearActivity=()=>{current=undefined;inspect.disabled=true;card.querySelector('[data-title]')!.textContent=t('Waiting for activity');card.querySelector('[data-detail]')!.textContent=t('New live packets only');card.querySelector('output')!.value='';card.querySelector('progress')!.value=0;};
  const syncHold=()=>{
    setControlState(button, 'follow', held ? 'held' : enabled ? 'active' : 'off');
    setCopy(hold, held ? 'Continue' : 'Hold');
  };
  syncHold();
  const setEnabled=(value:boolean)=>{enabled=value;held=false;queue.clear();clearActivity();graph.holdView();app.classList.toggle('director-enabled',value);delete app.dataset.followInspect;button.setAttribute('aria-pressed',String(value));card.hidden=!value;syncHold();};
  button.addEventListener('click',()=>setEnabled(!enabled));
  card.querySelector('[data-close]')!.addEventListener('click',()=>{setEnabled(false);button.focus({preventScroll:true});});
  scope.addEventListener('change',()=>{
    const selected=graph.selectedNode();
    matches=scope.value==='area'?graph.captureFollowArea():scope.value==='node'?(id=>id===selected):undefined;
    queue.clear();held=false;syncHold();clearActivity();graph.holdView();
    if(scope.value==='node'&&!selected)card.querySelector('[data-detail]')!.textContent=t('Select a node, then choose Selected node');
  });
  hold.addEventListener('click',()=>{held=!held;if(held)graph.holdView();queue.setHeld(held,performance.now());syncHold();});
  card.querySelector('[data-next]')!.addEventListener('click',()=>{held=false;delete app.dataset.followInspect;queue.next();syncHold();tick();});
  inspect.addEventListener('click',()=>{const id=current&&followEndpoints(current)[0]?.id;if(id){held=true;app.dataset.followInspect='true';graph.holdView();queue.setHeld(true,performance.now());syncHold();select(id);}});
  const pause=()=>{if(enabled&&!held){held=true;queue.setHeld(true,performance.now());graph.holdView();syncHold();}};
  stage.addEventListener('pointerdown',pause);stage.addEventListener('wheel',pause,{passive:true});stage.addEventListener('keydown',pause);
  stage.addEventListener('graphnavigate',pause);
  const filterChanged=()=>{queue.clear();clearActivity();pause();};
  stage.addEventListener('graphfilter',filterChanged);
  function tick():void {
    if (!enabled || document.hidden) return;
    const state = card.querySelector('[data-state]')!;
    if (held) {
      const label = t('Held · explore freely');
      if (state.textContent !== label) state.textContent = label;
      return;
    }
    const now = performance.now();
    const packet = queue.take(now);
    if (packet) {
      current = packet;
      inspect.disabled = false;
      const summary = followSummary(packet);
      card.querySelector('[data-title]')!.textContent = summary.title;
      card.querySelector('[data-detail]')!.textContent = summary.detail;
      revealSubject(card);
      graph.followPacket(packet);
    }
    const remaining = queue.remaining(now);
    if (!remaining && current) clearActivity();
    const output = card.querySelector('output')!;
    const progress = card.querySelector('progress')!;
    const countdown = remaining ? String(remaining) + 's' : '';
    const label = t(remaining ? 'Next activity in' : 'Waiting for activity');
    if (output.value !== countdown) output.value = countdown;
    if (progress.value !== remaining) progress.value = remaining;
    if (state.textContent !== label) state.textContent = label;
  }
  const destroyIgnore = mountFollowIgnore(card.querySelector<HTMLElement>('.follow-actions')!,
    () => graph.getNodes().values(), () => current, ids => {
      if (!queue.setIgnored(ids, current)) return;
      graph.holdView();
      clearActivity();
      tick();
    });
  const dismiss=(event:KeyboardEvent)=>{
    if(event.key!=='Escape'||event.defaultPrevented||!enabled||document.querySelector('dialog[open],#find-button[aria-expanded="true"],.controls button[aria-expanded="true"]'))return;
    event.preventDefault();event.stopImmediatePropagation();setEnabled(false);button.focus();
  };
  document.addEventListener('keydown',dismiss);
  const translate = () => {
    const copy = current ? followSummary(current) : { title: t('Waiting for activity'), detail: t('New live packets only') };
    card.querySelector('[data-title]')!.textContent = copy.title;
    card.querySelector('[data-detail]')!.textContent = copy.detail;
  };
  window.addEventListener(LANGUAGE_EVENT, translate);
  translate();
  const timer=window.setInterval(tick,250);
  return {
    reset() {
      if (!enabled) return;
      queue.clear();
      queue.setHeld(held, performance.now());
      clearActivity();
      graph.holdView();
      tick();
    },
    offer(packet: PacketView) {
      if (!enabled || !queue.accepts(packet)) return;
      const points = followEndpoints(packet);
      if (!points.every(p => graph.nodeInRegions(p.id))) return;
      if (matches && (scope.value === 'node' ? !points.some(p => matches!(p.id)) : !points.every(p => matches!(p.id)))) return;
      const nearby = points.some(point => {
        const p = graph.projectEndpoint(point);
        return p.x >= 0 && p.x <= stage.clientWidth && p.y >= 0 && p.y <= stage.clientHeight;
      });
      const now = performance.now();
      queue.offer(packet, nearby ? 2 : 0, now);
      if (!held && !queue.remaining(now)) tick();
    },
    destroy() {
      destroyIgnore();
      window.removeEventListener(LANGUAGE_EVENT, translate);
      clearInterval(timer);
      document.removeEventListener('keydown', dismiss);
      stage.removeEventListener('pointerdown', pause);
      stage.removeEventListener('wheel', pause);
      stage.removeEventListener('keydown', pause);
      stage.removeEventListener('graphnavigate', pause);
      stage.removeEventListener('graphfilter', filterChanged);
      card.remove(); button.remove();
    },
  };
}
