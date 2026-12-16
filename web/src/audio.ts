import { browserStorage } from './browserStorage';
import { stableHash } from './trafficVisuals';
import { isSoundScene, SOUND_SCENES as SCENES, type SoundScene } from './soundScenes';
import { surfacePathPoint, type SurfacePoint } from './terrainProjection';
import { routeTiming, segmentNearViewport } from './packetAnimator';
import type { EndpointV2, PacketView } from './types';
import type { PacketKind } from './trafficVisuals';
export { isSoundScene, type SoundScene } from './soundScenes';

const MASTER_LEVEL = 0.9;
const VOICE_LEVEL = 0.17;
const MIN_VOICE_LEVEL = 0.035;
const MIN_GAIN = 0.0001;
const LOOKAHEAD_SECONDS = 0.025;
const LEGACY_SOUND_STORAGE_KEY = 'cartolite:sound:v1';
export const SOUND_STORAGE_KEY = 'cartolite:sound:v2';
export const DEFAULT_SOUND_VOLUME = 0.8;
export const DEFAULT_SOUND_SCENE: SoundScene = 'aurora';

export type SoundCharacter = 'map' | 'loom' | 'village';

export interface SoundPreferenceV2 {
  enabled: boolean;
  volume: number;
  scene: SoundScene;
}

export type SoundStatus = 'on' | 'off' | 'resume';

type AudioContextConstructor = new (options?: AudioContextOptions) => AudioContext;

interface WebKitAudioWindow extends Window {
  webkitAudioContext?: AudioContextConstructor;
}

export function loadSoundPreference(storage: Storage): SoundPreferenceV2 {
  try {
    const value = JSON.parse(storage.getItem(SOUND_STORAGE_KEY) ?? 'null') as {
      enabled?: unknown;
      volume?: unknown;
      scene?: unknown;
    } | null;
    if (value && typeof value.enabled === 'boolean' && typeof value.volume === 'number' && isSoundScene(value.scene)) {
      return { enabled: value.enabled, volume: clamp(value.volume, 0, 1), scene: value.scene };
    }
    const legacy = JSON.parse(storage.getItem(LEGACY_SOUND_STORAGE_KEY) ?? 'null') as {
      enabled?: unknown;
      volume?: unknown;
    } | null;
    if (legacy && typeof legacy.enabled === 'boolean' && typeof legacy.volume === 'number') {
      const migrated = { enabled: legacy.enabled, volume: clamp(legacy.volume, 0, 1), scene: DEFAULT_SOUND_SCENE };
      saveSoundPreference(storage, migrated);
      return migrated;
    }
  } catch {
    // Malformed or unavailable storage falls through to safe defaults.
  }
  return { enabled: false, volume: DEFAULT_SOUND_VOLUME, scene: DEFAULT_SOUND_SCENE };
}

export function saveSoundPreference(storage: Storage, preference: SoundPreferenceV2): void {
  try {
    storage.setItem(SOUND_STORAGE_KEY, JSON.stringify({
      enabled: preference.enabled,
      volume: clamp(preference.volume, 0, 1),
      scene: isSoundScene(preference.scene) ? preference.scene : DEFAULT_SOUND_SCENE,
    }));
  } catch {
    // Local persistence is optional; private browsing may reject it.
  }
}

interface Voice {
  root: number;
  intervals: readonly number[];
  brightness: number;
  durationScale: number;
}

const VOICES: Readonly<Record<PacketKind, Voice>> = {
  Advert: { root: 60, intervals: [0, 2, 4, 7, 9], brightness: 4_400, durationScale: 1 },
  Trace: { root: 62, intervals: [0, 2, 5, 7, 9], brightness: 5_200, durationScale: 0.94 },
  Text: { root: 57, intervals: [0, 3, 5, 7, 10], brightness: 3_600, durationScale: 1.12 },
  ACK: { root: 67, intervals: [0, 2, 4, 7, 9], brightness: 5_800, durationScale: 0.72 },
  Control: { root: 64, intervals: [0, 3, 5, 7, 10], brightness: 3_200, durationScale: 1.04 },
  Other: { root: 60, intervals: [0, 2, 5, 7, 9], brightness: 4_600, durationScale: 0.9 },
};

interface CharacterProfile {
  durationScale: number;
  brightnessScale: number;
  attackScale: number;
  sustainScale: number;
  levelScale: number;
  pitchEndRatio: number;
  registerShifts: readonly number[];
  harmonics?: readonly (readonly number[])[];
}

const CHARACTERS: Readonly<Record<SoundCharacter, CharacterProfile>> = {
  map: {
    durationScale: 1,
    brightnessScale: 1,
    attackScale: 1,
    sustainScale: 1,
    levelScale: 1,
    pitchEndRatio: 1,
    registerShifts: [0],
  },
  loom: {
    durationScale: 1.2,
    brightnessScale: 0.82,
    attackScale: 0.72,
    sustainScale: 0.76,
    levelScale: 0.86,
    pitchEndRatio: 0.997,
    registerShifts: [-12, 0, 7, 0],
    harmonics: [
      [1, 0.38, 0.11, 0.22, 0.06, 0.12],
      [1, 0.24, 0.26, 0.08, 0.15, 0.04],
      [1, 0.44, 0.08, 0.16, 0.1, 0.05],
    ],
  },
  village: {
    durationScale: 0.88,
    brightnessScale: 0.94,
    attackScale: 0.64,
    sustainScale: 0.68,
    levelScale: 0.82,
    pitchEndRatio: 1.002,
    registerShifts: [0, 12, 7, 12],
    harmonics: [
      [1, 0.12, 0.33, 0.08, 0.18],
      [1, 0.2, 0.18, 0.06, 0.24],
      [1, 0.08, 0.38, 0.04, 0.14],
    ],
  },
};

export interface HopNote {
  startMS: number;
  durationMS: number;
  frequency: number;
  pan: number;
  brightness: number;
  scene: SoundScene;
  character: SoundCharacter;
  variation: number;
}

export interface ViewportProjector {
  project(coordinates: [number, number]): { x: number; y: number };
  projectEndpoint?(endpoint: EndpointV2): { x: number; y: number };
  projectSegment?(segment: { from: EndpointV2; to: EndpointV2; routeId: string }): readonly SurfacePoint[];
}

export function routeSoundPlan(
  packet: PacketView,
  projector: ViewportProjector,
  width: number,
  height: number,
  scene: SoundScene = DEFAULT_SOUND_SCENE,
  character: SoundCharacter = 'map',
): HopNote[] {
  if (packet.mode !== 'route' || packet.segments.length === 0 || width <= 0 || height <= 0) return [];
  const projectEndpoint = (endpoint: EndpointV2): { x: number; y: number } => (
    projector.projectEndpoint?.(endpoint) ?? projector.project([endpoint.lng, endpoint.lat])
  );
  const { weights, duration: totalDuration } = routeTiming(packet.segments);
  const voice = VOICES[packet.payloadType] ?? VOICES.Other;
  const sceneProfile = SCENES[scene];
  const characterProfile = CHARACTERS[character];
  const phraseSeed = stableHash(`${packet.id}|${packet.payloadType}`);
  let elapsed = 0;

  return packet.segments.flatMap((segment, index) => {
    const weight = weights[index] ?? 1 / packet.segments.length;
    const screen: readonly SurfacePoint[] = projector.projectSegment?.(segment)
      ?? [projectEndpoint(segment.from), projectEndpoint(segment.to)];
    const startMS = Math.round(elapsed);
    elapsed += totalDuration * weight;
    const visibleEdge = screen.findIndex((point, i) => i > 0 && !point.breakBefore
      && segmentIntersectsViewport(screen[i - 1]!, point, width, height));
    if (visibleEdge < 0) return [];
    // When the midpoint is clipped, pan from an actual visible edge. Keep one
    // note at the original hop time, regardless of how many pieces survive.
    const midpoint = surfacePathPoint(screen, 0.5);
    const midpointX = midpoint.visible === false
      ? (screen[visibleEdge - 1]!.x + screen[visibleEdge]!.x) / 2
      : midpoint.x;
    const step = (phraseSeed + stableHash(`${segment.from.id}|${segment.to.id}`) + index * 2) % voice.intervals.length;
    const variation = stableHash(`${packet.id}|${segment.routeId}|${index}|${scene}`) % sceneProfile.harmonics.length;
    const octave = index >= voice.intervals.length ? 12 : 0;
    const characterShift = characterProfile.registerShifts[index % characterProfile.registerShifts.length] ?? 0;
    const midi = voice.root + voice.intervals[step]! + octave + (sceneProfile.registerShifts[variation] ?? 0) + characterShift;
    const note: HopNote = {
      startMS,
      durationMS: Math.round(Math.max(150, Math.min(sceneProfile.maxDurationMS, totalDuration * weight * 0.78 * voice.durationScale * sceneProfile.durationScale * characterProfile.durationScale))),
      frequency: midiToFrequency(midi),
      pan: clamp((midpointX / width) * 1.5 - 0.75, -0.75, 0.75),
      brightness: Math.max(sceneProfile.minBrightness, Math.min(12_000, (voice.brightness - index * 260) * sceneProfile.brightnessScale * characterProfile.brightnessScale)),
      scene,
      character,
      variation,
    };
    return [note];
  });
}

export class RouteSonifier {
  #context?: AudioContext;
  #master?: GainNode;
  #ambience?: DelayNode;
  #enabled = false;
  #preferredEnabled: boolean;
  #volume: number;
  #scene: SoundScene;
  #paused = false;
  #activationRevision = 0;
  readonly #active = new Set<OscillatorNode>();
  readonly #waves = new Map<string, PeriodicWave>();
  #statusListener?: (status: SoundStatus) => void;

  readonly #map: ViewportProjector;
  readonly #viewport: HTMLElement;
  readonly #storage: Storage;

  constructor(
    map: ViewportProjector,
    viewport: HTMLElement,
    storage: Storage = browserStorage(),
  ) {
    this.#map = map;
    this.#viewport = viewport;
    this.#storage = storage;
    const preference = loadSoundPreference(storage);
    this.#preferredEnabled = preference.enabled;
    this.#volume = preference.volume;
    this.#scene = preference.scene;
  }

  supported(): boolean {
    return typeof audioContextConstructor() === 'function';
  }

  isEnabled(): boolean {
    return this.#enabled;
  }

  status(): SoundStatus {
    if (this.#enabled && !this.#paused && this.#context?.state === 'running') return 'on';
    return this.#preferredEnabled ? 'resume' : 'off';
  }

  getVolume(): number {
    return this.#volume;
  }

  getScene(): SoundScene {
    return this.#scene;
  }

  setScene(scene: SoundScene): void {
    this.#scene = isSoundScene(scene) ? scene : DEFAULT_SOUND_SCENE;
    this.#persist();
    this.#notify();
  }

  setStatusListener(listener: (status: SoundStatus) => void): void {
    this.#statusListener = listener;
    listener(this.status());
  }

  setVolume(volume: number): void {
    this.#volume = clamp(volume, 0, 1);
    this.#persist();
    this.#setMasterLevel(this.#enabled && !this.#paused ? MASTER_LEVEL * this.#volume : MIN_GAIN);
    this.#notify();
  }

  async setEnabled(enabled: boolean): Promise<boolean> {
    const revision = ++this.#activationRevision;
    if (!enabled) {
      this.#enabled = false;
      this.#preferredEnabled = false;
      this.#stopActive();
      this.#setMasterLevel(MIN_GAIN);
      this.#persist();
      this.#notify();
      return false;
    }
    if (!this.supported()) return false;
    this.#preferredEnabled = true;
    this.#persist();
    let context: AudioContext;
    try {
      context = this.#context?.state === 'closed' || !this.#context ? this.#createContext() : this.#context;
      // Chrome on Android may expose a usable AudioContext but keep its output
      // locked until a source starts during the tap itself. Queue one silent
      // frame before the first await; it unlocks the output without a demo tone
      // and does not affect the one-oscillator-per-visible-hop contract.
      this.#unlockMobileOutput(context);
      if (context.state !== 'running') await context.resume();
    } catch {
      if (revision === this.#activationRevision) { this.#enabled = false; this.#notify(); }
      return false;
    }
    if (revision !== this.#activationRevision) return false;
    this.#enabled = context.state === 'running';
    this.#setMasterLevel(this.#enabled && !this.#paused ? MASTER_LEVEL * this.#volume : MIN_GAIN);
    this.#notify();
    return this.#enabled;
  }

  setPaused(paused: boolean): void {
    this.#paused = paused;
    if (paused) { this.#activationRevision++; this.#stopActive(); }
    this.#setMasterLevel(this.#enabled && !paused ? MASTER_LEVEL * this.#volume : MIN_GAIN);
    this.#notify();
  }

  play(packet: PacketView, character: SoundCharacter = 'map'): number {
    const context = this.#context;
    if (!this.#enabled || this.#paused || !context || context.state !== 'running' || !this.#master) return 0;
    const notes = routeSoundPlan(
      packet,
      this.#map,
      this.#viewport.clientWidth,
      this.#viewport.clientHeight,
      this.#scene,
      character,
    );
    if (notes.length === 0) return 0;
    const density = 1 / Math.sqrt(1 + this.#active.size / 10);
    for (const note of notes) this.#schedule(note, density);
    return notes.length;
  }

  /** Explicit preview gesture; does not enable or save live sound. */
  async preview(): Promise<void> {
    if (!this.supported() || this.#paused) return;
    const revision = this.#activationRevision, voice = this.#scene;
    const context = !this.#context || this.#context.state === 'closed' ? this.#createContext() : this.#context;
    this.#unlockMobileOutput(context);
    if (context.state !== 'running') await context.resume();
    if (revision !== this.#activationRevision || context.state !== 'running' || this.#paused || document.hidden) return;
    this.#setMasterLevel(MASTER_LEVEL * this.#volume);
    const scene = SCENES[voice];
    this.#schedule({ frequency: 440, startMS: 0, durationMS: Math.min(420,scene.maxDurationMS), brightness: Math.max(scene.minBrightness,1800*scene.brightnessScale), pan: 0, variation: 0, scene: voice, character: 'map' }, .8);
  }

  destroy(): void {
    this.#activationRevision++;
    this.#enabled = false;
    this.#stopActive();
    void this.#context?.close();
    this.#context = undefined;
    this.#master = undefined;
    this.#ambience = undefined;
    this.#waves.clear();
  }

  #createContext(): AudioContext {
    const Context = audioContextConstructor();
    if (!Context) throw new Error('Web Audio is unavailable');
    const context = new Context({ latencyHint: 'interactive' });
    const master = context.createGain();
    master.gain.value = MIN_GAIN;
    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.knee.value = 12;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.2;
    master.connect(compressor).connect(context.destination);
    const ambience = context.createDelay(0.25);
    ambience.delayTime.value = 0.105;
    const ambienceLevel = context.createGain();
    ambienceLevel.gain.value = 0.12;
    ambience.connect(ambienceLevel).connect(master);
    context.onstatechange = () => {
      if (context.state !== 'running') this.#enabled = false;
      this.#notify();
    };
    this.#context = context;
    this.#master = master;
    this.#ambience = ambience;
    return context;
  }

  #unlockMobileOutput(context: AudioContext): void {
    const source = context.createBufferSource();
    const silence = context.createGain();
    silence.gain.value = 0;
    source.buffer = context.createBuffer(1, 1, Math.max(8_000, context.sampleRate || 44_100));
    source.connect(silence).connect(context.destination);
    source.onended = () => {
      source.disconnect();
      silence.disconnect();
    };
    source.start(0);
  }

  #schedule(note: HopNote, density: number): void {
    const context = this.#context!;
    const master = this.#master!;
    const starts = context.currentTime + LOOKAHEAD_SECONDS + note.startMS / 1_000;
    const audibleDuration = Math.max(0.14, note.durationMS / 1_000 * (0.55 + density * 0.45));
    const ends = starts + audibleDuration;
    const scene = SCENES[note.scene];
    const character = CHARACTERS[note.character];
    const filter = context.createBiquadFilter();
    filter.type = scene.filterType;
    filter.frequency.setValueAtTime(note.brightness, starts);
    if (scene.filterEndRatio !== 1) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(80, note.brightness * scene.filterEndRatio), ends);
    }
    filter.Q.value = scene.filterQ;
    const panner = context.createStereoPanner();
    panner.pan.setValueAtTime(note.pan, starts);
    const envelope = context.createGain();
    const peak = Math.max(MIN_VOICE_LEVEL, VOICE_LEVEL * density * scene.levelScale * character.levelScale);
    const attackEnds = starts + Math.min(scene.attackSeconds * character.attackScale, audibleDuration * 0.24);
    envelope.gain.setValueAtTime(MIN_GAIN, starts);
    envelope.gain.exponentialRampToValueAtTime(peak, attackEnds);
    envelope.gain.exponentialRampToValueAtTime(Math.max(MIN_GAIN, peak * scene.sustainLevel * character.sustainScale), starts + audibleDuration * 0.42);
    envelope.gain.exponentialRampToValueAtTime(MIN_GAIN, ends);
    filter.connect(panner).connect(envelope).connect(master);
    if (this.#ambience && scene.ambience) envelope.connect(this.#ambience);

    const oscillator = this.#oscillator(note, starts, ends, filter);
    oscillator.onended = () => {
      this.#active.delete(oscillator);
      oscillator.disconnect();
      filter.disconnect();
      panner.disconnect();
      envelope.disconnect();
    };
  }

  #oscillator(
    note: HopNote,
    starts: number,
    ends: number,
    destination: AudioNode,
  ): OscillatorNode {
    const oscillator = this.#context!.createOscillator();
    oscillator.setPeriodicWave(this.#periodicWave(note.scene, note.variation, note.character));
    if (note.scene === 'dial-up') {
      // Abbreviated carrier, answer sweep and data chatter inside this hop's
      // existing envelope. Audio-clock automation keeps one oscillator per hop.
      const carrier = clamp(note.frequency * 4, 1600, 2300);
      const duration = ends - starts;
      oscillator.frequency.setValueAtTime(carrier, starts);
      oscillator.frequency.setValueAtTime(carrier, starts + duration * 0.16);
      oscillator.frequency.exponentialRampToValueAtTime(carrier * 0.56, starts + duration * 0.24);
      oscillator.frequency.setValueAtTime(carrier * 0.92, starts + duration * 0.30);
      oscillator.frequency.setValueAtTime(carrier * 0.56, starts + duration * 0.37);
      for (let step = 0; step < 20; step += 1) {
        const ratio = step % 2 === 0 ? 1 : (step + note.variation) % 3 === 0 ? 0.32 : 0.58;
        oscillator.frequency.setValueAtTime(carrier * ratio, starts + duration * (0.44 + step * 0.027));
      }
    } else {
      oscillator.frequency.setValueAtTime(note.frequency, starts);
      oscillator.frequency.exponentialRampToValueAtTime(note.frequency * SCENES[note.scene].pitchEndRatio * CHARACTERS[note.character].pitchEndRatio, ends);
    }
    oscillator.connect(destination);
    oscillator.start(starts);
    oscillator.stop(ends + 0.04);
    this.#active.add(oscillator);
    return oscillator;
  }

  #periodicWave(scene: SoundScene, variation: number, character: SoundCharacter): PeriodicWave {
    const key = `${scene}:${variation}:${character}`;
    const cached = this.#waves.get(key);
    if (cached) return cached;
    const sceneHarmonics = SCENES[scene].harmonics[variation] ?? SCENES[scene].harmonics[0]!;
    const characterHarmonics = CHARACTERS[character].harmonics?.[variation];
    const harmonics = characterHarmonics
      ? blendHarmonics(sceneHarmonics, characterHarmonics)
      : sceneHarmonics;
    const real = new Float32Array(harmonics.length + 1);
    const imaginary = new Float32Array(harmonics.length + 1);
    harmonics.forEach((amplitude, index) => { imaginary[index + 1] = amplitude; });
    const wave = this.#context!.createPeriodicWave(real, imaginary, { disableNormalization: false });
    this.#waves.set(key, wave);
    return wave;
  }

  #stopActive(): void {
    const now = this.#context?.currentTime;
    for (const oscillator of this.#active) {
      try {
        oscillator.stop(now === undefined ? undefined : now + 0.015);
      } catch {
        // It may already have ended between iteration and stop().
      }
    }
    this.#active.clear();
  }

  #setMasterLevel(value: number): void {
    if (!this.#context || !this.#master) return;
    const now = this.#context.currentTime;
    this.#master.gain.cancelScheduledValues(now);
    this.#master.gain.setTargetAtTime(value, now, 0.018);
  }

  #persist(): void {
    saveSoundPreference(this.#storage, { enabled: this.#preferredEnabled, volume: this.#volume, scene: this.#scene });
  }

  #notify(): void {
    this.#statusListener?.(this.status());
  }
}

function audioContextConstructor(): AudioContextConstructor | undefined {
  return window.AudioContext ?? (window as WebKitAudioWindow).webkitAudioContext;
}

function segmentIntersectsViewport(
  from: { x: number; y: number },
  to: { x: number; y: number },
  width: number,
  height: number,
): boolean {
  if (!segmentNearViewport(from, to, width, height, 0)) return false;
  let start = 0;
  let end = 1;
  const deltaX = to.x - from.x;
  const deltaY = to.y - from.y;
  for (const [direction, distance] of [
    [-deltaX, from.x],
    [deltaX, width - from.x],
    [-deltaY, from.y],
    [deltaY, height - from.y],
  ] as const) {
    if (direction === 0) {
      if (distance < 0) return false;
      continue;
    }
    const boundary = distance / direction;
    if (direction < 0) start = Math.max(start, boundary);
    else end = Math.min(end, boundary);
    if (start > end) return false;
  }
  return true;
}

function midiToFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function blendHarmonics(scene: readonly number[], character: readonly number[]): number[] {
  const length = Math.max(scene.length, character.length);
  return Array.from({ length }, (_, index) => (scene[index] ?? 0) * 0.35 + (character[index] ?? 0) * 0.78);
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.max(minimum, Math.min(maximum, value));
}
