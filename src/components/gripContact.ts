import { Quaternion, Vector3 } from 'three';
import { armBend, segmentGap, segmentDistance, type Capsule } from './limbClearance';
import { GRIP_LIMITS as GRIP } from './stickGrip';

/** Radians, measured from the forearm into the metacarpal/palm landmark.
 * Pronation about that direction is independent and still profile-driven. */
export const GRIP_WRIST = { preferred: 1.1, limit: 1.45, refine: 1.35, steer: .08 } as const;

export type GripArm = { shoulder: Vector3; wrist: Vector3; offset: Vector3; min: number; max: number; a: number; b: number; elbow: Vector3; orientation: Quaternion; axis: Vector3;
  /** Authored roll about the shaft (radians): the per-hand wrap cue — the lower hand
   * rolls under the stick, the upper hand over the top-outer face. The roll target and
   * the wrist cone both measure against it, so the displayed glove follows the cue
   * while the elbow is still free to keep the metacarpal inside the wrist's cone. */
  wrapBias?: number };

/** Solve a common rigid grip, not two independent wrist targets. Translation
 * and axial sliding preserve both palm contacts while satisfying reach/body
 * constraints. Does not touch bones or temporal state. */
export function fitGripContact(topIn: Vector3, direction: Vector3, gapIn: number, chokeIn: number,
  length: number, arms: readonly [GripArm, GripArm], body: readonly Capsule[], obstacles: readonly Capsule[], gapBounds: readonly [number, number] = [GRIP.near, GRIP.far]) {
  const top = topIn.clone(), dir = direction.clone().normalize();
  // Leave the top fingers below the flared knob, including wrist roll.
  let gap = Math.max(gapBounds[0], Math.min(gapBounds[1], gapIn)), choke = Math.min(chokeIn, length - .11);
  const wrist = (side: number) => top.clone().addScaledVector(dir, side ? -gap : 0).sub(arms[side].offset);
  for (let iteration = 0; iteration < 32; iteration++) {
    const before = top.clone(), gapBefore = gap;
    // Sliding along the same rod is cheap, unlike pulling the wrist radially
    // away from it. Choose the closest reachable axial point first.
    const c = top.clone().sub(arms[1].offset).sub(arms[1].shoulder), axial = c.dot(dir);
    const radial = Math.sqrt(Math.max(0, arms[1].max ** 2 - (c.lengthSq() - axial * axial)));
    const lo = Math.max(gapBounds[0], axial - radial), hi = Math.min(gapBounds[1], axial + radial);
    if (lo <= hi) gap = Math.max(lo, Math.min(hi, gap));
    for (const side of [0, 1]) {
      const arm = arms[side], w = wrist(side), delta = w.clone().sub(arm.shoulder), distance = delta.length();
      if (distance > arm.max) top.addScaledVector(delta, (arm.max - distance) / distance);
      if (distance < arm.min && distance > 1e-8) top.addScaledVector(delta, (arm.min - distance) / distance);
      for (const [a, b, radius] of body) for (const palm of [false, true]) {
        const p = palm ? top.clone().addScaledVector(dir, side ? -gap : 0) : wrist(side);
        const hit = segmentGap(p, p, a, b), need = radius + (palm ? .052 : .057) - hit.distance;
        if (need > 0) {
          const centre = p.clone().sub(hit.push);
          const front = centre.z + Math.sqrt(Math.max(0, (radius + (palm ? .053 : .058)) ** 2 - (p.x - centre.x) ** 2 - (p.y - centre.y) ** 2));
          top.z += Math.max(0, front - p.z);
        }
      }
    }
    if (dir.y > .01) choke = Math.min(choke, Math.max(.1, (top.y - .002) / dir.y));
    const base = top.clone().addScaledVector(dir, -choke), end = base.clone().addScaledVector(dir, length);
    for (const [a, b, radius] of obstacles) {
      const hit = segmentGap(base, end, a, b), need = radius + .027 - hit.distance;
      if (need <= 0) continue;
      const push = hit.push.normalize(); if (push.lengthSq() < .1) push.set(0, 0, 1);
      top.addScaledVector(push, need + .001);
    }
    const floor = Math.min(top.y - choke * dir.y, top.y + (length - choke) * dir.y);
    if (floor < .002) top.y += .002 - floor;
    if (top.distanceToSquared(before) < 1e-12 && Math.abs(gap - gapBefore) < 1e-6) break;
  }
  const low = top.clone().addScaledVector(dir, -gap), base = top.clone().addScaledVector(dir, -choke), end = base.clone().addScaledVector(dir, length);
  let error = 0;
  for (const side of [0, 1]) {
    const d = wrist(side).distanceTo(arms[side].shoulder);
    error = Math.max(error, d - arms[side].max, arms[side].min - d);
  }
  for (const [a, b, r] of obstacles) error = Math.max(error, r + .025 - segmentDistance(base, end, a, b));
  return { top, low, base, dir, gap, choke, error };
}

/** Last displayed common grip; kept in character space across mirrored/world-transformed rigs. */
export type GripContactFrame = { top: Vector3; dir: Vector3; gap: number; wrists: Vector3[]; elbows: Vector3[]; orientations: Quaternion[] };
type ContactInput = {
  /** Stance-specific floor; applied inside the same temporal sliding bounds. */
  minimumGap?: number;
  top: Vector3; dir: Vector3; gap: number; choke: number; length: number;
  arms: readonly [GripArm, GripArm]; body: readonly Capsule[]; obstacles: readonly Capsule[];
  previous: GripContactFrame | null; previousPoles: (Vector3 | null | undefined)[]; dt: number; planted?: number;
};

/** Parallel-transport the displayed glove channel with the common rod. Roll
 * toward the authored palm cue around that axis, bounded independently. A
 * ±axis sign is chosen from the last DISPLAYED glove, never the reset T-pose.
 */
function orientArm(arm: GripArm, aim: Vector3, previous: Quaternion | undefined, dt: number) {
  const localAxis = arm.axis.clone().applyQuaternion(arm.orientation.clone().invert());
  const old = previous && dt > 0 ? previous : arm.orientation;
  const oldAxis = localAxis.clone().applyQuaternion(old), targetAxis = aim.clone().multiplyScalar(oldAxis.dot(aim) < 0 ? -1 : 1);
  const base = new Quaternion().setFromUnitVectors(oldAxis, targetAxis).multiply(old);
  const authored = new Quaternion().setFromUnitVectors(arm.axis, targetAxis).multiply(arm.orientation);
  // Channel alignment alone leaves roll unspecified and can turn the palm
  // backwards over the forearm. Choose the closest roll whose metacarpal
  // direction lies in the wrist cone; this rotates the OFFSET as well, so the
  // coupled IK (not a cosmetic glove transform) owns the resulting contact.
  const correction0 = authored.clone().multiply(arm.orientation.clone().invert());
  const palm = arm.offset.clone().applyQuaternion(correction0).normalize();
  const approach = arm.wrist.clone().sub(arm.elbow).normalize();
  const project = (v: Vector3) => v.clone().addScaledVector(targetAxis, -v.dot(targetAxis));
  const from = project(palm), to = project(approach), conditioning = from.length() * to.length();
  if (conditioning > .02) {
    // The authored wrap turns the roll target round the shaft: the hand follows its
    // own side of the hold (bottom under, top over the outer face) instead of the
    // forearm's line alone, while the cone below still bounds the wrist against it.
    if (arm.wrapBias) to.applyAxisAngle(targetAxis, arm.wrapBias);
    const angle = Math.atan2(targetAxis.dot(from.clone().cross(to)), from.dot(to));
    const axial = palm.dot(targetAxis) * approach.dot(targetAxis);
    const tolerance = Math.acos(Math.max(-1, Math.min(1, (Math.cos(GRIP_WRIST.preferred) - axial) / conditioning)));
    const roll = Math.sign(angle) * Math.max(0, Math.abs(angle) - tolerance);
    authored.premultiply(new Quaternion().setFromAxisAngle(targetAxis, roll));
  }
  const relative = authored.clone().multiply(base.clone().invert());
  if (relative.w < 0) relative.set(-relative.x, -relative.y, -relative.z, -relative.w);
  const roll = 2 * Math.atan2(new Vector3(relative.x, relative.y, relative.z).dot(targetAxis), relative.w);
  const angle = dt > 0 && previous ? Math.max(-8 * dt, Math.min(8 * dt, roll)) : roll;
  const orientation = new Quaternion().setFromAxisAngle(targetAxis, angle).multiply(base).normalize();
  const correction = orientation.clone().multiply(arm.orientation.clone().invert());
  return { ...arm, orientation, axis: targetAxis, offset: arm.offset.clone().applyQuaternion(correction) };
}

/** A small, deterministic line search of a COMMON rigid pose. Slow the desired
 * pose when a hand or elbow cannot follow safely; never repair contact by an
 * unbounded post-filter wrist snap. Proximal sleeve overlap and forearm contact
 * use separate envelopes, matching the existing padded-body checks. */
export function solveGripContact(input: ContactInput) {
  const { top, dir: direction, arms: rawArms, body: caps, obstacles: stickCaps, previous, previousPoles, dt, choke: t, length } = input;
  const desiredGap = Math.max(GRIP.near, Math.min(GRIP.far, input.gap));
  const minGap = Math.max(GRIP.near + (.30 - GRIP.near) * (input.planted ?? 0), input.minimumGap ?? GRIP.near);
  // A newly wider ready/draw target must not jump over the previous gap's
  // per-frame upper bound: that inverted interval snapped wrists on entry.
  const bounds: [number, number] = previous && dt > 0
    ? [Math.max(Math.min(minGap, previous.gap + 1.6 * dt), previous.gap - 1.6 * dt), Math.min(GRIP.far, previous.gap + 1.6 * dt)] : [minGap, GRIP.far];
  const alternatives = [direction];
  for (const axis of [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)])
    for (const turn of [-GRIP_WRIST.steer, GRIP_WRIST.steer]) alternatives.push(direction.clone().applyAxisAngle(axis, turn));
  let best: { fit: ReturnType<typeof fitGripContact>; targets: Vector3[]; poles: Vector3[]; orientations: Quaternion[]; cost: number; error: number } | undefined;
  for (const desired of alternatives) {
    for (const alpha of previous && dt > 0 ? [1, .875, .75, .625, .5, .375, .25, .125, 0] : [1]) {
      const at = previous && dt > 0 ? previous.top.clone().lerp(top, alpha) : top.clone();
      const aim = previous && dt > 0 ? previous.dir.clone().lerp(desired, alpha).normalize() : desired.clone();
      if (previous && dt > 0 && previous.dir.angleTo(aim) > 10 * dt) continue;
      const initial = rawArms.map((arm, i) => orientArm(arm, aim, previous?.orientations[i], dt)) as [GripArm, GripArm];
      for (let ahead = 0; ahead < 8; ahead++) {
        let data = initial;
        const origin = at.clone().add(new Vector3(0, 0, ahead * .015));
        let fit = fitGripContact(origin, aim, desiredGap, t, length, data, caps, stickCaps, bounds);
        let targets = [fit.top, fit.low].map((p, i) => p.clone().sub(data[i].offset));
        const elbows: Vector3[] = [], poles: Vector3[] = [];
        // The contact offset rotates with the wrist, and IK changes the forearm.
        // Refine these TOGETHER before accepting the candidate, never clamp a
        // displayed glove after solving the contact.
        for (let refine = 0; refine < 3; refine++) {
          for (let i = 0; i < 2; i++) {
            const d = data[i], target = targets[i];
            const preferred = d.elbow.clone().sub(d.shoulder);
            // The wrist cone may require the elbow to move too. The ideal
            // forearm continues into the metacarpals instead of folding back.
            const ideal = target.clone().addScaledVector(d.offset.clone().normalize(), -d.b).sub(d.shoulder);
            if (d.offset.angleTo(target.clone().sub(d.elbow)) > GRIP_WRIST.preferred) preferred.copy(ideal);
            const bend = armBend(d.shoulder, target, d.a, d.b, preferred, caps, previousPoles[i], 32, dt > 0 ? 12 * dt : Math.PI);
            poles[i] = bend.pole;
            const axis = target.clone().sub(d.shoulder).normalize(), distance = target.distanceTo(d.shoulder);
            const along = (d.a * d.a - d.b * d.b + distance * distance) / (2 * distance);
            const pole = bend.pole.clone().addScaledVector(axis, -bend.pole.dot(axis)).normalize();
            elbows[i] = d.shoulder.clone().addScaledVector(axis, along).addScaledVector(pole, Math.sqrt(Math.max(0, d.a * d.a - along * along)));
          }
          if (refine === 2 || data.every((d, i) => d.offset.angleTo(targets[i].clone().sub(elbows[i])) < GRIP_WRIST.refine)) break;
          data = rawArms.map((arm, i) => orientArm({ ...arm, wrist: targets[i], elbow: elbows[i] }, aim, previous?.orientations[i], dt)) as [GripArm, GripArm];
          fit = fitGripContact(origin, aim, desiredGap, t, length, data, caps, stickCaps, bounds);
          targets = [fit.top, fit.low].map((p, i) => p.clone().sub(data[i].offset));
        }
        // A planted draw owns the ice plane. Slide the rigid rod axially
        // through both palm channels instead of lifting its heel to fit a wrist.
        if (input.planted && fit.dir.y > .1) {
          const grounded = Math.min(length - .11, Math.max(.1, (fit.top.y - .002) / fit.dir.y));
          fit.choke += (grounded - fit.choke) * input.planted;
          fit.base.copy(fit.top).addScaledVector(fit.dir, -fit.choke);
        }
        let error = fit.error;
        const violation = { bend: 0, hand: 0, elbow: 0 };
        for (let i = 0; i < 2; i++) {
          const d = data[i], target = targets[i], elbow = elbows[i];
          for (const [a, b, radius] of caps) {
            violation.bend = Math.max(violation.bend,
              radius + .045 - .055 - segmentDistance(d.shoulder.clone().lerp(elbow, .55), elbow, a, b),
              radius + .045 - .035 - segmentDistance(elbow, target, a, b));
          }
          const wristBend = d.offset.angleTo(target.clone().sub(elbow));
          error = Math.max(error, violation.bend, Math.max(0, wristBend - GRIP_WRIST.limit) * .08);
          if (previous && dt > 0) {
            violation.hand = Math.max(violation.hand, target.distanceTo(previous.wrists[i]) - 4.4 * dt); error = Math.max(error, violation.hand);
            violation.elbow = Math.max(violation.elbow, elbow.distanceTo(previous.elbows[i]) - 4.4 * dt); error = Math.max(error, violation.elbow);
          }
        }
        const cost = error * 1000 + fit.top.distanceToSquared(top) + (1 - alpha) * .01 + aim.distanceToSquared(direction) * .02;
        if (!best || cost < best.cost) best = { fit, targets, poles, orientations: data.map(d => d.orientation), cost, error };
        if (error < 1e-5) break;
      }
      if (best && best.cost < .01) return best;
    }
  }
  return best;
}
