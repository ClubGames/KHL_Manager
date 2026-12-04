/** Adaptive-resolution governor shared by the live 3D match and the replay.
 *
 * A pixel-ratio level either holds the display's refresh with headroom or it does not.
 * A level that only straddles the vsync cadence — one quick frame alternating with a
 * missed one — averages around ~50 FPS while its fast and slow counters cancel out,
 * so the old governor sat there until a slow burst stepped down, then climbed straight
 * back into the same unsustainable level a couple of seconds later: the picture hopped
 * between two resolutions every few seconds. A raised level is now put on trial: its
 * average frame time must show real headroom and it must survive without slow frames.
 * A level that fails — or a level that went slow on its own — is put under a ceiling
 * the governor does not cross again until a long clean run has earned one cautious
 * re-probe (each failed probe waits longer than the last). */

export type GovernorTuning = {
  /** Consecutive frames slower than max(base × 1.7, 26 ms) before stepping down. */
  slow: number;
  /** Cooldown after a step down, in ms. */
  downCooldown: number;
  /** Consecutive fast frames (dt < base × 1.2) before proposing a step up. */
  fast: number;
};

export function createAdaptiveGovernor(maxRatio: number, floor: number, tuning: GovernorTuning) {
  let ratio = maxRatio, slow = 0, fast = 0, base = 16.7, lowered = 0;
  let ceiling = maxRatio, trialUntil = 0, trialFrames = 0, trialDt = 0;
  let reprobeAfter = 30000;
  /** The scene's load phase: 0 = steady play, >0 = a heavy phase (a scene transition,
   * the figures attaching, the entrance/post-match show, a replay). Frame times during
   * a heavy phase are caused by the load itself, so they are not a signal: the governor
   * steps down at once and holds, and never probes up until the phase is over. */
  let heavy = false;
  const step = (up: boolean) => Math.max(floor, Math.min(maxRatio, ratio + (up ? .15 : -.15)));
  return {
    ratio: () => ratio,
    /** The scene reports its current load phase (0 = steady, >0 = heavy). */
    setLoad(level: number) { heavy = level > 0; },
    /** Feed one presented frame's dt; returns the new ratio to apply, or null. */
    observe(dt: number, now: number): number | null {
      if (heavy) {
        // A heavy phase: step down at once (once per short cooldown) and hold. No up-probe
        // while the phase lasts — the load, not the frame times, is driving the picture.
        if (ratio > floor && now - lowered > 300) {
          ratio = step(false); ceiling = ratio; lowered = now; slow = 0; fast = 0;
          return ratio;
        }
        return null;
      }
      if (!(dt > 0 && dt < 250)) return null;
      // the refresh interval: the quickest frames seen (slowly forgiving, a monitor can change)
      base = Math.min(base * 1.0005, Math.max(4, dt));
      if (dt > Math.max(base * 1.7, 26)) { slow++; fast = Math.max(0, fast - 2); }
      else if (dt < base * 1.2) { fast++; slow = Math.max(0, slow - 1); }
      else slow = Math.max(0, slow - 1);
      const trialFail = Math.max(8, tuning.slow >> 2);
      if (trialUntil) {
        trialFrames++; trialDt += dt;
        const avg = trialDt / trialFrames;
        // Headroom means the level's average frame is comfortably under the refresh —
        // a level that alternates a quick frame with a missed one never gets there,
        // even though its fast and slow counters keep cancelling each other out.
        const headroom = Math.max(base * 1.3, 17);
        const failed = slow > trialFail || (trialFrames >= 90 && avg >= headroom);
        if (failed || now >= trialUntil) {
          const accepted = !failed && avg < headroom;
          trialUntil = 0; trialFrames = 0; trialDt = 0; slow = 0; fast = 0;
          if (accepted) { reprobeAfter = 30000; return null; }
          ratio = step(false); ceiling = ratio; lowered = now;
          reprobeAfter = Math.min(120000, reprobeAfter * 2);
          return ratio;
        }
        return null;
      }
      if (slow > tuning.slow && ratio > floor && now - lowered > tuning.downCooldown) {
        ratio = step(false); ceiling = ratio; slow = 0; fast = 0; lowered = now;
        reprobeAfter = 30000;
        return ratio;
      }
      if (fast > tuning.fast && ratio < ceiling - 1e-6 && now - lowered > 4000) {
        ratio = step(true); trialUntil = now + 4000; trialFrames = 0; trialDt = 0; slow = 0; fast = 0;
        return ratio;
      }
      if (fast > 1500 && ceiling < maxRatio - 1e-6 && now - lowered > reprobeAfter) {
        // a long clean run earns one cautious re-probe of a step we gave up on
        ceiling = Math.min(maxRatio, ceiling + .15); fast = 0;
      }
      return null;
    },
  };
}
