import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type SkaterGlove = {
  root: T.Group;
  /** Centre of the shaft channel, NOT the centre of a solid mitten. */
  contact: T.Mesh;
  thumb: T.Group;
  fingers: T.Group;
  setClosure: (closed: number) => void;
};

/** In the cancelled-rest hand frame: ±x along fingers, +y back of hand,
 * z along the shaft channel. Preserve the old contact offset exactly so new
 * equipment cannot silently move IK targets or change the arm's reach. */
export function buildSkaterGlove(side: 'L' | 'R', glove: T.Material, cuff: T.Material,
  own: <G extends T.BufferGeometry>(g: G) => G): SkaterGlove {
  const s = side === 'L' ? 1 : -1, root = new T.Group();
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new T.BoxGeometry(w, h, d).translate(s * x, y, z);
  const joined = (parts: T.BufferGeometry[]) => {
    const result = mergeGeometries(parts)!;
    parts.forEach(p => p.dispose());
    return own(result);
  };
  // Back padding and outside knuckles leave a real channel at x=y=0.
  // Four curled finger pads close under it; the thumb opposes them, rather
  // than a single box having the shaft run through its solid middle.
  const rows = [-.045, -.015, .015, .045];
  const contact = new T.Mesh(joined([
    box(.07, .04, .12, -.06, .04, 0),
    ...rows.flatMap(z => [
      box(.104, .04, .026, .026, .04, z),
      box(.038, .09, .026, .077, .005, z),
    ]),
  ]), glove);
  contact.name = 'grip-contact'; contact.position.set(s * .1, 0, .01);
  root.add(contact); // Kept first for existing grip/clearance diagnostics.
  const sleeve = new T.Mesh(own(new T.BoxGeometry(.08, .13, .14)), cuff);
  sleeve.name = 'glove-cuff'; sleeve.position.set(s * -.02, 0, .01); root.add(sleeve);

  const thumb = new T.Group(); thumb.name = 'glove-thumb';
  thumb.position.copy(contact.position).add(new T.Vector3(s * -.06, .005, .045));
  thumb.add(new T.Mesh(joined([
    box(.026, .034, .052, .018, -.03, 0),
    box(.028, .025, .05, .037, -.05, 0),
  ]), glove)); root.add(thumb);
  const fingers = new T.Group(); fingers.name = 'glove-fingers';
  fingers.position.copy(contact.position).add(new T.Vector3(s * .07, .015, 0));
  fingers.add(new T.Mesh(joined(rows.map(z => box(.072, .025, .026, -.026, -.054, z))), glove));
  root.add(fingers);
  return { root, contact, thumb, fingers, setClosure(closed) {
    const open = 1 - Math.max(0, Math.min(1, closed));
    thumb.rotation.z = -s * .55 * open;
    fingers.rotation.z = s * .65 * open;
  } };
}

/** A second, bounded orientation cue after shaft alignment. Keep the fingers
 * near the forearm's approach to the grip (less wrist cock), without picking a
 * global palm-up direction that flips at vertical sticks or for left shots.
 * Degenerate/antipodal cases keep the existing orientation. */
export function gripPalmRoll(shaft: T.Vector3, fingers: T.Vector3, approach: T.Vector3): number {
  const axis = shaft.clone().normalize();
  if (axis.lengthSq() < .5) return 0;
  const project = (v: T.Vector3) => v.clone().addScaledVector(axis, -v.dot(axis));
  const from = project(fingers), to = project(approach);
  const conditioning = Math.min(from.length(), to.length());
  if (conditioning < .25) return 0;
  from.normalize(); to.normalize();
  // Do not solve a near-half-turn hand reversal with this small secondary cue.
  const dot = from.dot(to);
  const angle = Math.atan2(from.clone().cross(to).dot(axis), dot);
  const w = Math.min(1, (conditioning - .25) / .35);
  const facing = Math.max(0, Math.min(1, (dot - .25) / .35));
  return Math.max(-.08, Math.min(.08, angle)) * w * w * (3 - 2 * w)
    * facing * facing * (3 - 2 * facing);
}
