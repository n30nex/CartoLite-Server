import { afterEach, expect, it } from 'vitest';
import { rememberNode, replaceInspector } from './selection';

afterEach(() => { document.body.replaceChildren(); history.replaceState(null, '', '/'); });

it('updates selection on local view links only and clears it without changing other settings', () => {
  document.body.innerHTML = '<nav class="dock-views"><a href="/">Map</a><a href="/netgraph/">Graph</a><a href="/terminal/?mode=test">TTY</a><a href="https://example.org/netgraph/">External</a></nav>';
  const paths = () => [...document.querySelectorAll('a')].map(a => a.getAttribute('href'));
  rememberNode('public-node');
  expect(paths()).toEqual(['/?node=public-node','/netgraph/?node=public-node','/terminal/?mode=test&node=public-node','https://example.org/netgraph/']);
  rememberNode(null);
  expect(paths()).toEqual(['/','/netgraph/','/terminal/?mode=test','https://example.org/netgraph/']);
});

it('retains a focused connection when live updates reorder the chooser', () => {
  const host = document.createElement('aside'); document.body.append(host);
  const content = (ids: string[]) => {
    const root = document.createElement('section');
    root.innerHTML = '<button aria-label="Close">×</button>';
    for (const id of ids) {
      const button = document.createElement('button'); button.dataset.routeId = id;
      button.textContent = id; root.append(button);
    }
    return root;
  };
  replaceInspector(host, content(['a-b', 'b-c']));
  host.querySelector<HTMLButtonElement>('[data-route-id="b-c"]')!.focus();
  replaceInspector(host, content(['b-c', 'a-b']));
  expect((document.activeElement as HTMLElement).dataset.routeId).toBe('b-c');
  replaceInspector(host, content(['a-b']));
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Close');
});
