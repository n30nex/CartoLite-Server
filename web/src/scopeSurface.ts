import type { Map as MapLibreMap, ExpressionSpecification } from 'maplibre-gl';
import { type ScopeSettings } from './scopes';
import type { NodeV2 } from './types';
import { updateRegions } from './scopeRegions';

const bands = ['scope-fringe', 'scope-field', 'scope-core'];
const ring = 'scope-members';

export function updateScopeSurface(map: MapLibreMap, settings: ScopeSettings, nodes: Iterable<NodeV2>, light: boolean): void {
  const active = settings.enabled;
  const density = active && settings.density !== false;
  const focused = active && Boolean(settings.focus);
  const stage = map.getContainer();
  stage.dataset.scopeDensity = String(density);
  if (active && !map.getLayer(ring)) {
    // Use the unclustered public source at every zoom. The cluster may have
    // a different winner or hide a station with a secondary membership.
    bands.forEach((id, i) => {
      const scale = [1, .65, .35][i]!;
      const radius: ExpressionSpecification = ['interpolate', ['linear'], ['zoom'],
        1, 8 * scale, 5, 20 * scale, 8, 37 * scale, 11, 59 * scale, 14, 88 * scale, 18, 102 * scale];
      map.addLayer({
        id, source: 'nodes', type: 'circle', filter: ['>', ['get','scopeArea'], 0],
        paint: {
          'circle-color': ['get', 'scopeTint'], 'circle-radius': radius,
          'circle-pitch-alignment': 'map', 'circle-pitch-scale': 'map',
          'circle-opacity': ['*', ['get', 'scopeArea'], [.083, .094, .132][i]!],
          'circle-blur': [.19, .13, .095][i]!,
        },
      }, 'activity-heat-advert');
    });
    map.addLayer({ id: ring, source: 'nodes', type: 'circle',
      filter: ['==', ['get','scopeRing'], 1],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 3, 6, 6, 10, 11, 16, 16],
        'circle-color': ['get','scopeTint'], 'circle-opacity': .21,
        'circle-stroke-color': ['get','scopeTint'], 'circle-stroke-width': 2,
        'circle-stroke-opacity': .98,
      },
    }, 'node-labels');
  }
  if (map.getLayer(ring)) {
    for (const id of bands) map.setLayoutProperty(id, 'visibility', density ? 'visible' : 'none');
    map.setLayoutProperty(ring, 'visibility', focused ? 'visible' : 'none');
  }
  updateRegions(map, active && Boolean(settings.regions), nodes, light);
}
