import type { ReleaseKind } from './replayMotion';

/** Authored technique, not IK limits. All vectors are in a right-shot character
 * frame (+x left, +y up, +z forward); PlayerFigure mirrors them once for lefties.
 * Distances suit this stylised rig, not universal coaching measurements. */
export type StickGripType = 'carry' | 'stickhandling' | 'wristShot' | 'snapShot' | 'slapShot'
  | 'protection' | 'receiving' | 'backhand' | 'pass' | 'saucer' | 'tip' | 'faceoff' | 'pokeCheck' | 'oneHanded';
type V3 = readonly [number, number, number];
export type StickGripProfile = {
  readonly gap: number;
  /** Offset from the action's authored upper-hand target, before IK. */
  readonly topOffset: V3;
  readonly topPole: V3;
  readonly lowPole: V3;
  /** Lower hand closes loosely when handling, firmly when loading a shot. */
  readonly lowerWrap: number;
  /** How strongly presentation preserves the authored spacing while still sliding for reach. */
  readonly guidance: number;
  /** Palm roll bias about canonical shaft direction, mirrored once by the rig. The
   * base wrap turns each hand round the shaft to its side of the hold — the lower
   * hand under the shaft (wraps from below), the upper hand over the top-outer
   * face — and the per-action deltas keep the small technique variations. */
  readonly topRoll: number; readonly lowRoll: number;
};
/** Reach/safety envelope, NOT the desired gap for every action. */
export const GRIP_LIMITS = { near: .16, far: .5 } as const;
/** The wrap itself: radians of roll about the shaft, before the rig's hand/shot
 * mirroring. Negative turns the hand the way that puts its palm onto its side of
 * the stick (measured from the shaft-aligned grip: the lower hand ends palm-up
 * under the stick, the upper hand palm-down over the top-outer face). The grab
 * hand (the right one for a right shot) closes from below; the other hand closes
 * over the top-outer face. */
export const WRAP_TOP = -.3, WRAP_LOW = -.3;
const carry: StickGripProfile = { gap: .36, topOffset: [0, 0, 0], topPole: [1, -.6, -.6], lowPole: [-1, -.8, -.3], lowerWrap: 1, guidance: .75, topRoll: WRAP_TOP, lowRoll: WRAP_LOW };
export const STICK_GRIPS: Readonly<Record<StickGripType, StickGripProfile>> = {
  carry,
  stickhandling: { ...carry, topRoll: WRAP_TOP + .045, lowRoll: WRAP_LOW - .025, gap: .34, lowPole: [-1, -.72, -.36], lowerWrap: .94 },
  wristShot: { ...carry, topRoll: WRAP_TOP - .035, lowRoll: WRAP_LOW + .025, gap: .4, guidance: .7, topPole: [1, -.55, -.62], lowPole: [-1, -.68, -.22] },
  snapShot: { ...carry, topRoll: WRAP_TOP - .025, lowRoll: WRAP_LOW + .02, gap: .4, guidance: .7, topPole: [1, -.56, -.6], lowPole: [-1, -.66, -.24] },
  slapShot: { ...carry, topRoll: WRAP_TOP + .025, lowRoll: WRAP_LOW - .035, gap: .45, topPole: [1, -.45, -.65], lowPole: [-1, -.55, -.18] },
  // Same hands stay on the stick. Backhand reverses the sweep, not handedness.
  backhand: { ...carry, topRoll: WRAP_TOP + .04, lowRoll: WRAP_LOW - .04, gap: .36, topPole: [1, -.61, -.59], lowPole: [-1, -.79, -.31] },
  protection: { ...carry, gap: .36, guidance: .6, topOffset: [0, 0, .02], topPole: [1, -.48, -.7], lowPole: [-1, -.62, -.4], topRoll: WRAP_TOP + .025, lowRoll: WRAP_LOW - .035 },
  receiving: { ...carry, gap: .32, guidance: .4, lowerWrap: .96, topOffset: [0, -.01, -.025], topPole: [1, -.65, -.52], lowPole: [-1, -.72, -.38], topRoll: WRAP_TOP - .02, lowRoll: WRAP_LOW + .025 },
  pass: { ...carry, gap: .35, guidance: .4, lowPole: [-1, -.76, -.28] },
  saucer: { ...carry, lowPole: [-1, -.74, -.26] },
  tip: { ...carry, lowPole: [-1, -.75, -.3] },
  faceoff: { ...carry, topRoll: WRAP_TOP - .02, lowRoll: WRAP_LOW + .02, gap: .44, guidance: 1, topPole: [1, -.65, -.55], lowPole: [-1, -.85, -.2] },
  pokeCheck: { ...carry, gap: .24, topOffset: [0, 0, .02], lowPole: [-1, -.6, -.35], lowerWrap: .85 },
  // The free hand is positioned by the existing priority-based arm requests.
  oneHanded: { ...carry, lowerWrap: 0 },
};
const unit = (x: number) => Math.max(0, Math.min(1, x));
const mix = (a: number, b: number, w: number) => a + (b - a) * w;
const mixV = (a: V3, b: V3, w: number): V3 => a.map((v, i) => mix(v, b[i], w)) as [number, number, number];
const releaseProfile: Record<ReleaseKind, StickGripType> = {
  wrist: 'wristShot', snap: 'snapShot', slap: 'slapShot', backhand: 'backhand', pass: 'pass', saucer: 'saucer', tip: 'tip',
};
export type StickGripInput = {
  kind?: ReleaseKind;
  /** Already eased action envelopes (0..1), not discrete animation IDs. */
  load?: number; follow?: number; handling?: number; protection?: number; receiving?: number; faceoff?: number; poke?: number; oneHanded?: number;
};
/** Stateless technique mixer. Its callers own time, rewind and pause semantics.
 * Never filter the puck or replace hard collision/reach constraints here. */
export function sampleStickGrip(input: StickGripInput = {}): StickGripProfile {
  let out = { ...carry };
  const blend = (type: StickGripType, amount: number) => {
    const w = unit(amount), p = STICK_GRIPS[type];
    if (w <= 0) return;
    if (w === 1) { out = { ...p }; return; }
    out = { gap: mix(out.gap, p.gap, w), topOffset: mixV(out.topOffset, p.topOffset, w),
      topPole: mixV(out.topPole, p.topPole, w), lowPole: mixV(out.lowPole, p.lowPole, w), lowerWrap: mix(out.lowerWrap, p.lowerWrap, w), guidance: mix(out.guidance, p.guidance, w), topRoll: mix(out.topRoll, p.topRoll, w), lowRoll: mix(out.lowRoll, p.lowRoll, w) };
  };
  const action = unit(Math.max(input.load ?? 0, (input.follow ?? 0) * .5));
  blend('stickhandling', (input.handling ?? 0) * (1 - action));
  blend('protection', (input.protection ?? 0) * (1 - action));
  blend('receiving', (input.receiving ?? 0) * (1 - action));
  const supportGuidance = out.guidance;
  if (input.kind) {
    blend(releaseProfile[input.kind], action);
    // Continuous even at the first/last epsilon of a release. Preserve a
    // supported carry grip instead of multiplying ALL guidance by shot load.
    out.guidance = mix(supportGuidance, STICK_GRIPS[releaseProfile[input.kind]].guidance * unit(input.load ?? 0), action);
  }
  // Preserve a loaded grip, but let the lower hand slide freely through the
  // fast release rather than dragging a wide, unreachable contact behind it.
  blend('pokeCheck', input.poke ?? 0);
  blend('faceoff', input.faceoff ?? 0);
  blend('oneHanded', input.oneHanded ?? 0);
  return out;
}

/** Visual protection for a carrier under pressure, when no explicit action owns
 * the stance. Pure geometry, not a new puck/AI decision. */
export function pressureProtection(threat: { x: number; z: number } | null): number {
  if (!threat) return 0;
  const t = unit((Math.hypot(threat.x, threat.z) - 1.1) / 1.4);
  return 1 - t * t * (3 - 2 * t);
}

/** Stable draw-side choice toward the nearer boards. This is presentation
 * technique, not a change to faceoff odds or the authoritative puck. */
export function drawTechnique(hand: 'L' | 'R', dotY: number, side: 0 | 1): 'forehand' | 'backhand' {
  const nearBoard = dotY >= 50 ? 1 : -1;
  return nearBoard * (hand === 'R' ? 1 : -1) * (side === 0 ? 1 : -1) > 0 ? 'forehand' : 'backhand';
}
