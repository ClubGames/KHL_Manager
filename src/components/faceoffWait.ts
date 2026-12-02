/** Presentation-only hold for a player who has arrived at a faceoff.
 * The simulation keeps running. Centres, wings, defenders and goalies use the
 * same whole-pose hold; only the centres receive the crouched draw animation.
 * Never use this during play or while a player is still skating to his spot. */
export class FaceoffWait {
  private state: { key: string; since: number; at: number; x: number; z: number; heading: number; locked: boolean } | null = null;

  reset() { this.state = null; }

  sample(now: number, eligible: boolean, key: string, x: number, z: number, heading: number, speed: number) {
    if (!eligible || speed > .18 || ![now, x, z, heading, speed].every(Number.isFinite)) {
      this.reset(); return null;
    }
    let s = this.state;
    if (!s || s.key !== key || now < s.at || now - s.at > .25 || Math.hypot(x - s.x, z - s.z) > .025) {
      s = this.state = { key, since: now, at: now, x, z, heading, locked: false };
    }
    s.at = now;
    if (!s.locked && now - s.since >= .8) {
      // Capture the last DISPLAYED transform, not the initial approach pose.
      s.x = x; s.z = z; s.heading = heading; s.locked = true;
    }
    return s.locked ? s : null;
  }
}
