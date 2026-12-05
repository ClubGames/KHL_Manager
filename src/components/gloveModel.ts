import * as T from 'three';
import { gloveBox, gloveDigits } from './gloveFingers';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mergeMeshes } from './meshMerge';

export type SkaterGlove = {
  root: T.Group;
  /** Centre of the shaft channel, NOT the centre of a solid mitten. */
  contact: T.Mesh;
  thumb: T.Group;
  fingers: T.Group;
  readonly closure: number;
  digits: ReturnType<typeof gloveDigits>[];
  setClosure: (closed: number, shaft?: T.Mesh, dt?: number) => void;
};

/** In the cancelled-rest hand frame: ±x along fingers, +y back of hand,
 * z along the shaft channel. Preserve the old contact offset exactly so new
 * equipment cannot silently move IK targets or change the arm's reach. */
export function buildSkaterGlove(side: 'L' | 'R', glove: T.Material, cuff: T.Material,
  own: <G extends T.BufferGeometry>(g: G) => G): SkaterGlove {
  const s = side === 'L' ? 1 : -1, root = new T.Group();
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) => gloveBox(w, h, d).translate(s * x, y, z);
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
  const sleeve = new T.Mesh(own(gloveBox(.08, .13, .14)), cuff);
  sleeve.name = 'glove-cuff'; sleeve.position.set(s * -.02, 0, .01);
  // the glove's static parts (the grip channel and the cuff) draw as one merged mesh —
  // the articulated thumb/fingers stay separate (they close on the stick per frame).
  // The contact mesh stays in the tree (invisible) as the digit solver's landmark.
  const staticParts = mergeMeshes([contact, sleeve]);
  staticParts.name = 'grip-contact';
  root.remove(contact, sleeve);
  root.add(staticParts);
  contact.visible = false;
  root.add(contact);

  const thumb = new T.Group(); thumb.name = 'glove-thumb';
  thumb.position.copy(contact.position).add(new T.Vector3(s * -.06, .005, .045));
  root.add(thumb);
  const fingers = new T.Group(); fingers.name = 'glove-fingers';
  fingers.position.copy(contact.position).add(new T.Vector3(s * .07, .015, 0)); root.add(fingers);
  const digits = [gloveDigits(side, false, fingers, contact, glove, own), gloveDigits(side, true, thumb, contact, glove, own)];
  let closure = 1;
  return { root, contact, thumb, fingers, digits, get closure() { return closure; }, setClosure(closed, shaft, dt = -1) {
    closure = Math.max(0, Math.min(1, closed)); const open = 1 - closure;
    thumb.rotation.z = -s * .55 * open;
    fingers.rotation.z = s * .65 * open;
    for (const digit of digits) digit.update(closure, shaft, dt);
  } };

}

/** A second, bounded orientation cue after shaft alignment. Keep the fingers
 * near the forearm's approach to the grip (less wrist cock), without picking a
 * global palm-up direction that flips at vertical sticks or for left shots.
 * Degenerate/antipodal cases keep the existing orientation. */
export function gripPalmRoll(shaft: T.Vector3, fingers: T.Vector3, approach: T.Vector3, bias = 0): number {
  const axis = shaft.clone().normalize();
  if (axis.lengthSq() < .5) return 0;
  const project = (v: T.Vector3) => v.clone().addScaledVector(axis, -v.dot(axis));
  const from = project(fingers), to = project(approach);
  const conditioning = Math.min(from.length(), to.length());
  if (conditioning < .25) return 0;
  from.normalize(); to.normalize().applyAxisAngle(axis, bias);
  // Do not solve a near-half-turn hand reversal with this small secondary cue.
  const dot = from.dot(to);
  const angle = Math.atan2(from.clone().cross(to).dot(axis), dot);
  const w = Math.min(1, (conditioning - .25) / .35);
  const facing = Math.max(0, Math.min(1, (dot - .25) / .35));
  return Math.max(-0.3, Math.min(0.3, angle)) * w * w * (3 - 2 * w)
    * facing * facing * (3 - 2 * facing);
}
