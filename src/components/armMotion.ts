import { Quaternion, Vector3 } from 'three';

/** Presentation state, separate from pose/IK target generation. Rotations are in
 * character space, so changing a parent shoulder does not kick the wrist filter. */
export class ArmMotion {
  // Scratch belongs to the controller, not each joint/substep. No references
  // escape: public results are cloned and persistent state owns its own values.
  private angularScratch = { delta: new Quaternion(), inverse: new Quaternion(), xyz: new Vector3(), force: new Vector3(), step: new Quaternion(), axis: new Vector3() };
  private pointForce = new Vector3();
  private at: number | undefined;
  private joints = new Map<string, { q: Quaternion; velocity: Vector3 }>();
  private direction = new Quaternion();
  private values = new Map<string, { value: number; velocity: number }>();
  private points = new Map<string, { value: Vector3; velocity: Vector3; target: Vector3 }>();

  reset() { this.at = undefined; this.joints.clear(); this.values.clear(); this.points.clear(); }

  /** A planted animation holds its complete constrained pose, not just a prop.
   * Keep clocks current and discard solver momentum, so releasing it resumes smoothly. */
  hold(now: number) {
    this.at = now;
    this.joints.forEach(s => s.velocity.set(0, 0, 0));
    this.points.forEach(s => s.velocity.set(0, 0, 0));
    this.values.forEach(s => { s.velocity = 0; });
  }

  isPaused(now: number | undefined) { return now !== undefined && now === this.at; }

  begin(now: number | undefined): number {
    const dt = now !== undefined && this.at !== undefined ? now - this.at : -1;
    if (now === undefined || dt < 0 || dt > .25) { this.joints.clear(); this.values.clear(); this.points.clear(); }
    this.at = now;
    return dt >= 0 && dt <= .25 ? dt : -1;
  }

  /** Critically damped angular spring, with acceleration and speed limits. No
   * per-frame lerp factors, Euler angles, or quaternion-sign dependent long turns. */
  rotation(key: string, target: Quaternion, dt: number, fast = false): Quaternion {
    let state = this.joints.get(key);
    if (!state || dt < 0) {
      state = { q: target.clone(), velocity: new Vector3() };
      this.joints.set(key, state);
      return state.q.clone();
    }
    const steps = Math.max(1, Math.ceil(dt * 240 - 1e-9)), h = dt / steps;
    const { delta, inverse, xyz, force, step, axis } = this.angularScratch;
    const omega = fast ? 30 : 23, speed = fast ? 16 : 10, acceleration = fast ? 160 : 100;
    for (let i = 0; i < steps; i++) {
      delta.copy(target).multiply(inverse.copy(state.q).invert()).normalize();
      if (delta.w < 0) delta.set(-delta.x, -delta.y, -delta.z, -delta.w);
      xyz.set(delta.x, delta.y, delta.z); const len = xyz.length();
      const error = len > 1e-9 ? xyz.multiplyScalar(2 * Math.atan2(len, delta.w) / len) : xyz;
      force.copy(error).multiplyScalar(omega * omega).addScaledVector(state.velocity, -2 * omega);
      if (force.length() > acceleration) force.setLength(acceleration);
      state.velocity.addScaledVector(force, h);
      if (state.velocity.length() > speed) state.velocity.setLength(speed);
      const angle = state.velocity.length() * h;
      if (angle > 1e-10) state.q.premultiply(step.setFromAxisAngle(axis.copy(state.velocity).normalize(), angle)).normalize();
    }
    return state.q.clone();
  }

  /** Optional moving-contact feed-forward compensates a quarter of damping
   * lag. It does not bypass the same 60 m/s² / 4.5 m/s limits. Do not predict
   * unbounded target jumps, and do not advance target history on pause. */
  point(key: string, target: Vector3, seed: Vector3, dt: number, tracking = false): Vector3 {
    let state = this.points.get(key);
    if (!state || dt < 0) {
      state = { value: seed.clone(), velocity: new Vector3(), target: target.clone() }; this.points.set(key, state);
    }
    const feed = tracking && dt > 0 ? target.clone().sub(state.target).divideScalar(dt) : new Vector3();
    if (feed.length() > 4.5) feed.setLength(4.5);
    if (dt !== 0) state.target.copy(target);
    const steps = Math.max(1, Math.ceil(Math.max(0, dt) * 240 - 1e-9)), h = Math.max(0, dt) / steps;
    const force = this.pointForce;
    for (let i = 0; i < steps; i++) {
      force.copy(target).sub(state.value).multiplyScalar(1444).addScaledVector(state.velocity, -76).addScaledVector(feed, 76 * .25);
      if (force.length() > 60) force.setLength(60);
      state.velocity.addScaledVector(force, h);
      if (state.velocity.length() > 4.5) state.velocity.setLength(4.5);
      state.value.addScaledVector(state.velocity, h);
    }
    return state.value.clone();
  }

  acceptPoint(key: string, value: Vector3) {
    const state = this.points.get(key);
    if (!state) return;
    const correction = value.clone().sub(state.value);
    if (correction.lengthSq() > 1e-10) {
      correction.normalize();
      const inward = state.velocity.dot(correction);
      if (inward < 0) state.velocity.addScaledVector(correction, -inward);
    }
    state.value.copy(value);
  }

  scalar(key: string, target: number, dt: number, speed: number): number {
    let state = this.values.get(key);
    if (!state || dt < 0) {
      state = { value: target, velocity: 0 }; this.values.set(key, state);
      return target;
    }
    const steps = Math.max(1, Math.ceil(dt * 240 - 1e-9)), h = dt / steps;
    for (let i = 0; i < steps; i++) {
      const force = Math.max(-speed * 10, Math.min(speed * 10, (target - state.value) * 625 - state.velocity * 50));
      state.velocity = Math.max(-speed, Math.min(speed, state.velocity + force * h));
      state.value += state.velocity * h;
    }
    return state.value;
  }

  accept(key: string, rotation: Quaternion) {
    const state = this.joints.get(key);
    if (!state) return;
    const correction = rotation.clone().multiply(state.q.clone().invert());
    if (correction.w < 0) correction.set(-correction.x, -correction.y, -correction.z, -correction.w);
    const normal = new Vector3(correction.x, correction.y, correction.z);
    if (normal.lengthSq() > 1e-10) {
      normal.normalize();
      const inward = state.velocity.dot(normal);
      if (inward < 0) state.velocity.addScaledVector(normal, -inward);
    }
    state.q.copy(rotation);
  }

  acceptScalar(key: string, value: number) {
    const state = this.values.get(key);
    if (!state) return;
    if ((value - state.value) * state.velocity < 0) state.velocity = 0;
    state.value = value;
  }

  stick(target: Vector3, dt: number): Vector3 {
    this.direction.setFromUnitVectors(new Vector3(0, 1, 0), target);
    return new Vector3(0, 1, 0).applyQuaternion(this.rotation('stick', this.direction, dt));
  }

  acceptStick(direction: Vector3) {
    this.accept('stick', new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), direction));
  }
}
