import { Vector3 } from 'three';

export type Capsule = readonly [Vector3, Vector3, number];

/** Best anatomical elbow on the two-bone IK circle, without moving the wrist. */
export function armBend(s: Vector3, hand: Vector3, a: number, b: number, pole: Vector3, caps: readonly Capsule[], previous?: Vector3 | null, steps = 32, maxPoleTurn = Math.PI) {
  const axis = hand.clone().sub(s);
  const dist = Math.max(Math.abs(a - b) + .52 * Math.min(a, b), .01, Math.min(axis.length(), (a + b) * .999));
  if (axis.lengthSq() < 1e-10) axis.set(0, -1, 0);
  axis.normalize();
  const cos = Math.max(-1, Math.min(1, (a * a + dist * dist - b * b) / (2 * a * dist)));
  const centre = s.clone().addScaledVector(axis, a * cos), radius = a * Math.sqrt(1 - cos * cos);
  const n = pole.clone().addScaledVector(axis, -pole.dot(axis));
  if (previous) {
    const transported = previous.clone().addScaledVector(axis, -previous.dot(axis));
    if (transported.lengthSq() > 1e-8) {
      const firm = Math.max(0, Math.min(1, (n.length() - .005) / .04));
      if (n.lengthSq() > 1e-8) n.normalize();
      n.multiplyScalar(firm).addScaledVector(transported.normalize(), 1 - firm);
    }
  }
  if (n.lengthSq() < 1e-8) {
    n.set(0, 0, 1).addScaledVector(axis, -axis.z);
    if (n.lengthSq() < 1e-8) n.set(1, 0, 0).addScaledVector(axis, -axis.x);
  }
  n.normalize();
  const transported = previous?.clone().addScaledVector(axis, -previous.dot(axis));
  if (transported && transported.lengthSq() > 1e-8) {
    transported.normalize();
    const angle = Math.atan2(axis.dot(transported.clone().cross(n)), transported.dot(n));
    const turn = Math.max(-maxPoleTurn, Math.min(maxPoleTurn, angle));
    n.copy(transported).multiplyScalar(Math.cos(turn)).addScaledVector(axis.clone().cross(transported), Math.sin(turn)).normalize();
  }
  const tangent = axis.clone().cross(n).normalize(), end = s.clone().addScaledVector(axis, dist);
  const penetration = (v: Vector3) => {
    const elbow = centre.clone().addScaledVector(v, radius);
    let depth = 0;
    for (const [c, d, r] of caps) {
      depth = Math.max(depth, r + .045 - segmentGap(s.clone().lerp(elbow, .55), elbow, c, d).distance);
      depth = Math.max(depth, r + .045 - segmentGap(elbow, end, c, d).distance);
    }
    return depth;
  };
  let best = n.clone(), depth = penetration(n), score = depth * 1000;
  if (depth < .001) return { pole: best, depth };
  for (let i = 1; i <= steps; i++) {
    const angle = Math.ceil(i / 2) * Math.PI * 2 / steps * (i % 2 ? 1 : -1);
    const v = n.clone().multiplyScalar(Math.cos(angle)).addScaledVector(tangent, Math.sin(angle));
    if (transported && transported.lengthSq() > 1e-8 && v.angleTo(transported) > maxPoleTurn + 1e-6) continue;
    const dep = penetration(v), cost = dep * 1000 + (1 - v.dot(n)) + (previous ? .15 * (1 - v.dot(previous)) : 0);
    if (cost < score) { score = cost; best = v; depth = dep; }
  }
  return { pole: best, depth };
}

/** Closest points on two finite segments (including parallel and zero-length segments). */
export function segmentGap(a: Vector3, b: Vector3, c: Vector3, d: Vector3) {
  const u = b.clone().sub(a), v = d.clone().sub(c), w = a.clone().sub(c);
  const uu = u.lengthSq(), vv = v.lengthSq(), uv = u.dot(v), uw = u.dot(w), vw = v.dot(w);
  const clamp = (x: number) => Math.max(0, Math.min(1, x));
  let s = 0, t = 0;
  if (uu < 1e-12) t = vv < 1e-12 ? 0 : clamp(vw / vv);
  else if (vv < 1e-12) s = clamp(-uw / uu);
  else {
    const den = uu * vv - uv * uv;
    s = den > 1e-12 ? clamp((uv * vw - uw * vv) / den) : 0;
    t = (uv * s + vw) / vv;
    if (t < 0) { t = 0; s = clamp(-uw / uu); }
    else if (t > 1) { t = 1; s = clamp((uv - uw) / uu); }
  }
  const p = a.clone().addScaledVector(u, s), q = c.clone().addScaledVector(v, t);
  return { s, t, distance: p.distanceTo(q), push: p.sub(q) };
}
