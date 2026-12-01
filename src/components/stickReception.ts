import { samplePath, type ReplayClip } from '../game/rinkPlayback';
import { toWorld } from './replayCameras';
import type { MotionPlan, Release } from './replayMotion';
import type { LiveSource } from './liveMotion';

const smooth = (x: number) => { const u = Math.max(0, Math.min(1, x)); return u * u * (3 - 2 * u); };
/** Seconds from acquisition. Prepare, give with the puck, settle; no stored clock. */
export const receptionEnvelope = (seconds: number) => smooth((seconds + .14) / .20) * (1 - smooth((seconds - .06) / .36));

/** An incoming pass, not the first carrier at clip start or an ordinary carry. */
export function replayReception(clip: ReplayClip, plan: MotionPlan, id: string, time: number): number {
  let weight = 0;
  for (const touch of plan.touches) {
    if (touch.id !== id || touch.t0 <= 0) continue;
    const sec = (time - touch.t0) * clip.duration;
    if (sec < -.14 || sec > .42) continue;
    const side = clip.tracks.find(t => t.id === id)?.side;
    let from: Release | undefined;
    for (let i = plan.releases.length - 1; i >= 0; i--) {
      const r = plan.releases[i];
      if (r.id !== id && (r.kind === 'pass' || r.kind === 'saucer') && r.t < touch.t0
        && (touch.t0 - r.t) * clip.duration < 2.5 && clip.tracks.find(t => t.id === r.id)?.side === side) { from = r; break; }
    }
    if (!from) continue;
    const p = toWorld(samplePath(clip.puck, touch.t0));
    if (Math.hypot(p.x - from.tx, p.z - from.tz) > 2 || p.y > .3) continue;
    weight = Math.max(weight, receptionEnvelope(sec));
  }
  return weight;
}

/** Both watched and playable matches expose the same recorded carriers. Binary
 * search only the acquisition window; no per-player frame history or new game state.
 * Rewinding/pausing therefore uses exactly the same envelope as forward play. */
export function liveReception(source: LiveSource, id: string, tau: number): number {
  const frames = source.frames;
  let lo = 1, hi = frames.length;
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (frames[mid].tau < tau - .42) lo = mid + 1; else hi = mid; }
  let weight = 0;
  for (let i = lo; i < frames.length && frames[i].tau <= tau + .14; i++) {
    const a = frames[i - 1], b = frames[i];
    if (b.carrier < 0 || b.ids[b.carrier] !== id || (a.carrier >= 0 && a.ids[a.carrier] === id)) continue;
    // Require a different teammate's last possession before the free flight.
    // Interceptions/strips must not masquerade as cushioning a teammate's pass.
    let passer: string | undefined;
    for (let j = i - 1; j >= 0 && b.tau - frames[j].tau < 2.5; j--) {
      if (frames[j].carrier >= 0) { passer = frames[j].ids[frames[j].carrier]; break; }
    }
    if (!passer || passer === id) continue;
    const at = source.frameAt(b.tau), before = source.frameAt(b.tau - .08);
    const receiver = at.skaters.find(p => p.id === id), sender = at.skaters.find(p => p.id === passer);
    if (!receiver || !sender || receiver.side !== sender.side) continue;
    if (at.faceoff || before.faceoff || at.puck.h > .3) continue;
    const p = toWorld(at.puck), q = toWorld(before.puck);
    if (Math.hypot(p.x - q.x, p.z - q.z) / .08 < 4) continue;
    weight = Math.max(weight, receptionEnvelope(tau - b.tau));
  }
  return weight;
}
