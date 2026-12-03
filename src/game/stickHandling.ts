/** Shared stick geometry for the played and watched rinks. Metres in the skater's
 * frame: forward along his facing, lateral along (-sin(facing), cos(facing)).
 * That lateral axis is -x in PlayerFigure's character frame. */
export const CARRY_REACH = 1.21;
export const FOREHAND_OFFSET = .42;
export interface StickOffset { forward: number; lateral: number }
export type StickDeke = 'side' | 'toe' | 'between' | 'spin' | 'fake';
const clamp01 = (u: number) => Math.max(0, Math.min(1, u));
const smooth = (u: number) => { const t = clamp01(u); return t * t * (3 - 2 * t); };

export function carryOffset(hand: 1 | -1, time: number, speed: number, phase = 0): StickOffset {
  // Small touches on the forehand, not compulsory full-width pendulum sweeps.
  const touch = Math.sin(time * 4.8 + phase) * .09 * Math.min(1, Math.max(.2, speed / 4));
  return { forward: CARRY_REACH, lateral: hand * FOREHAND_OFFSET + touch };
}

export function bladePoint(x: number, y: number, facing: number, forward: number, lateral: number) {
  const c = Math.cos(facing), s = Math.sin(facing);
  return { x: x + c * forward - s * lateral, y: y + s * forward + c * lateral };
}

/** Inverse of bladePoint: capture a held blade before starting an action, even
 * when the player has manually carried it onto his backhand. */
export function bladeOffset(x: number, y: number, facing: number, blade: { x: number; y: number }): StickOffset {
  const dx = blade.x - x, dy = blade.y - y, c = Math.cos(facing), s = Math.sin(facing);
  return { forward: dx * c + dy * s, lateral: -dx * s + dy * c };
}

/** Neutral skill-stick input returns to the forehand; both full-side inputs still
 * reach the requested side. This is continuous through neutral for either hand. */
export function handledOffset(hand: 1 | -1, lateral: number, wide = false) {
  const u = Math.max(-1, Math.min(1, lateral));
  return hand * FOREHAND_OFFSET * (1 - Math.abs(u)) + u * (wide ? .72 : .65);
}

/** Pull the actual held puck into the load, rather than teleporting it half a
 * metre toward the skates as soon as the shot/pass button is pressed. */
export function windupOffset(from: StickOffset, elapsed: number, what: 'shot' | 'pass', hand: 1 | -1): StickOffset {
  const u = smooth(elapsed / (what === 'shot' ? .12 : .14));
  return { forward: from.forward + ((what === 'shot' ? .5 : .6) - from.forward) * u,
    lateral: from.lateral + (hand * FOREHAND_OFFSET - from.lateral) * u };
}

/** Deke paths join the current carry at BOTH ends, with zero extra endpoint
 * velocity. Peaks stay distinct (toe drag, through the skates, protected spin).
 * `from` lets a move begin on the backhand without snapping to the forehand. */
export function dekeOffset(carry: StickOffset, kind: StickDeke, progress: number, side: 1 | -1, from: StickOffset = carry): StickOffset & { turn: number } {
  const u = clamp01(progress), bell = Math.sin(Math.PI * u) * smooth(Math.min(u, 1 - u) / .2);
  const entry = 1 - smooth(u / .25);
  const base = { forward: carry.forward + (from.forward - carry.forward) * entry,
    lateral: carry.lateral + (from.lateral - carry.lateral) * entry };
  let forward = base.forward, lateral = base.lateral, turn = 0;
  if (kind === 'side') lateral += (side * .55 - lateral) * bell;
  else if (kind === 'toe') { forward += (.3 - forward) * bell; lateral += (side * .6 - lateral) * bell; }
  else if (kind === 'between') { forward += (-.33 - forward) * bell; lateral = lateral * (1 - bell) + side * .35 * Math.sin(2 * Math.PI * u) * bell; }
  else {
    // A spin's puck stays tucked in while the body turns, instead of describing
    // a full stick-length circle through the nearest defender.
    const tuck = smooth(Math.min(u, 1 - u) / .2);
    forward += ((kind === 'spin' ? .62 : .5) - forward) * tuck;
    lateral *= 1 - tuck;
    if (kind === 'spin') turn = side * Math.PI * 2 * smooth(u);
  }
  return { forward, lateral, turn };
}
