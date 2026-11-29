import * as T from 'three';

/**
 * A skater going down in the 3D match (the rink's `fall` 0…1: tipping over, on the ice, getting up — one number from
 * the engine): the whole body tipped over about his skates the way he falls, like a body that falls rather than is
 * turned — slow at first, faster and faster until he hits the ice, a little rebound off it — and laid on the ice:
 * whatever part of him is lowest rests on it, nothing of him under it.
 *
 * The figure faces the group's +x (its root is turned a quarter round: replayCache), so falling forward or back is a
 * turn about the group's z axis and over onto his side one about its x axis (a turn about x would roll him sideways).
 */
export type FallKind = 'back' | 'front' | 'side';

/** One fall followed from frame to frame (per skater). */
export interface FallTrack {
  /** the last frame's fall value, its highest so far */
  prev: number; peak: number;
  /** when it began, when he hit the ice (−1: not yet) */
  t0: number; land: number;
  /** 0…1 from the fall itself: how this one looks (which leg flies up, how far an arm goes) */
  seed: number;
  /** the height his group rested at in the last frame (the contact with the ice) */
  y: number;
}
/** Where a fall is now. */
export interface FallState {
  /** going over 0…1 (1: down) — then the way back up */
  tip: number;
  /** getting up 0…1 (0 while still going down or lying) */
  up: number;
  /** the rebound off the ice: a decaying swing, + = bouncing back up */
  impact: number;
  /** 0…1 over the half second after he hits the ice: the limbs coming to rest */
  settle: number;
  seed: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (v: number) => { const t = clamp01(v); return t * t * (3 - 2 * t); };
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return ((h >>> 0) % 10007) / 10007; };

/** Follows one skater's fall: a new track when he starts going down; the phase it is in now. */
export function trackFall(tr: FallTrack | undefined, fall: number, tau: number, key: string): { track: FallTrack | undefined; st: FallState } {
  if (fall <= 0) return { track: undefined, st: { tip: 0, up: 0, impact: 0, settle: 0, seed: tr?.seed ?? 0 } };
  if (!tr || tr.prev <= 0 || (fall > tr.prev + .02 && tr.peak > tr.prev + .3)) tr = { prev: 0, peak: 0, t0: tau, land: -1, seed: hash(`${key}:${Math.round(tau * 10)}`), y: 0 };
  tr.peak = Math.max(tr.peak, fall);
  const rising = fall >= tr.prev - 1e-4;
  // down: all the way over, or it has stopped going further (a short fall)
  if (tr.land < 0 && (fall >= .995 || (!rising && tr.peak > .5))) tr.land = tau;
  tr.prev = fall;
  const up = tr.land >= 0 && fall < tr.peak - .01 ? clamp01(1 - fall / tr.peak) : 0;
  const dt = tr.land >= 0 ? tau - tr.land : -1;
  const impact = dt >= 0 && up === 0 ? Math.exp(-dt * 7) * Math.sin(dt * 25) : 0;
  return { track: tr, st: { tip: fall, up, impact, settle: dt >= 0 ? smooth(dt / .5) : 0, seed: tr.seed } };
}

/**
 * How far over he is: forward (+) / back (−) and onto his right (+) / left (−) side (rad), and how far the body's middle
 * lies from his skates (m, along his facing and to his right — the 2D man is the middle of the body on the ice).
 * A dive (`dive`): laid out on purpose, flat along the way he slides — not a fall.
 */
export function fallTilt(kind: FallKind, side: 1 | -1, fall: number, st: FallState, dive = false): { pitch: number; roll: number; fwd: number; right: number } {
  if (fall <= 0) return { pitch: 0, roll: 0, fwd: 0, right: 0 };
  if (dive) { const p = fall * 1.45; return { pitch: p, roll: 0, fwd: -.85 * fall, right: 0 }; }
  // going over: a body falling — slow at first, still moving fast when it hits; getting up: under control
  const g = st.up > 0 ? smooth(fall) : fall * fall * (1.6 - .6 * fall);
  const bounce = .1 * st.impact, s = st.seed - .5;
  let pitch = 0, roll = 0;
  if (kind === 'front') { pitch = 1.42 * g - bounce; roll = s * .3 * g; }
  else if (kind === 'back') { pitch = -1.4 * g + bounce; roll = s * .35 * g; }
  else { roll = side * (1.32 * g - bounce); pitch = -(.18 + .2 * st.seed) * g; }
  // the body's middle: half his length out from the skates the way he lies
  return { pitch, roll, fwd: -.55 * Math.sin(pitch), right: -.55 * Math.sin(roll) };
}

/** Tips the group over (YXZ: the facing first, then onto his side, then forward / back) and moves it by the body's middle. */
export function tiltGroup(group: T.Object3D, heading: number, tilt: { pitch: number; roll: number; fwd: number; right: number }) {
  group.rotation.order = 'YXZ';
  group.rotation.set(tilt.roll, heading, -tilt.pitch);
  const c = Math.cos(heading), s = Math.sin(heading);
  // (facing (cos h, −sin h) on the ice; his right (sin h, cos h))
  group.position.x += c * tilt.fwd + s * tilt.right;
  group.position.z += -s * tilt.fwd + c * tilt.right;
}

/**
 * After the pose: on the ice. `gap` is how far his lowest part is above where it rests on the ice (negative: into it —
 * see PlayerFigure.iceGap). Down, he lies on the ice; tipping over, the skates are still on it (the height eases in with
 * the fall); never anything of him under it. Returns the group's height (kept in the track for the next frame).
 */
export function restOnIce(group: T.Object3D, gap: number, fall: number, st: FallState, dive = false): number {
  const y = group.position.y, contact = y - gap;
  const w = dive ? 1 : smooth(fall * 1.4);
  const rest = Math.max(contact * w, contact);
  group.position.y = rest + .045 * Math.max(0, st.impact);
  return rest;
}
