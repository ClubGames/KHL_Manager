import { Vector3 } from 'three';
import type { PlayerFigure } from '../../src/components/playerModel';
import { releaseAt, WINDUP, FOLLOW, type ReleaseKind, type MotionPlan } from '../../src/components/replayMotion';
import { receptionEnvelope } from '../../src/components/stickReception';
import { NO_GAIT } from '../../src/components/skateGait';
import { handledOffset } from '../../src/game/stickHandling';

export const GRIP_SCENARIOS = [
  ['carry', 'Обычный двухручный хват'], ['handling', 'Ведение шайбы'], ['protection', 'Защита шайбы'],
  ['wrist', 'Кистевой бросок'], ['snap', 'Быстрый щелчок · Snap'], ['slap', 'Щелчок с замахом · Slap'],
  ['pass', 'Передача'], ['receiving', 'Приём передачи'], ['oneHanded', 'Одна рука'], ['faceoff', 'Вбрасывание'],
] as const;
export type GripScenario = typeof GRIP_SCENARIOS[number][0];
export const GRIP_CYCLE = 4;
export const GRIP_RELEASE = 1.6;
/** Same inputs in the visual scene and real-rig acceptance tests. No mock IK. */
export function gripScenario(mode: GripScenario, hand: 'R' | 'L', t: number,
  moving = false, faceoffTechnique: 'forehand' | 'backhand' = 'forehand', carryPuck = false): Parameters<PlayerFigure['skate']> {
  const sign = hand === 'R' ? 1 : -1;
  const opts: NonNullable<Parameters<PlayerFigure['skate']>[4]> = { now: t };
  let shot: number | undefined;
  if ((mode !== 'carry' || carryPuck) && mode !== 'faceoff' && mode !== 'oneHanded') { opts.reach = new Vector3(-.4 * sign, 0, 1.2); opts.reachWeight = 1; }
  if (mode === 'handling') { opts.handle = Math.sin(t * 2.1); opts.reach!.x = -handledOffset(sign, opts.handle); }
  if (mode === 'protection') { opts.stance = 'protect'; opts.stanceT = 1; opts.threat = new Vector3(1.3 * sign, 0, .4); opts.reach = null; opts.reachWeight = 0; }
  if (mode === 'wrist' || mode === 'snap' || mode === 'slap' || mode === 'pass') {
    const kind: ReleaseKind = mode;
    const plan: MotionPlan = { releases: [{ id: 'p', t: GRIP_RELEASE / GRIP_CYCLE, kind, windup: WINDUP[kind], follow: FOLLOW[kind], tx: 10, tz: 0 }], touches: [], saves: new Map() };
    const r = releaseAt(plan, 'p', t / GRIP_CYCLE, GRIP_CYCLE);
    if (r && r.s >= -1 && r.s <= 1.9) shot = r.s;
    opts.kind = kind;
  }
  if (mode === 'receiving') opts.receive = receptionEnvelope(t - GRIP_RELEASE);
  if (mode === 'faceoff') { opts.faceoff = 1; opts.faceoffTechnique = faceoffTechnique; }
  if (mode === 'oneHanded') opts.gait = { ...NO_GAIT, oneHand: 1 };
  return [moving ? t * 6 : 0, moving && mode !== 'faceoff' ? .4 : 0, shot, 0, opts];
}
