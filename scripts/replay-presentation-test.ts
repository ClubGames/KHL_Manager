// npx tsx scripts/replay-presentation-test.ts
import assert from 'node:assert/strict';
import * as T from 'three';
import { readFileSync } from 'node:fs';
import { parseRosterText } from '../src/game/roster';
import { buildReplayClip, samplePath, attackDir } from '../src/game/rinkPlayback';
import { cameraPose, autoCamera, toWorld } from '../src/components/replayCameras';
import { advanceReplay, goalImpact, replayPoseSteps } from '../src/components/replayPlayback';
import { planMotion, releaseAt } from '../src/components/replayMotion';
import { RINK } from '../src/game/rinkGeometry';
import type { GameEvent } from '../src/types';
const r = parseRosterText(readFileSync('scripts/fixtures/test-roster.json', 'utf8'));
const [home, away] = r.teams, P = r.players;
let poses = 0;
for (const period of [1, 2]) for (const side of [0, 1] as const) for (const shotType of ['wrist', 'slap', 'snap', 'backhand', 'tip', 'rebound'] as const) {
  const team = side ? away : home, opponent = side ? home : away;
  const e = { period, sec: 80, time: '18:40', type: 'goal', team: team.id, player: team.lineup.F[0][0]!, players: [], goalie: opponent.lineup.starterG, ice: [home.lineup.F[0], away.lineup.F[0]], x: 81, y: 38, shotType, strength: 'EV', score: [1, 0], text: '' } as GameEvent;
  const clip = buildReplayClip(e, home, away, P)!;
  const impact = goalImpact(clip); assert.ok(impact, 'valid goal should have a recorded goal-line crossing');
  assert.ok(Math.abs(toWorld(impact).x - attackDir(clip) * 26) < 1e-6);
  for (const aspect of [.46, 1, 1.78, 2.17]) for (const zoom of [.45, 1, 1.8]) for (let sec = -.5; sec < (clip.goal - clip.release) * clip.duration + 1; sec += .08) {
    const t = Math.min(1, Math.max(0, clip.release + sec / clip.duration));
    assert.equal(autoCamera(clip, t), 'finish', 'director cut away during the decisive sequence');
    const q = cameraPose(clip, t, 'finish', zoom, aspect), cam = new T.PerspectiveCamera(q.fov, aspect, .05, 250);
    cam.position.set(q.pos.x, q.pos.y, q.pos.z); cam.lookAt(q.look.x, q.look.y, q.look.z); cam.updateMatrixWorld(true);
    const points = [toWorld(samplePath(clip.puck, Math.max(clip.release - .2 / clip.duration, Math.min(t, clip.goal + .4 / clip.duration)))),
      ...[-1, 1].flatMap(sign => [0, RINK.goalHeight].map(y => ({ x: attackDir(clip) * 26, y, z: sign * RINK.goalWidth / 2 })))];
    for (const p of points) { const projected = new T.Vector3(p.x, p.y, p.z).project(cam); assert.ok(Math.abs(projected.x) < .9 && Math.abs(projected.y) < .9 && Math.abs(projected.z) < 1, `puck/goal cropped at ${aspect}: ${JSON.stringify(projected)}`); }
    poses++;
  }
  const plan = planMotion(clip), steps = replayPoseSteps(null, clip.goal, clip.duration);
  assert.ok(steps.reset && steps.times.length <= 38);
  const toRelease = replayPoseSteps(null, clip.release, clip.duration);
  assert.ok(toRelease.times.some(t => (releaseAt(plan, clip.scorer, t, clip.duration)?.s ?? 1) < -.05));
  for (let i = 1; i < steps.times.length; i++) assert.ok((steps.times[i] - steps.times[i - 1]) * clip.duration <= 1 / 60 + 1e-8);
  assert.equal(replayPoseSteps(clip.goal, clip.release, clip.duration).reset, true);
  assert.equal(replayPoseSteps(.2, .21, clip.duration, true).reset, true);
  assert.equal(replayPoseSteps(.2, .21, clip.duration).reset, false);
  const ends = [30, 60, 120].map(fps => { let time = 0; for (let i = 0; i < fps * 7; i++) time = advanceReplay(clip, time, 1 / fps, 1, 'auto'); return time; });
  assert.ok(Math.max(...ends) - Math.min(...ends) < .005, 'slow-motion timing depends on FPS');
  assert.ok(Math.abs(advanceReplay(clip, .2, .1, .5, 'finish') - (.2 + .05 / clip.duration)) < 1e-12);
  const bad = { ...clip, puck: clip.puck.map(k => ({ ...k, y: 90 })) };
  assert.equal(goalImpact(bad), null, 'do not invent an impact inside the goal');
}
console.log(`✓ ${poses} finish-camera framings; both directions/periods, six shot types, real crossing, bounded warmup, seek reset and 30/60/120 FPS timing`);

// Sparse recorded-style samples: interpolate the real height/lateral position,
// reject a crossbar miss and a reverse crossing (no invented target in the net).
for (const dir of [1, -1] as const) {
  const clip = { duration: 9.2, release: .6, goal: .75, attacking: 0, dir, bodies: true,
    puck: [{ t: .6, x: 50 + dir * 25, y: 49, h: .1 }, { t: .8, x: 50 + dir * 47, y: 51, h: .9 }] } as Parameters<typeof goalImpact>[0];
  const hit = goalImpact(clip)!;
  assert.ok(hit);
  const u = (26 / RINK.length * 100 - 25) / 22;
  assert.ok(Math.abs(hit.t - (.6 + .2 * u)) < 1e-10);
  assert.ok(Math.abs(hit.h - (.1 + .8 * u)) < 1e-10);
  assert.ok(Math.abs(hit.y - (49 + 2 * u)) < 1e-10);
  assert.equal(goalImpact({ ...clip, puck: clip.puck.map(k => ({ ...k, h: RINK.goalHeight + .3 })) }), null);
  assert.equal(goalImpact({ ...clip, puck: clip.puck.map(k => ({ ...k, x: 100 - k.x })) }), null);
}
console.log('✓ sparse recorded paths: exact crossing time/height, no crossbar miss or reverse-crossing marker');
