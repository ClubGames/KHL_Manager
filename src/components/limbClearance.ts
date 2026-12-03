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
  const elbow = new Vector3(), sleeve = new Vector3();
  const penetration = (v: Vector3) => {
    elbow.copy(centre).addScaledVector(v, radius);
    sleeve.copy(s).lerp(elbow, .55);
    let depth = 0;
    for (const [c, d, r] of caps) {
      depth = Math.max(depth, r + .045 - segmentDistance(sleeve, elbow, c, d));
      depth = Math.max(depth, r + .045 - segmentDistance(elbow, end, c, d));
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

const clampSegmentParameter = (x: number) => Math.max(0, Math.min(1, x));

/** Scalar closest-segment kernel. Distance-only collision searches allocate
 * nothing; callers needing a separation vector retain the segmentGap API. */
function closestSegments(a: Vector3, b: Vector3, c: Vector3, d: Vector3,
  out?: { s: number; t: number; distance: number; push: Vector3 }) {
  const ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z;
  const vx = d.x - c.x, vy = d.y - c.y, vz = d.z - c.z;
  const wx = a.x - c.x, wy = a.y - c.y, wz = a.z - c.z;
  const uu = ux * ux + uy * uy + uz * uz, vv = vx * vx + vy * vy + vz * vz;
  const uv = ux * vx + uy * vy + uz * vz, uw = ux * wx + uy * wy + uz * wz, vw = vx * wx + vy * wy + vz * wz;
  let s = 0, t = 0;
  if (uu < 1e-12) t = vv < 1e-12 ? 0 : clampSegmentParameter(vw / vv);
  else if (vv < 1e-12) s = clampSegmentParameter(-uw / uu);
  else {
    const den = uu * vv - uv * uv;
    s = den > 1e-12 ? clampSegmentParameter((uv * vw - uw * vv) / den) : 0;
    t = (uv * s + vw) / vv;
    if (t < 0) { t = 0; s = clampSegmentParameter(-uw / uu); }
    else if (t > 1) { t = 1; s = clampSegmentParameter((uv - uw) / uu); }
  }
  // Match the former vector arithmetic, including degenerate segments.
  const x = (a.x + ux * s) - (c.x + vx * t);
  const y = (a.y + uy * s) - (c.y + vy * t);
  const z = (a.z + uz * s) - (c.z + vz * t);
  const distance = Math.sqrt(x * x + y * y + z * z);
  if (out) { out.s = s; out.t = t; out.distance = distance; out.push.set(x, y, z); }
  return distance;
}

export function segmentDistance(a: Vector3, b: Vector3, c: Vector3, d: Vector3): number {
  return closestSegments(a, b, c, d);
}

/** Closest points on two finite segments (including parallel and zero-length segments).
 *  One shared result: every call site consumes distance/s/t/push before the next
 *  segmentGap call (fitStick's `near()` push escapes only within its own iteration).
 *  Never store the return value across another segmentGap call. */
const gapOut = { s: 0, t: 0, distance: 0, push: new Vector3() };
export function segmentGap(a: Vector3, b: Vector3, c: Vector3, d: Vector3) {
  closestSegments(a, b, c, d, gapOut);
  return gapOut;
}
