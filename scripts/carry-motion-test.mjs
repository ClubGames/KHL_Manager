// Run: node scripts/carry-motion-test.mjs. Possession can change in one physics
// tick; the shoulders must not snap even though the hands already have filtering.
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { playerFigures } from './fixtures/playerFigure.mjs';
const fixture = await playerFigures();
try {
  const { carryOffset } = await fixture.load('/src/game/stickHandling.ts');
  const { segmentGap } = await fixture.load('/src/components/limbClearance.ts');
  const bones = ['Abdomen', 'Torso', 'Chest'];
  const rotations = f => bones.map(n => f.bones[n].getWorldQuaternion(new Quaternion()).normalize());
  let maxSpeed = 0, frames = 0;
  const samples = new Map();
  for (const hand of ['L', 'R']) for (const fps of [30, 60, 120]) {
    const f = fixture.make(hand), trace = [];
    let previous;
    for (let i = 0; i <= 5 * fps; i++) {
      const time = i / fps, o = carryOffset(hand === 'R' ? 1 : -1, time, 4.5);
      // Abrupt pickup, loss, a reaching target close to the skates, reacquisition.
      const weight = time >= 1 && time < 2 || time >= 3 ? 1 : 0;
      const reach = time >= 3 && time < 4 ? new Vector3(0, 0, .38) : new Vector3(-o.lateral, 0, o.forward);
      const opts = { now: time, reach, reachWeight: weight };
      f.skate(time * 7, .5, undefined, 0, opts);
      const current = rotations(f);
      const P = n => f.root.worldToLocal(f.bones[n].getWorldPosition(new Vector3()));
      for (const sd of ['L', 'R']) for (const [a, b, radius] of [[P('Hips'), P('Chest'), .17], [P('Chest'), P('Neck'), .15]]) {
        const upper = radius + .045 - segmentGap(P('UpperArm' + sd).lerp(P('LowerArm' + sd), .55), P('LowerArm' + sd), a, b).distance;
        const lower = radius + .045 - segmentGap(P('LowerArm' + sd), P('Hand' + sd), a, b).distance;
        assert.ok(upper < .06 && lower < .04, `possession transition clips torso: ${upper}/${lower}`);
      }
      if (previous) for (let j = 0; j < bones.length; j++) maxSpeed = Math.max(maxSpeed, previous[j].angleTo(current[j]) * fps);
      if (i % (fps / 30) === 0) trace.push(current);
      // A repeated timestamp is a pause, even if a new physics target arrives.
      f.skate(time * 7, .5, undefined, 0, { ...opts, reachWeight: 1 - weight });
      const paused = rotations(f);
      current.forEach((q, j) => assert.ok(q.angleTo(paused[j]) < 1e-6, `paused shoulders moved ${q.angleTo(paused[j])}`));
      previous = current; frames++;
    }
    samples.set(`${hand}/${fps}`, trace);
    // Replays/seek and cold poses must not inherit the old possession state.
    for (const time of [.4, 8]) {
      const fresh = fixture.make(hand), opts = { now: time, reach: new Vector3(0, 0, 1.05), reachWeight: 1 };
      f.skate(0, .5, undefined, 0, opts); fresh.skate(0, .5, undefined, 0, opts);
      const cold = rotations(fresh);
      rotations(f).forEach((q, j) => assert.ok(q.angleTo(cold[j]) < 1e-6, 'seek retained old carry stance'));
      fresh.dispose();
    }
    // A small forward scrub does not trigger the rewind/time-skip heuristic;
    // the explicit reset used by the preview must still produce a cold stance.
    f.resetMotion();
    const fresh = fixture.make(hand), opts = { now: 8.01, reach: new Vector3(0, 0, .38), reachWeight: 0 };
    f.skate(0, .5, undefined, 0, opts); fresh.skate(0, .5, undefined, 0, opts);
    const cold = rotations(fresh);
    rotations(f).forEach((q, j) => assert.ok(q.angleTo(cold[j]) < 1e-6, 'explicit reset retained carry stance'));
    fresh.dispose(); f.dispose();
  }
  let fpsError = 0;
  for (const hand of ['L', 'R']) for (const fps of [30, 60]) {
    const reference = samples.get(`${hand}/120`), trace = samples.get(`${hand}/${fps}`);
    trace.forEach((pose, i) => pose.forEach((q, j) => { fpsError = Math.max(fpsError, q.angleTo(reference[i][j])); }));
  }
  console.log({ frames, maxSpeed, fpsError });
  assert.ok(maxSpeed < 2.5, `possession snaps shoulders: ${maxSpeed} rad/s`);
  // A discontinuity is observed one input sample earlier/later at different
  // rates. Allow that transient (< one 30 Hz frame at the bounded shoulder
  // speed), rather than requiring identical input histories across rates.
  assert.ok(fpsError < .055, `carry stance depends on FPS: ${fpsError} rad`);
  console.log('✓ carry acquisition/loss/close reach at 30/60/120 FPS; pause and replay reset');
} finally { await fixture.close(); }
