// Device settings (not part of a career save): replays, video export, live match and fast simulation.
// Stored in localStorage under one key; every reader gets defaults for missing or broken values, so the
// list can grow without migrations.
import { useSyncExternalStore } from 'react';
import type { ReplayCamera } from '../components/replayCameras';
import type { LiveCamera } from '../components/replayCameras';
import type { PenaltyClock } from './playRink';

export type ReplayQualitySetting = 'auto' | 'standard' | 'high' | 'ultra';
export type AutoReplay = 'all' | 'mine' | 'off';

/**
 * The player's own controls: keys (by physical code) and gamepad buttons per binding, over the defaults of
 * playInput.ts — only what he changed is stored (an empty list: unbound).
 */
export type Controls = { keys?: Record<string, string[]>; pad?: Record<string, number[]> };

export type Settings = {
  /** 3D goal replays; off = the same episode on the 2D rink (light, works everywhere) */
  replay3d: boolean;
  /** Device-local performance overlay; off has no sampling loop. */
  showFps: boolean;
  /** goals that open their replay by themselves in a live match */
  autoReplay: AutoReplay;
  replayQuality: ReplayQualitySetting;
  /** playback speed a replay opens with */
  replaySpeed: number;
  replayCamera: ReplayCamera;
  /** build the 3D arena and players in the background when a match starts, so the first replay opens at once */
  replayPrewarm: boolean;
  videoHeight: 720 | 1080;
  videoFps: 30 | 60;
  /** the slow-motion replay of the shot after the real-time part */
  videoSlowmo: boolean;
  /** score bug, «ГОЛ» lower third, watermark */
  videoGraphics: boolean;
  /** fast: light preset (no ice reflection, small shadow map) — the export takes noticeably less time */
  videoQuality: 'fast' | 'view';
  matchSpeed: 1 | 2 | 4;
  /** the rink below the match centre on wide screens */
  matchRink2d: boolean;
  /** the live match picture: the whole game in 3D (in sync with the 2D rink) or the 2D rink */
  matchView: '2d' | '3d';
  /** camera of the 3D match */
  matchCamera: LiveCamera;
  /** how far the 3D match camera stands (its zoom: below 1 closer, above 1 farther; the wheel / a pinch still adjust it) */
  matchZoom: number;
  /** small 2D rink in the corner of the 3D picture */
  matchMinimap: boolean;
  /** before the first period in 3D: the teams skate out (visitors first, then the home team) with a laser show */
  matchIntro: boolean;
  /** 3D match: the scorer's celebration and the goal's replay after a goal, replays of big moments at stoppages */
  matchReplays: boolean;
  /** 3D match: after the final siren the winners celebrate, the losers leave; a series won — the handshakes; the final — the Cup */
  matchOutro: boolean;
  /** at a whistle the match pauses when the bench should act: timeout, goalie change, pulling the goalie */
  matchAdvice: boolean;
  /** a fast simulation that played one of the club's games opens its report */
  simOpenReport: boolean;
  /** confirm before a fast simulation (open inbox tasks, simulating a game without watching it) */
  simConfirm: boolean;
  /** a played match (the manager controls a skater): real minutes per 20-minute period */
  playPeriod: 3 | 5 | 8 | 12 | 20;
  /** a played match: how good the opponents are */
  playDifficulty: 'rookie' | 'pro' | 'star';
  /** a played match: the player switches automatically to the puck carrier / the nearest defender */
  playAutoSwitch: boolean;
  /** a played match: on-screen controls on a touch screen (stick and buttons) */
  playTouch: 'auto' | 'on' | 'off';
  /** the on-screen controls: the buttons' size (× the standard) */
  touchSize: .8 | 1 | 1.2 | 1.4;
  /** … how see-through they are */
  touchAlpha: 'faint' | 'normal' | 'solid';
  /** … mirrored for the left hand: the buttons on the left, the skating stick on the right */
  touchLefty: boolean;
  /** … the skating stick: where the thumb lands («float») or always at the same place («fixed») */
  touchStick: 'float' | 'fixed';
  /** … the skill stick (shots and dekes by swiping between the stick and the buttons) */
  touchSkill: boolean;
  /** … a short vibration on every press (phones that can) */
  touchHaptics: boolean;
  /** … the buttons moved in from the corner, px (sideways, up) */
  touchShiftX: number;
  touchShiftY: number;
  /** match sound (all of it synthesized in the app: sticks, boards, whistle, horn, the crowd, the organ) */
  sound: boolean;
  /** master volume 0…1 (a slider, in steps of 5%) */
  soundVolume: number;
  /** how loud the crowd is */
  soundCrowd: 'off' | 'quiet' | 'normal' | 'loud';
  /** the arena organ at stoppages and after home goals */
  soundOrgan: boolean;
  /** a played match: the clock while one side is short-handed — like the period, real time, or real time ×2 / ×4 */
  playPenaltyClock: PenaltyClock;
  /** the music of the menus (synthesized, not in the match screens): off / quiet / normal */
  /** its volume 0…1 (a slider; 0 — off). Older saves had 'off' | 'quiet' | 'normal' (see sanitizeSettings) */
  musicVolume: number;
  /** the soft clicks of the interface's buttons, tabs and switches (not the match controls) */
  uiSounds: boolean;
  /** a played match: the keys and gamepad buttons rebound by the player */
  controls: Controls;
};

const KEY = 'khl.settings';
const coarse = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

export function defaultSettings(): Settings {
  return {
    showFps: false, replay3d: true, autoReplay: 'all', replayQuality: 'auto', replaySpeed: 1, replayCamera: 'auto', replayPrewarm: true,
    videoHeight: coarse() ? 720 : 1080, videoFps: 30, videoSlowmo: true, videoGraphics: true, videoQuality: 'view',
    matchSpeed: 2, matchRink2d: true, matchView: '3d', matchCamera: 'broadcast', matchZoom: 1, matchMinimap: true, matchIntro: true, matchReplays: true, matchOutro: true, matchAdvice: true, simOpenReport: true, simConfirm: true,
    playPeriod: 5, playDifficulty: 'pro', playAutoSwitch: true, playTouch: 'auto', playPenaltyClock: 'period',
    touchSize: 1, touchAlpha: 'normal', touchLefty: false, touchStick: 'float', touchSkill: true, touchHaptics: true, touchShiftX: 0, touchShiftY: 0,
    sound: true, soundVolume: .8, soundCrowd: 'normal', soundOrgan: true,
    musicVolume: .6, uiSounds: true,
    controls: {},
  };
}

/** Bindings as stored: names of letters only, short lists of key codes / button indices (anything else dropped). */
export function sanitizeControls(raw: unknown): Controls {
  if (!raw || typeof raw !== 'object') return {};
  const r = raw as Record<string, unknown>;
  const out: Controls = {};
  const map = <V,>(m: unknown, ok: (v: unknown) => v is V): Record<string, V[]> | undefined => {
    if (!m || typeof m !== 'object' || Array.isArray(m)) return undefined;
    const o: Record<string, V[]> = {};
    for (const [k, v] of Object.entries(m as Record<string, unknown>)) if (/^[A-Za-z0-9]{1,20}$/.test(k) && Array.isArray(v) && v.length <= 3 && v.every(ok)) o[k] = [...new Set(v)] as V[];
    return Object.keys(o).length ? o : undefined;
  };
  const keys = map(r.keys, (v): v is string => typeof v === 'string' && /^[A-Za-z0-9]{1,24}$/.test(v));
  const pad = map(r.pad, (v): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 20);
  if (keys) out.keys = Object.fromEntries(Object.keys(keys).sort().map(k => [k, keys[k]]));
  if (pad) out.pad = Object.fromEntries(Object.keys(pad).sort().map(k => [k, pad[k]]));
  return out;
}

const CAMS: ReplayCamera[] = ['auto', 'broadcast', 'ice', 'net', 'goal', 'chase', 'end', 'sky', 'stands', 'corner', 'overhead', 'blue', 'rail', 'puck'];
export const REPLAY_SPEEDS = [.25, .5, .75, 1, 1.5, 2];
export const MATCH_ZOOMS = [.7, .85, 1, 1.2, 1.45];
/** a volume slider's value: 0…1 in steps of 5% (anything else — the default) */
const volume = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(1, Math.max(0, v)) * 20) / 20 : d);
/** the menu music's volume of an older save («Выкл / Тихо / Обычно») */
const OLD_MUSIC: Record<string, number> = { off: 0, quiet: .35, normal: .6 };
export const TOUCH_SIZES = [.8, 1, 1.2, 1.4] as const;
/** How far the on-screen buttons can be moved in from their corner, px. */
export const TOUCH_SHIFT = { x: 160, y: 140 } as const;
/** The on-screen controls' own settings (the «Сенсорный экран» tab puts them back together). */
export const TOUCH_KEYS = ['touchSize', 'touchAlpha', 'touchLefty', 'touchStick', 'touchSkill', 'touchHaptics', 'touchShiftX', 'touchShiftY'] as const;

/** Keeps only known keys with valid values (anything else falls back to the default). */
export function sanitizeSettings(raw: unknown): Settings {
  const d = defaultSettings();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Record<string, unknown>;
  const bool = (k: keyof Settings) => (typeof r[k] === 'boolean' ? (r[k] as boolean) : (d[k] as boolean));
  const one = <V,>(k: keyof Settings, list: readonly V[]) => (list.includes(r[k] as V) ? (r[k] as V) : (d[k] as V));
  const px = (k: keyof Settings, max: number) => (typeof r[k] === 'number' && Number.isFinite(r[k]) ? Math.round(Math.min(max, Math.max(0, r[k] as number))) : (d[k] as number));
  return {
    replay3d: bool('replay3d'), autoReplay: one('autoReplay', ['all', 'mine', 'off'] as const),
    replayQuality: one('replayQuality', ['auto', 'standard', 'high', 'ultra'] as const), replaySpeed: one('replaySpeed', REPLAY_SPEEDS),
    replayCamera: one('replayCamera', CAMS), replayPrewarm: bool('replayPrewarm'),
    videoHeight: one('videoHeight', [720, 1080] as const), videoFps: one('videoFps', [30, 60] as const),
    videoSlowmo: bool('videoSlowmo'), videoGraphics: bool('videoGraphics'), videoQuality: one('videoQuality', ['fast', 'view'] as const),
    showFps: bool('showFps'), matchSpeed: one('matchSpeed', [1, 2, 4] as const), matchRink2d: bool('matchRink2d'), matchView: one('matchView', ['2d', '3d'] as const), matchCamera: one('matchCamera', ['broadcast', 'high', 'ice', 'end', 'overhead', 'dynamic', 'zone', 'vertical'] as const), matchZoom: one('matchZoom', MATCH_ZOOMS), matchMinimap: bool('matchMinimap'), matchIntro: bool('matchIntro'), matchReplays: bool('matchReplays'), matchOutro: bool('matchOutro'), matchAdvice: bool('matchAdvice'), simOpenReport: bool('simOpenReport'), simConfirm: bool('simConfirm'),
    playPeriod: one('playPeriod', [3, 5, 8, 12, 20] as const), playDifficulty: one('playDifficulty', ['rookie', 'pro', 'star'] as const), playAutoSwitch: bool('playAutoSwitch'), playTouch: one('playTouch', ['auto', 'on', 'off'] as const),
    touchSize: one('touchSize', TOUCH_SIZES), touchAlpha: one('touchAlpha', ['faint', 'normal', 'solid'] as const), touchLefty: bool('touchLefty'),
    touchStick: one('touchStick', ['float', 'fixed'] as const), touchSkill: bool('touchSkill'), touchHaptics: bool('touchHaptics'),
    touchShiftX: px('touchShiftX', TOUCH_SHIFT.x), touchShiftY: px('touchShiftY', TOUCH_SHIFT.y), playPenaltyClock: one('playPenaltyClock', ['period', 'real', 2, 4] as const),
    sound: bool('sound'), soundVolume: volume(r.soundVolume, d.soundVolume), soundCrowd: one('soundCrowd', ['off', 'quiet', 'normal', 'loud'] as const), soundOrgan: bool('soundOrgan'),
    musicVolume: typeof r.musicVolume === 'number' ? volume(r.musicVolume, d.musicVolume) : typeof r.menuMusic === 'string' && r.menuMusic in OLD_MUSIC ? OLD_MUSIC[r.menuMusic] : d.musicVolume,
    uiSounds: bool('uiSounds'),
    controls: sanitizeControls(r.controls),
  };
}

function load(): Settings {
  try {
    const text = localStorage.getItem(KEY);
    if (text) return sanitizeSettings(JSON.parse(text));
    // Before the settings screen the replay remembered only its picture quality.
    const legacy = localStorage.getItem('khl.replayQuality');
    if (legacy) return sanitizeSettings({ replayQuality: legacy });
  } catch { /* private mode / broken JSON */ }
  return defaultSettings();
}

let current: Settings | null = null;
const listeners = new Set<() => void>();

export function getSettings(): Settings {
  if (!current) current = load();
  return current;
}

export function setSettings(patch: Partial<Settings>) {
  const next = sanitizeSettings({ ...getSettings(), ...patch });
  if (JSON.stringify(next) === JSON.stringify(current)) return;
  current = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode: kept for this session */ }
  listeners.forEach(l => l());
}

export function resetSettings() {
  try { localStorage.removeItem(KEY); localStorage.removeItem('khl.replayQuality'); } catch { /* private mode */ }
  current = defaultSettings();
  listeners.forEach(l => l());
}

export function subscribeSettings(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; }

export function useSettings(): Settings {
  return useSyncExternalStore(subscribeSettings, getSettings, getSettings);
}

/** Whether a goal should open its replay by itself in a live match. */
export function autoReplayFor(s: Settings, scoringTeam: string | null | undefined, userTeam: string): boolean {
  return s.autoReplay === 'all' || (s.autoReplay === 'mine' && scoringTeam === userTeam);
}
