import type { ReplayClip } from '../game/rinkPlayback';

const smooth = (v: number) => { const x = Math.max(0, Math.min(1, v)); return x * x * (3 - 2 * x); };
/** Stateless replay pose: named recorded gestures take precedence over the
 * automatic scorer pump/knee. Older clips without gestures remain playable. */
export function replayCelebration(clip: ReplayClip, id: string, side: number, time: number) {
  const seconds = (time - clip.goal) * clip.duration;
  const cheer = side === clip.attacking && seconds > 0
    ? smooth(seconds / .3) * (1 - smooth((seconds - 4) / 1.5)) * (id === clip.scorer ? 1 : .7) : 0;
  let recorded: NonNullable<ReplayClip['celebrations']>[number] | undefined;
  for (let i = (clip.celebrations?.length ?? 0) - 1; i >= 0; i--) {
    const c = clip.celebrations![i];
    if (c.id === id && time >= c.t0 && time < c.t1) { recorded = c; break; }
  }
  if (recorded) return { cheer, move: recorded.kind, moveT: Math.max(0, Math.min(1, (time - recorded.start) * clip.duration / 2.8)), pump: 0, kneel: 0, t: seconds };
  const scorer = id === clip.scorer && seconds > 0;
  const kneeStyle = [...id].reduce((h, c) => h + c.charCodeAt(0), 0) % 2;
  return { cheer, move: undefined, moveT: undefined,
    pump: scorer ? smooth((seconds - .45) / .3) * (1 - smooth((seconds - 3.6) / .6)) : 0,
    kneel: scorer && kneeStyle ? smooth((seconds - .3) / .35) * (1 - smooth((seconds - 2.4) / .5)) : 0, t: seconds };
}
