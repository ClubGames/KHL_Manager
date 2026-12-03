import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { shaftRayHit } from './stickModel';

/** Low-poly bevel, keeping the supplied outer envelope. Indexed vertices keep
 * the animated padding inexpensive; no per-frame geometry allocation/merge. */
export function gloveBox(w: number, h: number, d: number): T.BufferGeometry {
  const g = new T.BoxGeometry(w, h, d, 2, 2, 2), a = g.attributes.position;
  const radius = Math.min(.006, w / 5, h / 5, d / 5);
  const p = new T.Vector3(), q = new T.Vector3();
  for (let i = 0; i < a.count; i++) {
    p.fromBufferAttribute(a, i);
    q.set(T.MathUtils.clamp(p.x, -w / 2 + radius, w / 2 - radius),
      T.MathUtils.clamp(p.y, -h / 2 + radius, h / 2 - radius),
      T.MathUtils.clamp(p.z, -d / 2 + radius, d / 2 - radius));
    p.sub(q).normalize().multiplyScalar(radius).add(q); a.setXYZ(i, p.x, p.y, p.z);
  }
  g.computeVertexNormals(); return g;
}

type Digit = {
  base: T.Vector3; restElbow: T.Vector3; restTip: T.Vector3;
  elbow: T.Vector3; tip: T.Vector3; filteredTip: T.Vector3;
  /** True only when a real surface was found within the small finger workspace. */
  touching: boolean;
};

/** Two fixed-length links per digit. Surface fitting cannot move the glove,
 * wrist, or contact landmark and cannot stretch a finger to hide a missed grip. */
export function gloveDigits(side: 'L' | 'R', thumb: boolean, group: T.Group, contact: T.Object3D,
  material: T.Material, own: <G extends T.BufferGeometry>(g: G) => G) {
  const s = side === 'L' ? 1 : -1;
  const v = (x: number, y: number, z: number) => new T.Vector3(s * x, y, z).sub(group.position.clone().sub(contact.position));
  const digits: Digit[] = (thumb ? [.045] : [-.045, -.015, .015, .045]).map(z => {
    const base = thumb ? v(-.065, .012, z) : v(.077, .005, z);
    const restElbow = thumb ? v(-.054, -.03, z) : v(.057, -.041, z);
    const restTip = thumb ? v(-.022, -.021, z) : v(.001, -.021, z);
    return { base, restElbow, restTip, elbow: restElbow.clone(), tip: restTip.clone(), filteredTip: restTip.clone(), touching: false };
  });
  const pad = own(gloveBox(1, .014, .024)), parts = digits.flatMap(() => [pad.clone(), pad.clone()]);
  const geometry = own(mergeGeometries(parts)!); parts.forEach(g => g.dispose());
  geometry.userData.dynamicGlove = true;
  const source = pad.attributes.position, normals = pad.attributes.normal, count = source.count;
  const mesh = new T.Mesh(geometry, material); mesh.name = thumb ? 'thumb-links' : 'finger-links'; group.add(mesh);
  const matrix = new T.Matrix4(), rotation = new T.Quaternion();
  const p = new T.Vector3(), n = new T.Vector3(), xAxis = new T.Vector3(1, 0, 0);
  // Static pad arrays: the pad never deforms, so read the floats directly
  // (BufferAttribute.getX is a plain array read for these non-normalized values).
  const srcPos = source.array as ArrayLike<number>, srcNor = normals.array as ArrayLike<number>;
  // Transient math inside one update/render — every result is consumed before
  // the next use (digits and passes run strictly sequentially).
  const segDir = new T.Vector3(), mid = new T.Vector3(), scl = new T.Vector3(1, 1, 1);
  const aV = new T.Vector3(), bV = new T.Vector3(), saV = new T.Vector3();
  const seedV = new T.Vector3(), tmpV = new T.Vector3(), cV = new T.Vector3();
  const outV = new T.Vector3(), rayO = new T.Vector3(), rayD = new T.Vector3();
  const nrmV = new T.Vector3(), nrmM = new T.Matrix3(), invM = new T.Matrix4();
  const surfV = new T.Vector3(), lnV = new T.Vector3(), tgtV = new T.Vector3();
  const ax = new T.Vector3(), poleV = new T.Vector3(), elbowV = new T.Vector3();
  const np = new T.Vector3(), rotInv = new T.Quaternion(), dV = new T.Vector3();
  const render = () => {
    let offset = 0;
    const positions = geometry.attributes.position, outNormals = geometry.attributes.normal;
    for (const digit of digits) for (const [a, b] of [[digit.base, digit.elbow], [digit.elbow, digit.tip]]) {
      const length = a.distanceTo(b);
      rotation.setFromUnitVectors(xAxis, segDir.copy(b).sub(a).normalize());
      matrix.compose(mid.copy(a).add(b).multiplyScalar(.5), rotation, scl.set(length, 1, 1));
      for (let i = 0; i < count; i++) {
        p.fromArray(srcPos, i * 3).applyMatrix4(matrix);
        // Unit pad is scaled only longitudinally. Transform normals by inverse scale.
        n.fromArray(srcNor, i * 3); n.x /= length; n.normalize().applyQuaternion(rotation);
        positions.setXYZ(offset + i, p.x, p.y, p.z); outNormals.setXYZ(offset + i, n.x, n.y, n.z);
      }
      offset += count;
    }
    positions.needsUpdate = true; outNormals.needsUpdate = true;
    geometry.computeBoundingSphere();
  };
  // The mesh is a pure function of each digit's base/elbow/tip: rebuild only when a link moved.
  const signed = new Float64Array(digits.length * 6);
  const capture = () => { let k = 0; for (const d of digits) { signed[k++] = d.elbow.x; signed[k++] = d.elbow.y; signed[k++] = d.elbow.z; signed[k++] = d.tip.x; signed[k++] = d.tip.y; signed[k++] = d.tip.z; } };
  render(); capture();
  return { digits, mesh, update(closure: number, shaft?: T.Mesh, dt = -1) {
    group.updateWorldMatrix(true, false); contact.updateWorldMatrix(true, false);
    if (shaft && shaft.visible) {
      aV.set(0, -.5, 0).applyMatrix4(shaft.matrixWorld); bV.set(0, .5, 0).applyMatrix4(shaft.matrixWorld);
      saV.copy(bV).sub(aV).normalize();
    }
    for (const digit of digits) {
      digit.touching = false; digit.elbow.copy(digit.restElbow); digit.tip.copy(digit.restTip);
      if (!shaft || !shaft.visible || closure < .7) continue;
      group.localToWorld(seedV.copy(digit.restTip));
      const t = T.MathUtils.clamp(tmpV.copy(seedV).sub(aV).dot(saV), 0, aV.distanceTo(bV));
      cV.copy(aV).addScaledVector(saV, t);
      if (thumb) outV.set(-s, -.4, 0); else outV.set(0, -1, 0);
      outV.transformDirection(contact.matrixWorld);
      outV.addScaledVector(saV, -outV.dot(saV));
      if (outV.lengthSq() < .1) continue;
      outV.normalize();
      const hit = shaftRayHit(shaft, rayO.copy(cV).addScaledVector(outV, .12), rayD.copy(outV).negate(), .24);
      if (!hit) continue;
      nrmV.copy(hit.face.normal).applyNormalMatrix(nrmM.getNormalMatrix(shaft.matrixWorld));
      if (nrmV.dot(outV) < 0) nrmV.negate();
      // Fit the OUTSIDE of the distal pad, not its centre. Estimate its
      // support along the real shaft face normal and leave 2 mm clearance.
      // Re-evaluate as the two-link solution changes the terminal orientation.
      invM.copy(group.matrixWorld).invert();
      group.worldToLocal(surfV.copy(hit.point));
      lnV.copy(nrmV).transformDirection(invM);
      tgtV.copy(surfV);
      let clearance = .014;
      const l1s = digit.base.distanceTo(digit.restElbow), l2s = digit.restElbow.distanceTo(digit.restTip);
      for (let pass = 0; pass < 3; pass++) {
        tgtV.copy(surfV).addScaledVector(lnV, clearance);
        const axis = ax.copy(tgtV).sub(digit.base), reach = axis.length(); axis.normalize();
        if (reach >= l1s + l2s - .001 || reach <= Math.abs(l1s - l2s) + .001) break;
        const along = (l1s * l1s - l2s * l2s + reach * reach) / (2 * reach);
        const pole = poleV.copy(digit.restElbow).sub(digit.base); pole.addScaledVector(axis, -pole.dot(axis)).normalize();
        const elbow = elbowV.copy(digit.base).addScaledVector(axis, along).addScaledVector(pole, Math.sqrt(Math.max(0, l1s * l1s - along * along)));
        rotation.setFromUnitVectors(xAxis, segDir.copy(tgtV).sub(elbow).normalize());
        const normalInPad = np.copy(lnV).applyQuaternion(rotInv.copy(rotation).invert());
        let support = 0;
        for (let i = 0; i < count; i++) {
          p.fromArray(srcPos, i * 3); p.x = (p.x - .5) * l2s;
          support = Math.max(support, -p.dot(normalInPad));
        }
        clearance = T.MathUtils.clamp(support + .002, .006, .022);
      }
      const adjustment = tgtV.distanceTo(digit.restTip);
      if (adjustment > .025) continue;
      const l1 = digit.base.distanceTo(digit.restElbow), l2 = digit.restElbow.distanceTo(digit.restTip);
      const delta = dV.copy(tgtV).sub(digit.base), distance = delta.length();
      if (distance >= l1 + l2 - .001 || distance <= Math.abs(l1 - l2) + .001) continue;
      // Relaxed/sliding profiles (.94) must still fit around the shaft;
      // closure controls curl pressure, not permission for the fingers to float.
      const blend = T.MathUtils.smoothstep(closure, .7, .94) * (1 - T.MathUtils.smoothstep(adjustment, .018, .025));
      tgtV.lerpVectors(digit.restTip, tgtV, blend);
      digit.tip.copy(tgtV); digit.touching = blend > .99;
    }
    // Small local contact corrections have their own bounded follow. They must
    // not snap when a ray starts/stops hitting at the edge of the workspace.
    // 15 ms keeps moving pads within the 6 mm surface-contact envelope; the
    // same 0.45 m/s cap still bounds each fixed-length fingertip correction.
    for (const digit of digits) {
      if (dt < 0) digit.filteredTip.copy(digit.tip);
      else if (dt > 0) {
        const delta = dV.copy(digit.tip).sub(digit.filteredTip).multiplyScalar(1 - Math.exp(-dt / .015));
        if (delta.length() > .45 * dt) delta.setLength(.45 * dt);
        digit.filteredTip.add(delta);
      }
      if (digit.filteredTip.distanceTo(digit.tip) > .001) digit.touching = false;
      digit.tip.copy(digit.filteredTip);
      const l1 = digit.base.distanceTo(digit.restElbow), l2 = digit.restElbow.distanceTo(digit.restTip);
      const reach = digit.tip.distanceTo(digit.base), axis = ax.copy(digit.tip).sub(digit.base).normalize();
      const along = (l1 * l1 - l2 * l2 + reach * reach) / (2 * reach);
      const pole = poleV.copy(digit.restElbow).sub(digit.base); pole.addScaledVector(axis, -pole.dot(axis)).normalize();
      digit.elbow.copy(digit.base).addScaledVector(axis, along).addScaledVector(pole, Math.sqrt(Math.max(0, l1 * l1 - along * along)));
    }
    let k = 0, moved = false;
    for (const d of digits) {
      if (!moved && (signed[k] !== d.elbow.x || signed[k + 1] !== d.elbow.y || signed[k + 2] !== d.elbow.z
        || signed[k + 3] !== d.tip.x || signed[k + 4] !== d.tip.y || signed[k + 5] !== d.tip.z)) moved = true;
      k += 6;
    }
    if (moved) { capture(); render(); }
  } };
}
