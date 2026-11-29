// What a fight leaves on the ice: the sticks dropped, the gloves shaken off, a helmet pulled off — each falls from
// where it left the man (thrown down and out, tumbling), lands flat the way it fell, slides on a little and lies
// there until the play goes on again (the linesmen pick it up).
//
// The motion is a function of rink time (a throw, the fall, the slide, eased into how it lies), not stepped frame by
// frame: a replay that jumps back or ahead shows the same, and a piece dropped before the jump is just where it lies.
import * as T from 'three';

type Piece = {
  obj: T.Group; tau0: number; p0: T.Vector3; v: T.Vector3; q0: T.Quaternion; qRest: T.Quaternion;
  restY: number; tLand: number; spin: number; bounce: number;
};
const G = 9.81, SLIDE = 2.4, UP = new T.Vector3(0, 1, 0);
const AXES = [new T.Vector3(1, 0, 0), new T.Vector3(-1, 0, 0), new T.Vector3(0, 1, 0), new T.Vector3(0, -1, 0), new T.Vector3(0, 0, 1), new T.Vector3(0, 0, -1)];
const sm = (v: number) => { const t = Math.max(0, Math.min(1, v)); return t * t * (3 - 2 * t); };
const _q = new T.Quaternion(), _v = new T.Vector3();

export class FightGear {
  readonly group = new T.Group();
  private pieces = new Map<string, Piece>();

  has(key: string) { return this.pieces.has(key); }
  get size() { return this.pieces.size; }

  /**
   * Lets go of a piece at rink time tau (`obj` placed where it is now, see PlayerFigure.gearClone) with velocity v
   * (m/s, world), spinning `spin` rad/s about the vertical. `lie`: which of its own axes may end up pointing up —
   * a stick lies on its side (never stood on end: not its shaft's axis, y), anything else the way it tumbles.
   */
  drop(key: string, obj: T.Group, tau: number, v: T.Vector3, spin = 0, lie: 'any' | 'flat' = 'any', bounce = 0) {
    if (this.pieces.has(key)) return;
    obj.updateMatrixWorld(true);
    const q0 = obj.quaternion.clone(), p0 = obj.position.clone();
    // how it comes to rest: the own axis nearest to up after the throw's tumble turned exactly up (the least turn)
    let best = AXES[0], bd = -2;
    for (const a of AXES) {
      if (lie === 'flat' && Math.abs(a.y) > .5) continue;
      const d = _v.copy(a).applyQuaternion(q0).y;
      if (d > bd) { bd = d; best = a; }
    }
    const qRest = _q.setFromUnitVectors(_v.copy(best).applyQuaternion(q0).normalize(), UP).clone().multiply(q0);
    // its height lying there: the lowest point of it on the ice
    obj.position.set(0, 0, 0); obj.quaternion.copy(qRest); obj.updateMatrixWorld(true);
    const box = new T.Box3().setFromObject(obj), restY = -box.min.y + .003;
    obj.position.copy(p0); obj.quaternion.copy(q0);
    const dy = Math.max(0, p0.y - restY), tLand = (v.y + Math.sqrt(v.y * v.y + 2 * G * dy)) / G;
    this.group.add(obj);
    this.pieces.set(key, { obj, tau0: tau, p0, v: v.clone(), q0, qRest, restY, tLand: Math.max(.12, tLand), spin, bounce });
    this.place(this.pieces.get(key)!, tau);
  }

  /** Everything where it is at rink time tau (a piece dropped after tau — the picture went back — is taken away). */
  update(tau: number) {
    for (const [key, p] of this.pieces) {
      if (tau < p.tau0 - .05) { this.remove(key); continue; }
      this.place(p, tau);
    }
  }

  private place(p: Piece, tau: number) {
    const e = Math.max(0, tau - p.tau0), slid = (1 - Math.exp(-SLIDE * e)) / SLIDE;
    const o = p.obj;
    o.position.set(p.p0.x + p.v.x * slid, 0, p.p0.z + p.v.z * slid);
    const air = Math.min(e, p.tLand);
    let y = p.p0.y + p.v.y * air - .5 * G * air * air;
    if (e >= p.tLand) {
      y = p.restY;
      // (a helmet hops once off the ice)
      const b = e - p.tLand;
      if (p.bounce > 0 && b < .28) y += p.bounce * Math.sin(Math.PI * b / .28);
    }
    o.position.y = Math.max(p.restY, y);
    o.quaternion.copy(p.q0).slerp(p.qRest, sm(e / p.tLand));
    o.quaternion.premultiply(_q.setFromAxisAngle(UP, p.spin * slid));
  }

  private remove(key: string) {
    const p = this.pieces.get(key);
    if (!p) return;
    this.group.remove(p.obj);
    p.obj.traverse(c => { const m = c as T.Mesh; if (m.isMesh && m.userData.ownGeometry) m.geometry.dispose(); });
    this.pieces.delete(key);
  }

  /** All of it picked up. */
  clear() { for (const key of [...this.pieces.keys()]) this.remove(key); }
}
