import * as T from 'three';
import { RINK } from '../game/rinkGeometry';

/** Bounded, shared buffer: one draw call for all cuts, no textures uploaded each frame.
 * Samples must be the posed steel's contact, not the player's root or an invented offset. */
export class SkateTracks {
  readonly geometry = new T.BufferGeometry();
  readonly material = new T.LineBasicMaterial({ color: '#7591a1', transparent: true, opacity: .23, depthWrite: false });
  readonly object: T.LineSegments;
  private positions: Float32Array;
  private previous = new Map<string, { x: number; z: number; time: number }>();
  private next = 0;
  private count = 0;
  private dirty = false;
  constructor(readonly capacity = 6000) {
    this.positions = new Float32Array(capacity * 6);
    this.geometry.setAttribute('position', new T.BufferAttribute(this.positions, 3).setUsage(T.DynamicDrawUsage));
    this.geometry.setDrawRange(0, 0);
    this.object = new T.LineSegments(this.geometry, this.material);
    this.object.name = 'Skate tracks';
    this.object.frustumCulled = false; this.object.renderOrder = 1;
  }
  sample(id: string, foot: T.Vector3, time: number) {
    // Off ice, airborne, walking over a bench or lying down: break the trail.
    const ax = Math.abs(foot.x), az = Math.abs(foot.z);
    const cx = Math.max(0, ax - (RINK.length / 2 - RINK.corner));
    const cz = Math.max(0, az - (RINK.width / 2 - RINK.corner));
    if (foot.y > .055 || foot.y < -.035 || ax > RINK.length / 2 || az > RINK.width / 2 || cx * cx + cz * cz > RINK.corner ** 2) {
      this.previous.delete(id); return;
    }
    const prev = this.previous.get(id);
    if (prev) {
      const dt = time - prev.time, distance = Math.hypot(foot.x - prev.x, foot.z - prev.z);
      if (dt === 0) return; // pause must neither add nor move an endpoint
      if (dt > 0 && dt < .18 && distance < 1.2) {
        if (distance < .045) return; // accumulate subpixel movement, not geometry
        const i = this.next * 6;
        this.positions[i] = prev.x; this.positions[i + 1] = .006; this.positions[i + 2] = prev.z;
        this.positions[i + 3] = foot.x; this.positions[i + 4] = .006; this.positions[i + 5] = foot.z;
        this.next = (this.next + 1) % this.capacity;
        this.count = Math.min(this.capacity, this.count + 1); this.dirty = true;
      }
      prev.x = foot.x; prev.z = foot.z; prev.time = time;
    } else this.previous.set(id, { x: foot.x, z: foot.z, time });
  }
  flush() {
    if (!this.dirty) return;
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.setDrawRange(0, this.count * 2); this.dirty = false;
  }
  clear() { this.previous.clear(); this.count = this.next = 0; this.geometry.setDrawRange(0, 0); this.dirty = false; }
  dispose() { this.object.removeFromParent(); this.geometry.dispose(); this.material.dispose(); this.previous.clear(); }
}
