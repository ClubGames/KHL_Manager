/** Shared stick geometry for the played and watched rinks. Metres in the skater's
 * frame: forward along his facing, lateral along (-sin(facing), cos(facing)).
 * That lateral axis is -x in PlayerFigure's character frame. */
export const CARRY_REACH = 1.05;
export const FOREHAND_OFFSET = .42;

export function carryOffset(hand: 1 | -1, time: number, speed: number, phase = 0) {
  // Small touches on the forehand, not compulsory full-width pendulum sweeps.
  const touch = Math.sin(time * 4.8 + phase) * .09 * Math.min(1, Math.max(.2, speed / 4));
  return { forward: CARRY_REACH, lateral: hand * FOREHAND_OFFSET + touch };
}

export function bladePoint(x: number, y: number, facing: number, forward: number, lateral: number) {
  const c = Math.cos(facing), s = Math.sin(facing);
  return { x: x + c * forward - s * lateral, y: y + s * forward + c * lateral };
}

/** Neutral skill-stick input returns to the forehand; both full-side inputs still
 * reach the requested side. This is continuous through neutral for either hand. */
export function handledOffset(hand: 1 | -1, lateral: number, wide = false) {
  const u = Math.max(-1, Math.min(1, lateral));
  return hand * FOREHAND_OFFSET * (1 - Math.abs(u)) + u * (wide ? .72 : .65);
}
