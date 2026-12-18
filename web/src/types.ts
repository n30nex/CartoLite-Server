import type { PacketKind } from './trafficVisuals';

export type NodeRole = 'repeater' | 'companion' | 'room_server' | 'sensor' | 'unknown';

export interface EndpointV2 {
  id: string;
  label: string;
  lat: number;
  lng: number;
}

export interface NodeV2 extends EndpointV2 {
  role: NodeRole;
  observer: boolean;
  lastSeen: number;
}

export interface RouteV2 {
  id: string;
  fromId: string;
  toId: string;
  packetCount: number;
  lastHeard: number;
  intensity: 0 | 1 | 2 | 3 | 4;
  lastKind: PacketKind;
  traffic: number;
}

export interface StatusV2 {
  feed: 'connected' | 'disconnected';
  activity: 'active' | 'quiet';
  lastPacketAt?: number;
  dropped: number;
  version: string;
  gitSha: string;
}

export interface StateV2 {
  schemaVersion: 2;
  bootId: string;
  seq: number;
  serverTime: number;
  status: StatusV2;
  map: { center: [number, number]; zoom: number };
  nodes: NodeV2[];
  routes: RouteV2[];
}

export interface RouteSegmentEventV2 {
  routeId: string;
  fromId: string;
  toId: string;
}

interface PacketBaseV2 {
  seq: number;
  id: string;
  at: number;
  payloadType: PacketKind;
}

export interface RoutePacketEventV2 extends PacketBaseV2 {
  mode: 'route';
  segments: RouteSegmentEventV2[];
}

export interface ObserverPacketEventV2 extends PacketBaseV2 {
  mode: 'observer';
  observer: EndpointV2;
}

export type PacketEventV2 = RoutePacketEventV2 | ObserverPacketEventV2;

export interface RouteSegmentView {
  routeId: string;
  from: EndpointV2;
  to: EndpointV2;
}

export interface RoutePacketView extends PacketBaseV2 {
  mode: 'route';
  segments: RouteSegmentView[];
}

export type PacketView = RoutePacketView | ObserverPacketEventV2;
export type HelloV2 = { seq: number; bootId: string };
export type NodeEventV2 = { seq: number; node: NodeV2 };
export type StatusEventV2 = { seq: number; status: StatusV2 };
export type ResetV2 = { seq: number; bootId: string };

// Optional inspector-only metadata. Beacon observations are never RouteV2s.
export interface MobileRange {
  n: number; newest: number; p50Km: number; p95Km: number; maxKm: number;
}
export interface RepeaterInfo {
  id: string;
  // Beacon and the optional regional lookup can succeed independently.
  status: 'matched' | 'unmatched' | 'unavailable' | 'local';
  meshMapperStatus?: 'matched' | 'unmatched' | 'unavailable';
  scopes?: NodeScopes;
  beacon?: {
    firstSeen?: number; lastSeen?: number; lastAdvertAt?: number; stale?: boolean;
    minFirmwareVersion?: string; supportsMultibytePaths?: boolean; supportsMultibyteTraces?: boolean;
    clockDriftSeconds?: number; clockCheckedAt?: number; regions?: string[];
  };
  peers?: Array<{ id: string; observations: number; lastSeen: number; snr?: number }>;
  siteSource?: 'beacon' | 'meshmapper';
  site?: {
    fetchedAt: number; iata?: string; hardware?: string; antenna?: string; power?: string;
    powerSource?: string; carpeater?: boolean; heightM?: number; heightAslM?: number;
    discovery?: MobileRange; firstHop?: MobileRange; scopes?: string[];
  };
}

export interface PublicMapConfig {
  schemaVersion: 1;
  basemap: { provider: 'openfreemap' | 'carto'; cartoBrowserKey?: string };
  pages: Array<'map' | 'netgraph' | 'terminal'>;
}

// Optional scope evidence has its own additive contract; traffic API v2 is unchanged.
export interface ScopeEntry { name: string; at?: number }
export interface ScopeEvidence { name: string; repeats: [number, number, number]; heard: [number, number, number]; first?: number; last?: number }
export interface ScopeReport { source: 'mqtt-self' | 'mqtt-neighbor' | 'mqtt-status' | 'meshmapper-reported' | 'meshmapper-uploaded' | 'meshmapper-default'; at?: number; list: boolean; entries: ScopeEntry[]; default?: string; defaultState?: 'named' | 'unknown' | 'none'; defaultSource?: 'advert' | 'reported' }
export interface NodeScopes { id: string; scopes: ScopeEvidence[]; reports: ScopeReport[] }
export interface ScopeSnapshot { schemaVersion: 1; serverTime: number; since: number; sessionStart: number; lastGap: number; limitedAt?: number; connected: boolean; nodes: NodeScopes[] }
