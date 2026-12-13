import { basemapFontStack } from './basemap';
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import type { FeatureCollection, Polygon } from 'geojson';
import { nearestNetgraphArea } from './netgraph/areas';
import { scopeColor } from './scopes';
import type { NodeV2 } from './types';

const source = 'scope-grid';
const layers = ['grid-field','grid-edge','grid-code'];

// A count of distinct member stations per occupied Netgraph square. Never
// derive an IATA code from a location or join across the date line.
export function memberSquares(nodes: Iterable<NodeV2>, light: boolean): FeatureCollection<Polygon> {
  const squares = new Map<string, {lat:number; lng:number; count:number}>();
  for (const node of nodes) {
    const {code,lat,lng} = nearestNetgraphArea(node.lat,node.lng);
    if (Math.abs(lat) > 85) continue;
    const cell = squares.get(code);
    if (cell) cell.count++;
    else squares.set(code,{lat,lng,count:1});
  }
  return {type:'FeatureCollection',features:[...squares].map(([code,{lat,lng,count}]) => ({
    type:'Feature',id:code,properties:{code,count,tint:scopeColor(code,light)},
    geometry:{type:'Polygon',coordinates:[[
      [lng-1,lat-.5],[lng+1,lat-.5],[lng+1,lat+.5],[lng-1,lat+.5],[lng-1,lat-.5],
    ]]},
  }))};
}

export function updateRegions(map: MapLibreMap, enabled: boolean, nodes: Iterable<NodeV2>, light: boolean): void {
  if (!enabled && !map.getSource(source)) return;
  if (enabled) {
    const data = memberSquares(nodes,light);
    const grid = map.getSource(source) as GeoJSONSource | undefined;
    if (grid) grid.setData(data);
    else map.addSource(source,{type:'geojson',data});
  }
  if (!map.getLayer('grid-field')) {
    map.addLayer({id:'grid-field',source,type:'fill',paint:{
      'fill-color':['get','tint'],'fill-opacity':['interpolate',['linear'],['get','count'],1,.045,8,.1,50,.16,200,.24],
    }},'scope-fringe');
    map.addLayer({id:'grid-edge',source,type:'line',paint:{
      'line-color':['get','tint'],'line-width':1.2,'line-opacity':.63,
    }},'scope-fringe');
    map.addLayer({id:'grid-code',source,type:'symbol',minzoom:5,layout:{
      'text-field':['concat',['get','code'],' · ',['to-string',['get','count']]],
      'text-size':12,'text-padding':20,'text-font':basemapFontStack(),
    },paint:{'text-color':['get','tint'],'text-halo-width':1.4,'text-halo-color':light?'#fff':'#081321'}},'scope-fringe');
  }
  for (const id of layers) map.setLayoutProperty(id,'visibility',enabled?'visible':'none');
  map.setPaintProperty('grid-code','text-halo-color',light?'#fff':'#081321');
  map.getContainer().dataset.scopeRegions = enabled ? 'grid' : 'off';
}
