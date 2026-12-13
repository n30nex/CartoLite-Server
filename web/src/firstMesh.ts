import { displayColor } from './displayPreferences';
import { payloadColor } from './trafficVisuals';
import type { NodeV2, StateV2 } from './types';
import { splitWorldRoute } from './worldGeometry';

type XY = { x: number; y: number };
type Project = (lng: number, lat: number) => XY;

interface FirstFrame {
  project: Project;
  valid: (point: NodeV2) => boolean;
  nodeColor: (role: NodeV2['role']) => string;
  cutoff: number;
  opacity: number;
  light: boolean;
}

/** One static frame while the GL programs and the point index start. Only
 * real positions and confirmed links from the already accepted snapshot. */
export function drawFirstMesh(ctx: CanvasRenderingContext2D, width: number, height: number,
  state: Readonly<StateV2>, options: FirstFrame): { points: number; links: number } {
  const { project, valid, cutoff, opacity, light } = options;
  const screen = new Map<string, { node: NodeV2; point: XY }>();
  const marks = new Map<string, XY[]>();
  const lines = new Map<string, [XY, XY][]>();
  let points = 0, links = 0;
  for (const node of state.nodes) {
    if (!valid(node)) continue;
    const point = project(node.lng, node.lat);
    if (!Number.isFinite(point.x + point.y)) continue;
    screen.set(node.id, { node, point });
    if (point.x < -4 || point.y < -4 || point.x > width + 4 || point.y > height + 4) continue;
    const color = options.nodeColor(node.role);
    let group = marks.get(color);
    if (!group) marks.set(color, group = []);
    group.push(point);
    points++;
  }

  if (opacity > 0) for (const route of state.routes) {
    if (!(route.lastHeard >= cutoff)) continue;
    const start = screen.get(route.fromId), end = screen.get(route.toId);
    if (!start || !end) continue;
    const color = payloadColor(route.lastKind);
    const append = (a: XY, b: XY) => {
      if (Math.max(a.x, b.x) < 0 || Math.min(a.x, b.x) > width ||
        Math.max(a.y, b.y) < 0 || Math.min(a.y, b.y) > height) return;
      let segments = lines.get(color);
      if (!segments) lines.set(color, segments = []);
      segments.push([a, b]);
      links++;
    };
    if (Math.abs(start.node.lng - end.node.lng) <= 180) append(start.point, end.point);
    else for (const [a, b] of splitWorldRoute([start.node.lng, start.node.lat], [end.node.lng, end.node.lat])) {
      append(project(...a), project(...b));
    }
  }

  ctx.globalAlpha = opacity * .76;
  ctx.lineWidth = 1.25;
  for (const [color, segments] of lines) {
    ctx.strokeStyle = displayColor(color, light);
    ctx.beginPath();
    for (const [a, b] of segments) { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.strokeStyle = light ? '#fff' : '#07151e';
  ctx.lineWidth = 1;
  const radius = points > 800 ? 1.75 : 3;
  for (const [color, group] of marks) {
    ctx.fillStyle = displayColor(color, light);
    ctx.beginPath();
    for (const { x, y } of group) { ctx.moveTo(x + radius, y); ctx.arc(x, y, radius, 0, Math.PI * 2); }
    ctx.fill();
    ctx.stroke();
  }
  return { points, links };
}
