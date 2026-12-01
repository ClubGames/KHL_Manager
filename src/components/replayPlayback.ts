import { attackDir, type ReplayClip } from '../game/rinkPlayback';
import { RINK } from '../game/rinkGeometry';
import type { ReplayCamera } from './replayCameras';

/** The actual recorded crossing of the goal line, never a cosmetically retargeted shot. */
export function goalImpact(clip: ReplayClip) {
  const dir = attackDir(clip), line = dir > 0 ? 100 - RINK.goalLine / RINK.length * 100 : RINK.goalLine / RINK.length * 100;
  const hits: { t: number; x: number; y: number; h: number }[] = [];
  for (let i = 1; i < clip.puck.length; i++) {
    const a = clip.puck[i - 1], b = clip.puck[i];
    if (b.t < clip.release || a.t > clip.goal + .2 / Math.max(.5, clip.duration) || (b.x - a.x) * dir <= 0) continue;
    const u = (line - a.x) / (b.x - a.x);
    if (u < 0 || u > 1) continue;
    const h = a.h + (b.h - a.h) * u, y = a.y + (b.y - a.y) * u;
    if (Math.abs((y - 50) * RINK.width / 100) > RINK.goalWidth / 2 + .06 || h > RINK.goalHeight + .06 || h < -.05) continue;
    hits.push({ t: a.t + (b.t - a.t) * u, x: line, y, h });
  }
  return hits.sort((a, b) => Math.abs(a.t - clip.goal) - Math.abs(b.t - clip.goal))[0] ?? null;
}

/** Fixed-size pose steps prevent a low frame rate from skipping a windup.
 * Seeks/cached figures reconstruct a bounded pre-roll rather than inheriting a different clip's springs. */
export function replayPoseSteps(previous: number | null, target: number, duration: number, seek = false) {
  const dur = Math.max(.5, duration), reset = seek || previous === null || target < previous - 1e-9 || (target - previous) * dur > .25;
  const start = reset ? Math.max(0, target - .6 / dur) : previous!;
  const count = Math.max(1, Math.ceil((target - start) * dur * 60 - 1e-8));
  return { reset, times: Array.from({ length: count + (reset ? 1 : 0) }, (_, i) => reset ? start + (target - start) * i / count : start + (target - start) * (i + 1) / count) };
}

export const replayAutoSlow = (clip: ReplayClip, time: number, camera: ReplayCamera) => camera === 'auto' && time >= clip.release - .12 / clip.duration && time <= clip.goal + .35 / clip.duration;
/** Integrate through rate boundaries so crossing release/goal is stable across frame rates. */
export function advanceReplay(clip: ReplayClip, time: number, elapsed: number, speed: number, camera: ReplayCamera) {
  let at = time;
  const n = Math.max(1, Math.ceil(elapsed * 120));
  for (let i = 0; i < n; i++) at = Math.min(1, at + elapsed / n * speed * (speed === 1 && replayAutoSlow(clip, at, camera) ? .45 : 1) / Math.max(.5, clip.duration));
  return at;
}
