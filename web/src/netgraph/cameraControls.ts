import { setControlState } from '../controlSignals';
import type { NetgraphRenderer } from './renderer';
import { controlHelp } from '../controlHelp';

export function mountGraphCamera(graph: NetgraphRenderer): () => void {
  const controls = document.querySelector<HTMLElement>('.controls')!;
  const button = document.createElement('button');
  button.id = 'graph-3d-button'; button.type = 'button'; button.className = 'control-button';
  button.textContent = '3D'; button.setAttribute('aria-label', '3D Netgraph'); button.setAttribute('aria-pressed', 'false');
  button.title = 'Tilt and rotate the topology';
  controls.insertBefore(button, controls.querySelector('.display-disclosure'));
  const panel = graphTemplate<HTMLElement>('graph-camera-ui');
  panel.append(controlHelp('camera', panel.querySelector('small')!));
  document.getElementById('display-panel')!.append(panel);
  const tilt = panel.querySelector('input')!, output = panel.querySelector('output')!;
  const navigate = () => document.getElementById('netgraph-stage')!.dispatchEvent(new Event('graphnavigate'));
  button.addEventListener('click', () => { navigate(); graph.set3D(!graph.is3D()); });
  panel.querySelector('[data-left]')!.addEventListener('click', () => { navigate(); graph.rotateBy(-Math.PI / 12); });
  panel.querySelector('[data-right]')!.addEventListener('click', () => { navigate(); graph.rotateBy(Math.PI / 12); });
  panel.querySelector('[data-flat]')!.addEventListener('click', () => { navigate(); graph.set3D(false); button.focus(); });
  tilt.addEventListener('input', () => { navigate(); graph.setTilt(Number(tilt.value)); });
  const sync = () => {
    const enabled = graph.is3D();
    setControlState(button, 'terrain', enabled ? 'active' : 'off');
    if (button.getAttribute('aria-pressed') !== String(enabled) || panel.hidden === enabled) {
      button.setAttribute('aria-pressed', String(enabled)); button.classList.toggle('selected', enabled);
      panel.hidden = !enabled;
    }
    const degrees = graph.tiltDegrees();
    if (document.activeElement !== tilt && tilt.value !== String(degrees)) tilt.value = String(degrees);
    if (output.value !== `${degrees}°`) output.value = `${degrees}°`;
  };
  sync(); return sync;
}

export function graphTemplate<T extends HTMLElement>(id: string): T {
  return (document.getElementById(id) as HTMLTemplateElement).content.firstElementChild!.cloneNode(true) as T;
}
